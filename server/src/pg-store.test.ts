import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { PgQueryFn } from './db.js';
import { seedPgFromSnapshot, type LiveSnapshot } from './seed-pg.js';
import { SEED_APPS } from './seed.js';
import { createStore, type MiniBazaarStore } from './store.js';

/**
 * PostgreSQL-mode store tests against PGlite (real PostgreSQL in
 * WASM). The same store code runs against Enzonic PG in production;
 * only the query transport differs.
 */

async function createPgStore(): Promise<MiniBazaarStore> {
  const lite = new PGlite();
  const queryFn: PgQueryFn = async (sql, params) => {
    if (params.length === 0) {
      // exec() runs multi-statement SQL; take the last result set.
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
  return createStore({
    mode: 'pg',
    pgQueryFn: queryFn,
    pgCloseFn: async () => {
      await lite.close();
    },
  });
}

test('pg: schema applies and seed catalog matches sqlite mode', async () => {
  const pg = await createPgStore();
  const sqlite = await createStore(':memory:');
  try {
    const pgApps = await pg.listApps();
    const sqliteApps = await sqlite.listApps();
    assert.equal(pgApps.length, SEED_APPS.length);
    assert.equal(pgApps.length, sqliteApps.length);
    // Byte-compatible payloads: identical JSON for the full catalog.
    assert.equal(JSON.stringify(pgApps), JSON.stringify(sqliteApps));

    const pgStats = await pg.stats();
    const sqliteStats = await sqlite.stats();
    assert.deepEqual(pgStats, sqliteStats);

    const pgTrust = await pg.scamStats();
    const sqliteTrust = await sqlite.scamStats();
    assert.equal(pgTrust.appsListed, sqliteTrust.appsListed);
    assert.equal(pgTrust.greenCheckCount, sqliteTrust.greenCheckCount);
    assert.equal(pgTrust.checksRun, 0);
  } finally {
    await pg.close();
    await sqlite.close();
  }
});

test('pg: submission lifecycle, approval transaction, bot verification', async () => {
  const store = await createPgStore();
  try {
    assert.equal(await store.usernameTaken('new_pg_bot'), false);
    const id = await store.createSubmission({
      name: 'PG Test Bot',
      username: '@new_pg_bot',
      link: 'https://t.me/new_pg_bot/app',
      category: 'بازی',
      description: 'A test mini app for the pg store tests.',
      contact: '@tester',
      origin: 'iran',
      supportsPersian: true,
      languages: 'fa,ar',
      nameAr: 'بوت اختبار',
      descriptionAr: 'تطبيق مصغر للاختبار.',
      nameEn: 'PG Test Bot',
      screenshots: [],
      submitterTgId: 1234567890123,
    });
    assert.ok(id > 0);
    assert.equal(await store.usernameTaken('new_pg_bot'), true);

    const pending = await store.listSubmissions('pending');
    assert.ok(pending.some((s) => s.id === id));

    const approved = await store.approveSubmission(id);
    assert.ok(approved);
    assert.equal(approved.submission.status, 'approved');
    assert.equal(approved.app.slug, 'new-pg-bot');
    assert.equal(approved.app.developerVerified, false); // ownership needs challenge
    assert.equal(approved.app.languages, 'fa,ar');
    assert.equal(approved.app.nameAr, 'بوت اختبار');
    assert.equal(approved.app.descriptionAr, 'تطبيق مصغر للاختبار.');
    assert.equal(approved.app.supportsPersian, true);

    const arabicApps = await store.listApps({ lang: 'ar' });
    assert.ok(arabicApps.some((app) => app.slug === 'new-pg-bot'));
    const curated = await store.updateAppCuration('new-pg-bot', {
      shortAr: 'وصف قصير',
      languages: 'ar,en',
    });
    assert.equal(curated?.shortAr, 'وصف قصير');
    assert.equal(curated?.supportsPersian, false);

    const ownerView = await store.getAppOwnerView('new-pg-bot');
    assert.equal(ownerView?.ownerTgId, null); // submitter is not auto-owner
    const claim = await store.startOwnerClaim('new-pg-bot', 1234567890123);
    assert.ok(claim?.code.startsWith('MB-VERIFY-'));
    assert.equal(await store.completeOwnerClaim('new-pg-bot', 999), false);
    assert.equal(await store.completeOwnerClaim('new-pg-bot', 1234567890123), true);
    assert.equal((await store.getAppOwnerView('new-pg-bot'))?.ownerTgId, 1234567890123);
    assert.equal((await store.getApp('new-pg-bot'))?.developerVerified, true);

    await store.setBotVerified('new_pg_bot', true);
    const usernames = await store.listAppUsernames();
    assert.ok(usernames.includes('new_pg_bot'));

    // Double approval is refused.
    assert.equal(await store.approveSubmission(id), null);
  } finally {
    await store.close();
  }
});

test('pg: reviews, helpful votes, rating aggregate', async () => {
  const store = await createPgStore();
  try {
    const review = await store.createReview({
      appSlug: 'kalameh',
      tgUserId: 9876543210987,
      authorName: 'PG Tester',
      rating: 4,
      text: 'Works well.',
      status: 'approved',
    });
    assert.equal(review.tgUserId, 9876543210987);
    assert.equal(await store.hasReviewFromUser('kalameh', 9876543210987), true);

    const vote = await store.toggleReviewHelpful(review.id, 42);
    assert.deepEqual(vote, { helpful: 1, voted: true });
    const toggledOff = await store.toggleReviewHelpful(review.id, 42);
    assert.deepEqual(toggledOff, { helpful: 0, voted: false });
    const votedAgain = await store.toggleReviewHelpful(review.id, 42);
    assert.deepEqual(votedAgain, { helpful: 1, voted: true });

    const listed = await store.listAppReviews('kalameh', 42);
    assert.equal(listed.count, 1);
    assert.equal(listed.average, 4);
    assert.equal(listed.reviews[0].helpful, 1);
    assert.equal(listed.reviews[0].votedByMe, true);

    const app = await store.getApp('kalameh');
    assert.equal(app?.rating, 4);
    assert.equal(app?.reviewCount, 1);
  } finally {
    await store.close();
  }
});

test('pg: payments, slot application, subscriptions, stripe events', async () => {
  const store = await createPgStore();
  try {
    const app = (await store.listApps({}))[0];
    const payment = await store.createPayment({
      appSlug: app.slug,
      packageId: 'featured',
      method: 'stripe',
      amount: 500,
      currency: 'EUR',
      memo: 'MB-PG-test',
      demo: false,
    });
    assert.equal(payment.status, 'pending');

    const confirmed = await store.confirmPaidPayment(payment.id, 'pi_test');
    assert.equal(confirmed?.payment.status, 'paid');
    assert.equal(confirmed?.app?.featured, true);

    // Idempotent: second confirmation does not re-apply.
    const again = await store.confirmPaidPayment(payment.id, 'pi_test');
    assert.equal(again?.payment.status, 'paid');
    assert.equal(again?.app?.featuredUntil, confirmed?.app?.featuredUntil);

    assert.equal(await store.isStripeEventProcessed('evt_pg_1'), false);
    await store.markStripeEventProcessed('evt_pg_1', 'checkout.session.completed');
    await store.markStripeEventProcessed('evt_pg_1', 'checkout.session.completed');
    assert.equal(await store.isStripeEventProcessed('evt_pg_1'), true);

    const sub = await store.createSubscriptionRecord({
      paymentId: payment.id,
      appSlug: app.slug,
      packageId: 'featured',
      stripeSubscriptionId: 'sub_pg_1',
      stripeCustomerId: 'cus_pg_1',
      status: 'active',
      currentPeriodEnd: '2027-01-15T00:00:00.000Z',
    });
    const dupe = await store.createSubscriptionRecord({
      paymentId: payment.id,
      appSlug: app.slug,
      packageId: 'featured',
      stripeSubscriptionId: 'sub_pg_1',
      stripeCustomerId: 'cus_pg_1',
      status: 'active',
      currentPeriodEnd: '2027-01-15T00:00:00.000Z',
    });
    assert.equal(dupe.id, sub.id);

    assert.equal(await store.applySubscriptionRenewal(sub, 'in_pg_1', '2027-02-15T00:00:00.000Z'), true);
    const refreshed = await store.getSubscriptionByStripeId('sub_pg_1');
    assert.ok(refreshed);
    assert.equal(await store.applySubscriptionRenewal(refreshed, 'in_pg_1', '2027-02-15T00:00:00.000Z'), false);
    const active = await store.activeSubscriptionFor(app.slug, 'featured');
    assert.equal(active?.currentPeriodEnd, '2027-02-15T00:00:00.000Z');
  } finally {
    await store.close();
  }
});

test('pg: scam-check v2 log, cache, counters, report lifecycle', async () => {
  const store = await createPgStore();
  try {
    await store.setBotVerified('kalameh_game_bot', true);
    const result = await store.runScamCheck('https://t.me/kalameh_game_bot');
    assert.equal(result.verdict, 'no-known-reports');
    assert.equal(result.slug, 'kalameh');

    const bySlug = await store.getScamCheckBySlug('kalameh');
    assert.equal(bySlug?.slug, 'kalameh');

    const squat = await store.runScamCheck('grouptoolkitb0t');
    assert.equal(squat.verdict, 'risk-indicators');

    await store.bumpIntakeCounter('intake_scam_rejected');
    await store.bumpIntakeCounter('intake_scam_rejected');
    const stats = await store.scamStats();
    assert.equal(stats.checksRun, 2);
    assert.equal(stats.appsScreened, 2);
    assert.equal(stats.scamsFlagged, 1);

    const report = await store.createScamReportSubmission({
      username: 'pg_drainer_bot',
      category: 'drainer',
      description: 'Drains wallets.',
      evidenceUrl: '',
      reporterContact: '',
    });
    const approved = await store.approveScamReportSubmission(report.id);
    assert.equal(approved?.status, 'approved');
    assert.equal(await store.isScamBlocked('pg_drainer_bot'), true);
    const warnings = await store.listScamWarnings();
    assert.ok(warnings.some((w) => w.username === 'pg_drainer_bot'));
  } finally {
    await store.close();
  }
});

test('pg: snapshot seed syncs live state idempotently', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const snapshot = JSON.parse(
    readFileSync(join(here, '..', 'data', 'live-snapshot.json'), 'utf8'),
  ) as LiveSnapshot;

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
  const { createDb } = await import('./db.js');
  const store = await createStore({ mode: 'pg', pgQueryFn: queryFn, pgCloseFn: async () => {} });
  const db = createDb({ mode: 'pg', pgQueryFn: queryFn });
  try {
    const first = await seedPgFromSnapshot(db, snapshot);
    assert.equal(first.appsUpserted, snapshot.apps.length);

    const stats = await store.scamStats();
    assert.equal(stats.appsListed, snapshot.trustStats.appsListed);
    assert.equal(stats.greenCheckCount, snapshot.trustStats.greenCheckCount);
    assert.equal(stats.appsScreened, snapshot.trustStats.appsScreened);
    assert.equal(stats.intakeCountersSince, snapshot.trustStats.intakeCountersSince);

    const kalameh = await store.getApp('kalameh');
    assert.equal(kalameh?.security.greenCheck, true);

    // Re-run converges: no duplicate apps, counters unchanged.
    const second = await seedPgFromSnapshot(db, snapshot);
    assert.equal(second.appsInserted, 0);
    const statsAfter = await store.scamStats();
    assert.equal(statsAfter.appsListed, stats.appsListed);
    assert.equal(statsAfter.appsScreened, stats.appsScreened);
  } finally {
    await store.close();
    await lite.close();
  }
});

test('pg: boot seed fills an empty catalog once, never overwrites live data', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const snapshot = JSON.parse(
    readFileSync(join(here, '..', 'data', 'live-snapshot.json'), 'utf8'),
  ) as LiveSnapshot;
  const snapshotKalameh = snapshot.apps.find((app) => app.slug === 'kalameh');
  assert.ok(snapshotKalameh);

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
  const pgOptions = { mode: 'pg' as const, pgQueryFn: queryFn, pgCloseFn: async () => {} };

  // First boot on the empty database: snapshot seed runs.
  const first = await createStore({ ...pgOptions, bootSeedSnapshot: true });
  try {
    assert.equal(first.bootSeedError, null);
    assert.equal(first.bootSeedReport?.appsUpserted, snapshot.apps.length);
    assert.equal(first.bootSeedReport?.appsInserted, snapshot.apps.length);

    const stats = await first.scamStats();
    assert.equal(stats.appsListed, snapshot.trustStats.appsListed);
    assert.equal(stats.greenCheckCount, snapshot.trustStats.greenCheckCount);

    // Seed metrics purged at boot (13 Dec 2026): snapshot upvotes are
    // invented, so the first real vote counts from honest zero.
    const seeded = await first.getApp('kalameh');
    assert.equal(seeded?.upvotes, 0);
    assert.equal(seeded?.monthlyUsers, 0);
    const upvoted = await first.upvoteApp('kalameh', 'tg:test-voter');
    assert.equal(upvoted?.upvotes, 1);
  } finally {
    await first.close();
  }

  // Restart on the now-live database: no seed, upvote preserved.
  const second = await createStore({ ...pgOptions, bootSeedSnapshot: true });
  try {
    assert.equal(second.bootSeedReport, null);
    assert.equal(second.bootSeedError, null);
    const kalameh = await second.getApp('kalameh');
    assert.equal(kalameh?.upvotes, 1); // real vote survives purge + restart
  } finally {
    await second.close();
    await lite.close();
  }
});
