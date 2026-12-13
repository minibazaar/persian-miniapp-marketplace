import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import type { PgQueryFn } from './db.js';
import { createStore, type MiniBazaarStore } from './store.js';
import type { AdminKpis, DevAppAnalytics } from './types.js';

const BOT_TOKEN = '123456:analytics-test-bot-token';
const ADMIN_TOKEN = 'analytics-test-admin';

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig({}),
    botToken: BOT_TOKEN,
    adminToken: ADMIN_TOKEN,
    analyticsSalt: 'analytics-test-salt',
    ...overrides,
  };
}

async function startServer(config: Config, store: MiniBazaarStore) {
  const app = createApp(config, store);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Builds a correctly signed Telegram Mini App initData string. */
function signedInitData(userId: number): string {
  const params = new URLSearchParams({
    query_id: 'analytics-test',
    user: JSON.stringify({ id: userId, first_name: 'Dev' }),
    auth_date: String(Math.floor(Date.now() / 1000)),
  });
  const pairs: string[] = [];
  params.forEach((value, key) => pairs.push(`${key}=${value}`));
  pairs.sort();
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const hash = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

async function claimApp(store: MiniBazaarStore, slug: string, tgUserId: number): Promise<void> {
  await store.authDb().run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [tgUserId, slug]);
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------------
// Store-level: recording, dedupe, aggregation windows
// ---------------------------------------------------------------------

test('recordAppView dedupes the same visitor+app within 30 minutes', async () => {
  const store = await createStore(':memory:');
  try {
    const [app] = await store.listApps();
    const t0 = new Date('2026-12-11T10:00:00.000Z');
    assert.equal(
      await store.recordAppView({ appId: app.id, visitorHash: 'h1', userId: null, at: t0 }),
      true,
    );
    // Same visitor 10 minutes later: deduped.
    assert.equal(
      await store.recordAppView({
        appId: app.id,
        visitorHash: 'h1',
        userId: null,
        at: new Date(t0.getTime() + 10 * 60 * 1000),
      }),
      false,
    );
    // Same visitor after the window: counts again.
    assert.equal(
      await store.recordAppView({
        appId: app.id,
        visitorHash: 'h1',
        userId: null,
        at: new Date(t0.getTime() + 31 * 60 * 1000),
      }),
      true,
    );
    // A different visitor inside the window counts.
    assert.equal(
      await store.recordAppView({ appId: app.id, visitorHash: 'h2', userId: 7, at: t0 }),
      true,
    );
    const counts = await store.appEventCounts(app.id);
    assert.equal(counts.views, 3);
    assert.equal(counts.clicks, 0);
  } finally {
    await store.close();
  }
});

test('recordAppClick dedupes double-taps and stores the session user id', async () => {
  const store = await createStore(':memory:');
  try {
    const [app] = await store.listApps();
    const t0 = new Date('2026-12-11T10:00:00.000Z');
    assert.equal(
      await store.recordAppClick({ appId: app.id, visitorHash: 'h1', userId: 42, at: t0 }),
      true,
    );
    assert.equal(
      await store.recordAppClick({
        appId: app.id,
        visitorHash: 'h1',
        userId: 42,
        at: new Date(t0.getTime() + 5 * 1000),
      }),
      false,
    );
    const row = await store.authDb().get(
      'SELECT user_id, visitor_hash FROM app_clicks WHERE app_id = ?',
      [app.id],
    );
    assert.equal(Number(row?.user_id), 42);
    assert.equal(row?.visitor_hash, 'h1');
    assert.equal((await store.appEventCounts(app.id)).clicks, 1);
  } finally {
    await store.close();
  }
});

test('devAnalytics aggregates 7/30-day windows and conversion per owned app', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = await store.listApps();
    const [mine, other] = apps;
    await claimApp(store, mine.slug, 1001);
    await claimApp(store, other.slug, 2002);

    const now = new Date('2026-12-11T12:00:00.000Z');
    const record = async (kind: 'view' | 'click', appId: number, hash: string, daysAgo: number) => {
      const at = new Date(now.getTime() - daysAgo * DAY);
      if (kind === 'view') await store.recordAppView({ appId, visitorHash: hash, userId: null, at });
      else await store.recordAppClick({ appId, visitorHash: hash, userId: null, at });
    };
    // Mine: 4 views in 7d (one 3 days ago, three today-ish), 1 click in 7d,
    // plus 1 view + 1 click 20 days ago, and 1 view 40 days ago (outside 30d).
    await record('view', mine.id, 'a', 0);
    await record('view', mine.id, 'b', 0);
    await record('view', mine.id, 'c', 1);
    await record('view', mine.id, 'd', 3);
    await record('click', mine.id, 'a', 0);
    await record('view', mine.id, 'e', 20);
    await record('click', mine.id, 'e', 20);
    await record('view', mine.id, 'f', 40);
    // Other developer's app gets traffic too — must not leak into mine.
    await record('view', other.id, 'a', 0);
    await record('click', other.id, 'a', 0);

    const analytics = await store.devAnalytics(1001, now);
    assert.equal(analytics.length, 1);
    const [row] = analytics;
    assert.equal(row.slug, mine.slug);
    assert.equal(row.views7d, 4);
    assert.equal(row.clicks7d, 1);
    assert.equal(row.conversion7d, 25);
    assert.equal(row.views30d, 5);
    assert.equal(row.clicks30d, 2);
    assert.equal(row.conversion30d, 40);

    // The other developer sees only their own app.
    const otherAnalytics = await store.devAnalytics(2002, now);
    assert.equal(otherAnalytics.length, 1);
    assert.equal(otherAnalytics[0].slug, other.slug);
    assert.equal(otherAnalytics[0].views7d, 1);

    // A developer with no claimed apps gets an empty list.
    assert.deepEqual(await store.devAnalytics(9999, now), []);
  } finally {
    await store.close();
  }
});

test('adminKpis computes conversion, active developers, and queue SLA', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = await store.listApps();
    await claimApp(store, apps[0].slug, 1001);
    await claimApp(store, apps[1].slug, 1001); // same developer, second app
    await claimApp(store, apps[2].slug, 2002);

    const now = new Date('2026-12-11T12:00:00.000Z');
    // 8 views / 2 clicks in 7d; 2 more views 10 days ago (30d only).
    for (let i = 0; i < 8; i += 1) {
      await store.recordAppView({ appId: apps[0].id, visitorHash: `v${i}`, userId: null, at: now });
    }
    for (let i = 0; i < 2; i += 1) {
      await store.recordAppClick({ appId: apps[0].id, visitorHash: `v${i}`, userId: null, at: now });
      await store.recordAppView({
        appId: apps[1].id,
        visitorHash: `w${i}`,
        userId: null,
        at: new Date(now.getTime() - 10 * DAY),
      });
    }

    // Two pending submissions: one fresh, one 72h old.
    const freshId = await store.createSubmission({
      name: 'Fresh Bot',
      username: 'fresh_bot_test',
      link: 'https://t.me/fresh_bot_test/app',
      category: apps[0].category,
      description: 'A fresh test submission for KPI tests.',
      contact: '@fresh',
      origin: 'iran',
      supportsPersian: true,
      languages: 'fa',
      nameAr: '',
      descriptionAr: '',
      nameEn: '',
      screenshots: [],
      submitterTgId: null,
    });
    const staleId = await store.createSubmission({
      name: 'Stale Bot',
      username: 'stale_bot_test',
      link: 'https://t.me/stale_bot_test/app',
      category: apps[0].category,
      description: 'A stale test submission for KPI tests.',
      contact: '@stale',
      origin: 'iran',
      supportsPersian: true,
      languages: 'fa',
      nameAr: '',
      descriptionAr: '',
      nameEn: '',
      screenshots: [],
      submitterTgId: null,
    });
    await store.authDb().run('UPDATE submissions SET created_at = ? WHERE id = ?', [
      new Date(now.getTime() - 1 * HOUR).toISOString(),
      freshId,
    ]);
    await store.authDb().run('UPDATE submissions SET created_at = ? WHERE id = ?', [
      new Date(now.getTime() - 72 * HOUR).toISOString(),
      staleId,
    ]);

    const kpis = await store.adminKpis(now);
    assert.equal(kpis.views7d, 8);
    assert.equal(kpis.clicks7d, 2);
    assert.equal(kpis.conversion7d, 25);
    assert.equal(kpis.views30d, 10);
    assert.equal(kpis.clicks30d, 2);
    assert.equal(kpis.conversion30d, 20);
    assert.equal(kpis.activeDevelopers, 2);
    assert.equal(kpis.totalApps, apps.length);
    assert.equal(kpis.pendingSubmissions, 2);
    assert.equal(kpis.pendingOver48h, 1);
    assert.equal(kpis.oldestPendingAgeHours, 72);
  } finally {
    await store.close();
  }
});

test('adminKpis reports null conversion and null oldest age with no data', async () => {
  const store = await createStore(':memory:');
  try {
    const kpis = await store.adminKpis(new Date('2026-12-11T12:00:00.000Z'));
    assert.equal(kpis.views7d, 0);
    assert.equal(kpis.conversion7d, null);
    assert.equal(kpis.conversion30d, null);
    assert.equal(kpis.pendingSubmissions, 0);
    assert.equal(kpis.pendingOver48h, 0);
    assert.equal(kpis.oldestPendingAgeHours, null);
    assert.equal(kpis.activeDevelopers, 0);
  } finally {
    await store.close();
  }
});

// ---------------------------------------------------------------------
// HTTP: view recording on detail fetch, click endpoint, authz
// ---------------------------------------------------------------------

test('GET /api/apps/:slug records a deduped view and returns real counts', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const [app] = await store.listApps();
    const first = await fetch(`${server.baseUrl}/api/apps/${app.slug}`, {
      headers: { 'User-Agent': 'analytics-test-a' },
    });
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as { app: { viewCount: number; clickCount: number } };
    assert.equal(firstBody.app.viewCount, 1);
    assert.equal(firstBody.app.clickCount, 0);

    // Same visitor (same IP+UA) refreshes: still one view.
    const refresh = await fetch(`${server.baseUrl}/api/apps/${app.slug}`, {
      headers: { 'User-Agent': 'analytics-test-a' },
    });
    const refreshBody = (await refresh.json()) as { app: { viewCount: number } };
    assert.equal(refreshBody.app.viewCount, 1);

    // A different visitor counts.
    const other = await fetch(`${server.baseUrl}/api/apps/${app.slug}`, {
      headers: { 'User-Agent': 'analytics-test-b' },
    });
    const otherBody = (await other.json()) as { app: { viewCount: number } };
    assert.equal(otherBody.app.viewCount, 2);

    // Unknown app: 404 and no event recorded.
    const missing = await fetch(`${server.baseUrl}/api/apps/no-such-app`);
    assert.equal(missing.status, 404);
  } finally {
    await server.close();
    await store.close();
  }
});

test('POST /api/apps/:slug/click records clicks and 404s unknown apps', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const [app] = await store.listApps();
    const click = await fetch(`${server.baseUrl}/api/apps/${app.slug}/click`, {
      method: 'POST',
      headers: { 'User-Agent': 'analytics-test-a' },
    });
    assert.equal(click.status, 200);
    assert.deepEqual(await click.json(), { ok: true, recorded: true });

    const again = await fetch(`${server.baseUrl}/api/apps/${app.slug}/click`, {
      method: 'POST',
      headers: { 'User-Agent': 'analytics-test-a' },
    });
    assert.deepEqual(await again.json(), { ok: true, recorded: false });

    const missing = await fetch(`${server.baseUrl}/api/apps/no-such-app/click`, { method: 'POST' });
    assert.equal(missing.status, 404);

    const detail = await fetch(`${server.baseUrl}/api/apps/${app.slug}`, {
      headers: { 'User-Agent': 'analytics-test-a' },
    });
    const body = (await detail.json()) as { app: { clickCount: number } };
    assert.equal(body.app.clickCount, 1);
  } finally {
    await server.close();
    await store.close();
  }
});

test('GET /api/dev/analytics requires auth and returns only own apps', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const apps = await store.listApps();
    await claimApp(store, apps[0].slug, 1001);
    await claimApp(store, apps[1].slug, 2002);
    await store.recordAppView({ appId: apps[0].id, visitorHash: 'x', userId: null });
    await store.recordAppView({ appId: apps[1].id, visitorHash: 'x', userId: null });

    const anon = await fetch(`${server.baseUrl}/api/dev/analytics`);
    assert.equal(anon.status, 401);

    const mine = await fetch(`${server.baseUrl}/api/dev/analytics`, {
      headers: { 'x-telegram-init-data': signedInitData(1001) },
    });
    assert.equal(mine.status, 200);
    const mineBody = (await mine.json()) as { apps: DevAppAnalytics[] };
    assert.equal(mineBody.apps.length, 1);
    assert.equal(mineBody.apps[0].slug, apps[0].slug);
    assert.equal(mineBody.apps[0].views7d, 1);

    const theirs = await fetch(`${server.baseUrl}/api/dev/analytics`, {
      headers: { 'x-telegram-init-data': signedInitData(2002) },
    });
    const theirsBody = (await theirs.json()) as { apps: DevAppAnalytics[] };
    assert.equal(theirsBody.apps.length, 1);
    assert.equal(theirsBody.apps[0].slug, apps[1].slug);

    // A signed-in session with a linked Telegram id also works.
    const login = await fetch(`${server.baseUrl}/api/auth/telegram/initdata`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: signedInitData(1001) }),
    });
    assert.equal(login.status, 200);
    const loginBody = (await login.json()) as { token: string };
    const viaSession = await fetch(`${server.baseUrl}/api/dev/analytics`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(viaSession.status, 200);
    const sessionBody = (await viaSession.json()) as { apps: DevAppAnalytics[] };
    assert.equal(sessionBody.apps.length, 1);
    assert.equal(sessionBody.apps[0].slug, apps[0].slug);

    // Forged initData is rejected.
    const forged = await fetch(`${server.baseUrl}/api/dev/analytics`, {
      headers: { 'x-telegram-init-data': signedInitData(1001).replace(/hash=[0-9a-f]+/, 'hash=deadbeef') },
    });
    assert.equal(forged.status, 403);
  } finally {
    await server.close();
    await store.close();
  }
});

test('GET /api/admin/kpis is admin-guarded and returns the KPI summary', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const [app] = await store.listApps();
    await claimApp(store, app.slug, 1001);
    await store.recordAppView({ appId: app.id, visitorHash: 'x', userId: null });
    await store.recordAppClick({ appId: app.id, visitorHash: 'x', userId: null });

    const noToken = await fetch(`${server.baseUrl}/api/admin/kpis`);
    assert.equal(noToken.status, 401);

    const res = await fetch(`${server.baseUrl}/api/admin/kpis`, {
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(res.status, 200);
    const kpis = (await res.json()) as AdminKpis;
    assert.equal(kpis.views7d, 1);
    assert.equal(kpis.clicks7d, 1);
    assert.equal(kpis.conversion7d, 100);
    assert.equal(kpis.activeDevelopers, 1);
    assert.ok(kpis.totalApps > 0);
    assert.equal(kpis.pendingOver48h, 0);
    assert.equal(kpis.oldestPendingAgeHours, null);
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// PostgreSQL parity (PGlite): schema + analytics queries
// ---------------------------------------------------------------------

test('pg: analytics recording, dev aggregation, and KPIs work on PostgreSQL', async () => {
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
    const [app] = await store.listApps();
    await claimApp(store, app.slug, 3003);
    const now = new Date('2026-12-11T12:00:00.000Z');
    assert.equal(await store.recordAppView({ appId: app.id, visitorHash: 'p1', userId: null, at: now }), true);
    assert.equal(await store.recordAppView({ appId: app.id, visitorHash: 'p1', userId: null, at: now }), false);
    assert.equal(await store.recordAppClick({ appId: app.id, visitorHash: 'p1', userId: 5, at: now }), true);

    const detail = await store.getApp(app.slug);
    assert.equal(detail?.viewCount, 1);
    assert.equal(detail?.clickCount, 1);

    const analytics = await store.devAnalytics(3003, now);
    assert.equal(analytics.length, 1);
    assert.equal(analytics[0].views30d, 1);
    assert.equal(analytics[0].conversion30d, 100);

    const kpis = await store.adminKpis(now);
    assert.equal(kpis.views7d, 1);
    assert.equal(kpis.activeDevelopers, 1);
    assert.equal(kpis.oldestPendingAgeHours, null);
  } finally {
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Trusted Discovery Rate funnel (13 Dec 2026)
// ---------------------------------------------------------------------

test('TDR counts only sessions with evidence view then open of same product', async () => {
  const store = await createStore(':memory:');
  try {
    const now = new Date('2026-12-13T12:00:00.000Z');
    const at = (min: number) => new Date(now.getTime() + min * 60_000);
    const ev = (
      sessionHash: string,
      eventType: 'discovery' | 'product_view' | 'evidence_view' | 'open_click',
      min: number,
      slug = '',
    ) =>
      store.recordDiscoveryEvent({
        sessionHash,
        eventType,
        productKind: slug ? 'mini-app' : '',
        productSlug: slug,
        source: eventType === 'discovery' ? 'search' : '',
        locale: 'fa',
        at: at(min),
      });
    // Session A: full evidence-informed path.
    await ev('a', 'discovery', 0);
    await ev('a', 'product_view', 1, 'kalameh');
    await ev('a', 'evidence_view', 2, 'kalameh');
    await ev('a', 'open_click', 3, 'kalameh');
    // Session B: opens without viewing evidence.
    await ev('b', 'discovery', 0);
    await ev('b', 'open_click', 1, 'kalameh');
    // Session C: evidence for one product, opens another.
    await ev('c', 'discovery', 0);
    await ev('c', 'evidence_view', 1, 'kalameh');
    await ev('c', 'open_click', 2, 'other-app');
    // Session D: discovery only. Duplicate discovery dedupes.
    assert.equal(await ev('d', 'discovery', 0), true);
    assert.equal(await ev('d', 'discovery', 5), false);

    const kpis = await store.adminKpis(new Date(now.getTime() + 60 * 60_000));
    assert.equal(kpis.tdrDiscoverySessions7d, 4);
    assert.equal(kpis.tdrEvidenceOpens7d, 1);
    assert.equal(kpis.tdr7d, 25);
    assert.equal(kpis.tdr30d, 25);
  } finally {
    await store.close();
  }
});

test('POST /api/discovery/events validates and stores only a session hash', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const ok = await fetch(`${server.baseUrl}/api/discovery/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'test-session-1234567890',
        eventType: 'discovery',
        source: 'finder',
        locale: 'en',
      }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, recorded: true });

    const bad = await fetch(`${server.baseUrl}/api/discovery/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'x', eventType: 'discovery', source: 'search' }),
    });
    assert.equal(bad.status, 400);

    const row = await store.authDb().get(
      'SELECT session_hash, event_type, source FROM discovery_events',
      [],
    );
    assert.equal(row?.event_type, 'discovery');
    assert.equal(row?.source, 'finder');
    assert.notEqual(row?.session_hash, 'test-session-1234567890');
    assert.equal(String(row?.session_hash).length, 64);
  } finally {
    await server.close();
    await store.close();
  }
});
