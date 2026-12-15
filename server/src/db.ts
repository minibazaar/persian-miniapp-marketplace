import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Thin async database layer over SQLite (default), PostgreSQL and
 * MongoDB (DB_MODE=mongo, see mongo-db.ts).
 *
 * The store writes SQLite-flavored SQL (`?` placeholders). The PG
 * implementation translates placeholders to `$n`, `INSERT OR IGNORE`
 * to `ON CONFLICT DO NOTHING`, and appends `RETURNING id` to inserts
 * into tables with an identity `id` column so `lastInsertRowid` keeps
 * working. API-visible behavior is identical in both modes.
 */

export type DbMode = 'sqlite' | 'pg' | 'mongo';
export type SqlRow = Record<string, unknown>;
export type SqlParam = string | number | null;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface Db {
  readonly mode: DbMode;
  query<T extends SqlRow = SqlRow>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T extends SqlRow = SqlRow>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<RunResult>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Tables whose `id` is an identity column (RETURNING id applies). */
const ID_TABLES = new Set([
  'apps',
  'users',
  'submissions',
  'reviews',
  'scam_reports',
  'scam_report_submissions',
  'payments',
  'audit_orders',
  'dev_subscriptions',
  'app_reports',
  'subscriptions',
  'scam_checks',
  'security_scans',
  'app_views',
  'app_clicks',
]);

// ---------------------------------------------------------------------
// SQLite (node:sqlite, synchronous under the hood)
// ---------------------------------------------------------------------

class SqliteDb implements Db {
  readonly mode: DbMode = 'sqlite';
  private db: import('node:sqlite').DatabaseSync;
  private inTransaction = false;

  constructor(dbPath: string) {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    this.db = new DatabaseSync(dbPath);
  }

  async query<T extends SqlRow = SqlRow>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async get<T extends SqlRow = SqlRow>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<RunResult> {
    const result = this.db.prepare(sql).run(...params);
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.inTransaction) return fn(this);
    this.inTransaction = true;
    this.db.exec('BEGIN');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

// ---------------------------------------------------------------------
// PostgreSQL (pg Pool, or an injected query function for tests)
// ---------------------------------------------------------------------

export interface PgQueryResult {
  rows: SqlRow[];
  rowCount: number | null;
}

export type PgQueryFn = (sql: string, params: SqlParam[]) => Promise<PgQueryResult>;

function translatePlaceholders(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function translateForPg(sql: string): { sql: string; returnsId: boolean } {
  let translated = sql;
  let returnsId = false;

  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(translated)) {
    translated = translated.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
    translated = `${translated.trimEnd()} ON CONFLICT DO NOTHING`;
  }

  const insertMatch = /^\s*INSERT\s+INTO\s+([a-z_]+)/i.exec(translated);
  if (insertMatch && ID_TABLES.has(insertMatch[1].toLowerCase())) {
    translated = `${translated.trimEnd()} RETURNING id`;
    returnsId = true;
  }

  return { sql: translatePlaceholders(translated), returnsId };
}

const RETRYABLE_PG_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (server waking up)
  '08000',
  '08003',
  '08006',
  '08001',
  '08004',
]);

function isRetryable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && RETRYABLE_PG_CODES.has(code)) return true;
  const message = error instanceof Error ? error.message : '';
  return /connection terminated|terminating connection|server closed the connection/i.test(message);
}

export class PgDb implements Db {
  readonly mode: DbMode = 'pg';
  private queryFn: PgQueryFn;
  private closeFn: () => Promise<void>;
  private inTransaction: boolean;

  constructor(queryFn: PgQueryFn, closeFn: () => Promise<void> = async () => {}, inTransaction = false) {
    this.queryFn = queryFn;
    this.closeFn = closeFn;
    this.inTransaction = inTransaction;
  }

  private async rawQuery(sql: string, params: SqlParam[]): Promise<PgQueryResult> {
    // Enzonic PG sleeps after idle; the first query wakes it. Retry
    // transient connection failures with short backoff.
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await this.queryFn(sql, params);
      } catch (error) {
        lastError = error;
        if (this.inTransaction || !isRetryable(error) || attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
      }
    }
    throw lastError;
  }

  async query<T extends SqlRow = SqlRow>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const { sql: translated } = translateForPg(sql);
    const result = await this.rawQuery(translated, params);
    return result.rows as T[];
  }

  async get<T extends SqlRow = SqlRow>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<RunResult> {
    const { sql: translated, returnsId } = translateForPg(sql);
    const result = await this.rawQuery(translated, params);
    const idValue = returnsId ? result.rows[0]?.id : undefined;
    return {
      changes: result.rowCount ?? 0,
      lastInsertRowid: typeof idValue === 'number' ? idValue : Number(idValue ?? 0) || 0,
    };
  }

  async exec(sql: string): Promise<void> {
    // Schema/maintenance statements may contain several statements;
    // pg's simple-query path (no params) runs them all.
    await this.rawQuery(sql, []);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.inTransaction) return fn(this);
    // The pool-backed instance swaps in a dedicated client via
    // withClient; the injected-queryFn instance (tests) just brackets
    // BEGIN/COMMIT on the same connection.
    if (this.clientFactory) {
      return this.clientFactory(async (tx) => fn(tx));
    }
    await this.rawQuery('BEGIN', []);
    const tx = new PgDb(this.queryFn, this.closeFn, true);
    try {
      const result = await fn(tx);
      await this.rawQuery('COMMIT', []);
      return result;
    } catch (error) {
      await this.rawQuery('ROLLBACK', []).catch(() => {});
      throw error;
    }
  }

  private clientFactory: (<T>(fn: (tx: Db) => Promise<T>) => Promise<T>) | null = null;

  /** Internal: pool-backed instances run transactions on one client. */
  setClientFactory(factory: <T>(fn: (tx: Db) => Promise<T>) => Promise<T>): void {
    this.clientFactory = factory;
  }

  async close(): Promise<void> {
    await this.closeFn();
  }
}

function pgSslConfig(databaseUrl: string): false | { rejectUnauthorized: boolean } {
  if (/sslmode=disable/i.test(databaseUrl)) return false;
  if (/(@|\/\/)(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl)) return false;
  // Managed poolers (Enzonic) present certs node cannot chain-verify
  // by default; TLS stays on, chain verification off.
  return { rejectUnauthorized: false };
}

export function createPgDb(databaseUrl: string): PgDb {
  const { Pool } = require('pg') as typeof import('pg');
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: pgSslConfig(databaseUrl),
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on('error', (error: Error) => {
    console.error('[minibazaar] pg pool error:', error.message);
  });

  const db = new PgDb(
    async (sql, params) => {
      const result = await pool.query(sql, params as unknown[]);
      return { rows: result.rows as SqlRow[], rowCount: result.rowCount };
    },
    async () => {
      await pool.end();
    },
  );

  db.setClientFactory(async (fn) => {
    const client = await pool.connect();
    const tx = new PgDb(
      async (sql, params) => {
        const result = await client.query(sql, params as unknown[]);
        return { rows: result.rows as SqlRow[], rowCount: result.rowCount };
      },
      async () => {},
      true,
    );
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  return db;
}

// ---------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------

export interface DbOptions {
  mode: DbMode;
  sqlitePath?: string;
  databaseUrl?: string;
  /** Test hook: build a PgDb around an injected query function. */
  pgQueryFn?: PgQueryFn;
  pgCloseFn?: () => Promise<void>;
  /** MongoDB primary (DB_MODE=mongo): connection string, never logged. */
  mongodbUri?: string;
  mongodbDatabase?: string;
  /** Test hooks: injected MongoDB surface + transaction runner. */
  mongoDatabaseLike?: import('./mongo-db.js').MongoDatabaseLike;
  mongoTransactionRunner?: import('./mongo-db.js').MongoTransactionRunner;
  mongoCloseFn?: () => Promise<void>;
  /** Mark _primary_meta live on boot (production entrypoint only). */
  mongoMarkLive?: boolean;
}

export function createDb(options: DbOptions): Db {
  if (options.mode === 'mongo') {
    // MongoDB connect + schema ensure is async; createStore routes
    // DB_MODE=mongo through createMongoDb instead. Fail loudly here
    // rather than silently falling back to SQLite.
    throw new Error('DB_MODE=mongo requires async createMongoDb (via createStore)');
  }
  if (options.mode === 'pg') {
    if (options.pgQueryFn) return new PgDb(options.pgQueryFn, options.pgCloseFn);
    if (!options.databaseUrl) {
      throw new Error('DB_MODE=pg requires DATABASE_URL to be set');
    }
    return createPgDb(options.databaseUrl);
  }
  return new SqliteDb(options.sqlitePath ?? ':memory:');
}
