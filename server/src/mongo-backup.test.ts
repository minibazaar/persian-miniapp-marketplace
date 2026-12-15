import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Int32, Long, type Document } from 'mongodb';
import {
  BACKUP_DOCS_COLLECTION,
  BACKUP_META_COLLECTION,
  MongoPrimaryService,
  RETENTION_CONFIRM,
  SELFTEST_COLLECTION,
  restoreBackupConfirm,
} from './mongo-primary.js';
import {
  PRIMARY_META_COLLECTION,
  SEQUENCES_COLLECTION,
  ensurePrimarySchema,
  rowToPrimaryDoc,
  type MongoDatabaseLike,
} from './mongo-db.js';
import { mongoTable } from './mongo-schema.js';
import { FakeMongoDatabase } from './mongo-fake.js';

async function seededFake(): Promise<FakeMongoDatabase> {
  const fake = new FakeMongoDatabase();
  await ensurePrimarySchema(fake);
  const insert = async (table: string, row: Record<string, unknown>) => {
    await fake.collection(table).insertOne(rowToPrimaryDoc(mongoTable(table), row));
  };
  await insert('apps', { id: 1, slug: 'kalameh', name_fa: 'کلمه', name_en: 'Kalameh' });
  await insert('apps', { id: 2, slug: 'admin-tools', name_fa: 'ابزار', name_en: 'Admin Tools' });
  await insert('payments', {
    id: 1,
    app_slug: 'kalameh',
    package: 'hero',
    method: 'stars',
    amount: 1000,
    currency: 'XTR',
    memo: 'memo-backup',
    status: 'paid',
    created_at: '2026-12-01T00:00:00.000Z',
  });
  await fake.collection(PRIMARY_META_COLLECTION).bulkWrite([
    {
      replaceOne: {
        filter: { _id: 'primary' },
        replacement: {
          _id: 'primary',
          state: 'live',
          live: true,
          sourceRunId: 'run-1',
          importedAt: new Date('2026-12-15T09:53:15.000Z'),
          firstLiveAt: new Date('2026-12-15T09:55:14.000Z'),
          // BSON wrapper, as read back under promoteValues:false.
          totalRows: new Int32(4742),
        },
        upsert: true,
      },
    },
  ]);
  return fake;
}

test('mongo backup: status unwraps BSON totalRows; backup/verify/restore round-trip', async () => {
  const fake = await seededFake();
  let now = new Date('2026-12-16T00:00:00.000Z');
  const primary = new MongoPrimaryService(fake, null, {
    database: 'minibazaar',
    transactionRunner: fake.transactionRunner,
    now: () => now,
  });

  const status = await primary.status();
  assert.equal(status.meta?.totalRows, 4742);
  assert.equal(status.counts.apps, 2);

  const backup = await primary.createBackup({ keep: 7 });
  assert.equal(backup.state, 'verified');
  assert.equal(backup.verified, true);
  assert.equal(backup.consistency, 'snapshot');
  assert.ok(backup.totalRows >= 3);
  assert.ok(backup.tables.some((table) => table.table === SEQUENCES_COLLECTION));
  assert.ok(backup.tables.some((table) => table.table === PRIMARY_META_COLLECTION));
  assert.deepEqual(backup.prunedRunIds, []);

  const backupStatus = await primary.backupStatus();
  assert.equal(backupStatus.latestVerified?.runId, backup.runId);
  // Manifest/status carry counts and checksums only, never row data.
  assert.equal(JSON.stringify(backupStatus).includes('memo-backup'), false);
  assert.equal(JSON.stringify(backupStatus).includes('kalameh'), false);

  const verification = await primary.verifyBackup(backup.runId);
  assert.equal(verification.verified, true);
  assert.ok(verification.tables.every((table) => table.checksumMatch));

  // Damage the primary: delete an app, add a junk payment.
  await fake.collection('apps').deleteMany({ slug: 'kalameh' });
  await fake
    .collection('payments')
    .insertOne(
      rowToPrimaryDoc(mongoTable('payments'), {
        id: 99,
        app_slug: 'junk',
        package: 'hero',
        method: 'stars',
        amount: 1,
        currency: 'XTR',
        memo: 'memo-junk',
        status: 'pending',
        created_at: '2026-12-16T01:00:00.000Z',
      }),
    );

  await assert.rejects(
    () =>
      primary.restoreBackup({
        runId: backup.runId,
        confirm: restoreBackupConfirm(backup.runId),
      }),
    /maintenance_freeze_required/,
  );
  await assert.rejects(
    () =>
      primary.restoreBackup({
        runId: backup.runId,
        confirm: 'restore-mongo-backup:wrong',
        maintenanceConfirmed: true,
      }),
    /restore_confirm_mismatch/,
  );

  now = new Date('2026-12-16T02:00:00.000Z');
  const restored = await primary.restoreBackup({
    runId: backup.runId,
    confirm: restoreBackupConfirm(backup.runId),
    maintenanceConfirmed: true,
  });
  assert.equal(restored.verified, true);
  assert.ok(restored.safetyBackupRunId);
  assert.notEqual(restored.safetyBackupRunId, backup.runId);

  const apps = await fake.collection('apps').find({}).toArray();
  assert.deepEqual(
    apps.map((doc) => doc.slug).sort(),
    ['admin-tools', 'kalameh'],
  );
  const payments = await fake.collection('payments').find({}).toArray();
  assert.deepEqual(
    payments.map((doc) => doc.memo),
    ['memo-backup'],
  );
  // The safety backup captured the damaged state and is restorable.
  const safety = await primary.verifyBackup(restored.safetyBackupRunId as string);
  assert.equal(safety.verified, true);
});

test('mongo backup: retention keeps newest N verified, stale running is abandoned', async () => {
  const fake = await seededFake();
  let now = new Date('2026-12-16T00:00:00.000Z');
  const primary = new MongoPrimaryService(fake, null, {
    database: 'minibazaar',
    now: () => now,
  });

  const first = await primary.createBackup({ keep: 2 });
  assert.equal(first.consistency, 'per-table'); // no transaction runner injected
  now = new Date('2026-12-17T00:00:00.000Z');
  const second = await primary.createBackup({ keep: 2 });
  now = new Date('2026-12-18T00:00:00.000Z');
  const third = await primary.createBackup({ keep: 2 });
  assert.deepEqual(third.prunedRunIds, [first.runId]);

  const status = await primary.backupStatus();
  assert.deepEqual(
    status.runs.map((run) => run.runId).sort(),
    [second.runId, third.runId].sort(),
  );
  assert.equal(
    await fake
      .collection(BACKUP_DOCS_COLLECTION)
      .countDocuments({ '_backup.runId': first.runId }),
    0,
  );
  await assert.rejects(() => primary.verifyBackup(first.runId), /backup_not_found/);
  await assert.rejects(() => primary.createBackup({ keep: 0 }), /keep_invalid/);

  // A fresh running manifest (another process) blocks a new backup…
  await fake.collection(BACKUP_META_COLLECTION).insertOne({
    _id: '20990101T000000Z-abcdef',
    state: 'running',
    startedAt: now,
    verified: false,
    totalRows: new Int32(0),
    tables: [],
  });
  await assert.rejects(() => primary.createBackup({ keep: 2 }), /backup_in_progress/);

  // …but once stale it is abandoned, its partial docs dropped, and
  // the new backup proceeds.
  await fake
    .collection(BACKUP_DOCS_COLLECTION)
    .insertOne({
      _id: '20990101T000000Z-abcdef:apps:x',
      _backup: { runId: '20990101T000000Z-abcdef', table: 'apps' },
      doc: { _id: 'x', slug: 'partial' },
    });
  now = new Date('2026-12-18T01:00:00.000Z');
  const fourth = await primary.createBackup({ keep: 2 });
  assert.equal(fourth.verified, true);
  const after = await primary.backupStatus();
  const abandoned = after.runs.find((run) => run.runId === '20990101T000000Z-abcdef');
  assert.equal(abandoned?.state, 'abandoned');
  assert.equal(
    await fake
      .collection(BACKUP_DOCS_COLLECTION)
      .countDocuments({ '_backup.runId': '20990101T000000Z-abcdef' }),
    0,
  );
});

test('mongo retention: dry-run default, latest scan per app always preserved', async () => {
  const fake = await seededFake();
  const scan = async (id: number, appId: number, scannedAt: string) => {
    await fake.collection('security_scans').insertOne({
      _id: `scan-${id}`,
      id: new Int32(id),
      app_id: new Int32(appId),
      scanned_at: scannedAt,
      passed: new Int32(1),
      signals: '{}',
      trigger: 'bot-refresh',
    } as Document);
  };
  // App 1: four old scans + one recent. App 2: a single very old scan
  // (its latest — must survive however old it is).
  await scan(1, 1, '2026-01-01T00:00:00.000Z');
  await scan(2, 1, '2026-02-01T00:00:00.000Z');
  await scan(3, 1, '2026-03-01T00:00:00.000Z');
  await scan(4, 1, '2026-04-01T00:00:00.000Z');
  await scan(5, 1, '2026-12-15T00:00:00.000Z');
  await scan(6, 2, '2025-01-01T00:00:00.000Z');
  // Unparseable timestamp: never deleted.
  await scan(7, 1, 'not-a-date');
  // app_views are opt-in: untouched by the default policy.
  await fake.collection('app_views').insertOne({
    _id: 'view-1',
    id: new Int32(1),
    app_id: new Int32(1),
    visitor_hash: 'h',
    created_at: '2020-01-01T00:00:00.000Z',
  } as Document);

  const primary = new MongoPrimaryService(fake, null, {
    database: 'minibazaar',
    now: () => new Date('2026-12-16T00:00:00.000Z'),
  });

  const dry = await primary.pruneEventRetention({
    policies: { security_scans: { maxAgeDays: 180, keepLatestPerGroup: 2 } },
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.tables.length, 1);
  assert.equal(dry.tables[0].table, 'security_scans');
  // Keep newest 2 per app (ids 5+7 for app 1 by sort, id 6 app 2);
  // eligible: ids 1,2,3,4 minus none preserved… id 4 is 3rd newest
  // parseable but the unparseable row sorts last, so preserved are
  // 5 and 4 for app 1. Eligible = 1,2,3.
  assert.equal(dry.tables[0].eligible, 3);
  assert.equal(dry.tables[0].deleted, 0);
  assert.equal(await fake.collection('security_scans').countDocuments({}), 7);
  assert.equal(await fake.collection('app_views').countDocuments({}), 1);

  await assert.rejects(
    () => primary.pruneEventRetention({ dryRun: false }),
    /retention_confirm_mismatch/,
  );

  const pruned = await primary.pruneEventRetention({
    dryRun: false,
    confirm: RETENTION_CONFIRM,
    policies: { security_scans: { maxAgeDays: 180, keepLatestPerGroup: 2 } },
  });
  assert.equal(pruned.totalDeleted, 3);
  const remaining = await fake.collection('security_scans').find({}).toArray();
  assert.deepEqual(
    remaining.map((doc) => Number(doc.id)).sort((a, b) => a - b),
    [4, 5, 6, 7],
  );

  // keepLatestPerGroup: 0 is clamped to 1 for security_scans, and
  // maxRows caps the table while still preserving the latest per app.
  const capped = await primary.pruneEventRetention({
    dryRun: false,
    confirm: RETENTION_CONFIRM,
    policies: { security_scans: { maxRows: 2, keepLatestPerGroup: 0 } },
  });
  assert.equal(capped.tables[0].keepLatestPerGroup, 1);
  const afterCap = await fake.collection('security_scans').find({}).toArray();
  assert.ok(afterCap.some((doc) => Number(doc.id) === 5)); // latest app 1
  assert.ok(afterCap.some((doc) => Number(doc.id) === 6)); // latest app 2
  assert.ok(afterCap.some((doc) => Number(doc.id) === 7)); // unparseable kept

  // Opt-in event table with its own policy.
  const views = await primary.pruneEventRetention({
    dryRun: false,
    confirm: RETENTION_CONFIRM,
    policies: {
      security_scans: false,
      app_views: { maxAgeDays: 365, keepLatestPerGroup: 0 },
    },
  });
  assert.deepEqual(
    views.tables.map((table) => table.table),
    ['app_views'],
  );
  assert.equal(views.totalDeleted, 1);
});

test('mongo diagnostics: collections/indexes/sequences/embeddings/backup counts', async () => {
  const fake = await seededFake();
  // Lagging sequence for payments (max id 1, counter 0).
  await fake
    .collection(SEQUENCES_COLLECTION)
    .updateMany({ _id: 'payments' }, { $set: { value: Long.fromNumber(0) } }, { upsert: true });
  await fake.collection('app_embeddings').insertOne({ _id: 'emb-1', slug: 'kalameh' });
  await fake.collection('app_embeddings').insertOne({ _id: 'emb-2', slug: 'admin-tools' });
  await fake.collection('replica__meta').insertOne({
    _id: 'latest',
    runId: 'replica-run',
    verified: true,
    snapshotAt: new Date('2026-12-15T09:50:00.000Z'),
    totalRows: new Int32(4742),
  });

  // Wrapper exposing listIndexes for one table (real-driver surface).
  const wrapped: MongoDatabaseLike = {
    collection: (name) => {
      const collection = fake.collection(name);
      if (name !== 'apps') return collection;
      return {
        ...collection,
        listIndexes: async () => [
          { name: '_id_', keys: { _id: 1 }, unique: true, sparse: false },
          { name: 'pk_apps', keys: { id: 1 }, unique: true, sparse: false },
        ],
      };
    },
    listCollectionNames: () => fake.listCollectionNames(),
    createCollection: (name) => fake.createCollection(name),
  };
  const primary = new MongoPrimaryService(wrapped, null, {
    database: 'minibazaar',
    embeddingsCollection: 'app_embeddings',
  });
  const backup = await primary.createBackup({ keep: 3 });
  const diagnostics = await primary.diagnostics();

  assert.equal(diagnostics.enabled, true);
  assert.equal(diagnostics.primary?.meta?.totalRows, 4742);
  assert.equal(
    diagnostics.collections.find((entry) => entry.name === 'apps')?.documents,
    2,
  );
  assert.equal(
    diagnostics.collections.find((entry) => entry.name === BACKUP_DOCS_COLLECTION)?.kind,
    'backup',
  );
  const appsIndexes = diagnostics.indexes.find((entry) => entry.table === 'apps');
  assert.equal(appsIndexes?.actual, 2);
  assert.ok((appsIndexes?.expected ?? 0) > 2);
  const paymentsIndexes = diagnostics.indexes.find((entry) => entry.table === 'payments');
  assert.equal(paymentsIndexes?.actual, null); // fake has no listIndexes
  const paymentsSequence = diagnostics.sequences.find((entry) => entry.table === 'payments');
  assert.equal(paymentsSequence?.lagging, true);
  assert.equal(paymentsSequence?.maxId, 1);
  assert.equal(diagnostics.embeddings?.documents, 2);
  assert.equal(diagnostics.embeddings?.searchIndexes, null);
  assert.equal(diagnostics.replica?.totalRows, 4742);
  assert.equal(diagnostics.replica?.verified, true);
  assert.equal(diagnostics.backup?.latestVerifiedRunId, backup.runId);
  assert.equal(diagnostics.backup?.verifiedRuns, 1);
  assert.ok((diagnostics.backup?.documents ?? 0) > 0);
});

test('mongo transaction self-test: rollback + commit verified, cleans up', async () => {
  const fake = await seededFake();
  const primary = new MongoPrimaryService(fake, null, {
    database: 'minibazaar',
    transactionRunner: fake.transactionRunner,
  });
  const result = await primary.transactionSelfTest();
  assert.equal(result.ok, true);
  assert.equal(result.rollbackVerified, true);
  assert.equal(result.commitVerified, true);
  assert.equal(result.cleanedUp, true);
  assert.equal(await fake.collection(SELFTEST_COLLECTION).countDocuments({}), 0);

  // Idempotent: a leftover document from a crashed run is cleaned.
  await fake
    .collection(SELFTEST_COLLECTION)
    .insertOne({ _id: 'transaction-self-test', phase: 'stale', token: 'old' });
  const again = await primary.transactionSelfTest();
  assert.equal(again.ok, true);
  assert.equal(await fake.collection(SELFTEST_COLLECTION).countDocuments({}), 0);

  const noRunner = new MongoPrimaryService(fake, null, { database: 'minibazaar' });
  await assert.rejects(() => noRunner.transactionSelfTest(), /transactions_unavailable/);

  const disabled = new MongoPrimaryService(null, null, { database: 'minibazaar' });
  assert.equal((await disabled.backupStatus()).enabled, false);
  assert.equal((await disabled.diagnostics()).enabled, false);
  await assert.rejects(() => disabled.createBackup(), /mongo_primary_disabled/);
});
