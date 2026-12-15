import { Binary, Decimal128, Double, Int32, Long, type Document } from 'mongodb';
import type {
  MongoBulkOperation,
  MongoBulkResult,
  MongoCollectionLike,
  MongoDatabaseLike,
  MongoFindOptions,
  MongoIndexOptions,
  MongoTransactionRunner,
  MongoUpdateOptions,
  MongoWriteOptions,
} from './mongo-db.js';

/**
 * In-memory fake of the narrow MongoDB surface the primary adapter
 * uses, for tests only. It implements the exact filter, aggregation,
 * update and index semantics the adapter relies on — including
 * unique/sparse index enforcement and transaction snapshot/rollback —
 * so adapter tests exercise real behaviour without downloading a
 * mongod binary. It is not a general MongoDB emulator: unsupported
 * operators throw loudly instead of approximating.
 */

interface FakeIndex {
  name: string;
  keys: Record<string, 1 | -1>;
  unique: boolean;
  sparse: boolean;
  partialFilterExpression?: Record<string, unknown>;
}

interface FakeCollectionState {
  docs: Document[];
  indexes: FakeIndex[];
}

function cloneValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Int32) return new Int32(value.valueOf());
  if (value instanceof Long) return Long.fromString(value.toString());
  if (value instanceof Double) return new Double(value.valueOf());
  if (value instanceof Decimal128) return Decimal128.fromString(value.toString());
  if (value instanceof Binary) return new Binary(Buffer.from(value.buffer));
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(cloneValue);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, cloneValue(v)]),
    );
  }
  return value;
}

function cloneDoc(doc: Document): Document {
  return cloneValue(doc) as Document;
}

/** Numeric view of a BSON/JS number, or null when not numeric. */
function numeric(value: unknown): number | null {
  if (typeof value === 'number') return value;
  if (value instanceof Int32 || value instanceof Double) return value.valueOf();
  if (value instanceof Long) return value.toNumber();
  if (value instanceof Decimal128) return Number(value.toString());
  return null;
}

/**
 * BSON-ish ordering: null/missing < number < string < boolean < date.
 * Numbers compare across Int32/Long/Double/JS number.
 */
export function compareBson(a: unknown, b: unknown): number {
  const rank = (value: unknown): number => {
    if (value === null || value === undefined) return 0;
    if (numeric(value) !== null) return 1;
    if (typeof value === 'string') return 2;
    if (typeof value === 'boolean') return 3;
    if (value instanceof Date) return 4;
    return 5;
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return 0;
  if (ra === 1) {
    const na = numeric(a) as number;
    const nb = numeric(b) as number;
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  if (ra === 2) return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0;
  if (ra === 3) return a === b ? 0 : a ? 1 : -1;
  if (ra === 4) return (a as Date).getTime() - (b as Date).getTime();
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function bsonEqual(a: unknown, b: unknown): boolean {
  return compareBson(a, b) === 0;
}

function getPath(doc: Document, path: string): unknown {
  let current: unknown = doc;
  for (const part of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function setPath(doc: Document, path: string, value: unknown): void {
  const parts = path.split('.');
  let current: Record<string, unknown> = doc;
  for (const part of parts.slice(0, -1)) {
    if (typeof current[part] !== 'object' || current[part] === null) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function unsetPath(doc: Document, path: string): void {
  const parts = path.split('.');
  let current: unknown = doc;
  for (const part of parts.slice(0, -1)) {
    if (current === null || typeof current !== 'object') return;
    current = (current as Record<string, unknown>)[part];
  }
  if (current && typeof current === 'object') {
    delete (current as Record<string, unknown>)[parts[parts.length - 1]];
  }
}

// ---------------------------------------------------------------------
// Filter matching
// ---------------------------------------------------------------------

function matchFieldCondition(value: unknown, condition: unknown): boolean {
  if (
    condition === null ||
    typeof condition !== 'object' ||
    condition instanceof Int32 ||
    condition instanceof Long ||
    condition instanceof Double ||
    condition instanceof Date ||
    Array.isArray(condition)
  ) {
    // Equality; {field: null} also matches a missing field.
    if (condition === null) return value === null || value === undefined;
    return bsonEqual(value, condition);
  }
  const ops = condition as Record<string, unknown>;
  for (const [op, arg] of Object.entries(ops)) {
    switch (op) {
      case '$eq':
        if (!bsonEqual(value ?? null, arg)) return false;
        break;
      case '$ne':
        if (arg === null) {
          if (value === null || value === undefined) return false;
        } else if (bsonEqual(value, arg)) return false;
        break;
      case '$gt':
        if (value === undefined || compareBson(value, arg) <= 0) return false;
        break;
      case '$gte':
        if (value === undefined || compareBson(value, arg) < 0) return false;
        break;
      case '$lt':
        if (value === undefined || compareBson(value, arg) >= 0) return false;
        break;
      case '$lte':
        if (value === undefined || compareBson(value, arg) > 0) return false;
        break;
      case '$in':
        if (!(arg as unknown[]).some((item) => bsonEqual(value ?? null, item))) return false;
        break;
      case '$nin':
        if ((arg as unknown[]).some((item) => bsonEqual(value ?? null, item))) return false;
        break;
      case '$exists':
        if ((value !== undefined) !== Boolean(arg)) return false;
        break;
      default:
        throw new Error(`fake_mongo_unsupported_filter_op:${op}`);
    }
  }
  return true;
}

export function matchFilter(doc: Document, filter: Document): boolean {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$and') {
      if (!(condition as Document[]).every((part) => matchFilter(doc, part))) return false;
    } else if (key === '$or') {
      if (!(condition as Document[]).some((part) => matchFilter(doc, part))) return false;
    } else if (key === '$nor') {
      if ((condition as Document[]).some((part) => matchFilter(doc, part))) return false;
    } else if (key === '$expr') {
      if (!evalExpr(doc, condition, {})) return false;
    } else if (!matchFieldCondition(getPath(doc, key), condition)) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------
// Aggregation expression evaluation
// ---------------------------------------------------------------------

function evalExpr(doc: Document, expr: unknown, vars: Record<string, unknown>): unknown {
  if (typeof expr === 'string') {
    if (expr.startsWith('$$')) return vars[expr.slice(2)];
    if (expr.startsWith('$')) {
      const value = getPath(doc, expr.slice(1));
      return value === undefined ? null : value;
    }
    return expr;
  }
  if (expr === null || typeof expr !== 'object') return expr;
  if (
    expr instanceof Int32 ||
    expr instanceof Long ||
    expr instanceof Double ||
    expr instanceof Decimal128 ||
    expr instanceof Date ||
    expr instanceof Binary
  ) {
    return expr;
  }
  if (Array.isArray(expr)) return expr.map((item) => evalExpr(doc, item, vars));
  const entries = Object.entries(expr as Record<string, unknown>);
  if (entries.length === 1 && entries[0][0].startsWith('$')) {
    const [op, arg] = entries[0];
    const args = Array.isArray(arg) ? arg : [arg];
    const values = () => args.map((item) => evalExpr(doc, item, vars));
    switch (op) {
      case '$literal':
        return arg;
      case '$ifNull': {
        const [value, fallback] = values();
        return value === null || value === undefined ? fallback : value;
      }
      case '$toLower': {
        const [value] = values();
        return typeof value === 'string' ? value.toLowerCase() : '';
      }
      case '$eq': { const [a, b] = values(); return bsonEqual(a ?? null, b ?? null); }
      case '$ne': { const [a, b] = values(); return !bsonEqual(a ?? null, b ?? null); }
      case '$gt': { const [a, b] = values(); return compareBson(a, b) > 0; }
      case '$gte': { const [a, b] = values(); return compareBson(a, b) >= 0; }
      case '$lt': { const [a, b] = values(); return compareBson(a, b) < 0; }
      case '$lte': { const [a, b] = values(); return compareBson(a, b) <= 0; }
      case '$and':
        return args.every((item) => Boolean(evalExpr(doc, item, vars)));
      case '$or':
        return args.some((item) => Boolean(evalExpr(doc, item, vars)));
      case '$not':
        return !evalExpr(doc, args[0], vars);
      case '$in': {
        const [needle, haystack] = values();
        return Array.isArray(haystack) && haystack.some((item) => bsonEqual(needle ?? null, item));
      }
      case '$cond': {
        const [cond, thenValue, elseValue] = args;
        return evalExpr(doc, cond, vars)
          ? evalExpr(doc, thenValue, vars)
          : evalExpr(doc, elseValue, vars);
      }
      case '$add': {
        const nums = values().map((value) => numeric(value) ?? 0);
        return nums.reduce((sum, num) => sum + num, 0);
      }
      case '$subtract': {
        const [a, b] = values().map((value) => numeric(value) ?? 0);
        return a - b;
      }
      case '$min':
      case '$max': {
        const [value] = values();
        if (!Array.isArray(value) || value.length === 0) return null;
        return value.reduce((best, item) =>
          op === '$min'
            ? compareBson(item, best) < 0 ? item : best
            : compareBson(item, best) > 0 ? item : best,
        );
      }
      case '$push':
        throw new Error('fake_mongo_push_is_accumulator_only');
      case '$size': {
        const [value] = values();
        return Array.isArray(value) ? value.length : 0;
      }
      case '$filter': {
        const spec = arg as { input: unknown; as?: string; cond: unknown };
        const input = evalExpr(doc, spec.input, vars);
        if (!Array.isArray(input)) return [];
        return input.filter((item) =>
          Boolean(evalExpr(doc, spec.cond, { ...vars, [spec.as ?? 'this']: item })),
        );
      }
      default:
        throw new Error(`fake_mongo_unsupported_expr:${op}`);
    }
  }
  // Plain object expression: evaluate each value.
  return Object.fromEntries(
    entries.map(([key, value]) => [key, evalExpr(doc, value, vars)]),
  );
}

// ---------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------

function applyUpdate(doc: Document, update: Document | Document[], isInsert: boolean): void {
  if (Array.isArray(update)) {
    for (const stage of update) {
      const entries = Object.entries(stage);
      if (entries.length !== 1) throw new Error('fake_mongo_bad_pipeline_stage');
      const [op, spec] = entries[0];
      if (op === '$set') {
        const snapshot = cloneDoc(doc);
        for (const [field, expr] of Object.entries(spec as Record<string, unknown>)) {
          setPath(doc, field, cloneValue(evalExpr(snapshot, expr, {})));
        }
      } else if (op === '$unset') {
        for (const field of spec as string[]) unsetPath(doc, field);
      } else {
        throw new Error(`fake_mongo_unsupported_pipeline_stage:${op}`);
      }
    }
    return;
  }
  for (const [op, spec] of Object.entries(update)) {
    const fields = spec as Record<string, unknown>;
    switch (op) {
      case '$set':
        for (const [field, value] of Object.entries(fields)) {
          setPath(doc, field, cloneValue(value));
        }
        break;
      case '$setOnInsert':
        if (isInsert) {
          for (const [field, value] of Object.entries(fields)) {
            setPath(doc, field, cloneValue(value));
          }
        }
        break;
      case '$unset':
        for (const field of Object.keys(fields)) unsetPath(doc, field);
        break;
      case '$inc':
        for (const [field, amount] of Object.entries(fields)) {
          const current = numeric(getPath(doc, field)) ?? 0;
          const delta = numeric(amount) ?? 0;
          const next = current + delta;
          setPath(
            doc,
            field,
            amount instanceof Long || getPath(doc, field) instanceof Long
              ? Long.fromNumber(next)
              : next,
          );
        }
        break;
      case '$max':
        for (const [field, value] of Object.entries(fields)) {
          const current = getPath(doc, field);
          if (current === undefined || compareBson(value, current) > 0) {
            setPath(doc, field, cloneValue(value));
          }
        }
        break;
      default:
        throw new Error(`fake_mongo_unsupported_update_op:${op}`);
    }
  }
}

function duplicateKeyError(collection: string, index: string): Error {
  const error = new Error(`E11000 duplicate key error collection: ${collection} index: ${index}`);
  (error as { code?: number }).code = 11000;
  return error;
}

// ---------------------------------------------------------------------
// Fake database
// ---------------------------------------------------------------------

export class FakeMongoDatabase implements MongoDatabaseLike {
  private collections = new Map<string, FakeCollectionState>();

  private state(name: string): FakeCollectionState {
    let state = this.collections.get(name);
    if (!state) {
      state = { docs: [], indexes: [] };
      this.collections.set(name, state);
    }
    return state;
  }

  async listCollectionNames(): Promise<string[]> {
    return [...this.collections.keys()];
  }

  async createCollection(name: string): Promise<void> {
    this.state(name);
  }

  /** Test helper: raw documents of a collection (cloned). */
  documents(name: string): Document[] {
    return this.state(name).docs.map(cloneDoc);
  }

  /** Transaction runner with snapshot/rollback semantics. */
  transactionRunner: MongoTransactionRunner = async (fn) => {
    const snapshot = new Map<string, FakeCollectionState>();
    for (const [name, state] of this.collections) {
      snapshot.set(name, {
        docs: state.docs.map(cloneDoc),
        indexes: state.indexes.map((index) => ({ ...index, keys: { ...index.keys } })),
      });
    }
    try {
      return await fn({ fakeSession: true });
    } catch (error) {
      this.collections = snapshot;
      throw error;
    }
  };

  collection(name: string): MongoCollectionLike {
    const database = this;
    const state = () => database.state(name);

    const checkUnique = (candidate: Document, excludeIndex: number): void => {
      const docs = state().docs;
      // _id uniqueness always.
      for (let i = 0; i < docs.length; i += 1) {
        if (i === excludeIndex) continue;
        if (bsonEqual(docs[i]._id, candidate._id)) {
          throw duplicateKeyError(name, '_id_');
        }
      }
      for (const index of state().indexes) {
        if (!index.unique) continue;
        const fields = Object.keys(index.keys);
        if (index.sparse && fields.some((field) => getPath(candidate, field) === undefined)) {
          continue;
        }
        // Partial unique indexes only constrain documents matching
        // the filter (e.g. reviews with user_id > 0).
        if (
          index.partialFilterExpression &&
          !matchFilter(candidate, index.partialFilterExpression as Document)
        ) {
          continue;
        }
        for (let i = 0; i < docs.length; i += 1) {
          if (i === excludeIndex) continue;
          const other = docs[i];
          if (index.sparse && fields.some((field) => getPath(other, field) === undefined)) {
            continue;
          }
          if (
            index.partialFilterExpression &&
            !matchFilter(other, index.partialFilterExpression as Document)
          ) {
            continue;
          }
          if (
            fields.every((field) =>
              bsonEqual(getPath(candidate, field) ?? null, getPath(other, field) ?? null),
            )
          ) {
            throw duplicateKeyError(name, index.name);
          }
        }
      }
    };

    const sortDocs = (docs: Document[], sort?: Record<string, 1 | -1>): Document[] => {
      if (!sort) return docs;
      const keys = Object.entries(sort);
      return [...docs].sort((a, b) => {
        for (const [field, dir] of keys) {
          const cmp = compareBson(getPath(a, field) ?? null, getPath(b, field) ?? null);
          if (cmp !== 0) return cmp * dir;
        }
        return 0;
      });
    };

    return {
      find(filter: Document, options?: MongoFindOptions) {
        return {
          async toArray(): Promise<Document[]> {
            let docs = state().docs.filter((doc) => matchFilter(doc, filter));
            docs = sortDocs(docs, options?.sort);
            if (options?.skip) docs = docs.slice(options.skip);
            if (options?.limit !== undefined) docs = docs.slice(0, options.limit);
            return docs.map((doc) => {
              const copy = cloneDoc(doc);
              if (options?.projection) {
                const projected: Document = {};
                for (const [field, include] of Object.entries(options.projection)) {
                  if (include === 1 && copy[field] !== undefined) projected[field] = copy[field];
                }
                if (options.projection._id !== 0 && copy._id !== undefined) {
                  projected._id = copy._id;
                }
                return projected;
              }
              return copy;
            });
          },
        };
      },

      aggregate(pipeline: Document[]) {
        return {
          async toArray(): Promise<Document[]> {
            let docs = state().docs.map(cloneDoc);
            for (const stage of pipeline) {
              const entries = Object.entries(stage);
              if (entries.length !== 1) throw new Error('fake_mongo_bad_stage');
              const [op, spec] = entries[0];
              if (op === '$match') {
                docs = docs.filter((doc) => matchFilter(doc, spec as Document));
              } else if (op === '$sort') {
                docs = sortDocs(docs, spec as Record<string, 1 | -1>);
              } else if (op === '$skip') {
                docs = docs.slice(spec as number);
              } else if (op === '$limit') {
                docs = docs.slice(0, spec as number);
              } else if (op === '$project') {
                docs = docs.map((doc) => {
                  const out: Document = {};
                  for (const [field, expr] of Object.entries(spec as Record<string, unknown>)) {
                    if (expr === 0) continue;
                    if (expr === 1) {
                      if (doc[field] !== undefined) out[field] = cloneValue(doc[field]);
                    } else {
                      out[field] = cloneValue(evalExpr(doc, expr, {}));
                    }
                  }
                  return out;
                });
              } else if (op === '$group') {
                docs = groupDocs(docs, spec as Document);
              } else {
                throw new Error(`fake_mongo_unsupported_stage:${op}`);
              }
            }
            return docs;
          },
        };
      },

      async insertOne(doc: Document) {
        const stored = cloneDoc(doc);
        checkUnique(stored, -1);
        state().docs.push(stored);
        return { insertedId: stored._id };
      },

      async updateMany(filter: Document, update: Document | Document[], options?: MongoWriteOptions) {
        const docs = state().docs;
        let matched = 0;
        let modified = 0;
        for (let i = 0; i < docs.length; i += 1) {
          if (!matchFilter(docs[i], filter)) continue;
          matched += 1;
          const before = JSON.stringify(docs[i]);
          const candidate = cloneDoc(docs[i]);
          applyUpdate(candidate, update, false);
          checkUnique(candidate, i);
          docs[i] = candidate;
          if (JSON.stringify(candidate) !== before) modified += 1;
        }
        let upsertedCount = 0;
        if (matched === 0 && options?.upsert) {
          const candidate: Document = {};
          for (const [key, value] of Object.entries(filter)) {
            if (!key.startsWith('$') && (value === null || typeof value !== 'object' || value instanceof Int32 || value instanceof Long)) {
              setPath(candidate, key, cloneValue(value));
            }
          }
          applyUpdate(candidate, update, true);
          checkUnique(candidate, -1);
          docs.push(candidate);
          upsertedCount = 1;
        }
        return { matchedCount: matched, modifiedCount: modified, upsertedCount };
      },

      async deleteMany(filter: Document) {
        const before = state().docs.length;
        state().docs = state().docs.filter((doc) => !matchFilter(doc, filter));
        return { deletedCount: before - state().docs.length };
      },

      async findOneAndUpdate(
        filter: Document,
        update: Document | Document[],
        options?: MongoUpdateOptions,
      ) {
        const docs = state().docs;
        const index = docs.findIndex((doc) => matchFilter(doc, filter));
        if (index === -1) {
          if (!options?.upsert) return null;
          const candidate: Document = {};
          for (const [key, value] of Object.entries(filter)) {
            if (!key.startsWith('$')) setPath(candidate, key, cloneValue(value));
          }
          applyUpdate(candidate, update, true);
          checkUnique(candidate, -1);
          docs.push(candidate);
          return options?.returnDocument === 'before' ? null : cloneDoc(candidate);
        }
        const before = cloneDoc(docs[index]);
        const candidate = cloneDoc(docs[index]);
        applyUpdate(candidate, update, false);
        checkUnique(candidate, index);
        docs[index] = candidate;
        return options?.returnDocument === 'before' ? before : cloneDoc(candidate);
      },

      async bulkWrite(ops: MongoBulkOperation[]): Promise<MongoBulkResult> {
        const result: MongoBulkResult = {
          insertedCount: 0,
          modifiedCount: 0,
          deletedCount: 0,
          upsertedCount: 0,
        };
        const collection = database.collection(name);
        for (const op of ops) {
          if ('insertOne' in op) {
            await collection.insertOne(op.insertOne.document);
            result.insertedCount += 1;
          } else if ('replaceOne' in op) {
            const docs = state().docs;
            const index = docs.findIndex((doc) => matchFilter(doc, op.replaceOne.filter));
            const replacement = cloneDoc(op.replaceOne.replacement);
            if (index === -1) {
              if (op.replaceOne.upsert) {
                checkUnique(replacement, -1);
                docs.push(replacement);
                result.upsertedCount += 1;
              }
            } else {
              if (replacement._id === undefined) replacement._id = docs[index]._id;
              checkUnique(replacement, index);
              docs[index] = replacement;
              result.modifiedCount += 1;
            }
          } else if ('updateOne' in op) {
            const updated = await collection.findOneAndUpdate(
              op.updateOne.filter,
              op.updateOne.update,
              { upsert: op.updateOne.upsert, returnDocument: 'before' },
            );
            if (updated === null && op.updateOne.upsert) result.upsertedCount += 1;
            else if (updated !== null) result.modifiedCount += 1;
          } else if ('deleteOne' in op) {
            const docs = state().docs;
            const index = docs.findIndex((doc) => matchFilter(doc, op.deleteOne.filter));
            if (index !== -1) {
              docs.splice(index, 1);
              result.deletedCount += 1;
            }
          } else if ('deleteMany' in op) {
            const deleted = await collection.deleteMany(op.deleteMany.filter);
            result.deletedCount += deleted.deletedCount;
          }
        }
        return result;
      },

      async createIndex(keys: Record<string, 1 | -1>, options: MongoIndexOptions) {
        const indexes = state().indexes;
        const existing = indexes.find((index) => index.name === options.name);
        if (existing) {
          const sameKeys = JSON.stringify(existing.keys) === JSON.stringify(keys);
          if (!sameKeys || existing.unique !== Boolean(options.unique)) {
            throw new Error(`fake_mongo_index_conflict:${options.name}`);
          }
          return options.name;
        }
        indexes.push({
          name: options.name,
          keys,
          unique: Boolean(options.unique),
          sparse: Boolean(options.sparse),
          partialFilterExpression: options.partialFilterExpression,
        });
        // Building a unique index over violating data fails in Mongo.
        if (options.unique) {
          const docs = state().docs;
          for (let i = 0; i < docs.length; i += 1) checkUnique(docs[i], i);
        }
        return options.name;
      },

      async countDocuments(filter: Document = {}) {
        return state().docs.filter((doc) => matchFilter(doc, filter)).length;
      },
    };
  }
}

function groupDocs(docs: Document[], spec: Document): Document[] {
  const { _id: idExpr, ...accumulators } = spec;
  const groups = new Map<string, { id: unknown; docs: Document[] }>();
  for (const doc of docs) {
    const id = idExpr === null ? null : evalExpr(doc, idExpr, {});
    const key = JSON.stringify(id, (_k, value) =>
      value instanceof Int32 || value instanceof Long || value instanceof Double
        ? `n:${numeric(value)}`
        : value,
    );
    let group = groups.get(key);
    if (!group) {
      group = { id: cloneValue(id), docs: [] };
      groups.set(key, group);
    }
    group.docs.push(doc);
  }
  const out: Document[] = [];
  for (const group of groups.values()) {
    const row: Document = { _id: group.id };
    for (const [field, accumulator] of Object.entries(accumulators)) {
      const entries = Object.entries(accumulator as Record<string, unknown>);
      if (entries.length !== 1) throw new Error('fake_mongo_bad_accumulator');
      const [op, expr] = entries[0];
      const values = group.docs.map((doc) => evalExpr(doc, expr, {}));
      switch (op) {
        case '$sum': {
          let sum = 0;
          for (const value of values) sum += numeric(value) ?? 0;
          row[field] = sum;
          break;
        }
        case '$avg': {
          const nums = values.map(numeric).filter((value): value is number => value !== null);
          row[field] = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          break;
        }
        case '$min': {
          const present = values.filter((value) => value !== null && value !== undefined);
          row[field] = present.length > 0
            ? present.reduce((best, value) => (compareBson(value, best) < 0 ? value : best))
            : null;
          break;
        }
        case '$max': {
          const present = values.filter((value) => value !== null && value !== undefined);
          row[field] = present.length > 0
            ? present.reduce((best, value) => (compareBson(value, best) > 0 ? value : best))
            : null;
          break;
        }
        case '$push': {
          row[field] = values.map(cloneValue);
          break;
        }
        case '$addToSet': {
          const set: unknown[] = [];
          for (const value of values) {
            if (!set.some((item) => bsonEqual(item ?? null, value ?? null))) {
              set.push(cloneValue(value));
            }
          }
          row[field] = set;
          break;
        }
        default:
          throw new Error(`fake_mongo_unsupported_accumulator:${op}`);
      }
    }
    out.push(row);
  }
  return out;
}
