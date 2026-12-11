import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';

function testConfig(): Config {
  return { ...loadConfig({}), botToken: 'recent-test-bot-token', analyticsSalt: 'recent-test-salt' };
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

async function register(baseUrl: string, email: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/email/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-minibazaar-csrf': '1' },
    body: JSON.stringify({ email, password: 'recent-test-password', displayName: 'Recent Tester' }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

function authed(token: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

test('recent endpoints require a session (401 for guests)', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const get = await fetch(`${server.baseUrl}/api/auth/recent`);
    assert.equal(get.status, 401);
    const post = await fetch(`${server.baseUrl}/api/auth/recent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-minibazaar-csrf': '1' },
      body: JSON.stringify({ slug: 'whatever' }),
    });
    assert.equal(post.status, 401);
    const merge = await fetch(`${server.baseUrl}/api/auth/recent/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-minibazaar-csrf': '1' },
      body: JSON.stringify({ slugs: [] }),
    });
    assert.equal(merge.status, 401);
  } finally {
    await server.close();
    await store.close();
  }
});

test('recent: record dedupes, orders newest first, rejects unknown slugs, caps at 12', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const token = await register(server.baseUrl, 'recent@example.com');
    const apps = await store.listApps({ sort: 'top' });
    assert.ok(apps.length >= 13, 'seed catalog must have at least 13 apps');

    const unknown = await fetch(`${server.baseUrl}/api/auth/recent`, {
      method: 'POST',
      headers: authed(token),
      body: JSON.stringify({ slug: 'no-such-app' }),
    });
    assert.equal(unknown.status, 404);

    for (const app of apps.slice(0, 13)) {
      const res = await fetch(`${server.baseUrl}/api/auth/recent`, {
        method: 'POST',
        headers: authed(token),
        body: JSON.stringify({ slug: app.slug }),
      });
      assert.equal(res.status, 200);
    }
    const list = (await (
      await fetch(`${server.baseUrl}/api/auth/recent`, { headers: authed(token) })
    ).json()) as { slugs: string[] };
    assert.equal(list.slugs.length, 12);
    assert.equal(list.slugs[0], apps[12].slug);
    assert.ok(!list.slugs.includes(apps[0].slug), 'oldest entry pruned past the cap');

    // Re-viewing moves the slug back to the front without duplicating.
    await fetch(`${server.baseUrl}/api/auth/recent`, {
      method: 'POST',
      headers: authed(token),
      body: JSON.stringify({ slug: apps[5].slug }),
    });
    const after = (await (
      await fetch(`${server.baseUrl}/api/auth/recent`, { headers: authed(token) })
    ).json()) as { slugs: string[] };
    assert.equal(after.slugs[0], apps[5].slug);
    assert.equal(after.slugs.filter((slug) => slug === apps[5].slug).length, 1);

    // One user's list never leaks into another account.
    const other = await register(server.baseUrl, 'recent-other@example.com');
    const otherList = (await (
      await fetch(`${server.baseUrl}/api/auth/recent`, { headers: authed(other) })
    ).json()) as { slugs: string[] };
    assert.deepEqual(otherList.slugs, []);
  } finally {
    await server.close();
    await store.close();
  }
});

test('recent merge: client order leads, unknown slugs dropped, remove/clear work', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const token = await register(server.baseUrl, 'merge@example.com');
    const apps = await store.listApps({ sort: 'top' });
    await fetch(`${server.baseUrl}/api/auth/recent`, {
      method: 'POST',
      headers: authed(token),
      body: JSON.stringify({ slug: apps[3].slug }),
    });
    const merged = (await (
      await fetch(`${server.baseUrl}/api/auth/recent/merge`, {
        method: 'POST',
        headers: authed(token),
        body: JSON.stringify({ slugs: [apps[1].slug, 'no-such-app', apps[2].slug, apps[1].slug] }),
      })
    ).json()) as { slugs: string[] };
    assert.deepEqual(merged.slugs, [apps[1].slug, apps[2].slug, apps[3].slug]);

    const removed = (await (
      await fetch(`${server.baseUrl}/api/auth/recent/${encodeURIComponent(apps[2].slug)}`, {
        method: 'DELETE',
        headers: authed(token),
      })
    ).json()) as { slugs: string[] };
    assert.deepEqual(removed.slugs, [apps[1].slug, apps[3].slug]);

    const cleared = (await (
      await fetch(`${server.baseUrl}/api/auth/recent`, { method: 'DELETE', headers: authed(token) })
    ).json()) as { slugs: string[] };
    assert.deepEqual(cleared.slugs, []);
  } finally {
    await server.close();
    await store.close();
  }
});

test('similar endpoint: excludes self, caps at 6, 404s unknown slugs', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const apps = await store.listApps({ sort: 'top' });
    const source = apps[0];
    const res = await fetch(`${server.baseUrl}/api/apps/${source.slug}/similar?locale=en`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { apps: Array<{ slug: string }> };
    assert.ok(data.apps.length <= 6);
    assert.ok(!data.apps.some((app) => app.slug === source.slug));

    const missing = await fetch(`${server.baseUrl}/api/apps/no-such-app/similar`);
    assert.equal(missing.status, 404);
  } finally {
    await server.close();
    await store.close();
  }
});

test('compare endpoint: preserves order, reports missing, requires apps', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const apps = await store.listApps({ sort: 'top' });
    const res = await fetch(
      `${server.baseUrl}/api/compare?apps=${apps[2].slug},no-such-app,${apps[0].slug},${apps[1].slug}`,
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      apps: Array<{ slug: string; viewCount: number }>;
      missing: string[];
    };
    assert.deepEqual(
      data.apps.map((app) => app.slug),
      [apps[2].slug, apps[0].slug],
    );
    assert.deepEqual(data.missing, ['no-such-app']);
    assert.equal(typeof data.apps[0].viewCount, 'number');

    const empty = await fetch(`${server.baseUrl}/api/compare`);
    assert.equal(empty.status, 400);
  } finally {
    await server.close();
    await store.close();
  }
});

test('recommendations endpoint: guest history personalizes, empty history does not', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const apps = await store.listApps({ sort: 'top' });
    const favorite = apps[0];

    const plain = (await (
      await fetch(`${server.baseUrl}/api/recommendations?locale=fa`)
    ).json()) as { apps: Array<{ slug: string }>; personalized: boolean };
    assert.equal(plain.personalized, false);
    assert.ok(plain.apps.length > 0);

    const personal = (await (
      await fetch(`${server.baseUrl}/api/recommendations?locale=fa&fav=${favorite.slug}`)
    ).json()) as { apps: Array<{ slug: string }>; personalized: boolean };
    assert.equal(personal.personalized, true);
    assert.ok(!personal.apps.some((app) => app.slug === favorite.slug));

    // Signed-in callers use account history even without query params.
    const token = await register(server.baseUrl, 'foryou@example.com');
    await fetch(`${server.baseUrl}/api/auth/recent`, {
      method: 'POST',
      headers: authed(token),
      body: JSON.stringify({ slug: favorite.slug }),
    });
    const account = (await (
      await fetch(`${server.baseUrl}/api/recommendations?locale=fa`, { headers: authed(token) })
    ).json()) as { personalized: boolean };
    assert.equal(account.personalized, true);
  } finally {
    await server.close();
    await store.close();
  }
});
