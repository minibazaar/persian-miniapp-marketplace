import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';
import type { AppReportRow, AppRow, DeveloperProfile } from './types.js';

const ADMIN_TOKEN = 'pass2-admin-token';

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig({}),
    botToken: '123456:test-bot-token',
    adminToken: ADMIN_TOKEN,
    analyticsSalt: 'pass2-test-salt',
    ...overrides,
  };
}

async function startServer(store: MiniBazaarStore) {
  const app = createApp(testConfig(), store);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function registerUser(baseUrl: string, email: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/email/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password-123', displayName: 'Reporter' }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  assert.ok(body.token);
  return body.token;
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------
// App payload: editorChoice, network, grouped event counts
// ---------------------------------------------------------------------

test('list payloads carry editorChoice, network and zeroed event counts', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = await store.listApps();
    const bySlug = new Map(apps.map((app) => [app.slug, app]));

    const kalameh = bySlug.get('kalameh');
    assert.ok(kalameh);
    assert.equal(kalameh.editorChoice, true);
    assert.equal(kalameh.network, 'none');
    assert.equal(kalameh.views7d, 0);
    assert.equal(kalameh.viewCount, 0);
    assert.equal(kalameh.clickCount, 0);

    const adminTools = bySlug.get('admin-tools');
    assert.ok(adminTools);
    assert.equal(adminTools.editorChoice, true);

    const blum = bySlug.get('blum');
    assert.ok(blum);
    assert.equal(blum.editorChoice, false);
    assert.equal(blum.network, 'crypto');
    // Boot category patch moved it to the new Web3 & DeFi category.
    assert.equal(blum.category, 'وب۳ و دیفای');

    const wallet = bySlug.get('telegram-wallet');
    assert.ok(wallet);
    assert.equal(wallet.category, 'وب۳ و دیفای');
    assert.equal(wallet.network, 'crypto');
  } finally {
    await store.close();
  }
});

test('grouped event totals split 7d / 30d / all-time windows', async () => {
  const store = await createStore(':memory:');
  try {
    const [app] = await store.listApps();
    const now = Date.now();
    const view = (visitor: string, daysAgo: number) =>
      store.recordAppView({
        appId: app.id,
        visitorHash: visitor,
        userId: null,
        at: new Date(now - daysAgo * DAY_MS),
      });
    const click = (visitor: string, daysAgo: number) =>
      store.recordAppClick({
        appId: app.id,
        visitorHash: visitor,
        userId: null,
        at: new Date(now - daysAgo * DAY_MS),
      });

    await view('v-now', 0);
    await view('v-3d', 3);
    await view('v-20d', 20);
    await view('v-40d', 40);
    await click('c-now', 0);
    await click('c-10d', 10);
    await click('c-50d', 50);

    const listed = (await store.listApps()).find((item) => item.id === app.id);
    assert.ok(listed);
    assert.equal(listed.views7d, 2);
    assert.equal(listed.views30d, 3);
    assert.equal(listed.viewCount, 4);
    assert.equal(listed.clicks7d, 1);
    assert.equal(listed.clicks30d, 2);
    assert.equal(listed.clickCount, 3);

    const detail = await store.getApp(app.slug);
    assert.ok(detail);
    assert.equal(detail.viewCount, 4);
    assert.equal(detail.clickCount, 3);
    assert.equal(detail.views7d, 2);
  } finally {
    await store.close();
  }
});

test('new categories appear with real counts', async () => {
  const store = await createStore(':memory:');
  try {
    const categories = await store.listCategories();
    const ai = categories.find((category) => category.slug === 'ai');
    const web3 = categories.find((category) => category.slug === 'web3-defi');
    assert.ok(ai);
    assert.equal(ai.name, 'هوش مصنوعی');
    assert.equal(ai.icon, '🧠');
    assert.equal(ai.count, 0);
    assert.ok(web3);
    assert.equal(web3.name, 'وب۳ و دیفای');
    assert.equal(web3.count, 2);
  } finally {
    await store.close();
  }
});

test('editor-choice seeding and category moves run once; admin changes survive reboots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'minibazaar-pass2-'));
  const dbPath = join(dir, 'test.db');
  try {
    const first = await createStore(dbPath);
    const kalameh = await first.getApp('kalameh');
    assert.equal(kalameh?.editorChoice, true);
    // Admin un-picks kalameh and moves blum back to finance.
    await first.updateAppCuration('kalameh', { editorChoice: false });
    await first.authDb().run("UPDATE apps SET category = 'مالی' WHERE slug = 'blum'");
    await first.close();

    const second = await createStore(dbPath);
    try {
      // The markers protect both admin decisions across reboots:
      // the un-pick stands, and the recategorization is not reverted.
      assert.equal((await second.getApp('kalameh'))?.editorChoice, false);
      assert.equal((await second.getApp('blum'))?.category, 'مالی');
      // Untouched moves from the first boot remain applied.
      assert.equal((await second.getApp('telegram-wallet'))?.category, 'وب۳ و دیفای');
    } finally {
      await second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------
// App reports + reporter points
// ---------------------------------------------------------------------

test('app report lifecycle: create, dedupe, confirm awards points, dismiss unflags', async () => {
  const store = await createStore(':memory:');
  const { baseUrl, close } = await startServer(store);
  try {
    const token = await registerUser(baseUrl, 'reporter@example.com');
    const target = (await store.listApps()).find((app) => app.slug === 'kalameh');
    assert.ok(target);
    assert.equal(target.openReportCount, 0);

    // Anonymous report is accepted.
    const anonRes = await fetch(`${baseUrl}/api/apps/kalameh/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reasonCategory: 'spam', details: 'Sends unsolicited ads to players.' }),
    });
    assert.equal(anonRes.status, 201);
    const anonBody = (await anonRes.json()) as { ok: boolean; report: AppReportRow };
    assert.equal(anonBody.report.status, 'pending');
    assert.equal(anonBody.report.userId, null);
    assert.equal(anonBody.report.appNameFa, 'کلمه');

    // Signed-in report, then a duplicate returns the pending original.
    const firstRes = await fetch(`${baseUrl}/api/apps/kalameh/report`, {
      method: 'POST',
      headers: bearer(token),
      body: JSON.stringify({ reasonCategory: 'scam', details: 'Charges stars without delivering prizes.' }),
    });
    assert.equal(firstRes.status, 201);
    const firstBody = (await firstRes.json()) as { report: AppReportRow };
    const dupRes = await fetch(`${baseUrl}/api/apps/kalameh/report`, {
      method: 'POST',
      headers: bearer(token),
      body: JSON.stringify({ reasonCategory: 'other', details: 'Second report from the same account.' }),
    });
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as { deduped?: boolean; report: AppReportRow };
    assert.equal(dupBody.deduped, true);
    assert.equal(dupBody.report.id, firstBody.report.id);

    // Pending reports flag the app as 'reported'.
    const flagged = await store.getApp('kalameh');
    assert.equal(flagged?.openReportCount, 2);
    assert.equal(flagged?.securityStatus, 'reported');

    // Admin queue requires the admin token and lists pending reports.
    const noToken = await fetch(`${baseUrl}/api/admin/app-reports`);
    assert.equal(noToken.status, 401);
    const queueRes = await fetch(`${baseUrl}/api/admin/app-reports?status=pending`, {
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(queueRes.status, 200);
    const queue = (await queueRes.json()) as { reports: AppReportRow[] };
    assert.equal(queue.reports.length, 2);

    // Confirm the signed-in report: scam registry + 10 points.
    const reportId = firstBody.report.id;
    const confirmRes = await fetch(`${baseUrl}/api/admin/app-reports/${reportId}/confirm`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = (await confirmRes.json()) as { report: AppReportRow };
    assert.equal(confirmBody.report.status, 'confirmed');
    assert.ok(confirmBody.report.reviewedAt);

    const warnings = await store.listScamWarnings();
    assert.ok(warnings.some((warning) => warning.username === 'kalameh_game_bot'));

    const reconfirm = await fetch(`${baseUrl}/api/admin/app-reports/${reportId}/confirm`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(reconfirm.status, 409);

    // Confirmed stays flagged; the account sees its points + reports.
    assert.equal((await store.getApp('kalameh'))?.openReportCount, 2);
    const accountRes = await fetch(`${baseUrl}/api/account/reports`, { headers: bearer(token) });
    assert.equal(accountRes.status, 200);
    const account = (await accountRes.json()) as {
      points: number;
      reports: Array<{ id: number; status: string; appNameFa: string }>;
    };
    assert.equal(account.points, 10);
    assert.equal(account.reports.length, 1);
    assert.equal(account.reports[0].status, 'confirmed');
    assert.equal(account.reports[0].appNameFa, 'کلمه');

    const accountAnon = await fetch(`${baseUrl}/api/account/reports`);
    assert.equal(accountAnon.status, 401);

    // Dismissing the confirmed report clears its flag; the anonymous
    // pending report still counts until it is dismissed too.
    const dismissRes = await fetch(`${baseUrl}/api/admin/app-reports/${reportId}/dismiss`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(dismissRes.status, 200);
    assert.equal((await store.getApp('kalameh'))?.openReportCount, 1);
    const redismiss = await fetch(`${baseUrl}/api/admin/app-reports/${reportId}/dismiss`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(redismiss.status, 409);
    const missing = await fetch(`${baseUrl}/api/admin/app-reports/99999/dismiss`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(missing.status, 404);
  } finally {
    await close();
    await store.close();
  }
});

test('app report validation: bad category, unknown slug, hard-pattern text', async () => {
  const store = await createStore(':memory:');
  const { baseUrl, close } = await startServer(store);
  try {
    const badCategory = await fetch(`${baseUrl}/api/apps/kalameh/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reasonCategory: 'rude' }),
    });
    assert.equal(badCategory.status, 400);

    const unknownApp = await fetch(`${baseUrl}/api/apps/no-such-app/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reasonCategory: 'scam' }),
    });
    assert.equal(unknownApp.status, 404);

    const hardText = await fetch(`${baseUrl}/api/apps/kalameh/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reasonCategory: 'scam', details: 'It asks users for their seed phrase.' }),
    });
    assert.equal(hardText.status, 422);
    assert.equal(((await hardText.json()) as { error: string }).error, 'report_blocked_security');

    // None of the rejected attempts stored a report.
    assert.deepEqual(await store.listAppReports('all'), []);
  } finally {
    await close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Developer follows
// ---------------------------------------------------------------------

test('developer follow toggle with real follower counts', async () => {
  const store = await createStore(':memory:');
  const { baseUrl, close } = await startServer(store);
  try {
    const kalameh = (await store.listApps()).find((app) => app.slug === 'kalameh');
    assert.ok(kalameh?.developerSlug);
    const slug = kalameh.developerSlug;

    const before = (await (await fetch(`${baseUrl}/api/developers/${slug}`)).json()) as DeveloperProfile;
    assert.equal(before.followerCount, 0);

    const unauth = await fetch(`${baseUrl}/api/developers/${slug}/follow`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const token = await registerUser(baseUrl, 'fan@example.com');
    const followRes = await fetch(`${baseUrl}/api/developers/${slug}/follow`, {
      method: 'POST',
      headers: bearer(token),
    });
    assert.equal(followRes.status, 200);
    assert.deepEqual(await followRes.json(), { ok: true, following: true, followerCount: 1 });

    // Idempotent: following again keeps the count at 1.
    const againRes = await fetch(`${baseUrl}/api/developers/${slug}/follow`, {
      method: 'POST',
      headers: bearer(token),
    });
    assert.deepEqual(await againRes.json(), { ok: true, following: true, followerCount: 1 });

    const after = (await (await fetch(`${baseUrl}/api/developers/${slug}`)).json()) as DeveloperProfile;
    assert.equal(after.followerCount, 1);

    const followsRes = await fetch(`${baseUrl}/api/account/follows`, { headers: bearer(token) });
    assert.deepEqual(await followsRes.json(), { follows: [slug] });

    const unknown = await fetch(`${baseUrl}/api/developers/no-such-developer/follow`, {
      method: 'POST',
      headers: bearer(token),
    });
    assert.equal(unknown.status, 404);

    const unfollowRes = await fetch(`${baseUrl}/api/developers/${slug}/follow`, {
      method: 'DELETE',
      headers: bearer(token),
    });
    assert.deepEqual(await unfollowRes.json(), { ok: true, following: false, followerCount: 0 });
    const followsAfter = await fetch(`${baseUrl}/api/account/follows`, { headers: bearer(token) });
    assert.deepEqual(await followsAfter.json(), { follows: [] });
  } finally {
    await close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Editor's Choice admin toggle
// ---------------------------------------------------------------------

test('admin PATCH toggles editorChoice and payloads reflect it', async () => {
  const store = await createStore(':memory:');
  const { baseUrl, close } = await startServer(store);
  try {
    const noToken = await fetch(`${baseUrl}/api/admin/apps/blum`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ editorChoice: true }),
    });
    assert.equal(noToken.status, 401);

    const patchRes = await fetch(`${baseUrl}/api/admin/apps/blum`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ editorChoice: true }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { app: AppRow };
    assert.equal(patched.app.editorChoice, true);

    const listed = (await store.listApps()).find((app) => app.slug === 'blum');
    assert.equal(listed?.editorChoice, true);

    const unpatchRes = await fetch(`${baseUrl}/api/admin/apps/blum`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ editorChoice: false }),
    });
    assert.equal(((await unpatchRes.json()) as { app: AppRow }).app.editorChoice, false);
  } finally {
    await close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Admin localization patch (shortEn + localized text)
// ---------------------------------------------------------------------

test('admin localization PATCH round-trips shortEn and leaves other fields untouched', async () => {
  const store = await createStore(':memory:');
  const { baseUrl, close } = await startServer(store);
  try {
    const before = await store.getApp('kalameh');
    assert.ok(before);
    assert.equal(before.shortEn, '');

    const noToken = await fetch(`${baseUrl}/api/admin/apps/kalameh/localization`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shortEn: 'Daily word game' }),
    });
    assert.equal(noToken.status, 401);

    const missing = await fetch(`${baseUrl}/api/admin/apps/no-such-app/localization`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ shortEn: 'Daily word game' }),
    });
    assert.equal(missing.status, 404);

    const patchRes = await fetch(`${baseUrl}/api/admin/apps/kalameh/localization`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({
        shortEn: 'Daily word-guessing game in five languages',
        descriptionEn: 'Guess the daily five-letter word in six tries.',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { app: AppRow };
    assert.equal(patched.app.shortEn, 'Daily word-guessing game in five languages');
    assert.equal(patched.app.descriptionEn, 'Guess the daily five-letter word in six tries.');
    // Untouched fields keep their values.
    assert.equal(patched.app.shortFa, before.shortFa);
    assert.equal(patched.app.shortAr, before.shortAr);
    assert.equal(patched.app.nameEn, before.nameEn);

    // The mapping survives a fresh read (short_en column round-trip).
    const reread = await store.getApp('kalameh');
    assert.equal(reread?.shortEn, 'Daily word-guessing game in five languages');

    // Store-level: partial update + unknown slug.
    const partial = await store.updateAppLocalization('kalameh', { nameAr: 'كلمة' });
    assert.equal(partial?.nameAr, 'كلمة');
    assert.equal(partial?.shortEn, 'Daily word-guessing game in five languages');
    assert.equal(await store.updateAppLocalization('no-such-app', { shortEn: 'x' }), null);

    // Feature lists round-trip in all three languages.
    const featRes = await fetch(`${baseUrl}/api/admin/apps/kalameh/localization`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({
        featuresEn: ['A fresh word every day', 'Six guesses with color hints'],
        featuresFa: ['کلمه تازه در هر روز'],
        featuresAr: ['كلمة جديدة كل يوم'],
      }),
    });
    assert.equal(featRes.status, 200);
    const featPatched = (await featRes.json()) as { app: AppRow };
    assert.deepEqual(featPatched.app.featuresEn, ['A fresh word every day', 'Six guesses with color hints']);
    assert.deepEqual(featPatched.app.featuresFa, ['کلمه تازه در هر روز']);
    assert.deepEqual(featPatched.app.featuresAr, ['كلمة جديدة كل يوم']);
    // Text fields stay untouched by a features-only patch.
    assert.equal(featPatched.app.shortEn, 'Daily word-guessing game in five languages');
    const featReread = await store.getApp('kalameh');
    assert.deepEqual(featReread?.featuresEn, ['A fresh word every day', 'Six guesses with color hints']);
  } finally {
    await close();
    await store.close();
  }
});
