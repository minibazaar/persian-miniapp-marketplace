import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  appShortNameFromLink,
  buildTelegramDeepLink,
  classifyIntroVideoUrl,
  touchesProfileFields,
  validateAppShortName,
  validateDeveloperName,
  validateIntroVideoUrl,
  validateOfficialWebsite,
  validateProfileEdit,
  validateReleaseDate,
} from './app-profile.js';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import type { PgQueryFn } from './db.js';
import { createStore, type MiniBazaarStore } from './store.js';
import type { AppOwnerView } from './types.js';

const BOT_TOKEN = 'test-bot-token';
const ADMIN_TOKEN = 'test-admin-token';
const OWNER_ID = 424242;

// ---------------------------------------------------------------------
// Deep-link builder
// ---------------------------------------------------------------------

test('deep link: short name opens the Mini App with startapp attribution', () => {
  assert.equal(
    buildTelegramDeepLink({ username: 'kalameh_game_bot', appShortName: 'kalameh' }),
    'https://t.me/kalameh_game_bot/kalameh?startapp=minibazaar',
  );
});

test('deep link: no short name opens the bot chat with start attribution', () => {
  assert.equal(
    buildTelegramDeepLink({ username: 'persianflashbot' }),
    'https://t.me/persianflashbot?start=minibazaar',
  );
  assert.equal(
    buildTelegramDeepLink({ username: 'persianflashbot', appShortName: null }),
    'https://t.me/persianflashbot?start=minibazaar',
  );
  assert.equal(
    buildTelegramDeepLink({ username: 'persianflashbot', appShortName: '  ' }),
    'https://t.me/persianflashbot?start=minibazaar',
  );
});

test('deep link: @ prefix is stripped and an invalid short name is ignored', () => {
  assert.equal(
    buildTelegramDeepLink({ username: '@grouptoolkitbot', appShortName: 'admintools' }),
    'https://t.me/grouptoolkitbot/admintools?startapp=minibazaar',
  );
  assert.equal(
    buildTelegramDeepLink({ username: 'grouptoolkitbot', appShortName: 'bad name!' }),
    'https://t.me/grouptoolkitbot?start=minibazaar',
  );
});

test('deep link: unusable username falls back to the catalog link', () => {
  assert.equal(
    buildTelegramDeepLink({ username: 'x', link: 'https://t.me/x' }),
    'https://t.me/x',
  );
  assert.equal(buildTelegramDeepLink({ username: '' }), '');
});

test('appShortNameFromLink reads only t.me/<bot>/<short> links for the same bot', () => {
  assert.equal(appShortNameFromLink('https://t.me/kalameh_game_bot/kalameh', 'kalameh_game_bot'), 'kalameh');
  assert.equal(appShortNameFromLink('https://t.me/kalameh_game_bot/kalameh', '@kalameh_game_bot'), 'kalameh');
  assert.equal(appShortNameFromLink('https://t.me/persianflashbot', 'persianflashbot'), null);
  assert.equal(appShortNameFromLink('https://t.me/other_bot/kalameh', 'kalameh_game_bot'), null);
  assert.equal(appShortNameFromLink('https://example.com/kalameh_game_bot/kalameh', 'kalameh_game_bot'), null);
  assert.equal(appShortNameFromLink('not a url', 'kalameh_game_bot'), null);
});

// ---------------------------------------------------------------------
// Field validation
// ---------------------------------------------------------------------

test('release date: real past dates pass, empty clears', () => {
  assert.deepEqual(validateReleaseDate('2024-03-15'), { ok: true, value: '2024-03-15' });
  assert.deepEqual(validateReleaseDate(''), { ok: true, value: null });
  assert.deepEqual(validateReleaseDate(null), { ok: true, value: null });
  assert.deepEqual(validateReleaseDate(undefined), { ok: true, value: null });
});

test('release date: future beyond tomorrow, malformed and impossible dates fail', () => {
  const now = new Date('2026-12-11T10:00:00.000Z');
  assert.equal(validateReleaseDate('2026-12-12', now).ok, true); // today+1 slack
  assert.equal(validateReleaseDate('2026-12-13', now).ok, false);
  assert.equal(validateReleaseDate('2027-01-01', now).ok, false);
  assert.equal(validateReleaseDate('11/12/2026', now).ok, false);
  assert.equal(validateReleaseDate('2026-02-30', now).ok, false);
  assert.equal(validateReleaseDate('2010-05-01', now).ok, false);
  assert.equal(validateReleaseDate(20261211, now).ok, false);
});

test('official website: http/https public URLs pass and normalize', () => {
  assert.deepEqual(validateOfficialWebsite('https://Example.com/about'), {
    ok: true,
    value: 'https://example.com/about',
  });
  assert.deepEqual(validateOfficialWebsite('http://example.com'), {
    ok: true,
    value: 'http://example.com/',
  });
  assert.deepEqual(validateOfficialWebsite('  '), { ok: true, value: null });
});

test('official website: non-http schemes, credentials and bare hosts fail', () => {
  assert.equal(validateOfficialWebsite('javascript:alert(1)').ok, false);
  assert.equal(validateOfficialWebsite('ftp://example.com/file').ok, false);
  assert.equal(validateOfficialWebsite('https://user:pass@example.com/').ok, false);
  assert.equal(validateOfficialWebsite('https://localhost/admin').ok, false);
  assert.equal(validateOfficialWebsite('example.com').ok, false);
  assert.equal(validateOfficialWebsite(`https://example.com/${'a'.repeat(600)}`).ok, false);
});

test('intro video: YouTube/Vimeo/mp4 URLs validate and classify for embed', () => {
  assert.equal(validateIntroVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').ok, true);
  assert.deepEqual(classifyIntroVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    kind: 'youtube',
    embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
  });
  assert.deepEqual(classifyIntroVideoUrl('https://youtu.be/dQw4w9WgXcQ?t=9'), {
    kind: 'youtube',
    embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
  });
  assert.deepEqual(classifyIntroVideoUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), {
    kind: 'youtube',
    embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
  });
  assert.deepEqual(classifyIntroVideoUrl('https://vimeo.com/123456789'), {
    kind: 'vimeo',
    embedUrl: 'https://player.vimeo.com/video/123456789?dnt=1',
  });
  assert.deepEqual(classifyIntroVideoUrl('https://cdn.example.com/intro.mp4'), {
    kind: 'mp4',
    embedUrl: null,
  });
  assert.deepEqual(classifyIntroVideoUrl('https://example.com/watch'), { kind: 'link', embedUrl: null });
  assert.equal(validateIntroVideoUrl('data:text/html;base64,SGVsbG8=').ok, false);
});

test('app short name: BotFather charset only, length capped', () => {
  assert.deepEqual(validateAppShortName('kalameh'), { ok: true, value: 'kalameh' });
  assert.deepEqual(validateAppShortName('my_app2'), { ok: true, value: 'my_app2' });
  assert.deepEqual(validateAppShortName(''), { ok: true, value: null });
  assert.equal(validateAppShortName('my app').ok, false);
  assert.equal(validateAppShortName('my-app').ok, false);
  assert.equal(validateAppShortName('نام').ok, false);
  assert.equal(validateAppShortName('a'.repeat(65)).ok, false);
});

test('developer name: whitespace collapses, length capped, empty clears', () => {
  assert.deepEqual(validateDeveloperName('  Studio   Pars '), { ok: true, value: 'Studio Pars' });
  assert.deepEqual(validateDeveloperName(''), { ok: true, value: null });
  assert.equal(validateDeveloperName('x'.repeat(121)).ok, false);
  assert.equal(validateDeveloperName(42).ok, false);
});

test('validateProfileEdit keeps absent keys absent and reports the first failure', () => {
  const ok = validateProfileEdit({ releaseDate: '2025-01-20', officialWebsite: '' });
  assert.deepEqual(ok, { ok: true, value: { releaseDate: '2025-01-20', officialWebsite: null } });
  const bad = validateProfileEdit({ appShortName: 'bad name', releaseDate: '2025-01-20' });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.error, 'invalid_app_short_name');
  assert.equal(touchesProfileFields({}), false);
  assert.equal(touchesProfileFields({ releaseDate: null }), true);
});

// ---------------------------------------------------------------------
// Store: seed payloads + backfill
// ---------------------------------------------------------------------

test('seed payloads expose profile fields derived from catalog data only', async () => {
  const store = await createStore(':memory:');
  try {
    const kalameh = await store.getApp('kalameh');
    assert.ok(kalameh);
    // Short name comes from the catalog link t.me/kalameh_game_bot/kalameh.
    assert.equal(kalameh.appShortName, 'kalameh');
    assert.equal(kalameh.deepLink, 'https://t.me/kalameh_game_bot/kalameh?startapp=minibazaar');
    assert.equal(kalameh.developerName, 'نیما مدرس');
    // Never invented: no release date / website / video in the seed.
    assert.equal(kalameh.releaseDate, null);
    assert.equal(kalameh.officialWebsite, null);
    assert.equal(kalameh.introVideoUrl, null);
    assert.equal(kalameh.lastUpdatedAt, kalameh.updatedAt);

    const flash = await store.getApp('persian-flash');
    assert.ok(flash);
    assert.equal(flash.appShortName, null);
    assert.equal(flash.deepLink, 'https://t.me/persianflashbot?start=minibazaar');
    assert.ok(flash.lastUpdatedAt);
  } finally {
    await store.close();
  }
});

test('store round-trip: applyAppEdit sets, clears and stamps lastUpdatedAt', async () => {
  const store = await createStore(':memory:');
  try {
    const before = await store.getApp('persian-flash');
    assert.ok(before);
    const updated = await store.applyAppEdit('persian-flash', {
      releaseDate: '2025-06-01',
      officialWebsite: 'https://example.com/flash',
      introVideoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      appShortName: 'flashapp',
      developerName: 'Flash Studio',
    });
    assert.ok(updated);
    assert.equal(updated.releaseDate, '2025-06-01');
    assert.equal(updated.officialWebsite, 'https://example.com/flash');
    assert.equal(updated.introVideoUrl, 'https://youtu.be/dQw4w9WgXcQ');
    assert.equal(updated.appShortName, 'flashapp');
    assert.equal(updated.developerName, 'Flash Studio');
    assert.equal(updated.deepLink, 'https://t.me/persianflashbot/flashapp?startapp=minibazaar');
    assert.ok(Date.parse(updated.lastUpdatedAt) >= Date.parse(before.lastUpdatedAt));
    assert.equal(updated.lastUpdatedAt, updated.updatedAt);

    const cleared = await store.applyAppEdit('persian-flash', { officialWebsite: null, appShortName: null });
    assert.ok(cleared);
    assert.equal(cleared.officialWebsite, null);
    assert.equal(cleared.appShortName, null);
    assert.equal(cleared.deepLink, 'https://t.me/persianflashbot?start=minibazaar');
    // Untouched fields survive a partial edit.
    assert.equal(cleared.releaseDate, '2025-06-01');
  } finally {
    await store.close();
  }
});

test('pending edit round-trip preserves profile fields incl. clears', async () => {
  const store = await createStore(':memory:');
  try {
    await store.setPendingEdit('persian-flash', {
      releaseDate: '2025-06-01',
      officialWebsite: null,
      appShortName: 'flashapp',
      reviewReasons: ['profile_fields'],
      submittedAt: new Date().toISOString(),
    });
    const pending = await store.listPendingEdits();
    const app = pending.find((item) => item.slug === 'persian-flash');
    assert.ok(app?.pendingEdit);
    assert.equal(app.pendingEdit.releaseDate, '2025-06-01');
    assert.equal(app.pendingEdit.officialWebsite, null);
    assert.equal(app.pendingEdit.appShortName, 'flashapp');
    assert.equal('developerName' in app.pendingEdit, false);
    // Live listing is untouched until approval.
    assert.equal(app.releaseDate, null);
  } finally {
    await store.close();
  }
});

// ---------------------------------------------------------------------
// HTTP: developer edit → admin approval (soft-edit moderation)
// ---------------------------------------------------------------------

function testConfig(): Config {
  return { ...loadConfig({}), botToken: BOT_TOKEN, adminToken: ADMIN_TOKEN };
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

function signedInitData(userId: number): string {
  const params = new URLSearchParams({
    query_id: 'profile-test',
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

async function devPatch(baseUrl: string, slug: string, body: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/api/dev/apps/${slug}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-telegram-init-data': signedInitData(OWNER_ID) },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

test('profile edit waits for admin approval, then goes live with new deep link', async () => {
  const store = await createStore(':memory:');
  await store.authDb().run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [OWNER_ID, 'persian-flash']);
  const { baseUrl, close } = await startServer(store);
  try {
    const submitted = await devPatch(baseUrl, 'persian-flash', {
      releaseDate: '2025-06-01',
      developerName: 'Flash Studio',
      officialWebsite: 'https://example.com/flash',
      introVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      appShortName: 'flashapp',
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.pending, true);

    // Not live yet.
    const liveBefore = ((await (await fetch(`${baseUrl}/api/apps/persian-flash`)).json()) as { app: Record<string, unknown> }).app;
    assert.equal(liveBefore.releaseDate, null);
    assert.equal(liveBefore.deepLink, 'https://t.me/persianflashbot?start=minibazaar');

    // Admin queue carries the new fields for the diff.
    const queue = (await (
      await fetch(`${baseUrl}/api/admin/apps/pending-edits`, { headers: { 'x-admin-token': ADMIN_TOKEN } })
    ).json()) as { apps: AppOwnerView[] };
    const queued = queue.apps.find((item) => item.slug === 'persian-flash');
    assert.ok(queued?.pendingEdit);
    assert.equal(queued.pendingEdit.appShortName, 'flashapp');
    assert.ok(queued.pendingEdit.reviewReasons.includes('profile_fields'));

    const approved = await fetch(`${baseUrl}/api/admin/apps/persian-flash/approve-edit`, {
      method: 'POST',
      headers: { 'x-admin-token': ADMIN_TOKEN },
    });
    assert.equal(approved.status, 200);

    const liveAfter = ((await (await fetch(`${baseUrl}/api/apps/persian-flash`)).json()) as { app: Record<string, unknown> }).app;
    assert.equal(liveAfter.releaseDate, '2025-06-01');
    assert.equal(liveAfter.developerName, 'Flash Studio');
    assert.equal(liveAfter.officialWebsite, 'https://example.com/flash');
    assert.equal(liveAfter.introVideoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(liveAfter.appShortName, 'flashapp');
    assert.equal(liveAfter.deepLink, 'https://t.me/persianflashbot/flashapp?startapp=minibazaar');
    assert.ok(typeof liveAfter.lastUpdatedAt === 'string' && liveAfter.lastUpdatedAt.length > 0);
  } finally {
    await close();
    await store.close();
  }
});

test('profile validation rejects bad values at the dev endpoint', async () => {
  const store = await createStore(':memory:');
  await store.authDb().run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [OWNER_ID, 'persian-flash']);
  const { baseUrl, close } = await startServer(store);
  try {
    const future = await devPatch(baseUrl, 'persian-flash', { releaseDate: '2999-01-01' });
    assert.equal(future.status, 400);
    assert.equal(future.json.error, 'invalid_release_date');

    const jsUrl = await devPatch(baseUrl, 'persian-flash', { officialWebsite: 'javascript:alert(1)' });
    assert.equal(jsUrl.status, 400);
    assert.equal(jsUrl.json.error, 'invalid_official_website');

    const badShort = await devPatch(baseUrl, 'persian-flash', { appShortName: 'bad name' });
    assert.equal(badShort.status, 400);
    assert.equal(badShort.json.error, 'invalid_app_short_name');

    // A clean description-only edit keeps the existing fast path.
    const clean = await devPatch(baseUrl, 'persian-flash', {
      descriptionFa: 'توضیح تازه اپ فلش فارسی برای یادگیری واژه‌ها.',
    });
    assert.equal(clean.status, 200);
    assert.equal(clean.json.pending, false);
  } finally {
    await close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// PostgreSQL parity (PGlite)
// ---------------------------------------------------------------------

test('pg: profile fields round-trip and match sqlite payloads', async () => {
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
  const pg = await createStore({
    mode: 'pg',
    pgQueryFn: queryFn,
    pgCloseFn: async () => {
      await lite.close();
    },
  });
  try {
    const updated = await pg.applyAppEdit('kalameh', {
      releaseDate: '2026-12-04',
      officialWebsite: 'https://example.com/kalameh',
    });
    assert.ok(updated);
    assert.equal(updated.releaseDate, '2026-12-04');
    assert.equal(updated.officialWebsite, 'https://example.com/kalameh');
    assert.equal(updated.appShortName, 'kalameh');
    assert.equal(updated.deepLink, 'https://t.me/kalameh_game_bot/kalameh?startapp=minibazaar');
    assert.ok(updated.lastUpdatedAt);
  } finally {
    await pg.close();
  }
});
