import { createHash, randomUUID } from 'node:crypto';
import {
  Binary,
  Decimal128,
  Double,
  Int32,
  Long,
  MongoClient,
  type Collection,
  type Document,
} from 'mongodb';
import type { Config } from './config.js';
import type { Db, SqlRow } from './db.js';
import { sanitizeSemanticError, type SemanticDiagnostic } from './semantic-search.js';

/**
 * Verified MongoDB replica of the primary SQLite/PostgreSQL database.
 *
 * Phase 1 only: the SQL database remains authoritative for every read
 * and write. This job copies every row of every user table into
 * `replica_<table>` collections in the configured MongoDB database,
 * prunes stale replica documents, then reads the replica back and
 * verifies per-table counts and SHA-256 checksums before reporting
 * success. It is a rollback/backup copy and the evidence base for a
 * possible later primary migration; nothing in the app reads it yet.
 *
 * Documents keep the row under `data` with BSON types chosen from the
 * source column type (Int32/Long/Double/Decimal128/Binary/Date), the
 * source column types and primary key under `_replica`, and a stable
 * `_id` derived from the primary key. Responses/logs only ever carry
 * table names, counts, checksums and sanitized diagnostics — never
 * row data or connection strings.
 */

export type ReplicationDiagnostic = SemanticDiagnostic;
export const sanitizeReplicationError = sanitizeSemanticError;

export interface SourceColumn {
  name: string;
  /** Source-declared type, lowercased ('' when undeclared). */
  type: string;
  nullable: boolean;
  /** 1-based position inside the primary key; 0 when not in the PK. */
  primaryKeyPosition: number;
}

export interface SourceTable {
  name: string;
  columns: SourceColumn[];
  primaryKey: string[];
}

export interface ReplicationTableResult {
  table: string;
  collection: string;
  columns: number;
  primaryKey: string[];
  sourceRows: number;
  replicaRows: number;
  upserted: number;
  deletedStale: number;
  /** SHA-256 over schema fingerprint + sorted row checksums. */
  sourceChecksum: string;
  replicaChecksum: string;
  verified: boolean;
}

export interface ReplicationResult {
  runId: string;
  sourceMode: 'sqlite' | 'pg';
  database: string;
  collectionPrefix: string;
  snapshotAt: string;
  tables: ReplicationTableResult[];
  totalTables: number;
  totalSourceRows: number;
  totalReplicaRows: number;
  totalDeletedStale: number;
  verified: boolean;
}

export interface ReplicationProgress {
  phase: 'reading' | 'writing' | 'verifying' | 'done';
  tablesTotal: number;
  tablesCompleted: number;
  currentTable: string | null;
  rowsRead: number;
  rowsWritten: number;
}

export interface MongoReplication {
  readonly enabled: boolean;
  run(onProgress?: (progress: ReplicationProgress) => void): Promise<ReplicationResult>;
  close(): Promise<void>;
}

/** Read side: one consistent snapshot of the primary database. */
export interface ReplicationSource {
  readonly mode: 'sqlite' | 'pg';
  snapshot<T>(fn: (reader: ReplicationReader) => Promise<T>): Promise<T>;
}

export interface ReplicationReader {
  listTables(): Promise<SourceTable[]>;
  readBatch(table: SourceTable, offset: number, limit: number): Promise<SqlRow[]>;
}

export interface ReplicaDocument extends Document {
  _id: string;
  data: Record<string, unknown>;
  _replica: {
    version: 1;
    table: string;
    primaryKey: Record<string, unknown>;
    columnTypes: Record<string, string>;
    rowChecksum: string;
    sourceMode: 'sqlite' | 'pg';
    runId: string;
    replicatedAt: Date;
  };
}

/** Write side: the MongoDB replica collections. */
export interface ReplicationTarget {
  ensureCollection(name: string): Promise<void>;
  upsertBatch(name: string, docs: ReplicaDocument[]): Promise<void>;
  /** Delete managed docs for `table` whose _id is not in keepIds. */
  deleteStale(name: string, table: string, keepIds: ReadonlySet<string>): Promise<number>;
  readReplica(name: string, table: string): Promise<ReplicaDocument[]>;
  writeManifest(name: string, manifest: Document): Promise<void>;
  close(): Promise<void>;
}

const SAFE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function quoteIdentifier(name: string): string {
  if (!SAFE_IDENTIFIER.test(name)) {
    throw new Error(`replication_unsafe_identifier:${name.slice(0, 80)}`);
  }
  return `"${name}"`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

// ---------------------------------------------------------------------
// Canonical encoding + checksums (type-tagged, order-stable)
// ---------------------------------------------------------------------

function doubleHex(value: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleBE(value);
  return buffer.toString('hex');
}

const INTEGER_TYPES = new Set([
  'integer', 'int', 'int4', 'smallint', 'int2', 'serial', 'serial4',
  'tinyint', 'mediumint',
]);
const BIGINT_TYPES = new Set(['bigint', 'int8', 'bigserial', 'serial8']);
const FLOAT_TYPES = new Set(['real', 'float', 'float4', 'double precision', 'float8', 'double']);
const DECIMAL_TYPES = new Set(['numeric', 'decimal', 'money']);

/**
 * Type-tagged canonical form. Integers unify across JS number /
 * Int32 / Long / bigint (so a source INTEGER and its replica Int32
 * checksum identically), while floats, decimals, strings, dates and
 * binary stay distinct.
 *
 * `sourceType` matters across the MongoDB read-back boundary: the
 * driver promotes BSON Int32/Double/small Long to plain JS numbers by
 * default, so an integer-valued DOUBLE PRECISION column (apps.rating
 * defaults to 0) is a Double before the write and the number 0 after
 * it. Without the declared type those canonicalize as float vs int
 * and verification fails on identical data (production, 15 Dec 2026).
 * The declared type pins the numeric family on both sides.
 */
export function canonicalValue(value: unknown, sourceType = ''): string {
  if (value === null || value === undefined) return 'null';
  const type = sourceType.toLowerCase();
  if (FLOAT_TYPES.has(type) && (value instanceof Double || typeof value === 'number')) {
    return `float:${doubleHex(value instanceof Double ? value.valueOf() : value)}`;
  }
  if (
    DECIMAL_TYPES.has(type) &&
    (value instanceof Decimal128 || typeof value === 'string' || typeof value === 'number')
  ) {
    try {
      return `decimal:${Decimal128.fromString(String(value)).toString()}`;
    } catch {
      // Fall through to the generic form; a malformed decimal still
      // checksums deterministically and will mismatch honestly.
    }
  }
  if (
    (INTEGER_TYPES.has(type) || BIGINT_TYPES.has(type)) &&
    (value instanceof Int32 ||
      value instanceof Long ||
      typeof value === 'bigint' ||
      (typeof value === 'number' && Number.isInteger(value)) ||
      (typeof value === 'string' && /^-?\d+$/.test(value)))
  ) {
    return `int:${BigInt(value.toString()).toString()}`;
  }
  if (typeof value === 'boolean') return `bool:${value}`;
  if (typeof value === 'bigint') return `int:${value.toString()}`;
  if (value instanceof Int32) return `int:${value.valueOf()}`;
  if (value instanceof Long) return `int:${value.toString()}`;
  if (value instanceof Double) return `float:${doubleHex(value.valueOf())}`;
  if (value instanceof Decimal128) return `decimal:${value.toString()}`;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? `int:${value}` : `float:${doubleHex(value)}`;
  }
  if (typeof value === 'string') return `str:${JSON.stringify(value)}`;
  if (value instanceof Date) return `date:${value.toISOString()}`;
  if (value instanceof Binary) {
    // Buffer.from(binary) is empty: Binary is not a byte view of its
    // payload. Its `buffer` is.
    return `bin:${Buffer.from(value.buffer).subarray(0, value.length()).toString('base64')}`;
  }
  if (value instanceof Uint8Array) {
    return `bin:${Buffer.from(value).toString('base64')}`;
  }
  if (Array.isArray(value)) {
    return `arr:[${value.map((item) => canonicalValue(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `obj:{${entries.map(([k, v]) => `${JSON.stringify(k)}=${canonicalValue(v)}`).join(',')}}`;
  }
  return `str:${JSON.stringify(String(value))}`;
}

export function schemaFingerprint(table: SourceTable): string {
  return sha256(
    table.columns
      .map((c) => `${c.name}:${c.type}:${c.nullable ? 'null' : 'notnull'}:pk${c.primaryKeyPosition}`)
      .join('|'),
  );
}

export function rowChecksum(
  table: SourceTable,
  data: Record<string, unknown>,
): string {
  const parts = table.columns.map(
    (column) =>
      `${column.name}:${column.type}=${canonicalValue(data[column.name] ?? null, column.type)}`,
  );
  return sha256(`${table.name}\n${parts.join('\n')}`);
}

export function tableChecksum(fingerprint: string, rowChecksumsById: Map<string, string>): string {
  const ids = [...rowChecksumsById.keys()].sort();
  return sha256(`${fingerprint}\n${ids.map((id) => `${id}:${rowChecksumsById.get(id)}`).join('\n')}`);
}

// ---------------------------------------------------------------------
// Value encoding: source value + declared type -> BSON value
// ---------------------------------------------------------------------

export function encodeValue(value: unknown, sourceType: string): unknown {
  if (value === null || value === undefined) return null;
  const type = sourceType.toLowerCase();
  if (typeof value === 'bigint') return Long.fromString(value.toString());
  if (typeof value === 'number') {
    if (FLOAT_TYPES.has(type)) return new Double(value);
    if (BIGINT_TYPES.has(type)) return Long.fromNumber(value);
    if (INTEGER_TYPES.has(type) && Number.isInteger(value)) {
      return value >= -2_147_483_648 && value <= 2_147_483_647
        ? new Int32(value)
        : Long.fromNumber(value);
    }
    if (!Number.isInteger(value)) return new Double(value);
    return value >= -2_147_483_648 && value <= 2_147_483_647
      ? new Int32(value)
      : Long.fromNumber(value);
  }
  if (typeof value === 'string') {
    // node-pg returns BIGINT and NUMERIC as strings to avoid loss.
    if (BIGINT_TYPES.has(type) && /^-?\d+$/.test(value)) return Long.fromString(value);
    if (DECIMAL_TYPES.has(type)) {
      try {
        return Decimal128.fromString(value);
      } catch {
        return value;
      }
    }
    return value;
  }
  if (typeof value === 'boolean' || value instanceof Date) return value;
  if (value instanceof Uint8Array) return new Binary(Buffer.from(value));
  if (Array.isArray(value)) return value.map((item) => encodeValue(item, ''));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, encodeValue(v, '')]),
    );
  }
  return String(value);
}

// ---------------------------------------------------------------------
// SQL source (SQLite + PostgreSQL via the shared Db layer)
// ---------------------------------------------------------------------

class SqlReplicationReader implements ReplicationReader {
  constructor(private readonly db: Db) {}

  async listTables(): Promise<SourceTable[]> {
    return this.db.mode === 'pg' ? this.listPgTables() : this.listSqliteTables();
  }

  private async listSqliteTables(): Promise<SourceTable[]> {
    const rows = await this.db.query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    const tables: SourceTable[] = [];
    for (const row of rows) {
      const name = String(row.name);
      const info = await this.db.query(`PRAGMA table_info(${quoteIdentifier(name)})`);
      const columns: SourceColumn[] = info.map((col) => ({
        name: String(col.name),
        type: String(col.type ?? '').toLowerCase(),
        nullable: Number(col.notnull ?? 0) === 0,
        primaryKeyPosition: Number(col.pk ?? 0),
      }));
      tables.push({ name, columns, primaryKey: primaryKeyOf(columns) });
    }
    return tables;
  }

  private async listPgTables(): Promise<SourceTable[]> {
    const tableRows = await this.db.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    );
    const tables: SourceTable[] = [];
    for (const row of tableRows) {
      const name = String(row.name);
      const columnRows = await this.db.query(
        'SELECT column_name AS name, data_type AS type, is_nullable AS nullable FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position',
        ['public', name],
      );
      const pkRows = await this.db.query(
        `SELECT a.attname AS name, k.ord AS position
           FROM pg_index i
           JOIN pg_class t ON t.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
           JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
           JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
          WHERE i.indisprimary AND n.nspname = ? AND t.relname = ?
          ORDER BY k.ord`,
        ['public', name],
      );
      const pkPosition = new Map(pkRows.map((pk) => [String(pk.name), Number(pk.position)]));
      const columns: SourceColumn[] = columnRows.map((col) => ({
        name: String(col.name),
        type: String(col.type ?? '').toLowerCase(),
        nullable: String(col.nullable).toUpperCase() === 'YES',
        primaryKeyPosition: pkPosition.get(String(col.name)) ?? 0,
      }));
      tables.push({ name, columns, primaryKey: primaryKeyOf(columns) });
    }
    return tables;
  }

  async readBatch(table: SourceTable, offset: number, limit: number): Promise<SqlRow[]> {
    const columns = table.columns.map((c) => quoteIdentifier(c.name)).join(', ');
    const orderBy = (table.primaryKey.length > 0 ? table.primaryKey : table.columns.map((c) => c.name))
      .map(quoteIdentifier)
      .join(', ');
    return this.db.query(
      `SELECT ${columns} FROM ${quoteIdentifier(table.name)} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [limit, offset],
    );
  }
}

function primaryKeyOf(columns: SourceColumn[]): string[] {
  return columns
    .filter((c) => c.primaryKeyPosition > 0)
    .sort((a, b) => a.primaryKeyPosition - b.primaryKeyPosition)
    .map((c) => c.name);
}

export class SqlReplicationSource implements ReplicationSource {
  readonly mode: 'sqlite' | 'pg';

  constructor(private readonly db: Db) {
    if (db.mode === 'mongo') {
      // SQL -> Mongo replication only makes sense while SQL is the
      // primary. In DB_MODE=mongo use reverse-sync (mongo-primary.ts)
      // to copy Mongo primary data back to PostgreSQL for rollback.
      throw new Error('mongo_replication_requires_sql_primary');
    }
    this.mode = db.mode;
  }

  async snapshot<T>(fn: (reader: ReplicationReader) => Promise<T>): Promise<T> {
    // One transaction = one consistent snapshot. PostgreSQL gets a
    // repeatable-read read-only snapshot on a dedicated client, so
    // live writes continue and are simply not in this copy. SQLite
    // reads are collected inside the transaction and Mongo writes
    // happen after it closes, so no replica write can join (or be
    // rolled back with) the read transaction.
    return this.db.transaction(async (tx) => {
      if (tx.mode === 'pg') {
        await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      }
      return fn(new SqlReplicationReader(tx));
    });
  }
}

// ---------------------------------------------------------------------
// MongoDB target
// ---------------------------------------------------------------------

export class MongoReplicationTarget implements ReplicationTarget {
  private client: MongoClient | null = null;
  private connectPromise: Promise<MongoClient> | null = null;

  constructor(
    private readonly uri: string,
    private readonly database: string,
  ) {}

  private async collection(name: string): Promise<Collection<ReplicaDocument>> {
    if (!this.connectPromise) {
      this.connectPromise = (async () => {
        this.client = new MongoClient(this.uri, {
          serverSelectionTimeoutMS: 10_000,
          connectTimeoutMS: 10_000,
          maxPoolSize: 5,
          // Keep BSON wrappers (Int32/Long/Double/Decimal128) on
          // read-back so verification sees the stored types, not the
          // driver's promoted JS numbers. Canonical checksums are
          // type-aware either way; this is the second guard.
          promoteValues: false,
        });
        await this.client.connect();
        return this.client;
      })().catch((error: unknown) => {
        this.connectPromise = null;
        throw error;
      });
    }
    const client = await this.connectPromise;
    return client.db(this.database).collection<ReplicaDocument>(name);
  }

  async ensureCollection(name: string): Promise<void> {
    const collection = await this.collection(name);
    // Creating via an index-free touch: listCollections check keeps
    // empty tables represented without writing a placeholder doc.
    const db = collection.db;
    const existing = await db.listCollections({ name }, { nameOnly: true }).toArray();
    if (existing.length === 0) await db.createCollection(name);
  }

  async upsertBatch(name: string, docs: ReplicaDocument[]): Promise<void> {
    if (docs.length === 0) return;
    const collection = await this.collection(name);
    await collection.bulkWrite(
      docs.map((doc) => ({
        replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
      })),
      { ordered: false },
    );
  }

  async deleteStale(name: string, table: string, keepIds: ReadonlySet<string>): Promise<number> {
    const collection = await this.collection(name);
    // Diff locally and delete in batches: a $nin over every live id
    // would blow the 16 MB query limit on large analytics tables.
    const existing = await collection
      .find({ '_replica.version': 1, '_replica.table': table }, { projection: { _id: 1 } })
      .toArray();
    const stale = existing.map((doc) => doc._id).filter((id) => !keepIds.has(id));
    let deleted = 0;
    for (let offset = 0; offset < stale.length; offset += 1000) {
      const result = await collection.deleteMany({
        _id: { $in: stale.slice(offset, offset + 1000) },
      });
      deleted += result.deletedCount;
    }
    return deleted;
  }

  async readReplica(name: string, table: string): Promise<ReplicaDocument[]> {
    const collection = await this.collection(name);
    const docs = await collection
      .find({ '_replica.version': 1, '_replica.table': table })
      .toArray();
    return docs as unknown as ReplicaDocument[];
  }

  async writeManifest(name: string, manifest: Document): Promise<void> {
    const collection = await this.collection(name);
    await collection.replaceOne(
      { _id: String(manifest._id) },
      manifest as ReplicaDocument,
      { upsert: true },
    );
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connectPromise = null;
    await client?.close();
  }
}

// ---------------------------------------------------------------------
// Replication service
// ---------------------------------------------------------------------

export interface MongoReplicationOptions {
  database: string;
  collectionPrefix?: string;
  batchSize?: number;
  now?: () => Date;
  runId?: () => string;
}

interface PreparedTable {
  table: SourceTable;
  collection: string;
  docs: ReplicaDocument[];
  sourceChecksum: string;
}

export class MongoReplicationService implements MongoReplication {
  readonly enabled: boolean;
  private readonly prefix: string;
  private readonly batchSize: number;
  private readonly now: () => Date;
  private readonly newRunId: () => string;

  constructor(
    private readonly source: ReplicationSource | null,
    private readonly target: ReplicationTarget | null,
    private readonly options: MongoReplicationOptions,
  ) {
    this.enabled = Boolean(source && target);
    this.prefix = options.collectionPrefix ?? 'replica_';
    this.batchSize = Math.min(2000, Math.max(1, options.batchSize ?? 500));
    this.now = options.now ?? (() => new Date());
    this.newRunId = options.runId ?? (() => randomUUID());
  }

  async run(onProgress?: (progress: ReplicationProgress) => void): Promise<ReplicationResult> {
    if (!this.source || !this.target) throw new Error('mongo_replication_disabled');
    const source = this.source;
    const target = this.target;
    const runId = this.newRunId();
    const snapshotAt = this.now();
    const progress: ReplicationProgress = {
      phase: 'reading',
      tablesTotal: 0,
      tablesCompleted: 0,
      currentTable: null,
      rowsRead: 0,
      rowsWritten: 0,
    };
    const emit = () => onProgress?.({ ...progress });

    // Phase 1: read the whole snapshot (rows held in memory; the
    // catalog-scale database is small, and holding the snapshot is
    // what keeps SQLite writes out of the read transaction).
    const prepared = await source.snapshot(async (reader) => {
      const tables = await reader.listTables();
      progress.tablesTotal = tables.length;
      emit();
      const out: PreparedTable[] = [];
      for (const table of tables) {
        progress.currentTable = table.name;
        emit();
        const docs: ReplicaDocument[] = [];
        const checksumsById = new Map<string, string>();
        const duplicateCounts = new Map<string, number>();
        for (let offset = 0; ; offset += this.batchSize) {
          const rows = await reader.readBatch(table, offset, this.batchSize);
          for (const row of rows) {
            const data: Record<string, unknown> = {};
            const primaryKey: Record<string, unknown> = {};
            for (const column of table.columns) {
              data[column.name] = encodeValue(row[column.name] ?? null, column.type);
            }
            for (const key of table.primaryKey) primaryKey[key] = data[key];
            const checksum = rowChecksum(table, data);
            let id: string;
            if (table.primaryKey.length > 0) {
              const columnType = new Map(table.columns.map((c) => [c.name, c.type]));
              id = sha256(
                `${table.name}\n${table.primaryKey
                  .map((k) => `${k}=${canonicalValue(data[k], columnType.get(k) ?? '')}`)
                  .join('\n')}`,
              );
            } else {
              // No PK: identity is the row content plus an occurrence
              // index so exact duplicates still replicate faithfully.
              const occurrence = duplicateCounts.get(checksum) ?? 0;
              duplicateCounts.set(checksum, occurrence + 1);
              id = sha256(`${table.name}\nno-pk:${checksum}:${occurrence}`);
            }
            checksumsById.set(id, checksum);
            docs.push({
              _id: id,
              data,
              _replica: {
                version: 1,
                table: table.name,
                primaryKey,
                columnTypes: Object.fromEntries(table.columns.map((c) => [c.name, c.type])),
                rowChecksum: checksum,
                sourceMode: source.mode,
                runId,
                replicatedAt: snapshotAt,
              },
            });
          }
          progress.rowsRead += rows.length;
          emit();
          if (rows.length < this.batchSize) break;
        }
        out.push({
          table,
          collection: `${this.prefix}${table.name}`,
          docs,
          sourceChecksum: tableChecksum(schemaFingerprint(table), checksumsById),
        });
      }
      return out;
    });

    // Phase 2: write + prune + read-back verify, table by table.
    // A failure mid-run leaves earlier tables updated; re-running is
    // idempotent and converges. The manifest is written only after
    // every table verifies.
    const results: ReplicationTableResult[] = [];
    for (const item of prepared) {
      progress.phase = 'writing';
      progress.currentTable = item.table.name;
      emit();
      await target.ensureCollection(item.collection);
      for (let offset = 0; offset < item.docs.length; offset += this.batchSize) {
        await target.upsertBatch(item.collection, item.docs.slice(offset, offset + this.batchSize));
      }
      progress.rowsWritten += item.docs.length;
      const keepIds = new Set(item.docs.map((doc) => doc._id));
      const deletedStale = await target.deleteStale(item.collection, item.table.name, keepIds);

      progress.phase = 'verifying';
      emit();
      const replicaDocs = await target.readReplica(item.collection, item.table.name);
      const replicaChecksumsById = new Map<string, string>();
      for (const doc of replicaDocs) {
        // Recompute from the stored data, never trusting the stored
        // checksum field.
        replicaChecksumsById.set(doc._id, rowChecksum(item.table, doc.data ?? {}));
      }
      const replicaChecksum = tableChecksum(schemaFingerprint(item.table), replicaChecksumsById);
      const verified =
        replicaDocs.length === item.docs.length && replicaChecksum === item.sourceChecksum;
      results.push({
        table: item.table.name,
        collection: item.collection,
        columns: item.table.columns.length,
        primaryKey: item.table.primaryKey,
        sourceRows: item.docs.length,
        replicaRows: replicaDocs.length,
        upserted: item.docs.length,
        deletedStale,
        sourceChecksum: item.sourceChecksum,
        replicaChecksum,
        verified,
      });
      progress.tablesCompleted += 1;
      emit();
      if (!verified) {
        throw new Error(
          `mongo_replication_verify_failed:${item.table.name}:source=${item.docs.length}:replica=${replicaDocs.length}`,
        );
      }
    }

    const result: ReplicationResult = {
      runId,
      sourceMode: source.mode,
      database: this.options.database,
      collectionPrefix: this.prefix,
      snapshotAt: snapshotAt.toISOString(),
      tables: results,
      totalTables: results.length,
      totalSourceRows: results.reduce((sum, t) => sum + t.sourceRows, 0),
      totalReplicaRows: results.reduce((sum, t) => sum + t.replicaRows, 0),
      totalDeletedStale: results.reduce((sum, t) => sum + t.deletedStale, 0),
      verified: results.every((t) => t.verified),
    };

    const manifest: Document = {
      _id: 'latest',
      runId,
      sourceMode: result.sourceMode,
      database: result.database,
      collectionPrefix: result.collectionPrefix,
      snapshotAt,
      finishedAt: this.now(),
      verified: result.verified,
      totalTables: result.totalTables,
      totalSourceRows: result.totalSourceRows,
      totalReplicaRows: result.totalReplicaRows,
      totalDeletedStale: result.totalDeletedStale,
      tables: results.map((t) => ({
        table: t.table,
        collection: t.collection,
        sourceRows: t.sourceRows,
        replicaRows: t.replicaRows,
        deletedStale: t.deletedStale,
        checksum: t.sourceChecksum,
        verified: t.verified,
      })),
    };
    await target.writeManifest(`${this.prefix}_meta`, manifest);
    await target.writeManifest(`${this.prefix}_meta`, { ...manifest, _id: runId });

    progress.phase = 'done';
    progress.currentTable = null;
    emit();
    return result;
  }

  async close(): Promise<void> {
    await this.target?.close();
  }
}

export function createMongoReplication(config: Config, db: Db): MongoReplicationService {
  const enabled = Boolean(config.mongodbUri) && db.mode !== 'mongo';
  return new MongoReplicationService(
    enabled ? new SqlReplicationSource(db) : null,
    enabled ? new MongoReplicationTarget(config.mongodbUri, config.mongodbDatabase) : null,
    {
      database: config.mongodbDatabase,
      collectionPrefix: config.mongodbReplicaPrefix,
      batchSize: config.mongodbReplicaBatchSize,
    },
  );
}
