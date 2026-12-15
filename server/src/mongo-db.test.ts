import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Double, Int32, Long } from 'mongodb';
import { createDb } from './db.js';
import { loadConfig } from './config.js';
import { FakeMongoDatabase } from './mongo-fake.js';
import {
  UnsupportedSqlError,
  createMongoDb,
  primaryDocToRow,
  rowToPrimaryDoc,
  type MongoDb,
} from './mongo-db.js';
import { MONGO_INDEXES, MONGO_TABLES, mongoTable } from './mongo-schema.js';
import { MIGRATED_COLUMNS, PG_SCHEMA, POST_MIGRATION_INDEXES, SQLITE_SCHEMA } from './schema.js';
import { createStore } from './store.js';

async function fakeMongoDb(): Promise<{ db: MongoDb; fake: FakeMongoDatabase }> {
  const fake = new FakeMongoDatabase();
  const db = await createMongoDb({
    databaseLike: fake,
    transactionRunner: fake.transactionRunner,
  });
  return { db, fake };
}

const APP_INSERT = `INSERT INTO apps (
  slug, name_fa, name_en, username, link, category, short_fa,
  description_fa, icon_emoji, icon_color, developer, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function appParams(slug: string, username = `${slug}_bot`): string[] {
  return [
    slug, 'نام', 'Name', username, `https://t.me/${username}`, 'ابزار',
    'کوتاه', 'توضیح', '🤖', '#000', 'dev', '2026-12-01T00:00:00.000Z',
  ];
}

test('mongo adapter: CRUD, defaults, identity ids, ordering, limit/offset', async () => {
  const { db } = await fakeMongoDb();
  const first = await db.run(APP_INSERT, appParams('alpha'));
  const second = await db.run(APP_INSERT, appParams('beta'));
  assert.equal(first.changes, 1);
  assert.equal(first.lastInsertRowid, 1);
  assert.equal(second.lastInsertRowid, 2);

  const row = await db.get('SELECT * FROM apps WHERE slug = ?', ['alpha']);
  assert.equal(row?.slug, 'alpha');
  assert.equal(row?.rating, 0);
  assert.equal(row?.description_en, '');
  assert.equal(row?.owner_tg_id, null);
  assert.equal(row?.supports_persian, 1);

  const page = await db.query('SELECT slug FROM apps ORDER BY id DESC LIMIT ? OFFSET ?', [1, 1]);
  assert.deepEqual(page.map((r) => r.slug), ['alpha']);

  const updated = await db.run('UPDATE apps SET upvotes = upvotes + 1 WHERE slug = ?', ['alpha']);
  assert.equal(updated.changes, 1);
  const noMatch = await db.run('UPDATE apps SET upvotes = 5 WHERE slug = ?', ['missing']);
  assert.equal(noMatch.changes, 0);

  const deleted = await db.run('DELETE FROM apps WHERE slug = ?', ['beta']);
  assert.equal(deleted.changes, 1);
  assert.equal(await db.get('SELECT id FROM apps WHERE slug = ?', ['beta']), undefined);
});

test('mongo adapter: filters (lower, IN/NOT IN, OR, IS NULL, param identity)', async () => {
  const { db } = await fakeMongoDb();
  await db.run(APP_INSERT, appParams('alpha', 'Alpha_Bot'));
  await db.run(APP_INSERT, appParams('beta', 'beta_bot'));
  await db.run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [424242, 'alpha']);

  const byLower = await db.query('SELECT slug FROM apps WHERE lower(username) = ?', ['alpha_bot']);
  assert.deepEqual(byLower.map((r) => r.slug), ['alpha']);

  const inRows = await db.query(
    "SELECT slug FROM apps WHERE slug IN ('alpha', 'gamma') ORDER BY slug ASC",
  );
  assert.deepEqual(inRows.map((r) => r.slug), ['alpha']);

  const notIn = await db.query(
    "SELECT slug FROM apps WHERE lower(username) NOT IN ('alpha_bot', 'fake')",
  );
  assert.deepEqual(notIn.map((r) => r.slug), ['beta']);

  const orRows = await db.query(
    "SELECT slug FROM apps WHERE slug = 'beta' OR owner_tg_id > 0 ORDER BY slug ASC",
  );
  assert.deepEqual(orRows.map((r) => r.slug), ['alpha', 'beta']);

  const nullRows = await db.query('SELECT slug FROM apps WHERE owner_tg_id IS NULL');
  assert.deepEqual(nullRows.map((r) => r.slug), ['beta']);

  // Identity pattern from devProStatus: (? IS NOT NULL AND col = ?)
  const identity = await db.query(
    'SELECT slug FROM apps WHERE ((? IS NOT NULL AND owner_tg_id = ?) OR (? IS NOT NULL AND id = ?))',
    [null, null, 2, 2],
  );
  assert.deepEqual(identity.map((r) => r.slug), ['beta']);
  const identityNone = await db.query(
    'SELECT slug FROM apps WHERE ((? IS NOT NULL AND owner_tg_id = ?) OR (? IS NOT NULL AND id = ?))',
    [null, null, null, null],
  );
  assert.equal(identityNone.length, 0);
});

test('mongo adapter: aggregates, group by, empty-input semantics', async () => {
  const { db } = await fakeMongoDb();
  const empty = await db.get(
    'SELECT COUNT(*) AS count, AVG(rating) AS avg_rating, MIN(created_at) AS oldest FROM apps',
  );
  assert.deepEqual(empty, { count: 0, avg_rating: null, oldest: null });

  await db.run(APP_INSERT, appParams('alpha'));
  await db.run(APP_INSERT, appParams('beta'));
  await db.run('UPDATE apps SET rating = ? WHERE slug = ?', [4.5, 'alpha']);
  await db.run(
    "INSERT INTO reviews (app_slug, tg_user_id, author_name, rating, text, status, created_at) VALUES (?, ?, ?, ?, ?, 'approved', ?)",
    ['alpha', 111, 'a', 5, 'great', '2026-12-02T00:00:00.000Z'],
  );
  await db.run(
    "INSERT INTO reviews (app_slug, tg_user_id, author_name, rating, text, status, created_at) VALUES (?, ?, ?, ?, ?, 'approved', ?)",
    ['alpha', 222, 'b', 3, 'ok', '2026-12-03T00:00:00.000Z'],
  );

  const grouped = await db.query(
    `SELECT app_slug, COUNT(*) AS review_count, AVG(rating) AS review_avg
     FROM reviews WHERE status = 'approved' GROUP BY app_slug`,
  );
  assert.deepEqual(grouped, [{ app_slug: 'alpha', review_count: 2, review_avg: 4 }]);

  const stats = await db.get(
    `SELECT COUNT(*) AS apps, COUNT(DISTINCT category) AS categories,
       COALESCE(SUM(CASE WHEN supports_persian = 1 THEN 1 ELSE 0 END), 0) AS persian_apps
     FROM apps`,
  );
  assert.deepEqual(stats, { apps: 2, categories: 1, persian_apps: 2 });

  const byLower = await db.query(
    'SELECT lower(username) AS username, COUNT(*) AS count FROM apps GROUP BY lower(username)',
  );
  assert.equal(byLower.length, 2);

  const queue = await db.get(
    `SELECT COUNT(*) AS pending_total,
       COALESCE(SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END), 0) AS pending_over_48h,
       MIN(created_at) AS oldest_pending
     FROM submissions WHERE status = 'pending'`,
    ['2026-12-10T00:00:00.000Z'],
  );
  assert.deepEqual(queue, { pending_total: 0, pending_over_48h: 0, oldest_pending: null });
});

test('mongo adapter: unique conflicts, insert-ignore, upsert, nullable unique', async () => {
  const { db } = await fakeMongoDb();
  await db.run(APP_INSERT, appParams('alpha'));
  await assert.rejects(() => db.run(APP_INSERT, appParams('alpha')), /duplicate key/);

  const ignored = await db.run(
    'INSERT OR IGNORE INTO store_meta (key, value) VALUES (?, ?)',
    ['flag', '1'],
  );
  assert.equal(ignored.changes, 1);
  const ignoredAgain = await db.run(
    'INSERT OR IGNORE INTO store_meta (key, value) VALUES (?, ?)',
    ['flag', '2'],
  );
  assert.equal(ignoredAgain.changes, 0);
  const flag = await db.get('SELECT value FROM store_meta WHERE key = ?', ['flag']);
  assert.equal(flag?.value, '1');

  // trust_counters upsert: insert 1, then increment.
  await db.run(
    'INSERT INTO trust_counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = trust_counters.value + 1',
    ['checks'],
  );
  await db.run(
    'INSERT INTO trust_counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = trust_counters.value + 1',
    ['checks'],
  );
  const counter = await db.get('SELECT value FROM trust_counters WHERE key = ?', ['checks']);
  assert.equal(counter?.value, 2);

  // EXCLUDED upsert on apps.slug.
  const upserted = await db.run(
    `INSERT INTO apps (slug, name_fa, name_en, username, link, category, short_fa,
       description_fa, icon_emoji, icon_color, developer, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET name_en = EXCLUDED.name_en`,
    appParams('alpha').map((value, index) => (index === 2 ? 'Renamed' : value)),
  );
  assert.equal(upserted.changes, 1);
  assert.equal(upserted.lastInsertRowid, 1);
  const renamed = await db.get('SELECT name_en FROM apps WHERE slug = ?', ['alpha']);
  assert.equal(renamed?.name_en, 'Renamed');

  // Nullable unique: many users with NULL email, one with a value.
  const userInsert = `INSERT INTO users (email, display_name, created_at, updated_at)
    VALUES (?, ?, ?, ?)`;
  await db.run(userInsert, [null, 'One', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
  await db.run(userInsert, [null, 'Two', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
  await db.run(userInsert, ['a@example.com', 'Three', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
  await assert.rejects(
    () => db.run(userInsert, ['a@example.com', 'Four', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']),
    /duplicate key/,
  );
  // Clearing email back to NULL frees the unique slot.
  await db.run('UPDATE users SET email = NULL WHERE display_name = ?', ['Three']);
  await db.run(userInsert, ['a@example.com', 'Four', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
  const nullEmails = await db.query('SELECT id FROM users WHERE email IS NULL ORDER BY id ASC');
  assert.equal(nullEmails.length, 3);
});

test('mongo adapter: imported rows with legacy _id and lagging sequence do not crash boot inserts', async () => {
  // Production cutover crash: imported primary documents already
  // existed (store_meta row with a non-deterministic _id: 1) and an
  // identity sequence lagged the imported max id, so the first boot
  // INSERT OR IGNORE / identity insert hit E11000 duplicate key.
  const fake = new FakeMongoDatabase();
  await fake.collection('store_meta').insertOne({
    _id: 1,
    key: 'intake_counters_since',
    value: '2026-12-01T00:00:00.000Z',
  });
  await fake.collection('payments').insertOne({
    _id: 1,
    id: new Int32(1),
    app_slug: 'kalameh',
    package: 'hero',
    method: 'stars',
    amount: new Int32(1000),
    currency: 'XTR',
    memo: 'memo-imported',
    status: 'paid',
    created_at: '2026-12-01T00:00:00.000Z',
  });
  // Sequence document predating the import, still at 0.
  await fake.collection('_sequences').insertOne({ _id: 'payments', value: Long.fromNumber(0) });

  const db = await createMongoDb({
    databaseLike: fake,
    transactionRunner: fake.transactionRunner,
  });

  // Boot seed pattern: existing store_meta marker is a no-op.
  const ignored = await db.run(
    "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('intake_counters_since', ?)",
    ['2026-12-15T00:00:00.000Z'],
  );
  assert.equal(ignored.changes, 0);
  const marker = await db.get(
    "SELECT value FROM store_meta WHERE key = 'intake_counters_since'",
  );
  assert.equal(marker?.value, '2026-12-01T00:00:00.000Z');

  // Identity allocation continues above the imported max, not at 1.
  const inserted = await db.run(
    `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ['kalameh', 'hero', 'stars', 1000, 'XTR', 'memo-after-import', '2026-12-15T00:00:00.000Z'],
  );
  assert.equal(inserted.changes, 1);
  assert.equal(inserted.lastInsertRowid, 2);

  // Upsert insert path stores the deterministic _id, so a later
  // INSERT OR IGNORE for the same PK matches instead of colliding.
  await db.run(
    'INSERT INTO trust_counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = trust_counters.value + 1',
    ['checks'],
  );
  const counterDocs = fake.documents('trust_counters');
  assert.equal(counterDocs.length, 1);
  assert.equal(
    counterDocs[0]._id,
    rowToPrimaryDoc(mongoTable('trust_counters'), { key: 'checks', value: 1 })._id,
  );
  const counterIgnored = await db.run(
    'INSERT OR IGNORE INTO trust_counters (key, value) VALUES (?, ?)',
    ['checks', 99],
  );
  assert.equal(counterIgnored.changes, 0);
});

test('mongo adapter: conditional state transitions report matched changes', async () => {
  const { db } = await fakeMongoDb();
  const payment = await db.run(
    `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ['alpha', 'hero', 'stars', 1000, 'XTR', 'memo-1', '2026-12-01T00:00:00.000Z'],
  );
  const paid = await db.run(
    "UPDATE payments SET status = 'paid' WHERE id = ? AND status = 'pending'",
    [payment.lastInsertRowid],
  );
  assert.equal(paid.changes, 1);
  const paidAgain = await db.run(
    "UPDATE payments SET status = 'paid' WHERE id = ? AND status = 'pending'",
    [payment.lastInsertRowid],
  );
  assert.equal(paidAgain.changes, 0);
});

test('mongo adapter: transactions commit and roll back', async () => {
  const { db } = await fakeMongoDb();
  await db.transaction(async (tx) => {
    await tx.run(APP_INSERT, appParams('alpha'));
    // Nested transaction joins the outer one.
    await tx.transaction(async (inner) => {
      await inner.run(APP_INSERT, appParams('beta'));
    });
  });
  assert.equal((await db.query('SELECT slug FROM apps')).length, 2);

  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        await tx.run(APP_INSERT, appParams('gamma'));
        throw new Error('boom');
      }),
    /boom/,
  );
  assert.equal(await db.get('SELECT id FROM apps WHERE slug = ?', ['gamma']), undefined);
  assert.equal((await db.query('SELECT slug FROM apps')).length, 2);
});

test('mongo adapter: explicit ids bump the sequence; types round-trip', async () => {
  const { db, fake } = await fakeMongoDb();
  await db.run(
    `INSERT INTO apps (id, slug, name_fa, name_en, username, link, category, short_fa,
       description_fa, icon_emoji, icon_color, developer, created_at, rating, owner_tg_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [41, ...appParams('alpha'), 4.25, 9007199254],
  );
  const next = await db.run(APP_INSERT, appParams('beta'));
  assert.equal(next.lastInsertRowid, 42);

  const docs = fake.documents('apps');
  const alpha = docs.find((doc) => doc.slug === 'alpha') as Record<string, unknown>;
  assert.ok(alpha.id instanceof Int32);
  assert.ok(alpha.rating instanceof Double);
  assert.ok(alpha.owner_tg_id instanceof Long);
  const row = await db.get('SELECT rating, owner_tg_id FROM apps WHERE slug = ?', ['alpha']);
  assert.equal(row?.rating, 4.25);
  assert.equal(row?.owner_tg_id, 9007199254);

  // Row <-> doc helpers fill defaults and omit nullable-unique nulls.
  const users = mongoTable('users');
  const doc = rowToPrimaryDoc(users, {
    id: 7, display_name: 'X', created_at: 't', updated_at: 't', email: null,
  });
  assert.equal('email' in doc, false);
  const back = primaryDocToRow(users, doc);
  assert.equal(back.email, null);
  assert.equal(back.reporter_points, 0);
});

test('mongo adapter: unsupported SQL fails loudly', async () => {
  const { db } = await fakeMongoDb();
  await assert.rejects(
    () => db.query('SELECT * FROM apps a JOIN reviews r ON r.app_slug = a.slug'),
    UnsupportedSqlError,
  );
  await assert.rejects(
    () => db.query('SELECT * FROM apps WHERE slug LIKE ?', ['a%']),
    UnsupportedSqlError,
  );
  await assert.rejects(
    () => db.query('SELECT nope FROM apps'),
    UnsupportedSqlError,
  );
  await assert.rejects(
    () => db.query('SELECT * FROM nope_table'),
    /mongo_unknown_table/,
  );
  await assert.rejects(
    () => db.run('UPDATE apps SET slug = ? WHERE slug = ?', ['x']),
    UnsupportedSqlError,
  );
  await assert.rejects(
    () => db.exec('ALTER TABLE apps ADD COLUMN brand_new TEXT'),
    UnsupportedSqlError,
  );
  await assert.rejects(
    () => db.query('SELECT slug FROM apps GROUP BY category'),
    UnsupportedSqlError,
  );
});

test('mongo adapter: PRAGMA table_info and DDL exec ensure schema', async () => {
  const { db } = await fakeMongoDb();
  const info = await db.query('PRAGMA table_info(apps)');
  assert.ok(info.some((row) => row.name === 'slug'));
  assert.ok(info.some((row) => row.name === 'owner_claim_code'));
  await db.exec('CREATE TABLE IF NOT EXISTS apps (id INTEGER PRIMARY KEY)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category)');
  await db.exec('ALTER TABLE apps ADD COLUMN IF NOT EXISTS owner_verified INTEGER NOT NULL DEFAULT 0');
});

test('config: DB_MODE parsing fails closed on typos and missing URI', async () => {
  assert.equal(loadConfig({}).dbMode, 'sqlite');
  assert.equal(loadConfig({ DB_MODE: 'pg' }).dbMode, 'pg');
  assert.equal(loadConfig({ DB_MODE: 'mongo' }).dbMode, 'mongo');
  assert.throws(() => loadConfig({ DB_MODE: 'mongoo' }), /Unknown DB_MODE/);
  assert.throws(() => createDb({ mode: 'mongo' }), /createMongoDb/);
  await assert.rejects(() => createMongoDb({}), /MONGODB_URI/);
});

// ---------------------------------------------------------------------
// Schema drift: mongo-schema.ts must mirror schema.ts
// ---------------------------------------------------------------------

interface ParsedColumn {
  name: string;
  type: string;
  nullable: boolean;
  default: string | number | null;
  pk: number;
  identity: boolean;
  unique: boolean;
}

function parseColumnDef(def: string): ParsedColumn | null {
  const trimmed = def.trim();
  if (/^(PRIMARY KEY|UNIQUE|CHECK|CONSTRAINT|FOREIGN KEY)\b/i.test(trimmed)) return null;
  const match = /^([a-z_][a-z0-9_]*)\s+(INTEGER|BIGINT|TEXT|DOUBLE PRECISION|REAL)\b(.*)$/i.exec(trimmed);
  if (!match) throw new Error(`drift test cannot parse column: ${trimmed}`);
  const [, name, rawType, rest] = match;
  const type =
    rawType.toUpperCase() === 'INTEGER'
      ? 'int'
      : rawType.toUpperCase() === 'BIGINT'
        ? 'bigint'
        : rawType.toUpperCase() === 'TEXT'
          ? 'text'
          : 'double';
  const defaultMatch = /DEFAULT\s+('(?:[^']|'')*'|-?\d+(?:\.\d+)?)/i.exec(rest);
  let defValue: string | number | null = null;
  if (defaultMatch) {
    const raw = defaultMatch[1];
    defValue = raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : Number(raw);
  }
  return {
    name,
    type,
    nullable: !/NOT NULL/i.test(rest) && !/PRIMARY KEY/i.test(rest),
    default: defValue,
    pk: /PRIMARY KEY/i.test(rest) ? 1 : 0,
    identity: /IDENTITY/i.test(rest),
    unique: /\bUNIQUE\b/i.test(rest),
  };
}

function parseSchema(sql: string): Map<string, ParsedColumn[]> {
  const tables = new Map<string, ParsedColumn[]>();
  const tablePattern = /CREATE TABLE IF NOT EXISTS ([a-z_]+) \(([\s\S]*?)\n\s*\);/g;
  for (const match of sql.matchAll(tablePattern)) {
    const [, tableName, body] = match;
    const columns: ParsedColumn[] = [];
    let tablePk: string[] = [];
    for (const line of body.split(',\n')) {
      const pkMatch = /PRIMARY KEY \(([^)]+)\)/i.exec(line.trim());
      if (pkMatch && /^PRIMARY KEY/i.test(line.trim())) {
        tablePk = pkMatch[1].split(',').map((part) => part.trim());
        continue;
      }
      const column = parseColumnDef(line);
      if (column) columns.push(column);
    }
    tablePk.forEach((name, index) => {
      const column = columns.find((c) => c.name === name);
      if (column) {
        column.pk = index + 1;
        column.nullable = false;
      }
    });
    tables.set(tableName, columns);
  }
  return tables;
}

test('mongo-schema metadata mirrors schema.ts (drift guard)', () => {
  const tables = parseSchema(PG_SCHEMA);
  for (const [name, columns] of parseSchema(POST_MIGRATION_INDEXES)) {
    tables.set(name, columns);
  }
  for (const migrated of MIGRATED_COLUMNS) {
    const columns = tables.get(migrated.table);
    assert.ok(columns, `migrated table ${migrated.table} exists`);
    if (columns.some((column) => column.name === migrated.column)) continue;
    const column = parseColumnDef(`${migrated.column} ${migrated.definition}`);
    assert.ok(column);
    // owner_tg_id/submitter_tg_id migrated as INTEGER but declared
    // BIGINT in the current schema; metadata follows the schema.
    columns.push(column);
  }

  assert.equal(MONGO_TABLES.length, tables.size, 'table count');
  for (const table of MONGO_TABLES) {
    const parsed = tables.get(table.name);
    assert.ok(parsed, `table ${table.name} in schema.ts`);
    assert.deepEqual(
      table.columns.map((c) => c.name),
      parsed.map((c) => c.name),
      `${table.name} column order`,
    );
    table.columns.forEach((column, index) => {
      const expected = parsed[index];
      const label = `${table.name}.${column.name}`;
      // Migrated INTEGER telegram ids are BIGINT in metadata/schema.
      const typeOk =
        column.type === expected.type ||
        (column.type === 'bigint' && expected.type === 'int');
      assert.ok(typeOk, `${label} type ${column.type} vs ${expected.type}`);
      assert.equal(column.nullable, expected.nullable, `${label} nullable`);
      assert.equal(column.default, expected.default, `${label} default`);
      assert.equal(column.pk, expected.pk, `${label} pk`);
      assert.equal(column.identity, expected.identity, `${label} identity`);
      assert.equal(column.unique, expected.unique, `${label} unique`);
    });
  }

  const indexPattern = /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ([a-z_]+) ON ([a-z_]+)\(([^)]+)\)/g;
  const schemaIndexes = new Map<string, { table: string; keys: string[] }>();
  for (const sql of [SQLITE_SCHEMA, PG_SCHEMA, POST_MIGRATION_INDEXES]) {
    for (const match of sql.matchAll(indexPattern)) {
      schemaIndexes.set(match[1], {
        table: match[2],
        keys: match[3].split(',').map((part) => part.trim()),
      });
    }
  }
  assert.equal(MONGO_INDEXES.length, schemaIndexes.size, 'index count');
  for (const index of MONGO_INDEXES) {
    const expected = schemaIndexes.get(index.name);
    assert.ok(expected, `index ${index.name} in schema.ts`);
    assert.equal(index.table, expected.table, `${index.name} table`);
    assert.deepEqual(index.keys, expected.keys, `${index.name} keys`);
  }
});

test('store boots and seeds on MongoDB; catalog matches SQLite shape', async () => {
  const fake = new FakeMongoDatabase();
  const mongoStore = await createStore({
    mode: 'mongo',
    mongoDatabaseLike: fake,
    mongoTransactionRunner: fake.transactionRunner,
  });
  const sqliteStore = await createStore(':memory:');
  try {
    const mongoApps = await mongoStore.listApps({});
    const sqliteApps = await sqliteStore.listApps({});
    assert.equal(mongoApps.length, sqliteApps.length);
    assert.ok(mongoApps.length > 0);
    assert.deepEqual(
      mongoApps.map((app) => app.slug).sort(),
      sqliteApps.map((app) => app.slug).sort(),
    );
    const mongoStats = await mongoStore.stats();
    const sqliteStats = await sqliteStore.stats();
    assert.equal(mongoStats.apps, sqliteStats.apps);
    assert.equal(mongoStats.categories, sqliteStats.categories);

    const slug = mongoApps[0].slug;
    const detail = await mongoStore.getApp(slug);
    assert.equal(detail?.slug, slug);
    const categories = await mongoStore.listCategories();
    assert.ok(categories.length > 0);
    const kpis = await mongoStore.adminKpis();
    assert.equal(kpis.totalApps, mongoApps.length);
    const slots = await mongoStore.slotAvailability();
    assert.ok(slots.hero.limit > 0);
    const warnings = await mongoStore.listScamWarnings();
    assert.ok(Array.isArray(warnings));
  } finally {
    await mongoStore.close();
    await sqliteStore.close();
  }
});

test('store on MongoDB: auth session flow and payment settlement transaction', async () => {
  const { AuthStore } = await import('./auth.js');
  const fake = new FakeMongoDatabase();
  const store = await createStore({
    mode: 'mongo',
    mongoDatabaseLike: fake,
    mongoTransactionRunner: fake.transactionRunner,
  });
  try {
    const auth = new AuthStore(store.authDb());
    const registered = await auth.registerWithEmail(
      'dev@example.com',
      'correct horse battery',
      'Dev',
    );
    assert.ok('user' in registered);
    const duplicate = await auth.registerWithEmail(
      'dev@example.com',
      'correct horse battery',
      'Dev Again',
    );
    assert.deepEqual(duplicate, { error: 'email_taken' });
    const loggedIn = await auth.loginWithEmail('dev@example.com', 'correct horse battery');
    assert.equal(loggedIn?.email, 'dev@example.com');
    assert.equal(await auth.loginWithEmail('dev@example.com', 'wrong password'), null);
    const session = await auth.createSession(loggedIn?.id as number, 'test-agent');
    const sessionUser = await auth.userForSession(session.token);
    assert.equal(sessionUser?.email, 'dev@example.com');

    const apps = await store.listApps({});
    const slug = apps[0].slug;
    const payment = await store.createPayment({
      appSlug: slug,
      packageId: 'hero',
      method: 'stars',
      amount: 1000,
      currency: 'XTR',
      memo: 'mongo-payment-test',
      demo: true,
    });
    assert.equal(payment.status, 'pending');
    const confirmed = await store.confirmPaidPayment(payment.id, 'provider-ref-1');
    assert.equal(confirmed?.payment.status, 'paid');
    assert.ok(confirmed?.app?.heroUntil);
    // Idempotent re-confirm: no double-apply.
    const reconfirmed = await store.confirmPaidPayment(payment.id, 'provider-ref-1');
    assert.equal(reconfirmed?.payment.status, 'paid');
    assert.equal(reconfirmed?.app?.heroUntil, confirmed?.app?.heroUntil);
  } finally {
    await store.close();
  }
});
