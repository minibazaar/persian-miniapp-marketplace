import { createHash } from 'node:crypto';
import {
  Binary,
  Decimal128,
  Double,
  Int32,
  Long,
  MongoClient,
  type ClientSession,
  type Collection,
  type Document,
} from 'mongodb';
import type { Db, RunResult, SqlParam, SqlRow } from './db.js';
import {
  MONGO_INDEXES,
  MONGO_TABLES,
  identityColumn,
  mongoTable,
  pgTypeName,
  primaryKeyColumns,
  type MongoColumn,
  type MongoTable,
} from './mongo-schema.js';
import { canonicalValue } from './mongo-replication.js';

/**
 * MongoDB primary-database adapter (DB_MODE=mongo).
 *
 * The store/auth layer writes a bounded, SQLite-flavoured SQL subset
 * through the shared Db interface. This adapter implements that subset
 * natively on MongoDB: clean table-named collections, schema indexes
 * and unique constraints from mongo-schema.ts, per-table identity
 * sequences, matched-count `changes`, `lastInsertRowid`, and
 * multi-document transactions via sessions (Atlas replica set).
 *
 * Anything outside the supported grammar throws UnsupportedSqlError
 * loudly — a query is never silently mistranslated. Joins, correlated
 * subqueries and EXISTS were refactored in store.ts into simple
 * queries plus JavaScript aggregation, which behaves identically on
 * SQLite/PostgreSQL/MongoDB.
 *
 * Supported grammar (see docs/MONGO_PRIMARY.md):
 * - SELECT *, alias.*, columns, lower(col) AS x, aggregates
 *   COUNT(*)/COUNT(DISTINCT col)/AVG/SUM/MIN/MAX,
 *   SUM(CASE WHEN cond THEN 1 ELSE 0 END) with optional COALESCE,
 *   single table + optional alias, WHERE with AND/OR/parentheses,
 *   comparisons vs params/literals/NULL/columns, lower(col),
 *   IS [NOT] NULL, [NOT] IN lists, GROUP BY col/lower(col),
 *   ORDER BY col-or-alias ASC/DESC, LIMIT/OFFSET literal or param.
 * - INSERT [OR IGNORE] with explicit columns, one VALUES row,
 *   ON CONFLICT(col) DO UPDATE SET ... (EXCLUDED.col, col + n).
 * - UPDATE assignments from param/literal/NULL/column/col ± value.
 * - DELETE with optional WHERE.
 * - exec: CREATE TABLE/INDEX (ensure collection+indexes),
 *   ALTER TABLE ADD COLUMN (no-op when the column is in metadata),
 *   plus INSERT/UPDATE/DELETE statements.
 * - PRAGMA table_info(table) from metadata.
 */

export class UnsupportedSqlError extends Error {
  constructor(detail: string) {
    super(`unsupported_sql_for_mongo:${detail}`);
    this.name = 'UnsupportedSqlError';
  }
}

export const PRIMARY_META_COLLECTION = '_primary_meta';
export const SEQUENCES_COLLECTION = '_sequences';

// ---------------------------------------------------------------------
// Narrow MongoDB surface (real driver wrapper + in-memory fake)
// ---------------------------------------------------------------------

export interface MongoFindOptions {
  sort?: Record<string, 1 | -1>;
  limit?: number;
  skip?: number;
  session?: unknown;
  projection?: Record<string, 0 | 1>;
}

export interface MongoWriteOptions {
  session?: unknown;
  upsert?: boolean;
}

export interface MongoUpdateOptions extends MongoWriteOptions {
  upsert?: boolean;
  returnDocument?: 'before' | 'after';
}

export interface MongoIndexOptions {
  name: string;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  collation?: { locale: string; strength: number };
}

export type MongoBulkOperation =
  | { insertOne: { document: Document } }
  | { replaceOne: { filter: Document; replacement: Document; upsert?: boolean } }
  | { updateOne: { filter: Document; update: Document | Document[]; upsert?: boolean } }
  | { deleteOne: { filter: Document } }
  | { deleteMany: { filter: Document } };

export interface MongoBulkResult {
  insertedCount: number;
  modifiedCount: number;
  deletedCount: number;
  upsertedCount: number;
}

export interface MongoIndexInfo {
  name: string;
  keys: Record<string, unknown>;
  unique: boolean;
  sparse: boolean;
}

export interface MongoSearchIndexInfo {
  name: string;
  status: string | null;
  type: string | null;
}

export interface MongoCollectionLike {
  find(filter: Document, options?: MongoFindOptions): { toArray(): Promise<Document[]> };
  /** Optional diagnostics surface (real driver only; fakes may omit). */
  listIndexes?: () => Promise<MongoIndexInfo[]>;
  /** Atlas Search indexes; null when unavailable (non-Atlas/no index). */
  listSearchIndexes?: () => Promise<MongoSearchIndexInfo[] | null>;
  aggregate(pipeline: Document[], options?: MongoWriteOptions): { toArray(): Promise<Document[]> };
  insertOne(doc: Document, options?: MongoWriteOptions): Promise<{ insertedId: unknown }>;
  updateMany(
    filter: Document,
    update: Document | Document[],
    options?: MongoWriteOptions,
  ): Promise<{ matchedCount: number; modifiedCount: number; upsertedCount: number }>;
  deleteMany(filter: Document, options?: MongoWriteOptions): Promise<{ deletedCount: number }>;
  findOneAndUpdate(
    filter: Document,
    update: Document | Document[],
    options?: MongoUpdateOptions,
  ): Promise<Document | null>;
  bulkWrite(ops: MongoBulkOperation[], options?: MongoWriteOptions): Promise<MongoBulkResult>;
  createIndex(keys: Record<string, 1 | -1>, options: MongoIndexOptions): Promise<string>;
  countDocuments(filter?: Document, options?: MongoWriteOptions): Promise<number>;
}

export interface MongoDatabaseLike {
  collection(name: string): MongoCollectionLike;
  listCollectionNames(): Promise<string[]>;
  createCollection(name: string): Promise<void>;
  /** Optional: drop a whole collection (real driver only). */
  dropCollection?: (name: string) => Promise<boolean>;
}

export type MongoTransactionRunner = <T>(
  fn: (session: unknown) => Promise<T>,
) => Promise<T>;

export function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    code?: unknown;
    errorResponse?: { code?: unknown };
    message?: unknown;
  };
  return (
    candidate.code === 11000 ||
    candidate.errorResponse?.code === 11000 ||
    (typeof candidate.message === 'string' && candidate.message.includes('E11000'))
  );
}

// ---------------------------------------------------------------------
// Value coercion between SQL rows and BSON documents
// ---------------------------------------------------------------------

export function coerceColumnValue(column: MongoColumn, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case 'text':
      return typeof value === 'string' ? value : String(value);
    case 'int': {
      const num = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(num)) throw new Error(`mongo_bad_int:${column.name}`);
      const int = Math.trunc(num);
      return int >= -2_147_483_648 && int <= 2_147_483_647
        ? new Int32(int)
        : Long.fromNumber(int);
    }
    case 'bigint': {
      if (value instanceof Long) return value;
      if (typeof value === 'bigint') return Long.fromString(value.toString());
      if (typeof value === 'string' && /^-?\d+$/.test(value)) return Long.fromString(value);
      const num = Number(value);
      if (!Number.isSafeInteger(num)) throw new Error(`mongo_bad_bigint:${column.name}`);
      return Long.fromNumber(num);
    }
    case 'double': {
      const num = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(num)) throw new Error(`mongo_bad_double:${column.name}`);
      return new Double(num);
    }
  }
}

export function bsonToJs(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Int32) return value.valueOf();
  if (value instanceof Long) {
    const num = value.toNumber();
    if (!Number.isSafeInteger(num)) throw new Error('mongo_bigint_out_of_js_range');
    return num;
  }
  if (value instanceof Double) return value.valueOf();
  if (value instanceof Decimal128) return Number(value.toString());
  if (value instanceof Binary) return Buffer.from(value.buffer).subarray(0, value.length());
  if (value instanceof Date) return value.toISOString();
  return value;
}

/** Deterministic document _id from table + primary key (same formula as the replica). */
export function primaryDocId(table: MongoTable, row: Record<string, unknown>): string {
  const pk = primaryKeyColumns(table);
  const parts = pk.map(
    (column) => `${column.name}=${canonicalValue(row[column.name] ?? null, pgTypeName(column.type))}`,
  );
  return createHash('sha256').update(`${table.name}\n${parts.join('\n')}`).digest('hex');
}

/**
 * SQL row -> primary document. Complete row shape; nullable unique
 * columns are omitted when null so the sparse unique index allows
 * many nulls (read back as null via primaryDocToRow).
 */
export function rowToPrimaryDoc(
  table: MongoTable,
  row: Record<string, unknown>,
): Document {
  const doc: Document = { _id: primaryDocId(table, row) };
  for (const column of table.columns) {
    const raw = row[column.name] === undefined ? column.default : row[column.name];
    const value = coerceColumnValue(column, raw ?? null);
    if (value === null && column.unique && column.nullable) continue;
    doc[column.name] = value;
  }
  return doc;
}

/** Primary document -> complete SQL row (defaults/nulls filled, BSON unwrapped). */
export function primaryDocToRow(table: MongoTable, doc: Document): SqlRow {
  const row: SqlRow = {};
  for (const column of table.columns) {
    const raw = doc[column.name];
    row[column.name] = raw === undefined ? column.default : bsonToJs(raw);
  }
  return row;
}

// ---------------------------------------------------------------------
// Schema ensure (collections, PK/unique/schema indexes, sequences)
// ---------------------------------------------------------------------

export async function ensurePrimarySchema(database: MongoDatabaseLike): Promise<void> {
  const existing = new Set(await database.listCollectionNames());
  for (const table of MONGO_TABLES) {
    if (!existing.has(table.name)) await database.createCollection(table.name);
    const collection = database.collection(table.name);
    const pk = primaryKeyColumns(table);
    if (pk.length > 0) {
      await collection.createIndex(
        Object.fromEntries(pk.map((column) => [column.name, 1 as const])),
        { name: `pk_${table.name}`, unique: true },
      );
    }
    for (const column of table.columns) {
      if (!column.unique) continue;
      await collection.createIndex(
        { [column.name]: 1 },
        {
          name: `uq_${table.name}_${column.name}`,
          unique: true,
          // Nullable unique: nulls are stored as missing fields and a
          // sparse index skips them, matching SQL NULL semantics.
          ...(column.nullable ? { sparse: true } : {}),
        },
      );
    }
  }
  for (const index of MONGO_INDEXES) {
    await database.collection(index.table).createIndex(
      Object.fromEntries(index.keys.map((key) => [key, 1 as const])),
      { name: index.name, unique: index.unique, partialFilterExpression: index.partialFilterExpression, collation: index.collation },
    );
  }
  for (const extra of [PRIMARY_META_COLLECTION, SEQUENCES_COLLECTION]) {
    if (!existing.has(extra)) await database.createCollection(extra);
  }
  // Repair identity sequences to at least the current max id on every
  // boot. A sequence document can predate an import (created while the
  // primary collections were still empty) or otherwise lag imported
  // rows; leaving it untouched would re-allocate a live id and crash
  // the first boot insert with a duplicate-key error. $max only ever
  // raises the sequence, so a healthy sequence is unchanged.
  const sequences = database.collection(SEQUENCES_COLLECTION);
  for (const table of MONGO_TABLES) {
    const identity = identityColumn(table);
    if (!identity) continue;
    const top = await database
      .collection(table.name)
      .aggregate([{ $group: { _id: null, max: { $max: `$${identity.name}` } } }])
      .toArray();
    const max = top.length > 0 ? bsonToJs(top[0].max) : null;
    await sequences.updateMany(
      { _id: table.name },
      { $max: { value: Long.fromNumber(typeof max === 'number' ? max : 0) } },
      { upsert: true },
    );
  }
}

// ---------------------------------------------------------------------
// SQL tokenizer + parser for the supported subset
// ---------------------------------------------------------------------

type Token =
  | { kind: 'ident'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'param'; index: number }
  | { kind: 'op'; value: string }
  | { kind: 'punct'; value: string };

function tokenize(sql: string): { tokens: Token[]; paramCount: number } {
  const tokens: Token[] = [];
  let paramCount = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) throw new UnsupportedSqlError('unterminated_comment');
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      let value = '';
      i += 1;
      for (;;) {
        if (i >= sql.length) throw new UnsupportedSqlError('unterminated_string');
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { value += "'"; i += 2; continue; }
          i += 1;
          break;
        }
        value += sql[i];
        i += 1;
      }
      tokens.push({ kind: 'string', value });
      continue;
    }
    if (ch === '"') {
      const end = sql.indexOf('"', i + 1);
      if (end === -1) throw new UnsupportedSqlError('unterminated_identifier');
      tokens.push({ kind: 'ident', value: sql.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (ch === '?') {
      tokens.push({ kind: 'param', index: paramCount });
      paramCount += 1;
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      const match = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|^\.\d+(?:[eE][+-]?\d+)?/.exec(sql.slice(i));
      if (!match) throw new UnsupportedSqlError('bad_number');
      tokens.push({ kind: 'number', value: Number(match[0]) });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i)) as RegExpExecArray;
      tokens.push({ kind: 'ident', value: match[0] });
      i += match[0].length;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (two === '<>' || two === '!=' || two === '>=' || two === '<=') {
      tokens.push({ kind: 'op', value: two === '!=' ? '<>' : two });
      i += 2;
      continue;
    }
    if ('=<>+-'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if ('(),.*;'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch });
      i += 1;
      continue;
    }
    throw new UnsupportedSqlError(`unexpected_character:${ch}`);
  }
  return { tokens, paramCount };
}

type Operand =
  | { kind: 'column'; tableAlias: string | null; column: string; lower: boolean }
  | { kind: 'param'; index: number }
  | { kind: 'literal'; value: string | number }
  | { kind: 'null' };

type WhereExpr =
  | { kind: 'and' | 'or'; parts: WhereExpr[] }
  | { kind: 'cmp'; left: Operand; op: string; right: Operand }
  | { kind: 'isnull'; operand: Operand; negated: boolean }
  | { kind: 'in'; operand: Operand; values: Operand[]; negated: boolean }
  | { kind: 'not'; expr: WhereExpr };

interface SelectItem {
  kind: 'star' | 'column' | 'aggregate';
  tableAlias?: string | null;
  column?: string;
  lower?: boolean;
  alias?: string;
  fn?: 'count' | 'avg' | 'sum' | 'min' | 'max';
  distinct?: boolean;
  caseWhere?: WhereExpr;
  coalesceZero?: boolean;
}

interface Assignment {
  column: string;
  expr:
    | { kind: 'operand'; operand: Operand }
    | { kind: 'arith'; column: string; tableAlias: string | null; op: '+' | '-'; operand: Operand }
    | { kind: 'excluded'; column: string };
}

type Statement =
  | {
      type: 'select';
      items: SelectItem[];
      table: string;
      alias: string | null;
      where: WhereExpr | null;
      groupBy: Array<{ column: string; lower: boolean }>;
      orderBy: Array<{ name: string; tableAlias: string | null; dir: 1 | -1 }>;
      limit: Operand | null;
      offset: Operand | null;
    }
  | {
      type: 'insert';
      orIgnore: boolean;
      table: string;
      columns: string[];
      values: Operand[];
      onConflict: { column: string; assignments: Assignment[] } | null;
    }
  | { type: 'update'; table: string; assignments: Assignment[]; where: WhereExpr | null }
  | { type: 'delete'; table: string; where: WhereExpr | null }
  | { type: 'pragma'; table: string }
  | { type: 'ddl'; table: string | null; alterColumn: string | null };

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  next(): Token {
    const token = this.tokens[this.pos];
    if (!token) throw new UnsupportedSqlError('unexpected_end');
    this.pos += 1;
    return token;
  }

  atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  isKeyword(word: string): boolean {
    const token = this.peek();
    return token?.kind === 'ident' && token.value.toUpperCase() === word;
  }

  eatKeyword(word: string): boolean {
    if (this.isKeyword(word)) { this.pos += 1; return true; }
    return false;
  }

  expectKeyword(word: string): void {
    if (!this.eatKeyword(word)) throw new UnsupportedSqlError(`expected_${word.toLowerCase()}`);
  }

  isPunct(value: string): boolean {
    const token = this.peek();
    return token?.kind === 'punct' && token.value === value;
  }

  eatPunct(value: string): boolean {
    const token = this.peek();
    if (token?.kind === 'punct' && token.value === value) { this.pos += 1; return true; }
    return false;
  }

  expectPunct(value: string): void {
    if (!this.eatPunct(value)) throw new UnsupportedSqlError(`expected_${value}`);
  }

  ident(): string {
    const token = this.next();
    if (token.kind !== 'ident') throw new UnsupportedSqlError('expected_identifier');
    return token.value;
  }

  parseStatement(): Statement {
    if (this.isKeyword('SELECT')) return this.parseSelect();
    if (this.isKeyword('INSERT')) return this.parseInsert();
    if (this.isKeyword('UPDATE')) return this.parseUpdate();
    if (this.isKeyword('DELETE')) return this.parseDelete();
    if (this.isKeyword('PRAGMA')) {
      this.next();
      this.expectKeyword('TABLE_INFO');
      this.expectPunct('(');
      const table = this.ident();
      this.expectPunct(')');
      return { type: 'pragma', table };
    }
    if (this.isKeyword('CREATE')) return this.parseCreate();
    if (this.isKeyword('ALTER')) return this.parseAlter();
    const token = this.peek();
    throw new UnsupportedSqlError(
      `statement:${token?.kind === 'ident' ? token.value.toLowerCase() : 'unknown'}`,
    );
  }

  private parseCreate(): Statement {
    this.expectKeyword('CREATE');
    const unique = this.eatKeyword('UNIQUE');
    if (this.eatKeyword('TABLE')) {
      if (this.eatKeyword('IF')) { this.expectKeyword('NOT'); this.expectKeyword('EXISTS'); }
      const table = this.ident();
      // Column definitions are validated against metadata at exec
      // time; skip the parenthesised body (balanced).
      if (this.eatPunct('(')) {
        let depth = 1;
        while (depth > 0) {
          const token = this.next();
          if (token.kind === 'punct' && token.value === '(') depth += 1;
          if (token.kind === 'punct' && token.value === ')') depth -= 1;
        }
      }
      return { type: 'ddl', table, alterColumn: null };
    }
    if (this.eatKeyword('INDEX')) {
      if (this.eatKeyword('IF')) { this.expectKeyword('NOT'); this.expectKeyword('EXISTS'); }
      this.ident(); // index name; ensurePrimarySchema creates the full set
      this.expectKeyword('ON');
      const table = this.ident();
      this.expectPunct('(');
      let depth = 1;
      while (depth > 0) {
        const token = this.next();
        if (token.kind === 'punct' && token.value === '(') depth += 1;
        if (token.kind === 'punct' && token.value === ')') depth -= 1;
      }
      // Partial-index predicate (WHERE ...): metadata in
      // mongo-schema.ts carries the Mongo partialFilterExpression;
      // ensurePrimarySchema creates the real index.
      while (!this.atEnd() && !this.isPunct(';')) this.next();
      void unique;
      return { type: 'ddl', table, alterColumn: null };
    }
    throw new UnsupportedSqlError('create_kind');
  }

  private parseAlter(): Statement {
    this.expectKeyword('ALTER');
    this.expectKeyword('TABLE');
    const table = this.ident();
    this.expectKeyword('ADD');
    this.expectKeyword('COLUMN');
    if (this.eatKeyword('IF')) { this.expectKeyword('NOT'); this.expectKeyword('EXISTS'); }
    const column = this.ident();
    // Skip the type/default definition to end of statement.
    while (!this.atEnd()) this.next();
    return { type: 'ddl', table, alterColumn: column };
  }

  private parseOperand(): Operand {
    const token = this.peek();
    if (!token) throw new UnsupportedSqlError('operand_end');
    if (token.kind === 'param') {
      this.next();
      return { kind: 'param', index: token.index };
    }
    if (token.kind === 'string' || token.kind === 'number') {
      this.next();
      return { kind: 'literal', value: token.value };
    }
    if (token.kind === 'op' && (token.value === '-' || token.value === '+')) {
      this.next();
      const num = this.next();
      if (num.kind !== 'number') throw new UnsupportedSqlError('signed_operand');
      return { kind: 'literal', value: token.value === '-' ? -num.value : num.value };
    }
    if (token.kind === 'ident') {
      const upper = token.value.toUpperCase();
      if (upper === 'NULL') {
        this.next();
        return { kind: 'null' };
      }
      if (upper === 'LOWER') {
        this.next();
        this.expectPunct('(');
        const inner = this.parseColumnRef();
        this.expectPunct(')');
        return { ...inner, lower: true };
      }
      return this.parseColumnRef();
    }
    throw new UnsupportedSqlError('operand');
  }

  private parseColumnRef(): Extract<Operand, { kind: 'column' }> {
    const first = this.ident();
    if (this.eatPunct('.')) {
      const column = this.ident();
      return { kind: 'column', tableAlias: first, column, lower: false };
    }
    return { kind: 'column', tableAlias: null, column: first, lower: false };
  }

  private parseWhere(): WhereExpr {
    return this.parseOr();
  }

  private parseOr(): WhereExpr {
    const parts = [this.parseAnd()];
    while (this.eatKeyword('OR')) parts.push(this.parseAnd());
    return parts.length === 1 ? parts[0] : { kind: 'or', parts };
  }

  private parseAnd(): WhereExpr {
    const parts = [this.parseUnary()];
    while (this.eatKeyword('AND')) parts.push(this.parseUnary());
    return parts.length === 1 ? parts[0] : { kind: 'and', parts };
  }

  private parseUnary(): WhereExpr {
    if (this.eatKeyword('NOT')) return { kind: 'not', expr: this.parseUnary() };
    if (this.eatPunct('(')) {
      const inner = this.parseOr();
      this.expectPunct(')');
      return inner;
    }
    const left = this.parseOperand();
    if (this.eatKeyword('IS')) {
      const negated = this.eatKeyword('NOT');
      this.expectKeyword('NULL');
      return { kind: 'isnull', operand: left, negated };
    }
    const negatedIn = this.isKeyword('NOT');
    if (negatedIn) {
      const saved = this.pos;
      this.next();
      if (!this.eatKeyword('IN')) {
        this.pos = saved;
      } else {
        return this.parseInList(left, true);
      }
    }
    if (this.eatKeyword('IN')) return this.parseInList(left, false);
    const opToken = this.next();
    if (opToken.kind !== 'op' || !['=', '<>', '>', '>=', '<', '<='].includes(opToken.value)) {
      throw new UnsupportedSqlError('comparison_operator');
    }
    const right = this.parseOperand();
    return { kind: 'cmp', left, op: opToken.value, right };
  }

  private parseInList(operand: Operand, negated: boolean): WhereExpr {
    this.expectPunct('(');
    const values: Operand[] = [];
    if (!this.eatPunct(')')) {
      for (;;) {
        values.push(this.parseOperand());
        if (this.eatPunct(')')) break;
        this.expectPunct(',');
      }
    }
    return { kind: 'in', operand, values, negated };
  }

  private parseSelectItem(): SelectItem {
    const token = this.peek();
    if (token?.kind === 'punct' && token.value === '*') {
      this.next();
      return { kind: 'star' };
    }
    if (token?.kind === 'ident') {
      const upper = token.value.toUpperCase();
      // alias.*
      const after = this.tokens[this.pos + 1];
      const after2 = this.tokens[this.pos + 2];
      if (
        after?.kind === 'punct' && after.value === '.' &&
        after2?.kind === 'punct' && after2.value === '*'
      ) {
        const alias = this.ident();
        this.expectPunct('.');
        this.expectPunct('*');
        return { kind: 'star', tableAlias: alias };
      }
      if (upper === 'COUNT' || upper === 'AVG' || upper === 'SUM' || upper === 'MIN' || upper === 'MAX') {
        return this.parseAggregate();
      }
      if (upper === 'COALESCE') {
        this.next();
        this.expectPunct('(');
        const inner = this.parseAggregate(false);
        this.expectPunct(',');
        const zero = this.parseOperand();
        if (zero.kind !== 'literal' || zero.value !== 0) {
          throw new UnsupportedSqlError('coalesce_nonzero');
        }
        this.expectPunct(')');
        return { ...inner, coalesceZero: true, alias: this.parseOptionalAlias() };
      }
      if (upper === 'LOWER') {
        this.next();
        this.expectPunct('(');
        const ref = this.parseColumnRef();
        this.expectPunct(')');
        return {
          kind: 'column',
          tableAlias: ref.tableAlias,
          column: ref.column,
          lower: true,
          alias: this.parseOptionalAlias() ?? ref.column,
        };
      }
    }
    const ref = this.parseColumnRef();
    return {
      kind: 'column',
      tableAlias: ref.tableAlias,
      column: ref.column,
      lower: false,
      alias: this.parseOptionalAlias() ?? ref.column,
    };
  }

  private parseOptionalAlias(): string | undefined {
    if (this.eatKeyword('AS')) return this.ident();
    const token = this.peek();
    if (
      token?.kind === 'ident' &&
      !['FROM', 'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET'].includes(token.value.toUpperCase())
    ) {
      return this.ident();
    }
    return undefined;
  }

  private parseAggregate(requireAlias = true): SelectItem {
    const fnToken = this.next();
    if (fnToken.kind !== 'ident') throw new UnsupportedSqlError('aggregate');
    const fn = fnToken.value.toLowerCase() as SelectItem['fn'];
    this.expectPunct('(');
    let item: SelectItem;
    if (this.eatPunct('*')) {
      if (fn !== 'count') throw new UnsupportedSqlError('aggregate_star');
      item = { kind: 'aggregate', fn };
    } else if (this.eatKeyword('DISTINCT')) {
      const ref = this.parseColumnRef();
      item = { kind: 'aggregate', fn, column: ref.column, tableAlias: ref.tableAlias, distinct: true };
    } else if (this.eatKeyword('CASE')) {
      if (fn !== 'sum') throw new UnsupportedSqlError('case_aggregate');
      this.expectKeyword('WHEN');
      const caseWhere = this.parseOr();
      this.expectKeyword('THEN');
      const thenOp = this.parseOperand();
      if (thenOp.kind !== 'literal' || thenOp.value !== 1) {
        throw new UnsupportedSqlError('case_then');
      }
      this.expectKeyword('ELSE');
      const elseOp = this.parseOperand();
      if (elseOp.kind !== 'literal' || elseOp.value !== 0) {
        throw new UnsupportedSqlError('case_else');
      }
      this.expectKeyword('END');
      item = { kind: 'aggregate', fn, caseWhere };
    } else {
      const ref = this.parseColumnRef();
      item = { kind: 'aggregate', fn, column: ref.column, tableAlias: ref.tableAlias };
    }
    this.expectPunct(')');
    item.alias = this.parseOptionalAlias();
    if (requireAlias && !item.alias) {
      throw new UnsupportedSqlError('aggregate_alias_required');
    }
    return item;
  }

  private parseSelect(): Statement {
    this.expectKeyword('SELECT');
    if (this.isKeyword('DISTINCT')) throw new UnsupportedSqlError('select_distinct');
    const items: SelectItem[] = [];
    for (;;) {
      items.push(this.parseSelectItem());
      if (!this.eatPunct(',')) break;
    }
    this.expectKeyword('FROM');
    const table = this.ident();
    let alias: string | null = null;
    if (this.eatKeyword('AS')) alias = this.ident();
    else {
      const token = this.peek();
      if (
        token?.kind === 'ident' &&
        !['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT', 'INNER'].includes(
          token.value.toUpperCase(),
        )
      ) {
        alias = this.ident();
      }
    }
    if (this.isKeyword('JOIN') || this.isKeyword('LEFT') || this.isKeyword('INNER')) {
      throw new UnsupportedSqlError('join');
    }
    let where: WhereExpr | null = null;
    if (this.eatKeyword('WHERE')) where = this.parseWhere();
    const groupBy: Array<{ column: string; lower: boolean }> = [];
    if (this.eatKeyword('GROUP')) {
      this.expectKeyword('BY');
      for (;;) {
        const operand = this.parseOperand();
        if (operand.kind !== 'column') throw new UnsupportedSqlError('group_by');
        groupBy.push({ column: operand.column, lower: operand.lower });
        if (!this.eatPunct(',')) break;
      }
    }
    const orderBy: Array<{ name: string; tableAlias: string | null; dir: 1 | -1 }> = [];
    if (this.eatKeyword('ORDER')) {
      this.expectKeyword('BY');
      for (;;) {
        const ref = this.parseColumnRef();
        let dir: 1 | -1 = 1;
        if (this.eatKeyword('DESC')) dir = -1;
        else this.eatKeyword('ASC');
        orderBy.push({ name: ref.column, tableAlias: ref.tableAlias, dir });
        if (!this.eatPunct(',')) break;
      }
    }
    let limit: Operand | null = null;
    let offset: Operand | null = null;
    if (this.eatKeyword('LIMIT')) limit = this.parseOperand();
    if (this.eatKeyword('OFFSET')) offset = this.parseOperand();
    return { type: 'select', items, table, alias, where, groupBy, orderBy, limit, offset };
  }

  private parseAssignments(): Assignment[] {
    const assignments: Assignment[] = [];
    for (;;) {
      const column = this.ident();
      const eq = this.next();
      if (eq.kind !== 'op' || eq.value !== '=') throw new UnsupportedSqlError('assignment_eq');
      assignments.push({ column, expr: this.parseAssignmentExpr() });
      if (!this.eatPunct(',')) break;
    }
    return assignments;
  }

  private parseAssignmentExpr(): Assignment['expr'] {
    const token = this.peek();
    if (token?.kind === 'ident' && token.value.toUpperCase() === 'EXCLUDED') {
      this.next();
      this.expectPunct('.');
      return { kind: 'excluded', column: this.ident() };
    }
    const operand = this.parseOperand();
    const opToken = this.peek();
    if (opToken?.kind === 'op' && (opToken.value === '+' || opToken.value === '-')) {
      if (operand.kind !== 'column' || operand.lower) {
        throw new UnsupportedSqlError('arith_lhs');
      }
      this.next();
      const rhs = this.parseOperand();
      if (rhs.kind !== 'param' && rhs.kind !== 'literal') {
        throw new UnsupportedSqlError('arith_rhs');
      }
      return {
        kind: 'arith',
        column: operand.column,
        tableAlias: operand.tableAlias,
        op: opToken.value as '+' | '-',
        operand: rhs,
      };
    }
    return { kind: 'operand', operand };
  }

  private parseInsert(): Statement {
    this.expectKeyword('INSERT');
    let orIgnore = false;
    if (this.eatKeyword('OR')) {
      if (this.eatKeyword('IGNORE')) orIgnore = true;
      else throw new UnsupportedSqlError('insert_or');
    }
    this.expectKeyword('INTO');
    const table = this.ident();
    this.expectPunct('(');
    const columns: string[] = [];
    for (;;) {
      columns.push(this.ident());
      if (this.eatPunct(')')) break;
      this.expectPunct(',');
    }
    this.expectKeyword('VALUES');
    this.expectPunct('(');
    const values: Operand[] = [];
    for (;;) {
      values.push(this.parseOperand());
      if (this.eatPunct(')')) break;
      this.expectPunct(',');
    }
    if (values.length !== columns.length) throw new UnsupportedSqlError('insert_arity');
    let onConflict: { column: string; assignments: Assignment[] } | null = null;
    if (this.eatKeyword('ON')) {
      this.expectKeyword('CONFLICT');
      this.expectPunct('(');
      const column = this.ident();
      this.expectPunct(')');
      this.expectKeyword('DO');
      if (this.eatKeyword('NOTHING')) {
        onConflict = { column, assignments: [] };
        orIgnore = true;
      } else {
        this.expectKeyword('UPDATE');
        this.expectKeyword('SET');
        onConflict = { column, assignments: this.parseAssignments() };
      }
    }
    return { type: 'insert', orIgnore, table, columns, values, onConflict };
  }

  private parseUpdate(): Statement {
    this.expectKeyword('UPDATE');
    const table = this.ident();
    this.expectKeyword('SET');
    const assignments = this.parseAssignments();
    let where: WhereExpr | null = null;
    if (this.eatKeyword('WHERE')) where = this.parseWhere();
    return { type: 'update', table, assignments, where };
  }

  private parseDelete(): Statement {
    this.expectKeyword('DELETE');
    this.expectKeyword('FROM');
    const table = this.ident();
    let where: WhereExpr | null = null;
    if (this.eatKeyword('WHERE')) where = this.parseWhere();
    return { type: 'delete', table, where };
  }
}

function parseSql(sql: string, params: SqlParam[]): Statement {
  const { tokens, paramCount } = tokenize(sql);
  if (paramCount !== params.length) {
    throw new UnsupportedSqlError(`param_count:${paramCount}!=${params.length}`);
  }
  const parser = new Parser(tokens);
  const statement = parser.parseStatement();
  parser.eatPunct(';');
  if (!parser.atEnd()) throw new UnsupportedSqlError('trailing_tokens');
  return statement;
}

/** Split a multi-statement exec string on top-level semicolons. */
function splitStatements(sql: string): string[] {
  const parts: string[] = [];
  let current = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      current += ch;
      i += 1;
      while (i < sql.length) {
        current += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { current += "'"; i += 2; continue; }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    if (ch === ';') {
      if (current.trim()) parts.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

// ---------------------------------------------------------------------
// WHERE compilation to MongoDB filters
// ---------------------------------------------------------------------

interface CompileContext {
  table: MongoTable;
  alias: string | null;
  params: SqlParam[];
}

function columnOf(ctx: CompileContext, name: string): MongoColumn {
  const column = ctx.table.columns.find((c) => c.name === name);
  if (!column) throw new UnsupportedSqlError(`unknown_column:${ctx.table.name}.${name}`);
  return column;
}

function checkAlias(ctx: CompileContext, tableAlias: string | null): void {
  if (tableAlias === null) return;
  if (tableAlias !== ctx.table.name && tableAlias !== ctx.alias) {
    throw new UnsupportedSqlError(`unknown_table_alias:${tableAlias}`);
  }
}

function operandValue(ctx: CompileContext, operand: Operand): string | number | null {
  switch (operand.kind) {
    case 'param':
      return ctx.params[operand.index];
    case 'literal':
      return operand.value;
    case 'null':
      return null;
    case 'column':
      throw new UnsupportedSqlError('column_as_value');
  }
}

/** Aggregation-expression form of an operand (for $expr). */
function operandExpr(ctx: CompileContext, operand: Operand): unknown {
  switch (operand.kind) {
    case 'column': {
      checkAlias(ctx, operand.tableAlias);
      columnOf(ctx, operand.column);
      const ref = `$${operand.column}`;
      return operand.lower ? { $toLower: { $ifNull: [ref, ''] } } : { $ifNull: [ref, null] };
    }
    case 'param':
      return { $literal: ctx.params[operand.index] };
    case 'literal':
      return { $literal: operand.value };
    case 'null':
      return null;
  }
}

const MONGO_CMP: Record<string, string> = {
  '=': '$eq',
  '<>': '$ne',
  '>': '$gt',
  '>=': '$gte',
  '<': '$lt',
  '<=': '$lte',
};

const FALSE_FILTER: Document = { $expr: { $eq: [1, 0] } };

function compileWhere(ctx: CompileContext, expr: WhereExpr): Document {
  switch (expr.kind) {
    case 'and': {
      const parts = expr.parts.map((part) => compileWhere(ctx, part));
      return parts.length === 1 ? parts[0] : { $and: parts };
    }
    case 'or': {
      const parts = expr.parts.map((part) => compileWhere(ctx, part));
      return parts.length === 1 ? parts[0] : { $or: parts };
    }
    case 'not':
      return { $nor: [compileWhere(ctx, expr.expr)] };
    case 'isnull': {
      const operand = expr.operand;
      if (operand.kind === 'column' && !operand.lower) {
        checkAlias(ctx, operand.tableAlias);
        columnOf(ctx, operand.column);
        return expr.negated
          ? { [operand.column]: { $ne: null } }
          : { [operand.column]: null };
      }
      const value = operand.kind === 'column' ? undefined : operandValue(ctx, operand);
      if (value !== undefined) {
        const isNull = value === null;
        return isNull !== expr.negated ? {} : FALSE_FILTER;
      }
      return {
        $expr: expr.negated
          ? { $ne: [operandExpr(ctx, operand), null] }
          : { $eq: [operandExpr(ctx, operand), null] },
      };
    }
    case 'in': {
      const values = expr.values.map((value) => operandValue(ctx, value));
      const operand = expr.operand;
      if (expr.negated && values.includes(null)) {
        // SQL: x NOT IN (..., NULL) is never true.
        return FALSE_FILTER;
      }
      const nonNull = values.filter((value) => value !== null);
      if (operand.kind === 'column' && !operand.lower) {
        checkAlias(ctx, operand.tableAlias);
        columnOf(ctx, operand.column);
        return {
          [operand.column]: expr.negated ? { $nin: nonNull } : { $in: nonNull },
        };
      }
      if (operand.kind === 'column') {
        return {
          $expr: expr.negated
            ? { $not: [{ $in: [operandExpr(ctx, operand), nonNull] }] }
            : { $in: [operandExpr(ctx, operand), nonNull] },
        };
      }
      const value = operandValue(ctx, operand);
      const found = value !== null && nonNull.includes(value);
      return found !== expr.negated ? {} : FALSE_FILTER;
    }
    case 'cmp': {
      const { left, op, right } = expr;
      // Plain column vs value: index-friendly field filter.
      const plainColumn = (operand: Operand) =>
        operand.kind === 'column' && !operand.lower ? operand : null;
      const leftCol = plainColumn(left);
      const rightCol = plainColumn(right);
      if (leftCol && right.kind !== 'column') {
        checkAlias(ctx, leftCol.tableAlias);
        columnOf(ctx, leftCol.column);
        const value = operandValue(ctx, right);
        if (value === null) return FALSE_FILTER; // SQL comparison with NULL
        if (op === '=') return { [leftCol.column]: value };
        return { [leftCol.column]: { [MONGO_CMP[op]]: value } };
      }
      if (rightCol && left.kind !== 'column') {
        checkAlias(ctx, rightCol.tableAlias);
        columnOf(ctx, rightCol.column);
        const value = operandValue(ctx, left);
        if (value === null) return FALSE_FILTER;
        const flipped: Record<string, string> = {
          '=': '=', '<>': '<>', '>': '<', '>=': '<=', '<': '>', '<=': '>=',
        };
        const flippedOp = flipped[op];
        if (flippedOp === '=') return { [rightCol.column]: value };
        return { [rightCol.column]: { [MONGO_CMP[flippedOp]]: value } };
      }
      // General form via $expr (lower(), column vs column, param vs param).
      const leftValue = left.kind === 'column' ? undefined : operandValue(ctx, left);
      const rightValue = right.kind === 'column' ? undefined : operandValue(ctx, right);
      if (leftValue === null || rightValue === null) return FALSE_FILTER;
      return {
        $expr: { [MONGO_CMP[op]]: [operandExpr(ctx, left), operandExpr(ctx, right)] },
      };
    }
  }
}

// ---------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------

interface MongoShared {
  database: MongoDatabaseLike;
  transactionRunner: MongoTransactionRunner | null;
  closeFn: () => Promise<void>;
  ensured: Promise<void> | null;
  /** Reserved identity-id blocks per table (see allocateId). */
  idBlocks: Map<string, { next: number; end: number }>;
  idBlockRefills: Map<string, Promise<void>>;
}

export interface MongoDbOptions {
  uri?: string;
  database?: string;
  /** Injected database surface (tests). */
  databaseLike?: MongoDatabaseLike;
  transactionRunner?: MongoTransactionRunner;
  closeFn?: () => Promise<void>;
  /**
   * Mark _primary_meta live on boot (production entrypoint). Import
   * refresh refuses to overwrite a live primary unless forced.
   */
  markLive?: boolean;
}

export class MongoDb implements Db {
  readonly mode = 'mongo' as const;

  constructor(
    private readonly shared: MongoShared,
    private readonly session: unknown = undefined,
  ) {}

  get database(): MongoDatabaseLike {
    return this.shared.database;
  }

  private collection(table: string): MongoCollectionLike {
    return this.shared.database.collection(table);
  }

  private writeOptions(): MongoWriteOptions {
    return this.session === undefined ? {} : { session: this.session };
  }

  async ensureSchema(): Promise<void> {
    if (!this.shared.ensured) {
      this.shared.ensured = ensurePrimarySchema(this.shared.database).catch((error) => {
        this.shared.ensured = null;
        throw error;
      });
    }
    await this.shared.ensured;
  }

  /** Record that this process booted as Mongo primary (cutover marker). */
  async markLive(): Promise<void> {
    await this.ensureSchema();
    const meta = this.collection(PRIMARY_META_COLLECTION);
    const existing = await meta.find({ _id: 'primary' }).toArray();
    const now = new Date();
    if (existing.length === 0) {
      await meta.updateMany(
        { _id: 'primary' },
        {
          $setOnInsert: {
            state: 'live',
            live: true,
            firstLiveAt: now,
            lastBootAt: now,
            source: 'fresh',
          },
        },
        { upsert: true },
      );
    } else if (existing[0].live !== true) {
      await meta.updateMany(
        { _id: 'primary' },
        { $set: { state: 'live', live: true, firstLiveAt: now, lastBootAt: now } },
      );
    } else {
      await meta.updateMany({ _id: 'primary' }, { $set: { lastBootAt: now } });
    }
  }

  async query<T extends SqlRow = SqlRow>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const statement = parseSql(sql, params);
    if (statement.type === 'pragma') {
      const table = mongoTable(statement.table);
      return table.columns.map((column, index) => ({
        cid: index,
        name: column.name,
        type: pgTypeName(column.type),
        notnull: column.nullable ? 0 : 1,
        dflt_value: column.default,
        pk: column.pk,
      })) as unknown as T[];
    }
    if (statement.type !== 'select') {
      throw new UnsupportedSqlError(`query_${statement.type}`);
    }
    return (await this.runSelect(statement, params)) as T[];
  }

  async get<T extends SqlRow = SqlRow>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<RunResult> {
    const statement = parseSql(sql, params);
    switch (statement.type) {
      case 'insert':
        return this.runInsert(statement, params);
      case 'update':
        return this.runUpdate(statement, params);
      case 'delete': {
        const table = mongoTable(statement.table);
        const ctx: CompileContext = { table, alias: null, params };
        const filter = statement.where ? compileWhere(ctx, statement.where) : {};
        const result = await this.collection(table.name).deleteMany(filter, this.writeOptions());
        return { changes: result.deletedCount, lastInsertRowid: 0 };
      }
      case 'ddl':
        await this.runDdl(statement);
        return { changes: 0, lastInsertRowid: 0 };
      default:
        throw new UnsupportedSqlError(`run_${statement.type}`);
    }
  }

  async exec(sql: string): Promise<void> {
    for (const part of splitStatements(sql)) {
      const statement = parseSql(part, []);
      switch (statement.type) {
        case 'ddl':
          await this.runDdl(statement);
          break;
        case 'insert':
        case 'update':
        case 'delete':
          await this.run(part, []);
          break;
        case 'select':
          await this.query(part, []);
          break;
        default:
          throw new UnsupportedSqlError(`exec_${statement.type}`);
      }
    }
  }

  private async runDdl(statement: Extract<Statement, { type: 'ddl' }>): Promise<void> {
    if (statement.table !== null) {
      const table = mongoTable(statement.table); // loud on unknown table
      if (statement.alterColumn !== null) {
        if (!table.columns.some((column) => column.name === statement.alterColumn)) {
          throw new UnsupportedSqlError(
            `alter_unknown_column:${table.name}.${statement.alterColumn}`,
          );
        }
        return; // column already in metadata; documents fill on read
      }
    }
    // CREATE TABLE/INDEX: the full schema ensure covers every table.
    // Inside a transaction index creation is not allowed, and boot
    // already ensured the schema, so this is a no-op there.
    if (this.session === undefined) await this.ensureSchema();
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.session !== undefined) return fn(this);
    if (!this.shared.transactionRunner) {
      throw new Error('mongo_transactions_unavailable');
    }
    await this.ensureSchema();
    return this.shared.transactionRunner(async (session) => fn(new MongoDb(this.shared, session)));
  }

  async close(): Promise<void> {
    await this.shared.closeFn();
  }

  // -- SELECT ---------------------------------------------------------

  private async runSelect(
    statement: Extract<Statement, { type: 'select' }>,
    params: SqlParam[],
  ): Promise<SqlRow[]> {
    const table = mongoTable(statement.table);
    const ctx: CompileContext = { table, alias: statement.alias, params };
    const filter = statement.where ? compileWhere(ctx, statement.where) : {};
    const hasAggregate = statement.items.some((item) => item.kind === 'aggregate');
    const hasStar = statement.items.some((item) => item.kind === 'star');
    if (hasStar && statement.items.length > 1) {
      throw new UnsupportedSqlError('star_with_other_items');
    }
    const limit = statement.limit ? this.limitValue(ctx, statement.limit) : undefined;
    const offset = statement.offset ? this.limitValue(ctx, statement.offset) : undefined;

    if (!hasAggregate && statement.groupBy.length === 0) {
      for (const item of statement.items) {
        if (item.kind === 'column') {
          checkAlias(ctx, item.tableAlias ?? null);
          columnOf(ctx, item.column as string);
        }
      }
      const sort: Record<string, 1 | -1> = {};
      for (const order of statement.orderBy) {
        checkAlias(ctx, order.tableAlias);
        columnOf(ctx, order.name);
        sort[order.name] = order.dir;
      }
      // Projection: a non-star SELECT must not transfer whole
      // documents (apps rows carry trilingual descriptions).
      // SELECT id ... previously shipped the full app document
      // cross-region on every detail/scam-check lookup.
      const projection: Record<string, 0 | 1> | undefined = hasStar
        ? undefined
        : { _id: 0 };
      if (projection) {
        for (const item of statement.items) {
          if (item.kind === 'column') projection[item.column as string] = 1;
        }
      }
      const docs = await this.collection(table.name)
        .find(filter, {
          ...(Object.keys(sort).length > 0 ? { sort } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(offset !== undefined ? { skip: offset } : {}),
          ...(projection ? { projection } : {}),
          ...this.writeOptions(),
        })
        .toArray();
      return docs.map((doc) => {
        const row = primaryDocToRow(table, doc);
        if (hasStar) return row;
        const out: SqlRow = {};
        for (const item of statement.items) {
          checkAlias(ctx, item.tableAlias ?? null);
          columnOf(ctx, item.column as string);
          const value = row[item.column as string];
          out[item.alias as string] =
            item.lower && typeof value === 'string' ? value.toLowerCase() : value;
        }
        return out;
      });
    }

    return this.runAggregateSelect(statement, ctx, filter, limit, offset);
  }

  private limitValue(ctx: CompileContext, operand: Operand): number {
    const value = operandValue(ctx, operand);
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new UnsupportedSqlError('limit_value');
    }
    return value;
  }

  private async runAggregateSelect(
    statement: Extract<Statement, { type: 'select' }>,
    ctx: CompileContext,
    filter: Document,
    limit: number | undefined,
    offset: number | undefined,
  ): Promise<SqlRow[]> {
    const table = ctx.table;
    const groupKeys = statement.groupBy;
    const groupId: Record<string, unknown> = {};
    groupKeys.forEach((key, index) => {
      columnOf(ctx, key.column);
      groupId[`k${index}`] = key.lower
        ? { $toLower: { $ifNull: [`$${key.column}`, ''] } }
        : { $ifNull: [`$${key.column}`, null] };
    });

    const group: Document = { _id: groupKeys.length > 0 ? groupId : null };
    const project: Document = { _id: 0 };
    groupKeys.forEach((key, index) => {
      // Projected under a scratch name; renamed after the query.
      project[`__g${index}`] = `$_id.k${index}`;
    });

    for (const item of statement.items) {
      if (item.kind === 'column') {
        checkAlias(ctx, item.tableAlias ?? null);
        const keyIndex = groupKeys.findIndex(
          (key) => key.column === item.column && key.lower === Boolean(item.lower),
        );
        if (keyIndex === -1) {
          throw new UnsupportedSqlError(`non_grouped_column:${item.column}`);
        }
        project[item.alias as string] = `$_id.k${keyIndex}`;
        continue;
      }
      if (item.kind !== 'aggregate') throw new UnsupportedSqlError('aggregate_item');
      const alias = item.alias as string;
      const scratch = `__a_${alias}`;
      if (item.caseWhere) {
        group[scratch] = { $sum: { $cond: [whereToExpr(ctx, item.caseWhere), 1, 0] } };
        project[alias] = item.coalesceZero
          ? { $ifNull: [`$${scratch}`, 0] }
          : `$${scratch}`;
        continue;
      }
      if (!item.column) {
        group[scratch] = { $sum: 1 }; // COUNT(*)
        project[alias] = `$${scratch}`;
        continue;
      }
      checkAlias(ctx, item.tableAlias ?? null);
      columnOf(ctx, item.column);
      const ref = `$${item.column}`;
      switch (item.fn) {
        case 'count':
          if (item.distinct) {
            group[scratch] = { $addToSet: { $ifNull: [ref, null] } };
            project[alias] = {
              $size: {
                $filter: {
                  input: `$${scratch}`,
                  as: 'v',
                  cond: { $ne: ['$$v', null] },
                },
              },
            };
          } else {
            group[scratch] = { $sum: { $cond: [{ $ne: [{ $ifNull: [ref, null] }, null] }, 1, 0] } };
            project[alias] = `$${scratch}`;
          }
          break;
        case 'avg':
          group[scratch] = { $avg: ref };
          project[alias] = `$${scratch}`;
          break;
        case 'sum':
          group[scratch] = { $sum: ref };
          project[alias] = item.coalesceZero ? { $ifNull: [`$${scratch}`, 0] } : `$${scratch}`;
          break;
        case 'min':
        case 'max':
          // SQL MIN/MAX ignore NULLs; MongoDB's accumulators treat
          // null as the lowest BSON value. Push then filter nulls so
          // both engines agree (groups here are catalog-scale).
          group[scratch] = { $push: { $ifNull: [ref, null] } };
          project[alias] = {
            [item.fn === 'min' ? '$min' : '$max']: {
              $filter: { input: `$${scratch}`, cond: { $ne: ['$$this', null] } },
            },
          };
          break;
        default:
          throw new UnsupportedSqlError('aggregate_fn');
      }
    }

    const pipeline: Document[] = [{ $match: filter }, { $group: group }, { $project: project }];
    if (statement.orderBy.length > 0) {
      const sort: Record<string, 1 | -1> = {};
      for (const order of statement.orderBy) {
        const aliasItem = statement.items.find((item) => item.alias === order.name);
        if (aliasItem) {
          sort[order.name] = order.dir;
        } else {
          const keyIndex = groupKeys.findIndex((key) => key.column === order.name);
          if (keyIndex === -1) throw new UnsupportedSqlError(`order_by:${order.name}`);
          sort[`__g${keyIndex}`] = order.dir;
        }
      }
      pipeline.push({ $sort: sort });
    } else if (groupKeys.length > 0) {
      const sort: Record<string, 1 | -1> = {};
      groupKeys.forEach((_, index) => {
        sort[`__g${index}`] = 1;
      });
      pipeline.push({ $sort: sort });
    }
    if (offset !== undefined && offset > 0) pipeline.push({ $skip: offset });
    if (limit !== undefined) pipeline.push({ $limit: limit });

    const docs = await this.collection(table.name)
      .aggregate(pipeline, this.writeOptions())
      .toArray();

    const rows = docs.map((doc) => {
      const out: SqlRow = {};
      for (const item of statement.items) {
        const alias = item.alias as string;
        out[alias] = bsonToJs(doc[alias] ?? null);
      }
      return out;
    });

    if (groupKeys.length === 0 && rows.length === 0) {
      // SQL aggregate without GROUP BY returns one row on empty input.
      const out: SqlRow = {};
      for (const item of statement.items) {
        if (item.kind !== 'aggregate') throw new UnsupportedSqlError('aggregate_item');
        out[item.alias as string] =
          item.fn === 'count' || item.caseWhere || item.coalesceZero ? 0 : null;
      }
      return [out];
    }
    return rows;
  }

  // -- INSERT ---------------------------------------------------------

  /**
   * Identity allocation. Outside a transaction ids are reserved
   * in blocks of 32 with one atomic $inc, then handed out
   * locally: previously every insert (each app-page view!)
   * paid two sequential cross-region round-trips (sequence
   * $inc + collision probe) before the insert itself. Boot
   * schema-ensure repairs sequences to the table max, explicit
   * ids bump the sequence, and a duplicate-key on insert still
   * repairs + retries (runInsert), so a block can only collide
   * if rows were imported behind this process's back — handled
   * by that retry. Gaps after restart/rollback are normal
   * identity semantics. Inside a transaction the per-id path
   * below stays: a block refill inside a session could roll
   * back under ids already handed to other writers.
   */
  private async allocateId(table: MongoTable): Promise<number> {
    if (this.session === undefined) {
      for (;;) {
        const block = this.shared.idBlocks.get(table.name);
        if (block && block.next <= block.end) {
          const value = block.next;
          block.next += 1;
          return value;
        }
        let refill = this.shared.idBlockRefills.get(table.name);
        if (!refill) {
          refill = (async () => {
            const doc = await this.collection(SEQUENCES_COLLECTION).findOneAndUpdate(
              { _id: table.name },
              { $inc: { value: Long.fromNumber(32) } },
              { upsert: true, returnDocument: 'after' },
            );
            const end = doc ? bsonToJs(doc.value) : null;
            if (typeof end !== 'number') {
              throw new Error(`mongo_sequence_failed:${table.name}`);
            }
            this.shared.idBlocks.set(table.name, { next: end - 31, end });
          })().finally(() => {
            if (this.shared.idBlockRefills.get(table.name) === refill) {
              this.shared.idBlockRefills.delete(table.name);
            }
          });
          this.shared.idBlockRefills.set(table.name, refill);
        }
        await refill;
      }
    }
    const identity = identityColumn(table);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const doc = await this.collection(SEQUENCES_COLLECTION).findOneAndUpdate(
        { _id: table.name },
        { $inc: { value: Long.fromNumber(1) } },
        { upsert: true, returnDocument: 'after', ...this.writeOptions() },
      );
      const value = doc ? bsonToJs(doc.value) : null;
      if (typeof value !== 'number') throw new Error(`mongo_sequence_failed:${table.name}`);
      if (!identity) return value;
      // A lagging sequence (e.g. created before an import populated
      // the table) must never hand out a live id: detect the collision
      // here, repair the sequence to the imported max, and retry
      // instead of crashing the insert on a duplicate key.
      const existing = await this.collection(table.name)
        .find(
          {
            $or: [
              { [identity.name]: coerceColumnValue(identity, value) },
              { _id: primaryDocId(table, { [identity.name]: value }) },
            ],
          },
          { limit: 1, projection: { _id: 1 }, ...this.writeOptions() },
        )
        .toArray();
      if (existing.length === 0) return value;
      const top = await this.collection(table.name)
        .aggregate(
          [{ $group: { _id: null, max: { $max: `$${identity.name}` } } }],
          this.writeOptions(),
        )
        .toArray();
      const max = top.length > 0 ? bsonToJs(top[0].max) : null;
      await this.bumpSequence(table, typeof max === 'number' ? max : value);
    }
    throw new Error(`mongo_sequence_failed:${table.name}`);
  }

  /**
   * True when a document already occupies this row's deterministic
   * _id, primary key, or any non-null unique column. Imported rows
   * may carry a non-deterministic _id (or vice versa), so all three
   * are checked — INSERT OR IGNORE must be a no-op for an existing
   * row, never a duplicate-key crash at boot.
   */
  private async hasInsertConflict(
    table: MongoTable,
    row: Record<string, unknown>,
    doc: Document,
  ): Promise<boolean> {
    const filters: Document[] = [{ _id: doc._id }];
    const pk = primaryKeyColumns(table);
    if (pk.length > 0 && pk.every((column) => row[column.name] !== null && row[column.name] !== undefined)) {
      filters.push(
        Object.fromEntries(
          pk.map((column) => [column.name, coerceColumnValue(column, row[column.name])]),
        ),
      );
    }
    for (const column of table.columns) {
      if (!column.unique) continue;
      const value = row[column.name];
      if (value === null || value === undefined) continue;
      filters.push({ [column.name]: coerceColumnValue(column, value) });
    }
    const existing = await this.collection(table.name)
      .find({ $or: filters }, { limit: 1, projection: { _id: 1 }, ...this.writeOptions() })
      .toArray();
    return existing.length > 0;
  }

  private async bumpSequence(table: MongoTable, id: number): Promise<void> {
    await this.collection(SEQUENCES_COLLECTION).updateMany(
      { _id: table.name },
      { $max: { value: Long.fromNumber(id) } },
      { upsert: true, ...this.writeOptions() },
    );
  }

  private async runInsert(
    statement: Extract<Statement, { type: 'insert' }>,
    params: SqlParam[],
  ): Promise<RunResult> {
    const table = mongoTable(statement.table);
    const ctx: CompileContext = { table, alias: null, params };
    const row: Record<string, unknown> = {};
    statement.columns.forEach((name, index) => {
      columnOf(ctx, name);
      if (name in row) throw new UnsupportedSqlError(`duplicate_insert_column:${name}`);
      const operand = statement.values[index];
      if (operand.kind === 'column') throw new UnsupportedSqlError('insert_column_value');
      row[name] = operandValue(ctx, operand);
    });

    const identity = identityColumn(table);
    let allocatedId = 0;
    let identityAllocated = false;
    if (identity) {
      const provided = row[identity.name];
      if (provided === null || provided === undefined) {
        allocatedId = await this.allocateId(table);
        row[identity.name] = allocatedId;
        identityAllocated = true;
      } else {
        allocatedId = Number(provided);
        await this.bumpSequence(table, allocatedId);
      }
    }
    // Fill defaults + validate NOT NULL.
    for (const column of table.columns) {
      if (row[column.name] === undefined) row[column.name] = column.default;
      if (row[column.name] === null && !column.nullable) {
        if (statement.orIgnore && !statement.onConflict) {
          return { changes: 0, lastInsertRowid: 0 };
        }
        throw new Error(`mongo_not_null:${table.name}.${column.name}`);
      }
    }
    let doc = rowToPrimaryDoc(table, row);

    if (statement.onConflict) {
      return this.runUpsert(statement, ctx, table, row, doc, allocatedId);
    }

    // INSERT OR IGNORE over an imported/existing row is a no-op.
    // Pre-check instead of relying solely on catching E11000: the
    // existing document may carry a different _id than the
    // deterministic one computed here (import/upsert history), and
    // inside a transaction a duplicate-key error would abort it.
    if (statement.orIgnore && (await this.hasInsertConflict(table, row, doc))) {
      return { changes: 0, lastInsertRowid: 0 };
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.collection(table.name).insertOne(doc, this.writeOptions());
        break;
      } catch (error) {
        if (statement.orIgnore && isDuplicateKeyError(error)) {
          return { changes: 0, lastInsertRowid: 0 };
        }
        // Allocated identity collided with an imported row despite
        // the sequence checks (concurrent import/boot race): repair
        // by allocating the next free id and retry, rather than
        // crashing startup. Explicit-id inserts still fail loudly.
        if (
          identity &&
          identityAllocated &&
          isDuplicateKeyError(error) &&
          attempt < 3 &&
          this.session === undefined
        ) {
          // Rows landed behind this process (import): drop the
          // reserved block, repair the sequence to the live max,
          // then allocate above it instead of walking collisions.
          this.shared.idBlocks.delete(table.name);
          if (identity) {
            const top = await this.collection(table.name)
              .aggregate([{ $group: { _id: null, max: { $max: `$${identity.name}` } } }])
              .toArray();
            const max = top.length > 0 ? bsonToJs(top[0].max) : null;
            if (typeof max === 'number') await this.bumpSequence(table, max);
          }
          allocatedId = await this.allocateId(table);
          row[identity.name] = allocatedId;
          doc = rowToPrimaryDoc(table, row);
          if (await this.hasInsertConflict(table, row, doc)) continue;
          continue;
        }
        throw error;
      }
    }
    return { changes: 1, lastInsertRowid: identity ? allocatedId : 0 };
  }

  private async runUpsert(
    statement: Extract<Statement, { type: 'insert' }>,
    ctx: CompileContext,
    table: MongoTable,
    row: Record<string, unknown>,
    doc: Document,
    allocatedId: number,
  ): Promise<RunResult> {
    const conflict = statement.onConflict as { column: string; assignments: Assignment[] };
    const conflictColumn = columnOf(ctx, conflict.column);
    if (!conflictColumn.unique && conflictColumn.pk === 0) {
      throw new UnsupportedSqlError(`on_conflict_not_unique:${conflict.column}`);
    }
    const conflictValue = row[conflict.column];
    if (conflictValue === null || conflictValue === undefined) {
      throw new UnsupportedSqlError('on_conflict_null');
    }

    if (conflict.assignments.length === 0) {
      // ON CONFLICT DO NOTHING
      if (await this.hasInsertConflict(table, row, doc)) {
        return { changes: 0, lastInsertRowid: 0 };
      }
      try {
        await this.collection(table.name).insertOne(doc, this.writeOptions());
        return { changes: 1, lastInsertRowid: allocatedId };
      } catch (error) {
        if (isDuplicateKeyError(error)) return { changes: 0, lastInsertRowid: 0 };
        throw error;
      }
    }

    const set: Document = {};
    const inc: Document = {};
    const incAmounts = new Map<string, number>();
    const unset: Document = {};
    const assigned = new Set<string>();
    for (const assignment of conflict.assignments) {
      const column = columnOf(ctx, assignment.column);
      assigned.add(assignment.column);
      const expr = assignment.expr;
      if (expr.kind === 'excluded') {
        const value = row[expr.column];
        if (value === null && column.unique && column.nullable) unset[column.name] = '';
        else set[column.name] = coerceColumnValue(column, value ?? null);
      } else if (expr.kind === 'arith') {
        if (expr.column !== assignment.column) {
          throw new UnsupportedSqlError('upsert_arith_other_column');
        }
        const amount = operandValue(ctx, expr.operand);
        if (typeof amount !== 'number') throw new UnsupportedSqlError('upsert_arith_amount');
        const delta = expr.op === '+' ? amount : -amount;
        inc[column.name] = coerceColumnValue(column, delta);
        incAmounts.set(column.name, delta);
      } else if (expr.operand.kind === 'column') {
        throw new UnsupportedSqlError('upsert_column_expr');
      } else {
        const value = operandValue(ctx, expr.operand);
        if (value === null && column.unique && column.nullable) unset[column.name] = '';
        else set[column.name] = coerceColumnValue(column, value);
      }
    }
    const setOnInsert: Document = {};
    for (const [key, value] of Object.entries(doc)) {
      // Keep the deterministic _id on the insert path. Omitting it
      // let MongoDB generate an ObjectId, so later inserts for the
      // same primary key computed a different _id and collided on
      // the PK index instead of matching the existing document.
      if (key === '_id') {
        setOnInsert._id = value;
        continue;
      }
      if (assigned.has(key) && !(key in inc)) continue;
      if (key in inc) {
        // findOneAndUpdate applies $setOnInsert and $inc together on
        // the insert path; offset so the inserted row equals VALUES.
        const column = columnOf(ctx, key);
        const insertValue = Number(row[key] ?? 0);
        setOnInsert[key] = coerceColumnValue(
          column,
          insertValue - (incAmounts.get(key) ?? 0),
        );
      } else {
        setOnInsert[key] = value;
      }
    }
    const update: Document = { $setOnInsert: setOnInsert };
    if (Object.keys(set).length > 0) update.$set = set;
    if (Object.keys(inc).length > 0) update.$inc = inc;
    if (Object.keys(unset).length > 0) update.$unset = unset;

    const before = await this.collection(table.name).findOneAndUpdate(
      { [conflict.column]: coerceColumnValue(conflictColumn, conflictValue) },
      update,
      { upsert: true, returnDocument: 'before', ...this.writeOptions() },
    );
    const identity = identityColumn(table);
    const existingId =
      before && identity ? Number(bsonToJs(before[identity.name]) ?? 0) : allocatedId;
    return { changes: 1, lastInsertRowid: identity ? existingId : 0 };
  }

  // -- UPDATE ---------------------------------------------------------

  private async runUpdate(
    statement: Extract<Statement, { type: 'update' }>,
    params: SqlParam[],
  ): Promise<RunResult> {
    const table = mongoTable(statement.table);
    const ctx: CompileContext = { table, alias: null, params };
    const filter = statement.where ? compileWhere(ctx, statement.where) : {};

    const set: Document = {};
    const unset: Document = {};
    const pipelineSet: Document = {};
    let usePipeline = false;

    for (const assignment of statement.assignments) {
      const column = columnOf(ctx, assignment.column);
      const expr = assignment.expr;
      if (expr.kind === 'excluded') throw new UnsupportedSqlError('update_excluded');
      if (expr.kind === 'arith') {
        checkAlias(ctx, expr.tableAlias);
        columnOf(ctx, expr.column);
        const amount = operandValue(ctx, expr.operand);
        if (typeof amount !== 'number') throw new UnsupportedSqlError('update_arith_amount');
        usePipeline = true;
        pipelineSet[column.name] = {
          [expr.op === '+' ? '$add' : '$subtract']: [
            { $ifNull: [`$${expr.column}`, 0] },
            amount,
          ],
        };
        continue;
      }
      const operand = expr.operand;
      if (operand.kind === 'column') {
        checkAlias(ctx, operand.tableAlias);
        columnOf(ctx, operand.column);
        usePipeline = true;
        pipelineSet[column.name] = operand.lower
          ? { $toLower: { $ifNull: [`$${operand.column}`, ''] } }
          : { $ifNull: [`$${operand.column}`, null] };
        continue;
      }
      const value = operandValue(ctx, operand);
      if (value === null && !column.nullable) {
        throw new Error(`mongo_not_null:${table.name}.${column.name}`);
      }
      if (value === null && column.unique && column.nullable) {
        unset[column.name] = '';
      } else {
        set[column.name] = coerceColumnValue(column, value);
      }
    }

    let update: Document | Document[];
    if (usePipeline) {
      const stages: Document[] = [];
      const merged: Document = { ...pipelineSet };
      for (const [key, value] of Object.entries(set)) merged[key] = { $literal: value };
      if (Object.keys(merged).length > 0) stages.push({ $set: merged });
      const unsetKeys = Object.keys(unset);
      if (unsetKeys.length > 0) stages.push({ $unset: unsetKeys });
      update = stages;
    } else {
      update = {};
      if (Object.keys(set).length > 0) update.$set = set;
      if (Object.keys(unset).length > 0) update.$unset = unset;
      if (Object.keys(update).length === 0) update = { $set: {} };
    }

    const result = await this.collection(table.name).updateMany(
      filter,
      update,
      this.writeOptions(),
    );
    return { changes: result.matchedCount, lastInsertRowid: 0 };
  }
}

/** Aggregation boolean expression form of a WHERE (for SUM(CASE...)). */
function whereToExpr(ctx: CompileContext, expr: WhereExpr): unknown {
  switch (expr.kind) {
    case 'and':
      return { $and: expr.parts.map((part) => whereToExpr(ctx, part)) };
    case 'or':
      return { $or: expr.parts.map((part) => whereToExpr(ctx, part)) };
    case 'not':
      return { $not: [whereToExpr(ctx, expr.expr)] };
    case 'isnull':
      return expr.negated
        ? { $ne: [operandExpr(ctx, expr.operand), null] }
        : { $eq: [operandExpr(ctx, expr.operand), null] };
    case 'in': {
      const values = expr.values
        .map((value) => operandValue(ctx, value))
        .filter((value) => value !== null);
      const inner = { $in: [operandExpr(ctx, expr.operand), values] };
      return expr.negated ? { $not: [inner] } : inner;
    }
    case 'cmp': {
      const leftValue = expr.left.kind === 'column' ? undefined : operandValue(ctx, expr.left);
      const rightValue = expr.right.kind === 'column' ? undefined : operandValue(ctx, expr.right);
      if (leftValue === null || rightValue === null) return false;
      return { [MONGO_CMP[expr.op]]: [operandExpr(ctx, expr.left), operandExpr(ctx, expr.right)] };
    }
  }
}

// ---------------------------------------------------------------------
// Real driver wrapper
// ---------------------------------------------------------------------

class RealMongoCollection implements MongoCollectionLike {
  constructor(private readonly collection: Collection<Document>) {}

  private session(options?: MongoWriteOptions): { session?: ClientSession } {
    return options?.session ? { session: options.session as ClientSession } : {};
  }

  find(filter: Document, options?: MongoFindOptions): { toArray(): Promise<Document[]> } {
    let cursor = this.collection.find(filter, {
      ...this.session(options),
      ...(options?.projection ? { projection: options.projection } : {}),
    });
    if (options?.sort) cursor = cursor.sort(options.sort);
    if (options?.skip) cursor = cursor.skip(options.skip);
    if (options?.limit !== undefined) cursor = cursor.limit(options.limit);
    return cursor;
  }

  aggregate(
    pipeline: Document[],
    options?: MongoWriteOptions,
  ): { toArray(): Promise<Document[]> } {
    return this.collection.aggregate(pipeline, this.session(options));
  }

  async insertOne(doc: Document, options?: MongoWriteOptions): Promise<{ insertedId: unknown }> {
    const result = await this.collection.insertOne(doc, this.session(options));
    return { insertedId: result.insertedId };
  }

  async updateMany(
    filter: Document,
    update: Document | Document[],
    options?: MongoWriteOptions,
  ): Promise<{ matchedCount: number; modifiedCount: number; upsertedCount: number }> {
    const result = await this.collection.updateMany(filter, update as Document, {
      ...this.session(options),
      ...(options?.upsert ? { upsert: true } : {}),
    });
    return {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      upsertedCount: result.upsertedCount,
    };
  }

  async deleteMany(
    filter: Document,
    options?: MongoWriteOptions,
  ): Promise<{ deletedCount: number }> {
    const result = await this.collection.deleteMany(filter, this.session(options));
    return { deletedCount: result.deletedCount };
  }

  async findOneAndUpdate(
    filter: Document,
    update: Document | Document[],
    options?: MongoUpdateOptions,
  ): Promise<Document | null> {
    return this.collection.findOneAndUpdate(filter, update as Document, {
      ...this.session(options),
      ...(options?.upsert ? { upsert: true } : {}),
      returnDocument: options?.returnDocument ?? 'after',
    });
  }

  async bulkWrite(
    ops: MongoBulkOperation[],
    options?: MongoWriteOptions,
  ): Promise<MongoBulkResult> {
    if (ops.length === 0) {
      return { insertedCount: 0, modifiedCount: 0, deletedCount: 0, upsertedCount: 0 };
    }
    const result = await this.collection.bulkWrite(
      ops as Parameters<Collection<Document>['bulkWrite']>[0],
      { ordered: false, ...this.session(options) },
    );
    return {
      insertedCount: result.insertedCount,
      modifiedCount: result.modifiedCount,
      deletedCount: result.deletedCount,
      upsertedCount: result.upsertedCount,
    };
  }

  async createIndex(keys: Record<string, 1 | -1>, options: MongoIndexOptions): Promise<string> {
    return this.collection.createIndex(keys, {
      name: options.name,
      ...(options.unique ? { unique: true } : {}),
      ...(options.sparse ? { sparse: true } : {}),
      ...(options.partialFilterExpression ? { partialFilterExpression: options.partialFilterExpression } : {}),
      ...(options.collation ? { collation: options.collation } : {}),
    });
  }

  async countDocuments(filter: Document = {}, options?: MongoWriteOptions): Promise<number> {
    return this.collection.countDocuments(filter, this.session(options));
  }

  async listIndexes(): Promise<MongoIndexInfo[]> {
    const indexes = await this.collection.indexes();
    return indexes.map((index) => ({
      name: String(index.name ?? ''),
      keys: (index.key ?? {}) as Record<string, unknown>,
      unique: index.unique === true,
      sparse: index.sparse === true,
    }));
  }

  async listSearchIndexes(): Promise<MongoSearchIndexInfo[] | null> {
    try {
      const indexes = await this.collection.listSearchIndexes().toArray();
      return indexes.map((index) => {
        const record = index as unknown as Record<string, unknown>;
        return {
          name: String(record.name ?? ''),
          status: typeof record.status === 'string' ? record.status : null,
          type: typeof record.type === 'string' ? record.type : null,
        };
      });
    } catch {
      // Non-Atlas deployments / collections without search indexes:
      // diagnostics reports null instead of failing the whole call.
      return null;
    }
  }
}

export class RealMongoDatabase implements MongoDatabaseLike {
  constructor(private readonly client: MongoClient, private readonly databaseName: string) {}

  collection(name: string): MongoCollectionLike {
    return new RealMongoCollection(this.client.db(this.databaseName).collection<Document>(name));
  }

  async listCollectionNames(): Promise<string[]> {
    const collections = await this.client
      .db(this.databaseName)
      .listCollections({}, { nameOnly: true })
      .toArray();
    return collections.map((collection) => collection.name);
  }

  async createCollection(name: string): Promise<void> {
    try {
      await this.client.db(this.databaseName).createCollection(name);
    } catch (error) {
      // Concurrent boot race: another process created it first.
      if ((error as { code?: unknown }).code !== 48) throw error;
    }
  }

  async dropCollection(name: string): Promise<boolean> {
    try {
      return await this.client.db(this.databaseName).dropCollection(name);
    } catch (error) {
      if ((error as { code?: unknown }).code === 26) return false; // NamespaceNotFound
      throw error;
    }
  }
}

/**
 * Transaction runner over a real client: snapshot read concern +
 * majority write concern, matching the store adapter. The callback
 * may be retried by the driver on transient errors, so it must be
 * idempotent (upserts / deterministic ids, no external side effects).
 */
export function createMongoTransactionRunner(client: MongoClient): MongoTransactionRunner {
  return async (fn) => {
    const session = client.startSession();
    try {
      let result: unknown;
      await session.withTransaction(
        async () => {
          result = await fn(session);
        },
        {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
        },
      );
      return result as never;
    } finally {
      await session.endSession();
    }
  };
}

/**
 * Shared-client registry: the store adapter and the mongo-primary
 * service both connect with the same URI/database in one process, so
 * they share one MongoClient/pool instead of opening duplicates
 * against the Atlas M0 connection cap. Each connect() returns a
 * refcounted handle; the underlying client closes only when the last
 * handle closes, and each handle's close() is idempotent.
 * Replication adopts this helper too; semantic search keeps its own
 * client because it needs promoted JS numbers for vector scores.)
 */
const sharedClients = new Map<
  string,
  { client: MongoClient; database: RealMongoDatabase; refs: number }
>();

export function connectMongoDatabase(
  uri: string,
  database: string,
): { database: MongoDatabaseLike; client: MongoClient; close: () => Promise<void> } {
  const key = `${database}\n${uri}`;
  let shared = sharedClients.get(key);
  if (!shared) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 10_000,
      connectTimeoutMS: 10_000,
      // Security-context refresh fans out 8 parallel queries;
      // a pool of 5 queued the tail behind cross-region RTTs.
      maxPoolSize: 10,
      minPoolSize: 2,
      // Keep BSON wrappers so type round-trips and checksums see the
      // stored types (same guard as the replica target).
      promoteValues: false,
    });
    shared = { client, database: new RealMongoDatabase(client, database), refs: 0 };
    sharedClients.set(key, shared);
  }
  shared.refs += 1;
  let closed = false;
  return {
    database: shared.database,
    client: shared.client,
    close: async () => {
      if (closed) return;
      closed = true;
      shared.refs -= 1;
      if (shared.refs <= 0) {
        sharedClients.delete(key);
        await shared.client.close();
      }
    },
  };
}

export async function createMongoDb(options: MongoDbOptions): Promise<MongoDb> {
  let database = options.databaseLike;
  let transactionRunner = options.transactionRunner ?? null;
  let closeFn = options.closeFn ?? (async () => {});
  if (!database) {
    if (!options.uri) {
      throw new Error('DB_MODE=mongo requires MONGODB_URI to be set');
    }
    const connected = connectMongoDatabase(options.uri, options.database ?? 'minibazaar');
    database = connected.database;
    closeFn = connected.close;
    transactionRunner = createMongoTransactionRunner(connected.client);
  }
  const db = new MongoDb({
    database,
    transactionRunner,
    closeFn,
    ensured: null,
    idBlocks: new Map(),
    idBlockRefills: new Map(),
  });
  await db.ensureSchema();
  if (options.markLive) await db.markLive();
  return db;
}
