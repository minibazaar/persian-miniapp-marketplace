import { createHash, randomBytes } from 'node:crypto';
import { Long, type Document } from 'mongodb';
import type { Config } from './config.js';
import { createPgDb, type Db, type SqlRow } from './db.js';
import {
  PRIMARY_META_COLLECTION,
  SEQUENCES_COLLECTION,
  bsonToJs,
  connectMongoDatabase,
  createMongoTransactionRunner,
  ensurePrimarySchema,
  primaryDocId,
  primaryDocToRow,
  rowToPrimaryDoc,
  type MongoDatabaseLike,
  type MongoTransactionRunner,
} from './mongo-db.js';
import {
  MONGO_INDEXES,
  MONGO_TABLES,
  identityColumn,
  pgTypeName,
  primaryKeyColumns,
  type MongoTable,
} from './mongo-schema.js';
import {
  canonicalValue,
  rowChecksum,
  schemaFingerprint,
  tableChecksum,
  type SourceTable,
} from './mongo-replication.js';
import { MIGRATED_COLUMNS, PG_SCHEMA, POST_MIGRATION_INDEXES } from './schema.js';

/**
 * MongoDB primary cutover tooling: import from the verified replica,
 * SQL<->Mongo parity verification, and reverse-sync back to
 * PostgreSQL for rollback. See docs/MONGO_PRIMARY.md for the runbook.
 *
 * Safety rules:
 * - Import requires a verified replica manifest and re-verifies every
 *   replica document's checksum + deterministic _id before writing.
 * - Initial import refuses non-empty primary collections; refresh
 *   import refuses a live primary unless forced with an explicit
 *   confirmation string. Live Mongo primary data is never silently
 *   overwritten.
 * - Reverse-sync requires an explicit confirmation string and only
 *   targets PostgreSQL.
 * - Results carry table names, counts and checksums only — never row
 *   data or connection strings.
 */

export const FORCE_IMPORT_CONFIRM = 'overwrite-live-mongo-primary';
export const REVERSE_SYNC_CONFIRM = 'reverse-sync-mongo-to-pg';
export const OFF_CLUSTER_COPY_CONFIRM = 'off-cluster-copy-mongo-to-pg';
export const RETENTION_CONFIRM = 'prune-mongo-event-retention';

/**
 * Current-data backup of the Mongo primary, inside the existing
 * $0 Atlas M0 database (docs/MONGO_BACKUP.md): every primary table
 * plus `_sequences`/`_primary_meta` is copied into `backup__docs`
 * (one wrapped document per source document, tagged with run id +
 * table) with a counts/checksums manifest in `backup__meta`.
 * Same-cluster copies protect against accidental deletes, bad
 * imports and application bugs — NOT against cluster loss; the
 * PostgreSQL reverse-sync target remains the independent copy.
 */
export const BACKUP_META_COLLECTION = 'backup__meta';
export const BACKUP_DOCS_COLLECTION = 'backup__docs';
export const SELFTEST_COLLECTION = '_tx_selftest';
export const DEFAULT_BACKUP_KEEP = 7;

export function restoreBackupConfirm(runId: string): string {
  return `restore-mongo-backup:${runId}`;
}

export interface PrimaryTableResult {
  table: string;
  rows: number;
  checksum: string;
}

export interface ImportResult {
  mode: 'initial' | 'refresh';
  forced: boolean;
  sourceRunId: string;
  snapshotAt: string | null;
  tables: PrimaryTableResult[];
  totalRows: number;
  verified: boolean;
}

export interface ParityTableResult {
  table: string;
  sqlRows: number;
  mongoRows: number;
  sqlChecksum: string;
  mongoChecksum: string;
  match: boolean;
}

export interface ParityResult {
  checkedAt: string;
  tables: ParityTableResult[];
  totalSqlRows: number;
  totalMongoRows: number;
  match: boolean;
}

export interface ReverseSyncResult {
  tables: Array<{ table: string; upserted: number; deleted: number }>;
  totalUpserted: number;
  totalDeleted: number;
  parity: ParityResult;
}

export interface OffClusterCopyResult {
  checkedAt: string;
  consistency: BackupConsistency;
  tables: Array<{
    table: string;
    upserted: number;
    deleted: number;
    verified: boolean;
  }>;
  totalUpserted: number;
  totalDeleted: number;
  /** PG read-back counts+checksums match the Mongo snapshot. */
  verified: boolean;
}

/**
 * Async off-cluster copy job (15 Dec timeout fix): the copy can
 * outlive a client/proxy timeout, so POST starts a job and the
 * caller polls status instead of holding one request open. State
 * is in-memory: after a restart it reports `idle`, and the caller
 * must treat a vanished job as unknown outcome and re-run (the
 * copy is idempotent — upsert + delete-sync from a fresh snapshot).
 */
export interface OffClusterCopyJobStatus {
  jobId: string | null;
  state: 'idle' | 'running' | 'verified' | 'failed';
  startedAt: string | null;
  finishedAt: string | null;
  result: OffClusterCopyResult | null;
  errorCode: string | null;
}

export interface PrimaryStatus {
  enabled: boolean;
  database: string;
  meta: {
    state: string | null;
    live: boolean;
    sourceRunId: string | null;
    importedAt: string | null;
    firstLiveAt: string | null;
    totalRows: number | null;
  } | null;
  counts: Record<string, number>;
  totalRows: number;
}

export type BackupConsistency = 'snapshot' | 'per-table' | 'per-table-fallback';

export interface BackupTableResult {
  table: string;
  rows: number;
  checksum: string;
}

export interface BackupRunSummary {
  runId: string;
  state: 'running' | 'verified' | 'failed' | 'abandoned' | string;
  startedAt: string | null;
  finishedAt: string | null;
  consistency: BackupConsistency | string | null;
  verified: boolean;
  totalRows: number;
  tables: BackupTableResult[];
  errorCode: string | null;
}

export interface BackupResult extends BackupRunSummary {
  /** Run ids whose documents were pruned by retention after this backup. */
  prunedRunIds: string[];
}

export interface BackupStatus {
  enabled: boolean;
  database: string;
  keepDefault: number;
  latestVerified: BackupRunSummary | null;
  runs: BackupRunSummary[];
}

export interface BackupVerifyResult {
  runId: string;
  state: string;
  verified: boolean;
  checkedAt: string;
  tables: Array<{
    table: string;
    rows: number;
    expectedRows: number;
    checksumMatch: boolean;
  }>;
}

export interface BackupRestoreResult {
  runId: string;
  restoredTables: number;
  totalRows: number;
  verified: boolean;
  safetyBackupRunId: string | null;
}

export type RetentionTable =
  | 'security_scans'
  | 'app_views'
  | 'app_clicks'
  | 'scam_checks'
  | 'discovery_events';

export interface RetentionPolicy {
  /** Delete rows older than this many days (subject to keep-latest). */
  maxAgeDays?: number;
  /**
   * Always preserve this many newest rows per group (per app for
   * security_scans/app_views/app_clicks), however old they are.
   * security_scans enforces a minimum of 1 so the latest scan per
   * app — which drives last-checked/green-check context — survives.
   */
  keepLatestPerGroup?: number;
  /** Keep at most this many newest rows overall (keep-latest may exceed). */
  maxRows?: number;
}

export interface RetentionTableResult {
  table: RetentionTable;
  dryRun: boolean;
  scanned: number;
  eligible: number;
  deleted: number;
  preservedLatest: number;
  cutoff: string | null;
  keepLatestPerGroup: number;
  maxRows: number | null;
}

export interface RetentionResult {
  dryRun: boolean;
  checkedAt: string;
  tables: RetentionTableResult[];
  totalEligible: number;
  totalDeleted: number;
}

export interface MongoDiagnostics {
  enabled: boolean;
  database: string;
  checkedAt: string;
  primary: PrimaryStatus | null;
  collections: Array<{ name: string; kind: string; documents: number }>;
  indexes: Array<{
    table: string;
    expected: number;
    actual: number | null;
    names: string[] | null;
  }>;
  sequences: Array<{
    table: string;
    value: number | null;
    maxId: number | null;
    lagging: boolean;
  }>;
  embeddings: {
    collection: string;
    documents: number;
    searchIndexes: Array<{ name: string; status: string | null; type: string | null }> | null;
  } | null;
  replica: {
    runId: string | null;
    verified: boolean;
    snapshotAt: string | null;
    totalRows: number | null;
  } | null;
  backup: {
    runs: number;
    verifiedRuns: number;
    latestVerifiedRunId: string | null;
    latestVerifiedAt: string | null;
    documents: number;
  } | null;
}

export interface TransactionSelfTestResult {
  ok: boolean;
  checkedAt: string;
  durationMs: number;
  rollbackVerified: boolean;
  commitVerified: boolean;
  cleanedUp: boolean;
}

export interface MongoPrimary {
  readonly enabled: boolean;
  status(): Promise<PrimaryStatus>;
  importFromReplica(options?: {
    mode?: 'initial' | 'refresh';
    force?: boolean;
    confirm?: string;
    /** Required when force-overwriting a live primary. */
    maintenanceConfirmed?: boolean;
  }): Promise<ImportResult>;
  parity(): Promise<ParityResult>;
  reverseSync(options: {
    confirm?: string;
    /** Caller asserts MAINTENANCE_MODE freeze is active. Required. */
    maintenanceConfirmed?: boolean;
  }): Promise<ReverseSyncResult>;
  /**
   * Off-cluster copy (15 Dec Medium audit): snapshot-read Mongo
   * and write the existing PostgreSQL in one PG transaction, then
   * verify PG read-back against the snapshot. Unlike reverseSync
   * (a rollback flip) this needs no maintenance freeze: live
   * writes after the snapshot simply land in the next daily copy.
   */
  offClusterCopy(options: { confirm?: string }): Promise<OffClusterCopyResult>;
  /**
   * Start the copy as a background job (or return the running
   * one). Confirm/config errors throw synchronously; copy errors
   * land in the job status. Poll offClusterCopyStatus().
   */
  startOffClusterCopy(options: { confirm?: string }): OffClusterCopyJobStatus;
  offClusterCopyStatus(): OffClusterCopyJobStatus;
  createBackup(options?: {
    keep?: number;
    consistency?: 'snapshot-if-available' | 'per-table';
    skipRetention?: boolean;
  }): Promise<BackupResult>;
  backupStatus(): Promise<BackupStatus>;
  verifyBackup(runId: string): Promise<BackupVerifyResult>;
  restoreBackup(options: {
    runId: string;
    confirm?: string;
    maintenanceConfirmed?: boolean;
    createSafetyBackup?: boolean;
  }): Promise<BackupRestoreResult>;
  pruneEventRetention(options?: {
    dryRun?: boolean;
    confirm?: string;
    policies?: Partial<Record<RetentionTable, RetentionPolicy | false>>;
  }): Promise<RetentionResult>;
  diagnostics(): Promise<MongoDiagnostics>;
  transactionSelfTest(): Promise<TransactionSelfTestResult>;
  close(): Promise<void>;
}

function sourceTableFor(table: MongoTable): SourceTable {
  return {
    name: table.name,
    columns: table.columns.map((column) => ({
      name: column.name,
      type: pgTypeName(column.type),
      nullable: column.nullable,
      primaryKeyPosition: column.pk,
    })),
    primaryKey: primaryKeyColumns(table).map((column) => column.name),
  };
}

function checksumRows(table: MongoTable, rows: SqlRow[]): string {
  const source = sourceTableFor(table);
  const byId = new Map<string, string>();
  for (const row of rows) {
    byId.set(primaryDocId(table, row), rowChecksum(source, row));
  }
  return tableChecksum(schemaFingerprint(source), byId);
}

/** BSON-number unwrap (promoteValues:false returns Int32/Long wrappers). */
function unwrapNumber(value: unknown): number | null {
  try {
    const unwrapped = bsonToJs(value);
    return typeof unwrapped === 'number' && Number.isFinite(unwrapped) ? unwrapped : null;
  } catch {
    return null;
  }
}

function isoValue(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' ? value : null;
}

/** Error code safe for manifests/logs: first token, no messages/PII. */
function sanitizedErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unknown';
  const code = message.split(':')[0].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80);
  return code || 'unknown';
}

/** Stable JSON for raw internal documents (_sequences/_primary_meta). */
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value instanceof Date) return { $date: value.toISOString() };
  if (value !== null && typeof value === 'object') {
    const unwrapped = bsonToJs(value);
    if (unwrapped !== value) {
      return Buffer.isBuffer(unwrapped)
        ? { $binary: unwrapped.toString('base64') }
        : unwrapped;
    }
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, stableValue(entry)]),
    );
  }
  return value ?? null;
}

function rawDocsChecksum(docs: Document[]): string {
  const sorted = [...docs].sort((a, b) => {
    const left = String(a._id);
    const right = String(b._id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return createHash('sha256').update(JSON.stringify(stableValue(sorted))).digest('hex');
}

/** Run async work over items with bounded concurrency (pool-friendly). */
async function mapBatched<T, R>(
  items: readonly T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    results.push(...(await Promise.all(items.slice(offset, offset + batchSize).map(fn))));
  }
  return results;
}

function quoteIdentifier(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`mongo_primary_unsafe_identifier:${name.slice(0, 80)}`);
  }
  return `"${name}"`;
}

export interface MongoPrimaryOptions {
  database: string;
  replicaPrefix?: string;
  closeFn?: () => Promise<void>;
  now?: () => Date;
  /** Enables snapshot-consistent backup reads + transaction self-test. */
  transactionRunner?: MongoTransactionRunner;
  /** Embeddings collection name for diagnostics (default app_embeddings). */
  embeddingsCollection?: string;
  /** Verified backups retained by default (1..30, default 7). */
  backupKeepDefault?: number;
}

export class MongoPrimaryService implements MongoPrimary {
  readonly enabled: boolean;
  private readonly prefix: string;
  private readonly now: () => Date;
  private backupRunning = false;
  private offClusterJob: OffClusterCopyJobStatus = {
    jobId: null,
    state: 'idle',
    startedAt: null,
    finishedAt: null,
    result: null,
    errorCode: null,
  };
  private closed = false;

  constructor(
    private readonly database: MongoDatabaseLike | null,
    private readonly sqlDb: Db | null,
    private readonly options: MongoPrimaryOptions,
  ) {
    this.enabled = database !== null;
    this.prefix = options.replicaPrefix ?? 'replica_';
    this.now = options.now ?? (() => new Date());
  }

  private requireDatabase(): MongoDatabaseLike {
    if (!this.database) throw new Error('mongo_primary_disabled');
    return this.database;
  }

  private requireSqlDb(): Db {
    if (!this.sqlDb) throw new Error('mongo_primary_sql_unavailable');
    if (this.sqlDb.mode === 'mongo') throw new Error('mongo_primary_sql_is_mongo');
    return this.sqlDb;
  }

  private async readMeta(): Promise<Document | null> {
    const database = this.requireDatabase();
    const docs = await database
      .collection(PRIMARY_META_COLLECTION)
      .find({ _id: 'primary' })
      .toArray();
    return docs[0] ?? null;
  }

  async status(): Promise<PrimaryStatus> {
    if (!this.database) {
      return {
        enabled: false,
        database: this.options.database,
        meta: null,
        counts: {},
        totalRows: 0,
      };
    }
    const database = this.database;
    const meta = await this.readMeta().catch(() => null);
    const counted = await mapBatched(MONGO_TABLES, 8, async (table) => ({
      name: table.name,
      count: await database.collection(table.name).countDocuments({}),
    }));
    const counts: Record<string, number> = {};
    let totalRows = 0;
    for (const entry of counted) {
      counts[entry.name] = entry.count;
      totalRows += entry.count;
    }
    return {
      enabled: true,
      database: this.options.database,
      meta: meta
        ? {
            state: typeof meta.state === 'string' ? meta.state : null,
            live: meta.live === true,
            sourceRunId: typeof meta.sourceRunId === 'string' ? meta.sourceRunId : null,
            importedAt: isoValue(meta.importedAt),
            firstLiveAt: isoValue(meta.firstLiveAt),
            // Stored as a JS number, read back as a BSON Int32/Long
            // wrapper under promoteValues:false — unwrap it.
            totalRows: unwrapNumber(meta.totalRows),
          }
        : null,
      counts,
      totalRows,
    };
  }

  async importFromReplica(options: {
    mode?: 'initial' | 'refresh';
    force?: boolean;
    confirm?: string;
    maintenanceConfirmed?: boolean;
  } = {}): Promise<ImportResult> {
    const database = this.requireDatabase();
    await ensurePrimarySchema(database);

    // --- Verify the replica snapshot before touching primary data.
    const manifestDocs = await database
      .collection(`${this.prefix}_meta`)
      .find({ _id: 'latest' })
      .toArray();
    const manifest = manifestDocs[0];
    if (!manifest) throw new Error('mongo_primary_no_replica_manifest');
    if (manifest.verified !== true) {
      throw new Error('mongo_primary_replica_not_verified');
    }
    const manifestTables = new Map<string, { sourceRows?: unknown }>();
    for (const entry of Array.isArray(manifest.tables) ? manifest.tables : []) {
      const record = entry as { table?: unknown; sourceRows?: unknown };
      manifestTables.set(String(record.table), record);
    }

    interface Prepared {
      table: MongoTable;
      docs: Document[];
      rows: SqlRow[];
      checksum: string;
      maxId: number;
    }
    const prepared: Prepared[] = [];
    for (const table of MONGO_TABLES) {
      const entry = manifestTables.get(table.name);
      if (!entry) throw new Error(`mongo_primary_manifest_missing_table:${table.name}`);
      const replicaDocs = await database
        .collection(`${this.prefix}${table.name}`)
        .find({ '_replica.table': table.name })
        .toArray();
      if (replicaDocs.length !== Number(entry.sourceRows)) {
        throw new Error(
          `mongo_primary_replica_count_mismatch:${table.name}:manifest=${String(entry.sourceRows)}:actual=${replicaDocs.length}`,
        );
      }
      const knownColumns = new Set(table.columns.map((column) => column.name));
      const docs: Document[] = [];
      const rows: SqlRow[] = [];
      let maxId = 0;
      const identity = identityColumn(table);
      for (const replicaDoc of replicaDocs) {
        const meta = replicaDoc._replica as
          | { columnTypes?: Record<string, string>; rowChecksum?: string }
          | undefined;
        const data = (replicaDoc.data ?? {}) as Record<string, unknown>;
        if (!meta?.columnTypes || typeof meta.rowChecksum !== 'string') {
          throw new Error(`mongo_primary_replica_doc_malformed:${table.name}`);
        }
        // Recompute the per-row checksum from stored data + types.
        const replicaSource: SourceTable = {
          name: table.name,
          columns: Object.entries(meta.columnTypes).map(([name, type]) => ({
            name,
            type,
            nullable: false,
            primaryKeyPosition: 0,
          })),
          primaryKey: primaryKeyColumns(table).map((column) => column.name),
        };
        if (rowChecksum(replicaSource, data) !== meta.rowChecksum) {
          throw new Error(`mongo_primary_replica_checksum_mismatch:${table.name}`);
        }
        const expectedId = createHash('sha256')
          .update(
            `${table.name}\n${replicaSource.primaryKey
              .map((key) => `${key}=${canonicalValue(data[key], meta.columnTypes?.[key] ?? '')}`)
              .join('\n')}`,
          )
          .digest('hex');
        if (replicaDoc._id !== expectedId) {
          throw new Error(`mongo_primary_replica_id_mismatch:${table.name}`);
        }
        for (const key of Object.keys(data)) {
          if (!knownColumns.has(key)) {
            throw new Error(`mongo_primary_unknown_column:${table.name}.${key}`);
          }
        }
        const row: SqlRow = {};
        for (const column of table.columns) {
          row[column.name] =
            data[column.name] === undefined ? column.default : bsonToJs(data[column.name]);
        }
        // Use the adapter's deterministic _id (from mongo-schema PK),
        // not the replica document's _id. The replica id is verified
        // above, but it is derived from the SQL source's PK/type
        // metadata; if that ever differs from mongo-schema, copying
        // it would leave primary documents whose _id the adapter
        // never computes, so boot INSERT OR IGNORE / upserts for an
        // existing row collide instead of matching it.
        const doc = rowToPrimaryDoc(table, row);
        docs.push(doc);
        rows.push(row);
        if (identity) {
          const id = Number(row[identity.name] ?? 0);
          if (id > maxId) maxId = id;
        }
      }
      prepared.push({ table, docs, rows, checksum: checksumRows(table, rows), maxId });
    }

    // --- Guard against overwriting live/diverged primary data.
    const meta = await this.readMeta();
    const isLive = meta?.live === true;
    let existingRows = 0;
    for (const table of MONGO_TABLES) {
      existingRows += await database.collection(table.name).countDocuments({});
    }
    const mode = options.mode ?? (existingRows === 0 && !meta ? 'initial' : 'refresh');
    const forced = Boolean(options.force && options.confirm === FORCE_IMPORT_CONFIRM);
    if (mode === 'initial' && existingRows > 0) {
      throw new Error('mongo_primary_not_empty:use_refresh');
    }
    if (isLive && !forced) {
      throw new Error('mongo_primary_live:refresh_refused_without_force_confirm');
    }
    if (options.force && !forced) {
      throw new Error('mongo_primary_force_confirm_mismatch');
    }
    // Force-overwriting a live primary is only safe under the
    // maintenance write freeze; the caller must assert it is active
    // (endpoint passes config.maintenanceMode). Pre-live imports are
    // the cutover path and stay allowed.
    if (isLive && forced && options.maintenanceConfirmed !== true) {
      throw new Error('mongo_primary_maintenance_freeze_required:import_live_primary');
    }

    // --- Replace primary collections + sequences, then verify.
    const results: PrimaryTableResult[] = [];
    for (const item of prepared) {
      const collection = database.collection(item.table.name);
      await collection.deleteMany({});
      for (let offset = 0; offset < item.docs.length; offset += 500) {
        await collection.bulkWrite(
          item.docs
            .slice(offset, offset + 500)
            .map((document) => ({ insertOne: { document } })),
        );
      }
      const identity = identityColumn(item.table);
      if (identity) {
        await database.collection(SEQUENCES_COLLECTION).updateMany(
          { _id: item.table.name },
          { $set: { value: Long.fromNumber(item.maxId) } },
          { upsert: true },
        );
      }
      const readBack = await collection.find({}).toArray();
      const readRows = readBack.map((doc) => primaryDocToRow(item.table, doc));
      const readChecksum = checksumRows(item.table, readRows);
      if (readRows.length !== item.rows.length || readChecksum !== item.checksum) {
        throw new Error(`mongo_primary_import_verify_failed:${item.table.name}`);
      }
      results.push({ table: item.table.name, rows: item.rows.length, checksum: item.checksum });
    }

    const totalRows = results.reduce((sum, result) => sum + result.rows, 0);
    const snapshotAt =
      manifest.snapshotAt instanceof Date
        ? manifest.snapshotAt.toISOString()
        : typeof manifest.snapshotAt === 'string'
          ? manifest.snapshotAt
          : null;
    await database.collection(PRIMARY_META_COLLECTION).bulkWrite([
      {
        replaceOne: {
          filter: { _id: 'primary' },
          replacement: {
            _id: 'primary',
            state: 'imported',
            live: false,
            sourceRunId: String(manifest.runId ?? ''),
            snapshotAt,
            importedAt: this.now(),
            tables: results,
            totalRows,
            verified: true,
          },
          upsert: true,
        },
      },
    ]);

    return {
      mode,
      forced,
      sourceRunId: String(manifest.runId ?? ''),
      snapshotAt,
      tables: results,
      totalRows,
      verified: true,
    };
  }

  private async readSqlRows(sqlDb: Db, table: MongoTable): Promise<SqlRow[]> {
    const columns = table.columns.map((column) => quoteIdentifier(column.name)).join(', ');
    return sqlDb.query(`SELECT ${columns} FROM ${quoteIdentifier(table.name)}`);
  }

  private async readMongoRows(table: MongoTable): Promise<SqlRow[]> {
    const database = this.requireDatabase();
    const docs = await database.collection(table.name).find({}).toArray();
    return docs.map((doc) => primaryDocToRow(table, doc));
  }

  async parity(): Promise<ParityResult> {
    const sqlDb = this.requireSqlDb();
    this.requireDatabase();
    const tables: ParityTableResult[] = [];
    for (const table of MONGO_TABLES) {
      const sqlRows = await this.readSqlRows(sqlDb, table);
      const mongoRows = await this.readMongoRows(table);
      const sqlChecksum = checksumRows(table, sqlRows);
      const mongoChecksum = checksumRows(table, mongoRows);
      tables.push({
        table: table.name,
        sqlRows: sqlRows.length,
        mongoRows: mongoRows.length,
        sqlChecksum,
        mongoChecksum,
        match: sqlRows.length === mongoRows.length && sqlChecksum === mongoChecksum,
      });
    }
    return {
      checkedAt: this.now().toISOString(),
      tables,
      totalSqlRows: tables.reduce((sum, table) => sum + table.sqlRows, 0),
      totalMongoRows: tables.reduce((sum, table) => sum + table.mongoRows, 0),
      match: tables.every((table) => table.match),
    };
  }

  async reverseSync(options: {
    confirm?: string;
    maintenanceConfirmed?: boolean;
  }): Promise<ReverseSyncResult> {
    if (options.confirm !== REVERSE_SYNC_CONFIRM) {
      throw new Error('mongo_primary_reverse_confirm_mismatch');
    }
    // Reverse-sync reads Mongo before opening the PG transaction, so
    // writes landing mid-sync would be lost on the flip back. The
    // maintenance freeze is load-bearing, not just a runbook step:
    // the caller must assert it (endpoint passes
    // config.maintenanceMode; CLI passes the same env-derived flag).
    if (options.maintenanceConfirmed !== true) {
      throw new Error('mongo_primary_maintenance_freeze_required:reverse_sync');
    }
    const sqlDb = this.requireSqlDb();
    if (sqlDb.mode !== 'pg') {
      throw new Error('mongo_primary_reverse_requires_pg');
    }
    this.requireDatabase();

    const mongoRowsByTable = new Map<string, SqlRow[]>();
    for (const table of MONGO_TABLES) {
      mongoRowsByTable.set(table.name, await this.readMongoRows(table));
    }
    const tables = await this.writeRowsToPg(sqlDb, mongoRowsByTable);
    const parity = await this.parity();
    return {
      tables,
      totalUpserted: tables.reduce((sum, table) => sum + table.upserted, 0),
      totalDeleted: tables.reduce((sum, table) => sum + table.deleted, 0),
      parity,
    };
  }

  /**
   * Upsert + delete-sync rows into PostgreSQL in one transaction.
   *
   * Writes are batched multi-row statements (15 Dec timeout fix):
   * the first live off-cluster copy aborted at the client's 180s
   * because ~5.7k rows were written one INSERT per row against a
   * remote PostgreSQL — every row cost a network round-trip.
   * Chunks are capped by parameter count (PG limit 65535, SQLite
   * 32766) and row count, so a whole table is a handful of
   * statements. Rows are deduped by PK first: ON CONFLICT DO
   * UPDATE cannot touch the same row twice in one statement.
   */
  /**
   * Bring the PostgreSQL copy target up to the current schema.
   *
   * PG migrations only run on boot when PG is primary; after the
   * Mongo cutover the PG copy goes stale (live failure 15 Dec:
   * reviews.user_id added to Mongo primary, off-cluster copy died
   * with column "user_id" does not exist). Before writing, sync
   * schema additively — CREATE TABLE IF NOT EXISTS + ADD COLUMN
   * IF NOT EXISTS with curated types/defaults, never DROP/ALTER
   * TYPE, so existing copy rows are preserved. Identifiers come
   * only from static schema metadata and are quoted.
   *
   * Order matters: migrated columns on existing tables first
   * (PG_SCHEMA indexes reference some of them), then PG_SCHEMA
   * for missing tables, migrated columns again (some are not in
   * PG_SCHEMA), a generic metadata pass for anything still
   * missing, and app_upvotes (only defined post-migration).
   * POST_MIGRATION_INDEXES run after the write (see caller):
   * its unique indexes can legitimately fail on stale duplicate
   * rows that the copy's delete-sync is about to remove.
   */
  private async ensurePgSchema(sqlDb: Db): Promise<void> {
    await sqlDb.transaction(async (tx) => {
      // Serialize concurrent schema syncs; DDL is transactional.
      await tx.query('SELECT pg_advisory_xact_lock(?) AS locked', [727272]);
      const existing = new Set(
        (
          await tx.query(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
          )
        ).map((row) => String(row.name)),
      );
      const addMigrated = async (onlyExisting: boolean): Promise<void> => {
        for (const { table, column, definition } of MIGRATED_COLUMNS) {
          if (onlyExisting && !existing.has(table)) continue;
          await tx.exec(
            `ALTER TABLE ${quoteIdentifier(table)} ADD COLUMN IF NOT EXISTS ${quoteIdentifier(column)} ${definition}`,
          );
        }
      };
      await addMigrated(true);
      await tx.exec(PG_SCHEMA);
      await addMigrated(false);
      // Generic pass: any metadata column still missing (future
      // schema additions that forgot MIGRATED_COLUMNS). NOT NULL
      // only with a default, so adding to a populated stale table
      // cannot fail; the copy writes real values immediately after.
      const present = new Set(
        (
          await tx.query(
            "SELECT table_name AS tbl, column_name AS col FROM information_schema.columns WHERE table_schema = 'public'",
          )
        ).map((row) => `${String(row.tbl)}.${String(row.col)}`),
      );
      for (const table of MONGO_TABLES) {
        for (const column of table.columns) {
          if (present.has(`${table.name}.${column.name}`)) continue;
          let definition: string;
          if (column.identity) {
            definition = `${pgTypeName(column.type)} GENERATED BY DEFAULT AS IDENTITY`;
          } else {
            definition = pgTypeName(column.type);
            if (column.default !== null) {
              const literal =
                typeof column.default === 'number'
                  ? String(column.default)
                  : `'${column.default.replace(/'/g, "''")}'`;
              definition += ` NOT NULL DEFAULT ${literal}`;
            }
          }
          await tx.exec(
            `ALTER TABLE ${quoteIdentifier(table.name)} ADD COLUMN IF NOT EXISTS ${quoteIdentifier(column.name)} ${definition}`,
          );
        }
      }
      await tx.exec(
        `CREATE TABLE IF NOT EXISTS app_upvotes (
           app_slug TEXT NOT NULL,
           voter_hash TEXT NOT NULL,
           created_at TEXT NOT NULL,
           PRIMARY KEY (app_slug, voter_hash)
         )`,
      );
    });
  }

  private async writeRowsToPg(
    sqlDb: Db,
    mongoRowsByTable: Map<string, SqlRow[]>,
  ): Promise<ReverseSyncResult['tables']> {
    await this.ensurePgSchema(sqlDb);
    const tables: ReverseSyncResult['tables'] = [];
    await sqlDb.transaction(async (tx) => {
      for (const table of MONGO_TABLES) {
        const rawRows = mongoRowsByTable.get(table.name) as SqlRow[];
        const byPk = new Map<string, SqlRow>();
        for (const row of rawRows) byPk.set(primaryDocId(table, row), row);
        const rows = [...byPk.values()];
        const pk = primaryKeyColumns(table);
        const nonPk = table.columns.filter((column) => column.pk === 0);
        const columnNames = table.columns.map((column) => quoteIdentifier(column.name));
        const rowPlaceholders = `(${table.columns.map(() => '?').join(', ')})`;
        const conflictTarget = pk.map((column) => quoteIdentifier(column.name)).join(', ');
        const updateClause =
          nonPk.length > 0
            ? `DO UPDATE SET ${nonPk
                .map(
                  (column) =>
                    `${quoteIdentifier(column.name)} = EXCLUDED.${quoteIdentifier(column.name)}`,
                )
                .join(', ')}`
            : 'DO NOTHING';
        const upsertChunkRows = Math.max(
          1,
          Math.min(500, Math.floor(9000 / table.columns.length)),
        );
        for (let offset = 0; offset < rows.length; offset += upsertChunkRows) {
          const chunk = rows.slice(offset, offset + upsertChunkRows);
          const params: Array<string | number | null> = [];
          for (const row of chunk) {
            for (const column of table.columns) {
              const value = row[column.name];
              params.push(value === undefined ? null : (value as string | number | null));
            }
          }
          await tx.run(
            `INSERT INTO ${quoteIdentifier(table.name)} (${columnNames.join(', ')}) ` +
              `VALUES ${chunk.map(() => rowPlaceholders).join(', ')} ` +
              `ON CONFLICT (${conflictTarget}) ${updateClause}`,
            params,
          );
        }
        // Delete PostgreSQL rows whose PK no longer exists in Mongo,
        // batched the same way (IN list / row-tuple IN).
        const pkColumns = pk.map((column) => quoteIdentifier(column.name)).join(', ');
        const existing = await tx.query(
          `SELECT ${pkColumns} FROM ${quoteIdentifier(table.name)}`,
        );
        const keepIds = new Set(rows.map((row) => primaryDocId(table, row)));
        const stale = existing.filter(
          (existingRow) => !keepIds.has(primaryDocId(table, existingRow)),
        );
        let deleted = 0;
        const deleteChunkRows = Math.max(1, Math.min(500, Math.floor(9000 / pk.length)));
        for (let offset = 0; offset < stale.length; offset += deleteChunkRows) {
          const chunk = stale.slice(offset, offset + deleteChunkRows);
          const params: Array<string | number | null> = [];
          for (const existingRow of chunk) {
            for (const column of pk) {
              params.push(existingRow[column.name] as string | number | null);
            }
          }
          const where =
            pk.length === 1
              ? `${quoteIdentifier(pk[0].name)} IN (${chunk.map(() => '?').join(', ')})`
              : `(${pkColumns}) IN (${chunk
                  .map(() => `(${pk.map(() => '?').join(', ')})`)
                  .join(', ')})`;
          const result = await tx.run(
            `DELETE FROM ${quoteIdentifier(table.name)} WHERE ${where}`,
            params,
          );
          deleted += result.changes;
        }
        const identity = identityColumn(table);
        if (identity) {
          await tx.query(
            `SELECT setval(pg_get_serial_sequence('${table.name}', '${identity.name}'), ` +
              `COALESCE((SELECT MAX(${quoteIdentifier(identity.name)}) FROM ${quoteIdentifier(table.name)}), 1), ` +
              `(SELECT MAX(${quoteIdentifier(identity.name)}) FROM ${quoteIdentifier(table.name)}) IS NOT NULL) AS value`,
          );
        }
        tables.push({ table: table.name, upserted: rows.length, deleted });
      }
    });
    // Post-migration indexes last: unique indexes see the synced
    // data, not stale duplicates the delete-sync just removed.
    await sqlDb.exec(POST_MIGRATION_INDEXES);
    return tables;
  }

  async offClusterCopy(options: {
    confirm?: string;
  }): Promise<OffClusterCopyResult> {
    if (options.confirm !== OFF_CLUSTER_COPY_CONFIRM) {
      throw new Error('mongo_primary_off_cluster_confirm_mismatch');
    }
    const sqlDb = this.requireSqlDb();
    if (sqlDb.mode !== 'pg') {
      throw new Error('mongo_primary_off_cluster_requires_pg');
    }
    this.requireDatabase();
    if (this.backupRunning) throw new Error('mongo_primary_backup_in_progress');
    this.backupRunning = true;
    try {
      // Snapshot-consistent read when a transaction runner is
      // available (production); per-table fallback is labelled.
      let entries: Array<{ table: string; docs: Document[]; checksum: string }>;
      let consistency: BackupConsistency;
      const runner = this.options.transactionRunner;
      if (runner) {
        try {
          entries = await runner(async (session) => this.readBackupSource(session));
          consistency = 'snapshot';
        } catch {
          entries = await this.readBackupSource();
          consistency = 'per-table-fallback';
        }
      } else {
        entries = await this.readBackupSource();
        consistency = 'per-table';
      }
      const entriesByTable = new Map(entries.map((entry) => [entry.table, entry]));
      const rowsByTable = new Map<string, SqlRow[]>();
      const snapshotChecksums = new Map<string, string>();
      for (const table of MONGO_TABLES) {
        const entry = entriesByTable.get(table.name);
        const rows = (entry?.docs ?? []).map((doc) => primaryDocToRow(table, doc));
        rowsByTable.set(table.name, rows);
        snapshotChecksums.set(table.name, checksumRows(table, rows));
      }
      const written = await this.writeRowsToPg(sqlDb, rowsByTable);
      const writtenByTable = new Map(written.map((entry) => [entry.table, entry]));
      // Verify the independent copy: PG read-back must match the
      // snapshot counts + checksums exactly (live Mongo writes
      // after the snapshot do not affect this comparison).
      // Read-back is bounded-parallel: 26 sequential full-table
      // reads against remote PG were part of the 180s timeout.
      const tables = await mapBatched(MONGO_TABLES, 6, async (table) => {
        const pgRows = await this.readSqlRows(sqlDb, table);
        const verified =
          pgRows.length === (rowsByTable.get(table.name)?.length ?? 0) &&
          checksumRows(table, pgRows) === snapshotChecksums.get(table.name);
        const write = writtenByTable.get(table.name);
        return {
          table: table.name,
          upserted: write?.upserted ?? 0,
          deleted: write?.deleted ?? 0,
          verified,
        };
      });
      return {
        checkedAt: this.now().toISOString(),
        consistency,
        tables,
        totalUpserted: tables.reduce((sum, table) => sum + table.upserted, 0),
        totalDeleted: tables.reduce((sum, table) => sum + table.deleted, 0),
        verified: tables.every((table) => table.verified),
      };
    } finally {
      this.backupRunning = false;
    }
  }

  startOffClusterCopy(options: { confirm?: string }): OffClusterCopyJobStatus {
    if (options.confirm !== OFF_CLUSTER_COPY_CONFIRM) {
      throw new Error('mongo_primary_off_cluster_confirm_mismatch');
    }
    const sqlDb = this.requireSqlDb();
    if (sqlDb.mode !== 'pg') {
      throw new Error('mongo_primary_off_cluster_requires_pg');
    }
    this.requireDatabase();
    if (this.offClusterJob.state === 'running') return { ...this.offClusterJob };
    if (this.backupRunning) throw new Error('mongo_primary_backup_in_progress');
    const startedAt = this.now();
    const jobId =
      `${startedAt.toISOString().replace(/[-:]/g, '').replace(/\..*$/, 'Z')}` +
      `-${randomBytes(3).toString('hex')}`;
    this.offClusterJob = {
      jobId,
      state: 'running',
      startedAt: startedAt.toISOString(),
      finishedAt: null,
      result: null,
      errorCode: null,
    };
    // Fire-and-forget with the outcome recorded in the job status;
    // the PG write itself is one transaction, so a failure leaves
    // the previous copy intact (no partial state to clean up).
    void this.offClusterCopy({ confirm: OFF_CLUSTER_COPY_CONFIRM }).then(
      (result) => {
        this.offClusterJob = {
          jobId,
          state: result.verified ? 'verified' : 'failed',
          startedAt: startedAt.toISOString(),
          finishedAt: this.now().toISOString(),
          result,
          errorCode: result.verified ? null : 'mongo_primary_off_cluster_unverified',
        };
      },
      (error: unknown) => {
        this.offClusterJob = {
          jobId,
          state: 'failed',
          startedAt: startedAt.toISOString(),
          finishedAt: this.now().toISOString(),
          result: null,
          errorCode: sanitizedErrorCode(error),
        };
      },
    );
    return { ...this.offClusterJob };
  }

  offClusterCopyStatus(): OffClusterCopyJobStatus {
    return { ...this.offClusterJob };
  }

  // -----------------------------------------------------------------
  // Current-data backup (backup__meta manifest + backup__docs copies)
  // -----------------------------------------------------------------

  private backupKeepDefault(): number {
    const keep = this.options.backupKeepDefault ?? DEFAULT_BACKUP_KEEP;
    return Number.isInteger(keep) && keep >= 1 && keep <= 30 ? keep : DEFAULT_BACKUP_KEEP;
  }

  private parseBackupManifest(doc: Document): BackupRunSummary {
    const tables: BackupTableResult[] = [];
    for (const entry of Array.isArray(doc.tables) ? doc.tables : []) {
      const record = entry as Record<string, unknown>;
      if (typeof record.table !== 'string') continue;
      tables.push({
        table: record.table,
        rows: unwrapNumber(record.rows) ?? 0,
        checksum: typeof record.checksum === 'string' ? record.checksum : '',
      });
    }
    return {
      runId: String(doc._id),
      state: typeof doc.state === 'string' ? doc.state : 'unknown',
      startedAt: isoValue(doc.startedAt),
      finishedAt: isoValue(doc.finishedAt),
      consistency: typeof doc.consistency === 'string' ? doc.consistency : null,
      verified: doc.verified === true,
      totalRows: unwrapNumber(doc.totalRows) ?? tables.reduce((sum, t) => sum + t.rows, 0),
      tables,
      errorCode: typeof doc.errorCode === 'string' ? doc.errorCode : null,
    };
  }

  private async readBackupManifests(): Promise<BackupRunSummary[]> {
    const database = this.requireDatabase();
    const docs = await database.collection(BACKUP_META_COLLECTION).find({}).toArray();
    return docs
      .map((doc) => this.parseBackupManifest(doc))
      .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
  }

  private async writeBackupManifest(summary: BackupRunSummary, keep: number): Promise<void> {
    const database = this.requireDatabase();
    await database.collection(BACKUP_META_COLLECTION).bulkWrite([
      {
        replaceOne: {
          filter: { _id: summary.runId },
          replacement: {
            _id: summary.runId,
            state: summary.state,
            startedAt: summary.startedAt ? new Date(summary.startedAt) : null,
            finishedAt: summary.finishedAt ? new Date(summary.finishedAt) : null,
            consistency: summary.consistency,
            verified: summary.verified,
            totalRows: summary.totalRows,
            tables: summary.tables,
            keep,
            errorCode: summary.errorCode,
          },
          upsert: true,
        },
      },
    ]);
  }

  private async deleteBackupDocs(runId: string): Promise<void> {
    const database = this.requireDatabase();
    await database
      .collection(BACKUP_DOCS_COLLECTION)
      .deleteMany({ '_backup.runId': runId });
  }

  private backupEntryChecksum(table: string, docs: Document[]): string {
    const mongoTable = MONGO_TABLES.find((candidate) => candidate.name === table);
    if (!mongoTable) return rawDocsChecksum(docs);
    return checksumRows(mongoTable, docs.map((doc) => primaryDocToRow(mongoTable, doc)));
  }

  private async readBackupSource(
    session?: unknown,
  ): Promise<Array<{ table: string; docs: Document[]; checksum: string }>> {
    const database = this.requireDatabase();
    const options = session === undefined ? undefined : { session };
    const names = [
      ...MONGO_TABLES.map((table) => table.name),
      SEQUENCES_COLLECTION,
      PRIMARY_META_COLLECTION,
    ];
    // Inside a snapshot transaction the reads must stay sequential
    // enough for the session; outside, bounded parallelism is fine.
    const read = async (name: string) => {
      const docs = await database.collection(name).find({}, options).toArray();
      return { table: name, docs, checksum: this.backupEntryChecksum(name, docs) };
    };
    if (session !== undefined) {
      const entries = [];
      for (const name of names) entries.push(await read(name));
      return entries;
    }
    return mapBatched(names, 6, read);
  }

  /**
   * Snapshot-export the live primary into backup collections.
   * Consistency: with a transaction runner (production) all tables
   * are read inside one snapshot-read transaction, so the copy is a
   * single point in time; if that fails (e.g. transaction lifetime
   * on a slow cluster) it falls back to per-table reads and the
   * manifest says so (`per-table-fallback`). Per-table copies can
   * skew across tables under live writes — run under maintenance
   * freeze when an exact cross-table snapshot matters. The backup
   * is verified by reading the copies back (counts + checksums)
   * before the manifest is marked verified, then retention keeps
   * the newest `keep` verified runs. PostgreSQL is never touched.
   */
  async createBackup(
    options: {
      keep?: number;
      consistency?: 'snapshot-if-available' | 'per-table';
      skipRetention?: boolean;
    } = {},
  ): Promise<BackupResult> {
    const database = this.requireDatabase();
    const keep = options.keep ?? this.backupKeepDefault();
    if (!Number.isInteger(keep) || keep < 1 || keep > 30) {
      throw new Error('mongo_primary_backup_keep_invalid');
    }
    if (this.backupRunning) throw new Error('mongo_primary_backup_in_progress');
    this.backupRunning = true;
    const startedAt = this.now();
    const runId =
      `${startedAt.toISOString().replace(/[-:]/g, '').replace(/\..*$/, 'Z')}` +
      `-${randomBytes(3).toString('hex')}`;
    const summary: BackupRunSummary = {
      runId,
      state: 'running',
      startedAt: startedAt.toISOString(),
      finishedAt: null,
      consistency: null,
      verified: false,
      totalRows: 0,
      tables: [],
      errorCode: null,
    };
    try {
      // Cross-process guard: a fresh `running` manifest means another
      // process is backing up; a stale one is abandoned and cleaned.
      for (const existing of await this.readBackupManifests()) {
        if (existing.state !== 'running') continue;
        const ageMs = startedAt.getTime() - Date.parse(existing.startedAt ?? '');
        if (Number.isFinite(ageMs) && ageMs < 30 * 60 * 1000) {
          throw new Error('mongo_primary_backup_in_progress');
        }
        await this.deleteBackupDocs(existing.runId).catch(() => undefined);
        await this.writeBackupManifest(
          { ...existing, state: 'abandoned', verified: false, errorCode: 'stale_running' },
          keep,
        ).catch(() => undefined);
      }

      const existingCollections = new Set(await database.listCollectionNames());
      for (const name of [BACKUP_META_COLLECTION, BACKUP_DOCS_COLLECTION]) {
        if (!existingCollections.has(name)) await database.createCollection(name);
      }
      await database
        .collection(BACKUP_DOCS_COLLECTION)
        .createIndex(
          { '_backup.runId': 1, '_backup.table': 1 },
          { name: 'backup_run_table' },
        )
        .catch(() => undefined);
      await this.writeBackupManifest(summary, keep);

      let entries: Array<{ table: string; docs: Document[]; checksum: string }>;
      const runner = this.options.transactionRunner;
      if (runner && options.consistency !== 'per-table') {
        try {
          entries = await runner(async (session) => this.readBackupSource(session));
          summary.consistency = 'snapshot';
        } catch {
          entries = await this.readBackupSource();
          summary.consistency = 'per-table-fallback';
        }
      } else {
        entries = await this.readBackupSource();
        summary.consistency = 'per-table';
      }

      const backupDocs = database.collection(BACKUP_DOCS_COLLECTION);
      for (const entry of entries) {
        const wrapped = entry.docs.map((doc) => ({
          _id: `${runId}:${entry.table}:${String(doc._id)}`,
          _backup: { runId, table: entry.table },
          doc,
        }));
        for (let offset = 0; offset < wrapped.length; offset += 500) {
          await backupDocs.bulkWrite(
            wrapped
              .slice(offset, offset + 500)
              .map((document) => ({ insertOne: { document } })),
          );
        }
      }

      summary.tables = entries.map((entry) => ({
        table: entry.table,
        rows: entry.docs.length,
        checksum: entry.checksum,
      }));
      summary.totalRows = summary.tables.reduce((sum, table) => sum + table.rows, 0);

      // Read the copies back: a backup that cannot be verified is
      // not a backup, and must not displace older verified runs.
      const verification = await this.verifyBackupDocs(summary);
      if (!verification.verified) {
        const bad = verification.tables.find((table) => !table.checksumMatch);
        throw new Error(`mongo_primary_backup_verify_failed:${bad?.table ?? 'unknown'}`);
      }

      summary.state = 'verified';
      summary.verified = true;
      summary.finishedAt = this.now().toISOString();
      await this.writeBackupManifest(summary, keep);

      const prunedRunIds = options.skipRetention
        ? []
        : await this.pruneBackupRetention(keep);
      return { ...summary, prunedRunIds };
    } catch (error) {
      summary.state = 'failed';
      summary.verified = false;
      summary.finishedAt = this.now().toISOString();
      summary.errorCode = sanitizedErrorCode(error);
      await this.deleteBackupDocs(runId).catch(() => undefined);
      await this.writeBackupManifest(summary, keep).catch(() => undefined);
      throw error;
    } finally {
      this.backupRunning = false;
    }
  }

  /** Keep newest `keep` verified runs; drop partial failed/abandoned copies. */
  private async pruneBackupRetention(keep: number): Promise<string[]> {
    const database = this.requireDatabase();
    const manifests = await this.readBackupManifests();
    const verified = manifests
      .filter((run) => run.state === 'verified' && run.verified)
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
    const pruned: string[] = [];
    for (const run of verified.slice(keep)) {
      await this.deleteBackupDocs(run.runId);
      await database.collection(BACKUP_META_COLLECTION).deleteMany({ _id: run.runId });
      pruned.push(run.runId);
    }
    for (const run of manifests) {
      if (run.state === 'failed' || run.state === 'abandoned') {
        // Partial copies hold the same PII as the primary; never keep
        // them. The manifest summary (counts/codes only) stays.
        await this.deleteBackupDocs(run.runId).catch(() => undefined);
      }
    }
    return pruned;
  }

  async backupStatus(): Promise<BackupStatus> {
    if (!this.database) {
      return {
        enabled: false,
        database: this.options.database,
        keepDefault: this.backupKeepDefault(),
        latestVerified: null,
        runs: [],
      };
    }
    const runs = await this.readBackupManifests().catch(() => [] as BackupRunSummary[]);
    const latestVerified =
      runs
        .filter((run) => run.state === 'verified' && run.verified)
        .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0] ?? null;
    return {
      enabled: true,
      database: this.options.database,
      keepDefault: this.backupKeepDefault(),
      latestVerified,
      runs,
    };
  }

  private async verifyBackupDocs(summary: BackupRunSummary): Promise<BackupVerifyResult> {
    const database = this.requireDatabase();
    const tables = await mapBatched(summary.tables, 6, async (expected) => {
      const wrapped = await database
        .collection(BACKUP_DOCS_COLLECTION)
        .find({ '_backup.runId': summary.runId, '_backup.table': expected.table })
        .toArray();
      const docs = wrapped.map((entry) => entry.doc as Document);
      return {
        table: expected.table,
        rows: docs.length,
        expectedRows: expected.rows,
        checksumMatch:
          docs.length === expected.rows &&
          this.backupEntryChecksum(expected.table, docs) === expected.checksum,
      };
    });
    return {
      runId: summary.runId,
      state: summary.state,
      verified:
        summary.state === 'verified' || summary.state === 'running'
          ? tables.every((table) => table.checksumMatch)
          : false,
      checkedAt: this.now().toISOString(),
      tables,
    };
  }

  async verifyBackup(runId: string): Promise<BackupVerifyResult> {
    this.requireDatabase();
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) {
      throw new Error('mongo_primary_backup_run_id_invalid');
    }
    const manifest = (await this.readBackupManifests()).find((run) => run.runId === runId);
    if (!manifest) throw new Error('mongo_primary_backup_not_found');
    const result = await this.verifyBackupDocs(manifest);
    return { ...result, verified: manifest.verified && result.verified };
  }

  /**
   * Restore a verified backup over the primary collections.
   * Destructive and not atomic across tables: maintenance freeze is
   * mandatory, confirm must name the run, the backup is re-verified
   * first, and a fresh safety backup of the current primary is
   * taken before anything is replaced (retention skipped so it can
   * never prune the run being restored). Embeddings are not part of
   * the backup — re-run semantic sync after a restore. Restart /
   * redeploy the server afterwards to clear in-process caches.
   */
  async restoreBackup(options: {
    runId: string;
    confirm?: string;
    maintenanceConfirmed?: boolean;
    createSafetyBackup?: boolean;
  }): Promise<BackupRestoreResult> {
    const database = this.requireDatabase();
    if (options.maintenanceConfirmed !== true) {
      throw new Error('mongo_primary_maintenance_freeze_required:restore_backup');
    }
    if (options.confirm !== restoreBackupConfirm(options.runId)) {
      throw new Error('mongo_primary_restore_confirm_mismatch');
    }
    const verification = await this.verifyBackup(options.runId);
    if (!verification.verified) {
      throw new Error('mongo_primary_backup_verify_failed:restore_refused');
    }
    const manifest = (await this.readBackupManifests()).find(
      (run) => run.runId === options.runId,
    ) as BackupRunSummary;

    let safetyBackupRunId: string | null = null;
    if (options.createSafetyBackup !== false) {
      const safety = await this.createBackup({ skipRetention: true });
      safetyBackupRunId = safety.runId;
    }

    // Tables first, sequences/meta last so an interrupted restore
    // does not leave fresh meta over half-restored tables.
    const ordered = [...manifest.tables].sort((a, b) => {
      const rank = (table: string) =>
        table === PRIMARY_META_COLLECTION ? 2 : table === SEQUENCES_COLLECTION ? 1 : 0;
      return rank(a.table) - rank(b.table);
    });
    for (const expected of ordered) {
      const wrapped = await database
        .collection(BACKUP_DOCS_COLLECTION)
        .find({ '_backup.runId': options.runId, '_backup.table': expected.table })
        .toArray();
      const docs = wrapped.map((entry) => entry.doc as Document);
      const collection = database.collection(expected.table);
      await collection.deleteMany({});
      for (let offset = 0; offset < docs.length; offset += 500) {
        await collection.bulkWrite(
          docs.slice(offset, offset + 500).map((document) => ({ insertOne: { document } })),
        );
      }
    }
    await ensurePrimarySchema(database);

    for (const expected of manifest.tables) {
      // _sequences is repaired ($max) by ensurePrimarySchema and may
      // gain counters that did not exist at backup time; identity
      // safety is covered by that repair, not by exact equality.
      if (expected.table === SEQUENCES_COLLECTION) continue;
      const docs = await database.collection(expected.table).find({}).toArray();
      if (
        docs.length !== expected.rows ||
        this.backupEntryChecksum(expected.table, docs) !== expected.checksum
      ) {
        throw new Error(`mongo_primary_restore_verify_failed:${expected.table}`);
      }
    }
    return {
      runId: options.runId,
      restoredTables: manifest.tables.length,
      totalRows: manifest.totalRows,
      verified: true,
      safetyBackupRunId,
    };
  }

  // -----------------------------------------------------------------
  // Event-table retention
  // -----------------------------------------------------------------

  /**
   * Prune append-only event tables. Dry-run by default; deleting
   * requires dryRun:false + the retention confirm string.
   *
   * Default policy covers security_scans only (the growth driver:
   * ~150 rows per boot sweep): rows older than 180 days beyond the
   * newest 20 per app are eligible, and the latest scan per app is
   * always preserved (last-checked / green-check context). Note the
   * user-visible "checked N times" count will drop to the retained
   * history — that is the honest retained count, not lifetime.
   *
   * app_views/app_clicks/scam_checks/discovery_events are opt-in
   * (pass a policy, or false to disable a default): their lifetime
   * totals feed view/click/check counters, so pruning them lowers
   * those totals. Rows with missing/unparseable timestamps are
   * never deleted.
   */
  async pruneEventRetention(
    options: {
      dryRun?: boolean;
      confirm?: string;
      policies?: Partial<Record<RetentionTable, RetentionPolicy | false>>;
    } = {},
  ): Promise<RetentionResult> {
    const database = this.requireDatabase();
    const dryRun = options.dryRun !== false;
    if (!dryRun && options.confirm !== RETENTION_CONFIRM) {
      throw new Error('mongo_primary_retention_confirm_mismatch');
    }
    const specs: Record<
      RetentionTable,
      { timeField: string; groupField: string | null; defaultPolicy: RetentionPolicy | null }
    > = {
      security_scans: {
        timeField: 'scanned_at',
        groupField: 'app_id',
        defaultPolicy: { maxAgeDays: 180, keepLatestPerGroup: 20 },
      },
      app_views: { timeField: 'created_at', groupField: 'app_id', defaultPolicy: null },
      app_clicks: { timeField: 'created_at', groupField: 'app_id', defaultPolicy: null },
      scam_checks: { timeField: 'created_at', groupField: 'slug', defaultPolicy: null },
      discovery_events: { timeField: 'created_at', groupField: 'event_type', defaultPolicy: null },
    };
    const now = this.now();
    const tables: RetentionTableResult[] = [];
    for (const [table, spec] of Object.entries(specs) as Array<
      [RetentionTable, (typeof specs)[RetentionTable]]
    >) {
      const override = options.policies?.[table];
      const policy = override === false ? null : (override ?? spec.defaultPolicy);
      if (!policy) continue;
      const maxAgeDays = policy.maxAgeDays;
      const maxRows = policy.maxRows;
      if (maxAgeDays === undefined && maxRows === undefined) continue;
      if (
        (maxAgeDays !== undefined &&
          (!Number.isFinite(maxAgeDays) || maxAgeDays < 1 || maxAgeDays > 3650)) ||
        (maxRows !== undefined && (!Number.isInteger(maxRows) || maxRows < 0))
      ) {
        throw new Error(`mongo_primary_retention_policy_invalid:${table}`);
      }
      let keepLatest = policy.keepLatestPerGroup ?? (table === 'security_scans' ? 20 : 0);
      if (!Number.isInteger(keepLatest) || keepLatest < 0 || keepLatest > 1000) {
        throw new Error(`mongo_primary_retention_policy_invalid:${table}`);
      }
      if (table === 'security_scans') keepLatest = Math.max(1, keepLatest);
      const cutoff =
        maxAgeDays === undefined
          ? null
          : new Date(now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();

      const projection: Record<string, 0 | 1> = { _id: 1, id: 1, [spec.timeField]: 1 };
      if (spec.groupField) projection[spec.groupField] = 1;
      const docs = await database.collection(table).find({}, { projection }).toArray();
      const rows = docs
        .map((doc) => ({
          docId: doc._id,
          id: unwrapNumber(doc.id) ?? 0,
          time: typeof doc[spec.timeField] === 'string' ? (doc[spec.timeField] as string) : null,
          group: spec.groupField ? String(bsonToJs(doc[spec.groupField]) ?? '') : '',
        }))
        // Newest first; missing/unparseable timestamps sort last so
        // they never occupy a keep-latest slot.
        .sort((a, b) => {
          const aValid = a.time !== null && !Number.isNaN(Date.parse(a.time));
          const bValid = b.time !== null && !Number.isNaN(Date.parse(b.time));
          if (aValid !== bValid) return aValid ? -1 : 1;
          if (a.time === b.time) return b.id - a.id;
          return (b.time ?? '').localeCompare(a.time ?? '');
        });

      const preserved = new Set<unknown>();
      if (keepLatest > 0) {
        const perGroup = new Map<string, number>();
        for (const row of rows) {
          const seen = perGroup.get(row.group) ?? 0;
          if (seen < keepLatest) {
            preserved.add(row.docId);
            perGroup.set(row.group, seen + 1);
          }
        }
      }
      const eligible = rows.filter((row, index) => {
        if (preserved.has(row.docId)) return false;
        if (!row.time || Number.isNaN(Date.parse(row.time))) return false;
        if (cutoff !== null && row.time < cutoff) return true;
        return maxRows !== undefined && index >= maxRows;
      });

      let deleted = 0;
      if (!dryRun && eligible.length > 0) {
        const collection = database.collection(table);
        for (let offset = 0; offset < eligible.length; offset += 500) {
          const ids = eligible.slice(offset, offset + 500).map((row) => row.docId);
          const result = await collection.deleteMany({ _id: { $in: ids } });
          deleted += result.deletedCount;
        }
      }
      tables.push({
        table,
        dryRun,
        scanned: rows.length,
        eligible: eligible.length,
        deleted,
        preservedLatest: preserved.size,
        cutoff,
        keepLatestPerGroup: keepLatest,
        maxRows: maxRows ?? null,
      });
    }
    return {
      dryRun,
      checkedAt: now.toISOString(),
      tables,
      totalEligible: tables.reduce((sum, table) => sum + table.eligible, 0),
      totalDeleted: tables.reduce((sum, table) => sum + table.deleted, 0),
    };
  }

  // -----------------------------------------------------------------
  // Diagnostics (counts/names only, admin surface)
  // -----------------------------------------------------------------

  async diagnostics(): Promise<MongoDiagnostics> {
    const checkedAt = this.now().toISOString();
    if (!this.database) {
      return {
        enabled: false,
        database: this.options.database,
        checkedAt,
        primary: null,
        collections: [],
        indexes: [],
        sequences: [],
        embeddings: null,
        replica: null,
        backup: null,
      };
    }
    const database = this.database;
    const primary = await this.status();
    const names = (await database.listCollectionNames()).sort();
    const kindOf = (name: string): string => {
      if (MONGO_TABLES.some((table) => table.name === name)) return 'primary';
      if (name === PRIMARY_META_COLLECTION || name === SEQUENCES_COLLECTION) return 'primary-meta';
      if (name.startsWith(this.prefix)) return 'replica';
      if (name === BACKUP_META_COLLECTION || name === BACKUP_DOCS_COLLECTION) return 'backup';
      if (name === (this.options.embeddingsCollection ?? 'app_embeddings')) return 'embeddings';
      if (name === SELFTEST_COLLECTION) return 'selftest';
      return 'other';
    };
    const collections = await mapBatched(names, 8, async (name) => ({
      name,
      kind: kindOf(name),
      documents: await database.collection(name).countDocuments({}).catch(() => -1),
    }));

    const indexes = await mapBatched(MONGO_TABLES, 8, async (table) => {
      const expected =
        (primaryKeyColumns(table).length > 0 ? 1 : 0) +
        table.columns.filter((column) => column.unique).length +
        MONGO_INDEXES.filter((index) => index.table === table.name).length +
        1; // _id_
      const collection = database.collection(table.name);
      const actual = collection.listIndexes
        ? await collection.listIndexes().catch(() => null)
        : null;
      return {
        table: table.name,
        expected,
        actual: actual ? actual.length : null,
        names: actual ? actual.map((index) => index.name).sort() : null,
      };
    });

    const sequenceDocs = await database
      .collection(SEQUENCES_COLLECTION)
      .find({})
      .toArray()
      .catch(() => [] as Document[]);
    const sequenceValues = new Map(
      sequenceDocs.map((doc) => [String(doc._id), unwrapNumber(doc.value)]),
    );
    const identityTables = MONGO_TABLES.filter((table) => identityColumn(table));
    const sequences = await mapBatched(identityTables, 8, async (table) => {
      const identity = identityColumn(table) as { name: string };
      const top = await database
        .collection(table.name)
        .aggregate([{ $group: { _id: null, max: { $max: `$${identity.name}` } } }])
        .toArray()
        .catch(() => [] as Document[]);
      const maxId = top.length > 0 ? unwrapNumber(top[0].max) : null;
      const value = sequenceValues.get(table.name) ?? null;
      return {
        table: table.name,
        value,
        maxId,
        lagging: value !== null && maxId !== null && value < maxId,
      };
    });

    const embeddingsCollection = this.options.embeddingsCollection ?? 'app_embeddings';
    const embeddingsDocs = collections.find((entry) => entry.name === embeddingsCollection);
    const embeddingsCollectionLike = database.collection(embeddingsCollection);
    const embeddings = {
      collection: embeddingsCollection,
      documents: embeddingsDocs ? embeddingsDocs.documents : 0,
      searchIndexes: embeddingsCollectionLike.listSearchIndexes
        ? await embeddingsCollectionLike.listSearchIndexes().catch(() => null)
        : null,
    };

    const replicaManifest = (
      await database
        .collection(`${this.prefix}_meta`)
        .find({ _id: 'latest' })
        .toArray()
        .catch(() => [] as Document[])
    )[0];
    const replica = replicaManifest
      ? {
          runId:
            typeof replicaManifest.runId === 'string' ? replicaManifest.runId : null,
          verified: replicaManifest.verified === true,
          snapshotAt: isoValue(replicaManifest.snapshotAt),
          totalRows: unwrapNumber(replicaManifest.totalRows),
        }
      : null;

    const backupRuns = await this.readBackupManifests().catch(() => [] as BackupRunSummary[]);
    const latestVerified = backupRuns
      .filter((run) => run.state === 'verified' && run.verified)
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
    const backup = {
      runs: backupRuns.length,
      verifiedRuns: backupRuns.filter((run) => run.state === 'verified' && run.verified).length,
      latestVerifiedRunId: latestVerified?.runId ?? null,
      latestVerifiedAt: latestVerified?.finishedAt ?? null,
      documents:
        collections.find((entry) => entry.name === BACKUP_DOCS_COLLECTION)?.documents ?? 0,
    };

    return {
      enabled: true,
      database: this.options.database,
      checkedAt,
      primary,
      collections,
      indexes,
      sequences,
      embeddings,
      replica,
      backup,
    };
  }

  // -----------------------------------------------------------------
  // Real-cluster transaction self-test
  // -----------------------------------------------------------------

  /**
   * Prove multi-document transactions on the actual cluster without
   * touching product data: upsert a dedicated `_tx_selftest`
   * document inside a transaction and abort (must roll back), then
   * upsert again and commit (must be visible), then delete it.
   * Upserts keep the callback idempotent under driver transaction
   * retries; the fixed document id makes leftovers from a crashed
   * run self-cleaning on the next run. No payment/user data involved.
   */
  async transactionSelfTest(): Promise<TransactionSelfTestResult> {
    const database = this.requireDatabase();
    const runner = this.options.transactionRunner;
    if (!runner) throw new Error('mongo_primary_transactions_unavailable');
    const started = Date.now();
    const collection = database.collection(SELFTEST_COLLECTION);
    const existing = new Set(await database.listCollectionNames());
    if (!existing.has(SELFTEST_COLLECTION)) {
      await database.createCollection(SELFTEST_COLLECTION);
    }
    const token = randomBytes(6).toString('hex');
    const probe = async (phase: string, session: unknown): Promise<boolean> => {
      await collection.updateMany(
        { _id: 'transaction-self-test' },
        { $set: { phase, token, at: this.now() } },
        { session, upsert: true },
      );
      const docs = await collection
        .find({ _id: 'transaction-self-test' }, { session })
        .toArray();
      return docs.length === 1 && docs[0].token === token && docs[0].phase === phase;
    };
    const visible = async (): Promise<boolean> => {
      const docs = await collection.find({ _id: 'transaction-self-test' }).toArray();
      return docs.length === 1 && docs[0].token === token;
    };

    await collection.deleteMany({ _id: 'transaction-self-test' });

    const abortSentinel = new Error('mongo_primary_selftest_abort');
    let rollbackVerified = false;
    try {
      await runner(async (session) => {
        const inside = await probe('rollback-probe', session);
        if (!inside) throw new Error('mongo_primary_selftest_not_visible_in_transaction');
        throw abortSentinel;
      });
    } catch (error) {
      if (error !== abortSentinel) throw error;
      rollbackVerified = !(await visible());
    }

    let commitVerified = false;
    await runner(async (session) => {
      const inside = await probe('commit-probe', session);
      if (!inside) throw new Error('mongo_primary_selftest_not_visible_in_transaction');
    });
    commitVerified = await visible();

    await collection.deleteMany({ _id: 'transaction-self-test' });
    const cleanedUp = !(await visible());
    return {
      ok: rollbackVerified && commitVerified && cleanedUp,
      checkedAt: this.now().toISOString(),
      durationMs: Date.now() - started,
      rollbackVerified,
      commitVerified,
      cleanedUp,
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.options.closeFn?.();
  }
}

export function createMongoPrimary(config: Config, sqlDb: Db | null): MongoPrimaryService {
  if (!config.mongodbUri) {
    return new MongoPrimaryService(null, sqlDb, { database: config.mongodbDatabase });
  }
  // Shared refcounted client: in DB_MODE=mongo this is the same
  // MongoClient/pool the store adapter uses, not a duplicate.
  const connected = connectMongoDatabase(config.mongodbUri, config.mongodbDatabase);
  // Parity/reverse-sync need the SQL side even when Mongo is primary:
  // build a lazy PG pool from DATABASE_URL when the store DB is Mongo.
  let effectiveSqlDb = sqlDb;
  let ownedSqlDb: Db | null = null;
  if ((!effectiveSqlDb || effectiveSqlDb.mode === 'mongo') && config.databaseUrl) {
    ownedSqlDb = createPgDb(config.databaseUrl);
    effectiveSqlDb = ownedSqlDb;
  }
  return new MongoPrimaryService(connected.database, effectiveSqlDb, {
    database: config.mongodbDatabase,
    replicaPrefix: config.mongodbReplicaPrefix,
    transactionRunner: createMongoTransactionRunner(connected.client),
    embeddingsCollection: config.mongodbCollection,
    closeFn: async () => {
      await connected.close();
      // Only the PG pool this factory created; a caller-supplied
      // sqlDb stays the caller's to close.
      await ownedSqlDb?.close().catch(() => undefined);
    },
  });
}
