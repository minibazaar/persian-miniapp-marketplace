import { createHash } from 'node:crypto';
import { Long, type Document } from 'mongodb';
import type { Config } from './config.js';
import { createPgDb, type Db, type SqlRow } from './db.js';
import {
  PRIMARY_META_COLLECTION,
  SEQUENCES_COLLECTION,
  bsonToJs,
  connectMongoDatabase,
  ensurePrimarySchema,
  primaryDocId,
  primaryDocToRow,
  rowToPrimaryDoc,
  type MongoDatabaseLike,
} from './mongo-db.js';
import {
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

export interface MongoPrimary {
  readonly enabled: boolean;
  status(): Promise<PrimaryStatus>;
  importFromReplica(options?: {
    mode?: 'initial' | 'refresh';
    force?: boolean;
    confirm?: string;
  }): Promise<ImportResult>;
  parity(): Promise<ParityResult>;
  reverseSync(options: { confirm?: string }): Promise<ReverseSyncResult>;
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
}

export class MongoPrimaryService implements MongoPrimary {
  readonly enabled: boolean;
  private readonly prefix: string;
  private readonly now: () => Date;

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
    const meta = await this.readMeta().catch(() => null);
    const counts: Record<string, number> = {};
    let totalRows = 0;
    for (const table of MONGO_TABLES) {
      const count = await this.database.collection(table.name).countDocuments({});
      counts[table.name] = count;
      totalRows += count;
    }
    const iso = (value: unknown): string | null =>
      value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null;
    return {
      enabled: true,
      database: this.options.database,
      meta: meta
        ? {
            state: typeof meta.state === 'string' ? meta.state : null,
            live: meta.live === true,
            sourceRunId: typeof meta.sourceRunId === 'string' ? meta.sourceRunId : null,
            importedAt: iso(meta.importedAt),
            firstLiveAt: iso(meta.firstLiveAt),
            totalRows: typeof meta.totalRows === 'number' ? meta.totalRows : null,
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

  async reverseSync(options: { confirm?: string }): Promise<ReverseSyncResult> {
    if (options.confirm !== REVERSE_SYNC_CONFIRM) {
      throw new Error('mongo_primary_reverse_confirm_mismatch');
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

    const tables: ReverseSyncResult['tables'] = [];
    await sqlDb.transaction(async (tx) => {
      for (const table of MONGO_TABLES) {
        const rows = mongoRowsByTable.get(table.name) as SqlRow[];
        const pk = primaryKeyColumns(table);
        const nonPk = table.columns.filter((column) => column.pk === 0);
        const columnNames = table.columns.map((column) => quoteIdentifier(column.name));
        const placeholders = table.columns.map(() => '?').join(', ');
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
        const upsertSql =
          `INSERT INTO ${quoteIdentifier(table.name)} (${columnNames.join(', ')}) ` +
          `VALUES (${placeholders}) ON CONFLICT (${conflictTarget}) ${updateClause}`;
        for (const row of rows) {
          await tx.run(
            upsertSql,
            table.columns.map((column) => {
              const value = row[column.name];
              return value === undefined ? null : (value as string | number | null);
            }),
          );
        }
        // Delete PostgreSQL rows whose PK no longer exists in Mongo.
        const pkColumns = pk.map((column) => quoteIdentifier(column.name)).join(', ');
        const existing = await tx.query(
          `SELECT ${pkColumns} FROM ${quoteIdentifier(table.name)}`,
        );
        const keepIds = new Set(rows.map((row) => primaryDocId(table, row)));
        let deleted = 0;
        for (const existingRow of existing) {
          if (keepIds.has(primaryDocId(table, existingRow))) continue;
          const where = pk
            .map((column) => `${quoteIdentifier(column.name)} = ?`)
            .join(' AND ');
          const result = await tx.run(
            `DELETE FROM ${quoteIdentifier(table.name)} WHERE ${where}`,
            pk.map((column) => existingRow[column.name] as string | number | null),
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

    const parity = await this.parity();
    return {
      tables,
      totalUpserted: tables.reduce((sum, table) => sum + table.upserted, 0),
      totalDeleted: tables.reduce((sum, table) => sum + table.deleted, 0),
      parity,
    };
  }

  async close(): Promise<void> {
    await this.options.closeFn?.();
  }
}

export function createMongoPrimary(config: Config, sqlDb: Db | null): MongoPrimaryService {
  if (!config.mongodbUri) {
    return new MongoPrimaryService(null, sqlDb, { database: config.mongodbDatabase });
  }
  const connected = connectMongoDatabase(config.mongodbUri, config.mongodbDatabase);
  // Parity/reverse-sync need the SQL side even when Mongo is primary:
  // build a lazy PG pool from DATABASE_URL when the store DB is Mongo.
  let effectiveSqlDb = sqlDb;
  if ((!effectiveSqlDb || effectiveSqlDb.mode === 'mongo') && config.databaseUrl) {
    effectiveSqlDb = createPgDb(config.databaseUrl);
  }
  return new MongoPrimaryService(connected.database, effectiveSqlDb, {
    database: config.mongodbDatabase,
    replicaPrefix: config.mongodbReplicaPrefix,
    closeFn: connected.close,
  });
}
