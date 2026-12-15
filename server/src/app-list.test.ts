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
    assert.equal(item.editorNoteFa, full.editorNoteFa || undefined);
    assert.equal(item.security.greenCheck, full.security.greenCheck);
    assert.deepEqual(
      item.security.failedSteps ?? [],
      full.security.steps.filter((step) => !step.passed).map((step) => step.key),
    );
    assert.equal('deepLink' in item, false);
    assert.equal('dataSafety' in item, false);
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


test('GET /api/apps honors limit/offset and fields=slug with pagination metadata', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const pageResponse = await fetch(`${server.baseUrl}/api/apps?limit=3&offset=2`);
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.headers.get('cache-control') ?? '', /public, max-age=60/);
    assert.ok(pageResponse.headers.get('etag'));
    const page = (await pageResponse.json()) as {
      apps: JsonApp[];
      pagination: { total: number; limit: number; offset: number; returned: number; hasMore: boolean };
    };
    assert.equal(page.apps.length, 3);
    assert.equal(page.pagination.limit, 3);
    assert.equal(page.pagination.offset, 2);
    assert.equal(page.pagination.returned, 3);
    assert.ok(page.pagination.total > 5);
    assert.equal(page.pagination.hasMore, true);

    const all = await fetchApps(server.baseUrl);
    assert.deepEqual(page.apps.map((app) => app.slug), all.slice(2, 5).map((app) => app.slug));

    const slugResponse = await fetch(
      `${server.baseUrl}/api/apps?search=kalameh&fields=slug&limit=5`,
    );
    assert.equal(slugResponse.status, 200);
    const slugPage = (await slugResponse.json()) as {
      apps: Array<Record<string, unknown>>;
      pagination: { total: number; returned: number };
    };
    assert.ok(slugPage.apps.length <= 5);
    assert.ok(slugPage.apps.every((app) => Object.keys(app).join(',') === 'slug'));
    assert.ok(slugPage.apps.some((app) => app.slug === 'kalameh'));

    const beyond = (await (
      await fetch(`${server.baseUrl}/api/apps?limit=3&offset=100000`)
    ).json()) as { apps: unknown[]; pagination: { returned: number; hasMore: boolean } };
    assert.deepEqual(beyond.apps, []);
    assert.equal(beyond.pagination.returned, 0);
    assert.equal(beyond.pagination.hasMore, false);

    for (const query of [
      '?limit=0',
      '?limit=501',
      '?limit=abc',
      '?limit=1&limit=2',
      '?offset=-1',
      '?offset=1.5',
    ]) {
      const response = await fetch(`${server.baseUrl}/api/apps${query}`);
      assert.equal(response.status, 400, query);
      assert.equal(((await response.json()) as { error: string }).error, 'invalid_pagination');
    }
    for (const query of ['?fields=full', '?fields=slug&full=1', '?fields=slug&fields=card']) {
      const response = await fetch(`${server.baseUrl}/api/apps${query}`);
      assert.equal(response.status, 400, query);
      assert.equal(((await response.json()) as { error: string }).error, 'invalid_fields');
    }

    // Conditional revalidation: Express ETag yields 304 for the
    // unchanged cached catalog body.
    const first = await fetch(`${server.baseUrl}/api/apps?limit=3`);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    await first.text();
    const revalidated = await fetch(`${server.baseUrl}/api/apps?limit=3`, {
      headers: { 'if-none-match': etag },
    });
    assert.equal(revalidated.status, 304);
  } finally {
    await server.close();
    await store.close();
  }
});
