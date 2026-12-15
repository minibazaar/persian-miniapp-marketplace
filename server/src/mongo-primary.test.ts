import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Document } from 'mongodb';
import { createDb, type Db, type PgQueryFn } from './db.js';
import { rowToPrimaryDoc } from './mongo-db.js';
import { FakeMongoDatabase } from './mongo-fake.js';
import { MONGO_TABLES } from './mongo-schema.js';
import {
  FORCE_IMPORT_CONFIRM,
  MongoPrimaryService,
  OFF_CLUSTER_COPY_CONFIRM,
  REVERSE_SYNC_CONFIRM,
} from './mongo-primary.js';
import {
  MongoReplicationService,
  SqlReplicationSource,
  type ReplicaDocument,
  type ReplicationTarget,
} from './mongo-replication.js';
import { createStore } from './store.js';

/** ReplicationTarget backed by the same fake Mongo the primary uses. */
class FakeReplicaTarget implements ReplicationTarget {
  constructor(private readonly fake: FakeMongoDatabase) {}

  async ensureCollection(name: string): Promise<void> {
    await this.fake.createCollection(name);
  }

  async upsertBatch(name: string, docs: ReplicaDocument[]): Promise<void> {
    await this.fake.collection(name).bulkWrite(
      docs.map((doc) => ({
        replaceOne: { filter: { _id: doc._id }, replacement: doc as Document, upsert: true },
      })),
    );
  }

  async deleteStale(name: string, table: string, keepIds: ReadonlySet<string>): Promise<number> {
    const existing = await this.fake
      .collection(name)
      .find({ '_replica.table': table })
      .toArray();
    const stale = existing.map((doc) => String(doc._id)).filter((id) => !keepIds.has(id));
    if (stale.length === 0) return 0;
    const result = await this.fake
      .collection(name)
      .deleteMany({ _id: { $in: stale } });
    return result.deletedCount;
  }

  async readReplica(name: string, table: string): Promise<ReplicaDocument[]> {
    const docs = await this.fake
      .collection(name)
      .find({ '_replica.table': table })
      .toArray();
    return docs as unknown as ReplicaDocument[];
  }

  async writeManifest(name: string, manifest: Document): Promise<void> {
    await this.fake.collection(name).bulkWrite([
      {
        replaceOne: {
          filter: { _id: String(manifest._id) },
          replacement: manifest,
          upsert: true,
        },
      },
    ]);
  }

  async close(): Promise<void> {}
}

async function seededSqliteWithReplica(): Promise<{
  sqlDb: Db;
  fake: FakeMongoDatabase;
  close: () => Promise<void>;
}> {
  const store = await createStore(':memory:');
  const sqlDb = store.replicationDb();
  // A payment + user so identity sequences and nullable uniques are
  // exercised through import.
  await sqlDb.run(
    `INSERT INTO users (email, display_name, telegram_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    ['owner@example.com', 'Owner', 777000111, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'],
  );
  await sqlDb.run(
    `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)`,
    ['kalameh', 'hero', 'stars', 1000, 'XTR', 'memo-import', '2026-12-01T00:00:00.000Z'],
  );
  const fake = new FakeMongoDatabase();
  const replication = new MongoReplicationService(
    new SqlReplicationSource(sqlDb),
    new FakeReplicaTarget(fake),
    { database: 'minibazaar' },
  );
  const result = await replication.run();
  assert.equal(result.verified, true);
  return { sqlDb, fake, close: () => store.close() };
}

test('mongo primary: import from verified replica, parity, boot as primary', async () => {
  const { sqlDb, fake, close } = await seededSqliteWithReplica();
  try {
    const primary = new MongoPrimaryService(fake, sqlDb, { database: 'minibazaar' });
    const statusBefore = await primary.status();
    assert.equal(statusBefore.totalRows, 0);
    assert.equal(statusBefore.meta, null);

    const imported = await primary.importFromReplica();
    assert.equal(imported.mode, 'initial');
    assert.equal(imported.verified, true);
    assert.ok(imported.totalRows > 0);
    const appsTable = imported.tables.find((table) => table.table === 'apps');
    assert.ok((appsTable?.rows ?? 0) > 0);

    const parity = await primary.parity();
    assert.equal(parity.match, true, JSON.stringify(parity.tables.filter((t) => !t.match)));
    assert.equal(parity.totalSqlRows, parity.totalMongoRows);

    // Boot the real store on the imported Mongo primary.
    const mongoStore = await createStore({
      mode: 'mongo',
      mongoDatabaseLike: fake,
      mongoTransactionRunner: fake.transactionRunner,
      mongoMarkLive: true,
    });
    try {
      const apps = await mongoStore.listApps({});
      assert.equal(apps.length, appsTable?.rows);
      const payment = await mongoStore.getPaymentByMemo('memo-import');
      assert.equal(payment?.status, 'paid');
      // New identity ids continue above imported max.
      const db = mongoStore.replicationDb();
      const inserted = await db.run(
        `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        ['kalameh', 'hero', 'stars', 1000, 'XTR', 'memo-after', '2026-12-02T00:00:00.000Z'],
      );
      assert.equal(inserted.lastInsertRowid, (payment?.id ?? 0) + 1);
    } finally {
      await mongoStore.close();
    }

    const statusAfter = await primary.status();
    assert.equal(statusAfter.meta?.live, true);

    // Refresh over a live primary is refused without force+confirm.
    await assert.rejects(
      () => primary.importFromReplica({ mode: 'refresh' }),
      /mongo_primary_live/,
    );
    await assert.rejects(
      () => primary.importFromReplica({ mode: 'refresh', force: true, confirm: 'wrong' }),
      /mongo_primary_live|force_confirm_mismatch/,
    );
    // Forced overwrite of a live primary also requires the freeze.
    await assert.rejects(
      () =>
        primary.importFromReplica({
          mode: 'refresh',
          force: true,
          confirm: FORCE_IMPORT_CONFIRM,
        }),
      /maintenance_freeze_required/,
    );
    const forced = await primary.importFromReplica({
      mode: 'refresh',
      force: true,
      confirm: FORCE_IMPORT_CONFIRM,
      maintenanceConfirmed: true,
    });
    assert.equal(forced.forced, true);
    assert.equal(forced.verified, true);
    // The post-import payment is gone after forced refresh (documented
    // overwrite semantics) and parity with SQL holds again.
    const parityAfter = await primary.parity();
    assert.equal(parityAfter.match, true);
  } finally {
    await close();
  }
});

test('mongo primary: import refuses unverified/missing replica and non-empty initial', async () => {
  const fake = new FakeMongoDatabase();
  const primary = new MongoPrimaryService(fake, null, { database: 'minibazaar' });
  await assert.rejects(() => primary.importFromReplica(), /no_replica_manifest/);

  const { sqlDb, fake: fake2, close } = await seededSqliteWithReplica();
  try {
    const primary2 = new MongoPrimaryService(fake2, sqlDb, { database: 'minibazaar' });
    await primary2.importFromReplica();
    await assert.rejects(
      () => primary2.importFromReplica({ mode: 'initial' }),
      /not_empty/,
    );
    // Refresh while not live is allowed (pre-cutover re-import).
    const refreshed = await primary2.importFromReplica({ mode: 'refresh' });
    assert.equal(refreshed.verified, true);
  } finally {
    await close();
  }
});

test('mongo primary: reverse-sync to PostgreSQL restores rows and sequences', async () => {
  const { sqlDb, fake, close } = await seededSqliteWithReplica();
  const lite = new PGlite();
  try {
    const primary = new MongoPrimaryService(fake, sqlDb, { database: 'minibazaar' });
    await primary.importFromReplica();

    // Boot Mongo primary, make a write that only exists in Mongo.
    const mongoStore = await createStore({
      mode: 'mongo',
      mongoDatabaseLike: fake,
      mongoTransactionRunner: fake.transactionRunner,
      mongoMarkLive: true,
    });
    const mongoDb = mongoStore.replicationDb();
    await mongoDb.run(
      `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)`,
      ['kalameh', 'hero', 'stars', 1000, 'XTR', 'memo-mongo-only', '2026-12-03T00:00:00.000Z'],
    );
    await mongoStore.close();

    // Fresh PostgreSQL with schema only.
    const queryFn: PgQueryFn = async (sql, params) => {
      if (params.length === 0) {
        const results = await lite.exec(sql);
        const last = results[results.length - 1];
        return {
          rows: (last?.rows ?? []) as Array<Record<string, unknown>>,
          rowCount: last?.affectedRows ?? 0,
        };
      }
      const result = await lite.query(sql, params as unknown[]);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: result.affectedRows ?? result.rows.length,
      };
    };
    const pgDb = createDb({ mode: 'pg', pgQueryFn: queryFn });
    const pgStore = await createStore({ mode: 'pg', pgQueryFn: queryFn, pgCloseFn: async () => {} });
    // Remove the PG seed so reverse-sync is the only source of truth,
    // and add a stale row that must be deleted by reverse-sync.
    await pgDb.exec('DELETE FROM security_scans');
    await pgDb.exec('DELETE FROM apps');
    await pgDb.exec('DELETE FROM scam_reports');
    await pgDb.run(
      "INSERT INTO store_meta (key, value) VALUES ('stale_key', 'x') ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value",
    );

    const reversePrimary = new MongoPrimaryService(fake, pgDb, { database: 'minibazaar' });
    await assert.rejects(
      () => reversePrimary.reverseSync({ confirm: 'nope' }),
      /reverse_confirm_mismatch/,
    );
    // Unfrozen reverse-sync is refused: mid-sync writes would be lost.
    await assert.rejects(
      () => reversePrimary.reverseSync({ confirm: REVERSE_SYNC_CONFIRM }),
      /maintenance_freeze_required/,
    );
    const result = await reversePrimary.reverseSync({
      confirm: REVERSE_SYNC_CONFIRM,
      maintenanceConfirmed: true,
    });
    assert.equal(result.parity.match, true, JSON.stringify(result.parity.tables.filter((t) => !t.match)));
    assert.ok(result.totalDeleted >= 1);

    // Off-cluster copy: no maintenance freeze needed (copy, not a
    // flip), confirm-gated, and PG read-back verifies vs snapshot.
    await assert.rejects(
      () => reversePrimary.offClusterCopy({ confirm: 'nope' }),
      /off_cluster_confirm_mismatch/,
    );
    const copy = await reversePrimary.offClusterCopy({
      confirm: OFF_CLUSTER_COPY_CONFIRM,
    });
    assert.equal(copy.verified, true, JSON.stringify(copy.tables.filter((t) => !t.verified)));
    assert.ok(copy.totalUpserted > 0);

    const payment = await pgStore.getPaymentByMemo('memo-mongo-only');
    assert.equal(payment?.status, 'paid');
    const stale = await pgDb.get("SELECT value FROM store_meta WHERE key = 'stale_key'");
    assert.equal(stale, undefined);

    // Identity sequence reset: next PG insert continues above max id.
    const inserted = await pgDb.run(
      `INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ['kalameh', 'hero', 'stars', 1000, 'XTR', 'memo-pg-after', '2026-12-04T00:00:00.000Z'],
    );
    assert.ok(inserted.lastInsertRowid > (payment?.id ?? 0));
    await pgStore.close();
  } finally {
    await lite.close();
    await close();
  }
});

test('mongo primary: admin endpoints are guarded and run import/parity', async () => {
  const { createApp } = await import('./app.js');
  const { loadConfig } = await import('./config.js');
  const store = await createStore(':memory:');
  const sqlDb = store.replicationDb();
  const fake = new FakeMongoDatabase();
  const replication = new MongoReplicationService(
    new SqlReplicationSource(sqlDb),
    new FakeReplicaTarget(fake),
    { database: 'minibazaar' },
  );
  await replication.run();
  const primary = new MongoPrimaryService(fake, sqlDb, { database: 'minibazaar' });
  const config = { ...loadConfig({}), adminToken: 'test-admin' };
  const server = createApp(config, store, { mongoPrimary: primary }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const headers = { 'x-admin-token': 'test-admin', 'content-type': 'application/json' };
  try {
    const denied = await fetch(`${baseUrl}/api/admin/mongodb-primary/status`);
    assert.equal(denied.status, 401);

    const imported = await fetch(`${baseUrl}/api/admin/mongodb-primary/import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'initial' }),
    });
    assert.equal(imported.status, 200);
    const importedBody = (await imported.json()) as Record<string, unknown>;
    assert.equal(importedBody.verified, true);

    const parity = await fetch(`${baseUrl}/api/admin/mongodb-primary/parity`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    assert.equal(parity.status, 200);
    const parityBody = (await parity.json()) as Record<string, unknown>;
    assert.equal(parityBody.match, true);

    const badReverse = await fetch(`${baseUrl}/api/admin/mongodb-primary/reverse-sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirm: 'nope' }),
    });
    assert.equal(badReverse.status, 400);

    const status = await fetch(`${baseUrl}/api/admin/mongodb-primary/status`, { headers });
    assert.equal(status.status, 200);
    const statusBody = (await status.json()) as { totalRows: number; dbMode: string };
    assert.ok(statusBody.totalRows > 0);
    assert.equal(statusBody.dbMode, 'sqlite');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test('off-cluster copy: batched writes, composite delete, async job status', async () => {
  const { sqlDb, fake, close } = await seededSqliteWithReplica();
  const lite = new PGlite();
  try {
    const primary = new MongoPrimaryService(fake, sqlDb, { database: 'minibazaar' });
    await primary.importFromReplica();

    // 1,200 extra scan rows: the old per-row writer needed 1,200
    // INSERT round-trips for this table alone (180s live timeout).
    const scansTable = MONGO_TABLES.find((table) => table.name === 'security_scans');
    assert.ok(scansTable);
    const appId = Number(fake.documents('apps')[0]?.id ?? 1);
    await fake.collection('security_scans').bulkWrite(
      Array.from({ length: 1200 }, (_, index) => ({
        insertOne: {
          document: rowToPrimaryDoc(scansTable, {
            id: 100000 + index,
            app_id: appId,
            scanned_at: '2026-12-15T00:00:00.000Z',
            passed: 1,
            signals: '{}',
            trigger: 'recheck',
          }),
        },
      })),
    );

    let scanInserts = 0;
    let wishlistDeletes = 0;
    const queryFn: PgQueryFn = async (sql, params) => {
      if (/INSERT INTO "security_scans"/.test(sql)) scanInserts += 1;
      if (/DELETE FROM "user_wishlist"/.test(sql)) wishlistDeletes += 1;
      if (params.length === 0) {
        const results = await lite.exec(sql);
        const last = results[results.length - 1];
        return {
          rows: (last?.rows ?? []) as Array<Record<string, unknown>>,
          rowCount: last?.affectedRows ?? 0,
        };
      }
      const result = await lite.query(sql, params as unknown[]);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: result.affectedRows ?? result.rows.length,
      };
    };
    const pgDb = createDb({ mode: 'pg', pgQueryFn: queryFn });
    const pgStore = await createStore({ mode: 'pg', pgQueryFn: queryFn, pgCloseFn: async () => {} });
    await pgDb.exec('DELETE FROM security_scans');
    await pgDb.exec('DELETE FROM apps');
    await pgDb.exec('DELETE FROM scam_reports');
    // Stale composite-PK rows the copy must delete-sync in batch.
    for (const slug of ['kalameh', 'admin-tools']) {
      await pgDb.run(
        'INSERT INTO user_wishlist (user_id, app_slug, created_at) VALUES (?, ?, ?)',
        [1, slug, '2026-12-01T00:00:00.000Z'],
      );
    }

    const copyPrimary = new MongoPrimaryService(fake, pgDb, { database: 'minibazaar' });
    assert.equal(copyPrimary.offClusterCopyStatus().state, 'idle');
    assert.throws(
      () => copyPrimary.startOffClusterCopy({ confirm: 'nope' }),
      /off_cluster_confirm_mismatch/,
    );
    const started = copyPrimary.startOffClusterCopy({ confirm: OFF_CLUSTER_COPY_CONFIRM });
    assert.equal(started.state, 'running');
    assert.ok(started.jobId);
    let job = copyPrimary.offClusterCopyStatus();
    for (let attempt = 0; attempt < 200 && job.state === 'running'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      job = copyPrimary.offClusterCopyStatus();
    }
    assert.equal(job.state, 'verified', JSON.stringify(job));
    assert.equal(job.jobId, started.jobId);
    assert.equal(job.result?.verified, true);
    const scans = job.result?.tables.find((table) => table.table === 'security_scans');
    assert.ok((scans?.upserted ?? 0) >= 1200);
    // Batched: 1,200+ rows in a handful of statements, not 1,200.
    assert.ok(scanInserts > 0 && scanInserts <= 5, `scanInserts=${scanInserts}`);
    assert.equal(wishlistDeletes, 1);
    const wishlist = await pgDb.query('SELECT app_slug FROM user_wishlist');
    assert.equal(wishlist.length, 0);
    await pgStore.close();
  } finally {
    await lite.close();
    await close();
  }
});

test('off-cluster copy: stale PG schema missing reviews.user_id is synced', async () => {
  const { sqlDb, fake, close } = await seededSqliteWithReplica();
  const lite = new PGlite();
  try {
    const primary = new MongoPrimaryService(fake, sqlDb, { database: 'minibazaar' });
    await primary.importFromReplica();

    // Mongo primary gained a signed-in review (user_id) after the
    // PG copy target last booted as primary.
    const reviewsTable = MONGO_TABLES.find((table) => table.name === 'reviews');
    assert.ok(reviewsTable);
    await fake.collection('reviews').bulkWrite([
      {
        insertOne: {
          document: rowToPrimaryDoc(reviewsTable, {
            id: 424242,
            app_slug: 'kalameh',
            tg_user_id: null,
            user_id: 42,
            author_name: 'Reviewer',
            rating: 5,
            text: 'great',
            status: 'approved',
            created_at: '2026-12-15T00:00:00.000Z',
          }),
        },
      },
    ]);

    const queryFn: PgQueryFn = async (sql, params) => {
      if (params.length === 0) {
        const results = await lite.exec(sql);
        const last = results[results.length - 1];
        return {
          rows: (last?.rows ?? []) as Array<Record<string, unknown>>,
          rowCount: last?.affectedRows ?? 0,
        };
      }
      const result = await lite.query(sql, params as unknown[]);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: result.affectedRows ?? result.rows.length,
      };
    };
    const pgDb = createDb({ mode: 'pg', pgQueryFn: queryFn });
    const pgStore = await createStore({ mode: 'pg', pgQueryFn: queryFn, pgCloseFn: async () => {} });
    await pgDb.exec('DELETE FROM security_scans');
    await pgDb.exec('DELETE FROM apps');
    await pgDb.exec('DELETE FROM scam_reports');
    // Simulate the stale copy target: columns added after cutover
    // are missing, and a pre-existing row must survive the sync.
    await pgDb.exec('DROP INDEX IF EXISTS uq_reviews_app_user');
    await pgDb.exec('ALTER TABLE reviews DROP COLUMN user_id');
    await pgDb.exec('ALTER TABLE apps DROP COLUMN name_ar');
    await pgDb.run(
      `INSERT INTO reviews (id, app_slug, tg_user_id, author_name, rating, text, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [424242, 'kalameh', null, 'Reviewer', 5, 'great', 'approved', '2026-12-15T00:00:00.000Z'],
    );

    const copyPrimary = new MongoPrimaryService(fake, pgDb, { database: 'minibazaar' });
    const copy = await copyPrimary.offClusterCopy({ confirm: OFF_CLUSTER_COPY_CONFIRM });
    assert.equal(copy.verified, true, JSON.stringify(copy.tables.filter((t) => !t.verified)));

    const review = await pgDb.get('SELECT user_id FROM reviews WHERE id = ?', [424242]);
    assert.equal(Number(review?.user_id), 42);
    const columns = await pgDb.query(
      "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'apps' AND column_name = 'name_ar'",
    );
    assert.equal(columns.length, 1);
    await pgStore.close();
  } finally {
    await lite.close();
    await close();
  }
});
