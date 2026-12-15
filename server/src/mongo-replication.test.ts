import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { BSON, Binary, Decimal128, Double, Int32, Long, type Document } from 'mongodb';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import type { PgQueryFn } from './db.js';
import {
  MongoReplicationService,
  SqlReplicationSource,
  canonicalValue,
  encodeValue,
  sanitizeReplicationError,
  type MongoReplication,
  type ReplicaDocument,
  type ReplicationTarget,
} from './mongo-replication.js';
import { createStore, type MiniBazaarStore } from './store.js';

const EXPECTED_TABLES = [
  'app_clicks', 'app_reports', 'app_upvotes', 'app_views', 'apps',
  'audit_orders', 'dev_subscriptions', 'discovery_events', 'magic_tokens',
  'payments', 'review_helpful', 'reviews', 'scam_checks', 'scam_report_submissions',
  'scam_reports', 'security_scans', 'sessions', 'store_meta', 'stripe_events',
  'submissions', 'subscriptions', 'trust_counters', 'user_developer_follows',
  'user_recent_views', 'user_wishlist', 'users',
];

class FakeTarget implements ReplicationTarget {
  collections = new Map<string, Map<string, ReplicaDocument>>();
  manifests = new Map<string, Document>();
  corruptOnRead = false;

  /**
   * When true, documents pass through real BSON serialization with the
   * MongoDB driver's default value promotion (Int32/Double/small Long
   * read back as plain JS numbers), exactly as production read-back
   * behaves. The plain in-memory fake preserves wrapper instances and
   * cannot catch canonicalization drift across that boundary.
   */
  constructor(private readonly bsonRoundTrip = false) {}

  private roundTrip<T>(doc: T): T {
    if (!this.bsonRoundTrip) return doc;
    return BSON.deserialize(BSON.serialize(doc as Document)) as T;
  }

  private collection(name: string): Map<string, ReplicaDocument> {
    let existing = this.collections.get(name);
    if (!existing) {
      existing = new Map();
      this.collections.set(name, existing);
    }
    return existing;
  }

  async ensureCollection(name: string): Promise<void> {
    this.collection(name);
  }

  async upsertBatch(name: string, docs: ReplicaDocument[]): Promise<void> {
    const collection = this.collection(name);
    for (const doc of docs) collection.set(doc._id, this.roundTrip(doc));
  }

  async deleteStale(name: string, table: string, keepIds: ReadonlySet<string>): Promise<number> {
    const collection = this.collection(name);
    let deleted = 0;
    for (const [id, doc] of [...collection.entries()]) {
      if (doc._replica.table === table && !keepIds.has(id)) {
        collection.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async readReplica(name: string, table: string): Promise<ReplicaDocument[]> {
    const docs = [...this.collection(name).values()].filter(
      (doc) => doc._replica.table === table,
    );
    if (this.corruptOnRead && docs.length > 0) {
      const first = docs[0];
      const key = Object.keys(first.data)[0];
      return [{ ...first, data: { ...first.data, [key]: '__corrupt__' } }, ...docs.slice(1)];
    }
    return docs;
  }

  async writeManifest(name: string, manifest: Document): Promise<void> {
    this.manifests.set(`${name}:${String(manifest._id)}`, this.roundTrip(manifest));
  }

  async close(): Promise<void> {}
}

function serviceFor(store: MiniBazaarStore, target: FakeTarget): MongoReplicationService {
  return new MongoReplicationService(
    new SqlReplicationSource(store.replicationDb()),
    target,
    { database: 'minibazaar', batchSize: 7 },
  );
}

test('encodeValue preserves BSON types; canonicalValue unifies integers', () => {
  assert.ok(encodeValue(5, 'integer') instanceof Int32);
  assert.ok(encodeValue(5_000_000_000, 'integer') instanceof Long);
  assert.ok(encodeValue('1234567890123456789', 'bigint') instanceof Long);
  assert.equal((encodeValue('1234567890123456789', 'bigint') as Long).toString(), '1234567890123456789');
  assert.ok(encodeValue(1.5, 'double precision') instanceof Double);
  assert.ok(encodeValue('12.3400', 'numeric') instanceof Decimal128);
  assert.equal(encodeValue(null, 'text'), null);
  assert.equal(encodeValue('مدیریت گروه', 'text'), 'مدیریت گروه');

  assert.equal(canonicalValue(5), canonicalValue(new Int32(5)));
  assert.equal(canonicalValue(5n), canonicalValue(Long.fromNumber(5)));
  assert.notEqual(canonicalValue(5), canonicalValue('5'));
  assert.notEqual(canonicalValue(1), canonicalValue(new Double(1)));
  assert.equal(
    canonicalValue({ b: 1, a: [true, null] }),
    canonicalValue({ a: [true, null], b: 1 }),
  );

  // Declared type pins the numeric family across MongoDB read-back,
  // where BSON Double/Int32/small Long promote to plain JS numbers.
  // Integer-valued DOUBLE PRECISION (apps.rating = 0) was the
  // production verify failure.
  assert.equal(canonicalValue(new Double(0), 'double precision'), canonicalValue(0, 'double precision'));
  assert.equal(canonicalValue(new Double(5), 'real'), canonicalValue(5, 'real'));
  assert.notEqual(canonicalValue(0, 'double precision'), canonicalValue(0, 'integer'));
  assert.equal(canonicalValue(Long.fromNumber(42), 'bigint'), canonicalValue(42, 'bigint'));
  assert.equal(canonicalValue('42', 'bigint'), canonicalValue(42, 'bigint'));
  assert.equal(
    canonicalValue(Decimal128.fromString('12.3400'), 'numeric'),
    canonicalValue('12.3400', 'numeric'),
  );
  assert.notEqual(
    canonicalValue(Decimal128.fromString('12.3400'), 'numeric'),
    canonicalValue(Decimal128.fromString('12.34'), 'numeric'),
  );
  // Binary checksums cover the payload, not an empty view of it.
  assert.equal(
    canonicalValue(new Binary(Buffer.from([1, 2, 255]))),
    canonicalValue(Buffer.from([1, 2, 255])),
  );
  assert.notEqual(
    canonicalValue(new Binary(Buffer.from([1, 2]))),
    canonicalValue(new Binary(Buffer.from([1, 3]))),
  );
});

test('sqlite: replicates every table with verified counts/checksums, no data in result', async () => {
  const store = await createStore(':memory:');
  try {
    await store.authDb().run(
      "INSERT INTO users (email, password_hash, display_name, created_at) VALUES (?, ?, ?, ?)",
      ['person@example.com', 'hash-must-not-leak', 'Person', '2026-12-15T00:00:00.000Z'],
    );
    const target = new FakeTarget(true);
    const progressPhases: string[] = [];
    const result = await serviceFor(store, target).run((p) => progressPhases.push(p.phase));

    assert.equal(result.sourceMode, 'sqlite');
    assert.equal(result.verified, true);
    assert.deepEqual(result.tables.map((t) => t.table).sort(), EXPECTED_TABLES);
    assert.equal(result.totalTables, EXPECTED_TABLES.length);
    assert.equal(result.totalSourceRows, result.totalReplicaRows);
    assert.ok(result.totalSourceRows > 50);
    for (const table of result.tables) {
      assert.equal(table.verified, true, table.table);
      assert.equal(table.sourceRows, table.replicaRows, table.table);
      assert.equal(table.sourceChecksum, table.replicaChecksum, table.table);
      assert.match(table.sourceChecksum, /^[0-9a-f]{64}$/);
      assert.equal(table.collection, `replica_${table.table}`);
      assert.ok(target.collections.has(table.collection), table.collection);
    }
    // Empty tables still get a collection.
    assert.equal(target.collections.get('replica_sessions')?.size, 0);
    // Types/ids preserved in the replica documents.
    const appDocs = [...(target.collections.get('replica_apps')?.values() ?? [])];
    assert.ok(appDocs.length > 10);
    // BSON round-trip promotes Int32 to a plain number on read-back.
    assert.equal(typeof appDocs[0].data.id, 'number');
    assert.equal(typeof appDocs[0].data.slug, 'string');
    assert.equal(appDocs[0]._replica.columnTypes.slug, 'text');
    assert.deepEqual(appDocs[0]._replica.primaryKey, { id: appDocs[0].data.id });
    // Result + manifest carry counts/checksums only, never row data.
    assert.ok(!JSON.stringify(result).includes('hash-must-not-leak'));
    const manifest = target.manifests.get('replica__meta:latest');
    assert.ok(manifest);
    assert.equal(manifest.verified, true);
    assert.ok(!JSON.stringify(manifest).includes('hash-must-not-leak'));
    assert.ok(progressPhases.includes('reading'));
    assert.equal(progressPhases[progressPhases.length - 1], 'done');
  } finally {
    await store.close();
  }
});

test('replication is idempotent and prunes stale replica docs', async () => {
  const store = await createStore(':memory:');
  try {
    const target = new FakeTarget();
    const service = serviceFor(store, target);
    const first = await service.run();
    const second = await service.run();
    assert.equal(second.totalSourceRows, first.totalSourceRows);
    assert.equal(second.totalDeletedStale, 0);
    assert.deepEqual(
      second.tables.map((t) => t.sourceChecksum),
      first.tables.map((t) => t.sourceChecksum),
    );

    await store.authDb().run(
      "INSERT INTO scam_reports (username, reason, created_at) VALUES ('gone_bot', 'test', '2026-12-15T00:00:00.000Z')",
    );
    const withRow = await service.run();
    assert.equal(withRow.totalSourceRows, first.totalSourceRows + 1);
    await store.authDb().run("DELETE FROM scam_reports WHERE username = 'gone_bot'");
    const pruned = await service.run();
    assert.equal(pruned.totalSourceRows, first.totalSourceRows);
    assert.equal(pruned.totalDeletedStale, 1);
    assert.equal(pruned.verified, true);
  } finally {
    await store.close();
  }
});

test('verification failure throws and writes no manifest', async () => {
  const store = await createStore(':memory:');
  try {
    const target = new FakeTarget();
    target.corruptOnRead = true;
    await assert.rejects(
      () => serviceFor(store, target).run(),
      /mongo_replication_verify_failed:/,
    );
    assert.equal(target.manifests.size, 0);
  } finally {
    await store.close();
  }
});

test('pg: inventory + bigint preservation against PGlite', async () => {
  const lite = new PGlite();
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
  const store = await createStore({
    mode: 'pg',
    pgQueryFn: queryFn,
    pgCloseFn: async () => {
      await lite.close();
    },
  });
  try {
    await store.authDb().exec(
      "UPDATE apps SET owner_tg_id = 1234567890123456789, rating = 5 WHERE slug = 'kalameh'",
    );
    // Integer-valued DOUBLE PRECISION (the apps.rating default is 0)
    // plus a small BIGINT and NULLs: the exact production shape whose
    // checksum drifted when MongoDB promoted BSON Double/Long/Int32
    // back to plain JS numbers on read-back.
    await store.authDb().exec(
      "UPDATE apps SET rating = 0, owner_tg_id = 42, verified_until = NULL, pending_edit = NULL WHERE slug <> 'kalameh'",
    );
    const target = new FakeTarget(true);
    const result = await serviceFor(store, target).run();
    assert.equal(result.sourceMode, 'pg');
    assert.equal(result.verified, true);
    assert.deepEqual(result.tables.map((t) => t.table).sort(), EXPECTED_TABLES);
    const kalameh = [...(target.collections.get('replica_apps')?.values() ?? [])].find(
      (doc) => doc.data.slug === 'kalameh',
    );
    assert.ok(kalameh);
    assert.ok(kalameh.data.owner_tg_id instanceof Long);
    assert.equal((kalameh.data.owner_tg_id as Long).toString(), '1234567890123456789');
    assert.equal(kalameh._replica.columnTypes.owner_tg_id, 'bigint');
  } finally {
    await store.close();
  }
});

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), analyticsSalt: 'replication-test-salt', ...overrides };
}

test('admin replication endpoints: auth, async run, status, disabled 503', async () => {
  const store = await createStore(':memory:');
  let release: (() => void) | null = null;
  const fake: MongoReplication = {
    enabled: true,
    async run(onProgress) {
      onProgress?.({
        phase: 'writing',
        tablesTotal: 26,
        tablesCompleted: 3,
        currentTable: 'apps',
        rowsRead: 200,
        rowsWritten: 100,
      });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return {
        runId: 'run-1',
        sourceMode: 'pg',
        database: 'minibazaar',
        collectionPrefix: 'replica_',
        snapshotAt: '2026-12-15T00:00:00.000Z',
        tables: [],
        totalTables: 26,
        totalSourceRows: 200,
        totalReplicaRows: 200,
        totalDeletedStale: 0,
        verified: true,
      };
    },
    async close() {},
  };
  const server = createApp(testConfig({ adminToken: 'test-admin' }), store, {
    mongoReplication: fake,
  }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const headers = { 'x-admin-token': 'test-admin' };
  try {
    const denied = await fetch(`${baseUrl}/api/admin/mongodb-replication/run`, { method: 'POST' });
    assert.equal(denied.status, 401);
    const deniedStatus = await fetch(`${baseUrl}/api/admin/mongodb-replication/status`);
    assert.equal(deniedStatus.status, 401);

    const started = await fetch(`${baseUrl}/api/admin/mongodb-replication/run`, {
      method: 'POST',
      headers,
    });
    assert.equal(started.status, 202);
    const startedBody = (await started.json()) as Record<string, any>;
    assert.equal(startedBody.status, 'running');
    assert.equal(startedBody.alreadyRunning, false);

    const again = await fetch(`${baseUrl}/api/admin/mongodb-replication/run`, {
      method: 'POST',
      headers,
    });
    assert.equal(((await again.json()) as Record<string, any>).alreadyRunning, true);

    const running = (await (
      await fetch(`${baseUrl}/api/admin/mongodb-replication/status`, { headers })
    ).json()) as Record<string, any>;
    assert.equal(running.progress.currentTable, 'apps');

    release?.();
    let done: Record<string, any> | null = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const body = (await (
        await fetch(`${baseUrl}/api/admin/mongodb-replication/status`, { headers })
      ).json()) as Record<string, any>;
      if (body.status === 'succeeded') {
        done = body;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(done);
    assert.equal(done.result.verified, true);
    assert.equal(done.result.totalReplicaRows, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // No MONGODB_URI configured => disabled => 503, primary unaffected.
  const disabledServer = createApp(testConfig({ adminToken: 'test-admin' }), store).listen(0);
  await new Promise<void>((resolve) => disabledServer.once('listening', resolve));
  const disabledAddress = disabledServer.address();
  assert.ok(disabledAddress && typeof disabledAddress === 'object');
  try {
    const response = await fetch(
      `http://127.0.0.1:${disabledAddress.port}/api/admin/mongodb-replication/run`,
      { method: 'POST', headers },
    );
    assert.equal(response.status, 503);
  } finally {
    await new Promise<void>((resolve) => disabledServer.close(() => resolve()));
    await store.close();
  }
});

test('sanitizeReplicationError redacts Mongo URIs and credentials', () => {
  const diagnostic = sanitizeReplicationError(
    new Error('auth failed mongodb+srv://user:s3cret@host/minibazaar password=<redacted>'),
  );
  assert.ok(!diagnostic.message.includes('s3cret'));
  assert.ok(!diagnostic.message.includes('hunter2'));
});
