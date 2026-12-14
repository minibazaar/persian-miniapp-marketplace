import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { toAppListItem } from './app-list.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';

function testConfig(): Config {
  return { ...loadConfig({}), analyticsSalt: 'app-list-test-salt' };
}

async function startServer(store: MiniBazaarStore) {
  const server = createApp(testConfig(), store).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

type JsonApp = Record<string, unknown> & { slug: string };

async function fetchApps(baseUrl: string, query = ''): Promise<JsonApp[]> {
  const response = await fetch(`${baseUrl}/api/apps${query}`);
  assert.equal(response.status, 200);
  const json = (await response.json()) as { apps: JsonApp[] };
  return json.apps;
}

test('toAppListItem empties heavy fields but keeps card data', async () => {
  const store = await createStore(':memory:');
  try {
    const rows = await store.listApps({});
    const full = rows.find((app) => app.descriptionFa.length > 0 && app.featuresFa.length > 0);
    assert.ok(full, 'seed catalog has an app with description + features');
    const item = toAppListItem(full);
    assert.equal(item.descriptionFa, '');
    assert.equal(item.descriptionEn, '');
    assert.equal(item.descriptionAr, '');
    assert.deepEqual(item.featuresFa, []);
    assert.deepEqual(item.featuresEn, []);
    assert.deepEqual(item.featuresAr, []);
    assert.equal('dataSafety' in item, false);
    assert.equal('greenCheckSteps' in item, false);
    assert.ok(item.screenshots.length <= 1);
    assert.equal(item.screenshotCount, full.screenshots.length);
    // Card/row essentials survive untouched.
    assert.equal(item.slug, full.slug);
    assert.equal(item.nameFa, full.nameFa);
    assert.equal(item.shortFa, full.shortFa);
    assert.equal(item.editorNoteFa, full.editorNoteFa);
    assert.deepEqual(item.security, full.security);
    // The slim item is materially smaller than the full row.
    assert.ok(JSON.stringify(item).length < JSON.stringify(full).length);
  } finally {
    await store.close();
  }
});

test('GET /api/apps is slim, ?full=1 and detail stay complete', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const slim = await fetchApps(server.baseUrl);
    assert.ok(slim.length > 0);
    for (const app of slim) {
      assert.equal(app.descriptionFa, '', app.slug);
      assert.equal(app.descriptionEn, '', app.slug);
      assert.equal(app.descriptionAr, '', app.slug);
      assert.deepEqual(app.featuresFa, [], app.slug);
      assert.equal(app.dataSafety, undefined, app.slug);
      assert.equal(app.greenCheckSteps, undefined, app.slug);
      assert.ok(Array.isArray(app.screenshots) && app.screenshots.length <= 1, app.slug);
      assert.equal(typeof app.screenshotCount, 'number', app.slug);
      assert.ok(app.shortFa, app.slug);
    }

    const full = await fetchApps(server.baseUrl, '?full=1');
    const fullKalameh = full.find((app) => app.slug === 'kalameh');
    assert.ok(fullKalameh);
    assert.ok(String(fullKalameh.descriptionFa).length > 0);
    assert.ok(fullKalameh.dataSafety);

    const detailResponse = await fetch(`${server.baseUrl}/api/apps/kalameh`);
    assert.equal(detailResponse.status, 200);
    const detail = ((await detailResponse.json()) as { app: JsonApp }).app;
    assert.ok(String(detail.descriptionFa).length > 0);
    assert.ok(Array.isArray(detail.featuresFa) && detail.featuresFa.length > 0);
    assert.ok(detail.dataSafety);
    assert.ok(detail.greenCheckSteps);
  } finally {
    await server.close();
    await store.close();
  }
});

test('GET /api/apps caches per query params for the TTL', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const before = await fetchApps(server.baseUrl);
    assert.equal(before.find((app) => app.slug === 'kalameh')?.nameEn, 'Kalameh');

    // A catalog edit inside the TTL is not visible on the same
    // query (documented staleness), but a different query misses
    // the cache and reads fresh data.
    await store.authDb().run("UPDATE apps SET name_en = 'Kalameh Renamed' WHERE slug = 'kalameh'");
    const cached = await fetchApps(server.baseUrl);
    assert.equal(cached.find((app) => app.slug === 'kalameh')?.nameEn, 'Kalameh');
    const fresh = await fetchApps(server.baseUrl, '?sort=new');
    assert.equal(fresh.find((app) => app.slug === 'kalameh')?.nameEn, 'Kalameh Renamed');
  } finally {
    await server.close();
    await store.close();
  }
});
