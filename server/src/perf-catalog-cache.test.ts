import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Long } from 'mongodb';
import { FakeMongoDatabase } from './mongo-fake.js';
import { createMongoDb, type MongoCollectionLike } from './mongo-db.js';
import { createStore } from './store.js';

// Regression tests for the post-audit latency pass (15 Dec 2026):
// live detail/search stayed at 3.3-4.5s because every call
// re-fetched SELECT * over the whole catalog from Atlas, every
// insert paid sequence+collision round-trips, and non-star
// SELECTs transferred full documents (no projection).

test('catalog snapshot: reuse, view overlay, write invalidation', async () => {
  const store = await createStore({
    sqlitePath: ':memory:',
    catalogCacheTtlMs: 60_000,
  });
  try {
    const first = await store.listApps({});
    const second = await store.listApps({});
    const kalamehFirst = first.find((app) => app.slug === 'kalameh');
    const kalamehSecond = second.find((app) => app.slug === 'kalameh');
    assert.ok(kalamehFirst && kalamehSecond);
    // Same snapshot row objects: no catalog refetch within TTL.
    assert.equal(kalamehFirst, kalamehSecond);

    // Own-process view shows in the detail response via the
    // event-totals overlay, without a catalog refetch.
    const appId = await store.appIdBySlug('kalameh');
    assert.ok(appId !== null);
    const viewsBefore = kalamehFirst.viewCount;
    await store.recordAppView({ appId, visitorHash: 'perf-test', userId: null });
    const detail = await store.getApp('kalameh');
    assert.equal(detail?.viewCount, viewsBefore + 1);

    // A catalog write invalidates the snapshot immediately.
    const before = kalamehFirst.upvotes;
    await store.upvoteApp('kalameh', 'perf-voter');
    const third = await store.listApps({});
    const kalamehThird = third.find((app) => app.slug === 'kalameh');
    assert.ok(kalamehThird);
    assert.notEqual(kalamehThird, kalamehFirst);
    assert.equal(kalamehThird.upvotes, before + 1);
  } finally {
    await store.close();
  }
});

test('mongo adapter: identity ids reserved in blocks, one round-trip per 32', async () => {
  const fake = new FakeMongoDatabase();
  const db = await createMongoDb({
    databaseLike: fake,
    transactionRunner: fake.transactionRunner,
  });
  const insert = `INSERT INTO app_views (app_id, visitor_hash, user_id, created_at)
    VALUES (?, ?, ?, ?)`;
  const ids: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const result = await db.run(insert, [1, `v${i}`, null, '2026-12-15T00:00:00.000Z']);
    ids.push(result.lastInsertRowid);
  }
  assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  // One block reservation advanced the stored sequence by 32;
  // inserts 2-5 allocated locally with no sequence round-trip
  // and no collision probe.
  const sequence = fake.documents('_sequences').find((doc) => doc._id === 'app_views');
  assert.ok(sequence);
  assert.equal(Number((sequence.value as Long).toString()), 32);
});

test('mongo adapter: non-star SELECT sends a projection', async () => {
  const fake = new FakeMongoDatabase();
  const findOptions: Array<Record<string, unknown> | undefined> = [];
  const original = fake.collection.bind(fake);
  fake.collection = (name: string): MongoCollectionLike => {
    const collection = original(name);
    return {
      ...collection,
      find: (filter, options) => {
        findOptions.push(options as Record<string, unknown> | undefined);
        return collection.find(filter, options);
      },
    };
  };
  const db = await createMongoDb({
    databaseLike: fake,
    transactionRunner: fake.transactionRunner,
  });
  await db.run(
    `INSERT INTO apps (slug, name_fa, name_en, username, link, category,
       short_fa, description_fa, icon_emoji, icon_color, developer, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['alpha', 'نام', 'Name', 'alpha_bot', 'https://t.me/alpha_bot', 'ابزار',
     'کوتاه', 'توضیح طولانی', '🤖', '#000', 'dev', '2026-12-01T00:00:00.000Z'],
  );
  findOptions.length = 0;
  const row = await db.get('SELECT id FROM apps WHERE slug = ?', ['alpha']);
  assert.equal(row?.id, 1);
  assert.deepEqual(findOptions.at(-1)?.projection, { _id: 0, id: 1 });
});

/** Fake Mongo with a fixed per-operation latency (simulated RTT). */
class SlowFakeMongo extends FakeMongoDatabase {
  constructor(private readonly delayMs: number) {
    super();
  }

  override collection(name: string): MongoCollectionLike {
    const collection = super.collection(name);
    const delay = () =>
      new Promise<void>((resolve) => setTimeout(resolve, this.delayMs));
    const wrap = <T>(fn: () => Promise<T>): Promise<T> => delay().then(fn);
    return {
      ...collection,
      find: (filter, options) => ({
        toArray: () => wrap(() => collection.find(filter, options).toArray()),
      }),
      aggregate: (pipeline, options) => ({
        toArray: () => wrap(() => collection.aggregate(pipeline, options).toArray()),
      }),
      insertOne: (doc, options) => wrap(() => collection.insertOne(doc, options)),
      updateMany: (filter, update, options) =>
        wrap(() => collection.updateMany(filter, update, options)),
      findOneAndUpdate: (filter, update, options) =>
        wrap(() => collection.findOneAndUpdate(filter, update, options)),
    };
  }
}

test('simulated RTT: warm detail avoids catalog fetch and sequence probes', async () => {
  const fake = new SlowFakeMongo(30);
  const store = await createStore({
    mode: 'mongo',
    mongoDatabaseLike: fake,
    mongoTransactionRunner: fake.transactionRunner,
  });
  try {
    await store.warmCatalogCache();
    const detailOnce = async (visitor: string) => {
      const started = Date.now();
      const appId = await store.appIdBySlug('kalameh');
      assert.ok(appId !== null);
      await store.recordAppView({ appId, visitorHash: visitor, userId: null });
      const detail = await store.getApp('kalameh');
      assert.ok(detail);
      return Date.now() - started;
    };
    // Warm path: snapshot slug lookup + dedupe probe + insert
    // (block-allocated id) + snapshot detail = 2 round-trips.
    // The pre-fix path paid appId + dedupe + sequence + collision
    // probe + insert + full catalog + reviews = 6+ round-trips
    // plus full-document transfer.
    const elapsed = await detailOnce('warm-1');
    assert.ok(elapsed < 250, `warm detail took ${elapsed}ms at 30ms RTT`);
    const again = await detailOnce('warm-2');
    assert.ok(again < 250, `warm detail repeat took ${again}ms at 30ms RTT`);
    // Repeat visitor inside the dedupe window: own-process dedupe
    // memory skips the DB probe entirely, so no RTT is paid.
    const repeat = await detailOnce('warm-1');
    assert.ok(repeat < 60, `deduped detail took ${repeat}ms at 30ms RTT`);
  } finally {
    await store.close();
  }
});

test('bot re-verification patches snapshot instead of invalidating catalog', async () => {
  const fake = new SlowFakeMongo(30);
  const store = await createStore({
    mode: 'mongo',
    mongoDatabaseLike: fake,
    mongoTransactionRunner: fake.transactionRunner,
  });
  try {
    await store.warmCatalogCache();
    await store.setBotVerified('kalameh_game_bot', true);
    const before = await store.listApps({});
    const kalamehBefore = before.find((app) => app.slug === 'kalameh');
    assert.ok(kalamehBefore);
    assert.equal(kalamehBefore.security.greenCheck, true);
    const otherBefore = before.find((app) => app.slug !== kalamehBefore.slug);
    assert.ok(otherBefore);

    // Boot sweep step for one app: trust flips immediately...
    await store.setBotVerified(kalamehBefore.username, false);
    const started = Date.now();
    const detail = await store.getApp(kalamehBefore.slug);
    const elapsed = Date.now() - started;
    assert.ok(detail);
    assert.equal(detail.security.greenCheck, false);
    // ...without a full catalog refetch (30ms RTT fake: a refetch
    // pays appRows+reviews+security batches, well over this bound),
    // and untouched rows keep their snapshot identity.
    assert.ok(elapsed < 60, `detail after bot sweep took ${elapsed}ms`);
    const after = await store.listApps({});
    assert.equal(after.find((app) => app.slug === otherBefore.slug), otherBefore);
    assert.notEqual(after.find((app) => app.slug === kalamehBefore.slug), kalamehBefore);
  } finally {
    await store.close();
  }
});
