import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { trustedClientIp } from './security.js';
import { createStore, SLOT_RESERVATION_MS, type MiniBazaarStore } from './store.js';

// Regression tests for the 15 Dec 2026 DeepSeek-audit Medium fixes:
// F1 proxy-secret XFF attestation, F2 slot-griefing guard,
// F5 portal-proof cookie + CSP, F6 off-cluster copy (mongo tests
// live in mongo-primary.test.ts).

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), analyticsSalt: 'medium-test-salt', ...overrides };
}

async function startServer(store: MiniBazaarStore, config: Config = testConfig()) {
  const server = createApp(config, store).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function postJson(
  baseUrl: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

// ------------------------------------------------------------------ F1

test('F1: trustedClientIp honours XFF only with the proxy secret', () => {
  const secret = 'test-proxy-secret-0123456789abcdef';
  const fakeReq = (headers: Record<string, string>) =>
    ({
      ip: '203.0.113.7',
      socket: { remoteAddress: '198.51.100.9' },
      header: (name: string) => headers[name.toLowerCase()],
    }) as never;
  // No secret configured: legacy forwarded-IP behaviour.
  assert.equal(trustedClientIp(fakeReq({}), ''), '203.0.113.7');
  // Secret configured, header missing/wrong: socket address wins,
  // spoofed XFF cannot mint a fresh identity.
  assert.equal(trustedClientIp(fakeReq({}), secret), '198.51.100.9');
  assert.equal(
    trustedClientIp(fakeReq({ 'x-proxy-secret': 'wrong' }), secret),
    '198.51.100.9',
  );
  // Secret configured and matching: attested client IP wins.
  assert.equal(
    trustedClientIp(fakeReq({ 'x-proxy-secret': secret }), secret),
    '203.0.113.7',
  );
});

test('F1: Pages proxy strips client x-proxy-secret and sets its own', async () => {
  const apiUrl = new URL('../../functions/api/[[path]].js', import.meta.url);
  const mod = (await import(pathToFileURL(apiUrl.pathname).href)) as {
    onRequest: (context: unknown) => Promise<Response>;
  };
  const originalFetch = globalThis.fetch;
  let seenHeaders: Headers | null = null;
  globalThis.fetch = (async (_url: string, init: { headers: Headers }) => {
    seenHeaders = init.headers;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const request = new Request('https://minibazaar.app/api/apps', {
      headers: {
        'cf-connecting-ip': '203.0.113.7',
        'x-proxy-secret': 'client-supplied',
      },
    });
    await mod.onRequest({
      request,
      params: { path: ['apps'] },
      env: { PROXY_SHARED_SECRET: 'proxy-own-secret' },
    });
    assert.ok(seenHeaders);
    assert.equal((seenHeaders as Headers).get('x-proxy-secret'), 'proxy-own-secret');
    // Without the env secret nothing is forwarded.
    seenHeaders = null;
    await mod.onRequest({ request, params: { path: ['apps'] }, env: {} });
    assert.ok(seenHeaders);
    assert.equal((seenHeaders as Headers).get('x-proxy-secret'), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ------------------------------------------------------------------ F2

test('F2: slot reservation window is 10 minutes', () => {
  assert.equal(SLOT_RESERVATION_MS, 10 * 60 * 1000);
});

test('F2: one IP holds at most one fresh slot reservation', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const apps = await store.listApps({});
    const first = await postJson(server.baseUrl, '/api/payments/ton-intent', {
      appSlug: apps[0].slug,
      packageId: 'hero',
    });
    assert.equal(first.status, 201);
    // Second slot checkout from the same IP is refused while the
    // first reservation is fresh — even for a different app/slot.
    const second = await postJson(server.baseUrl, '/api/payments/ton-intent', {
      appSlug: apps[1].slug,
      packageId: 'category-top',
    });
    assert.equal(second.status, 429);
    assert.equal(
      ((await second.json()) as { error: string }).error,
      'slot_reservation_limit',
    );
    // Non-slot packages are unaffected.
    const featured = await postJson(server.baseUrl, '/api/payments/ton-intent', {
      appSlug: apps[1].slug,
      packageId: 'featured',
    });
    assert.equal(featured.status, 201);
  } finally {
    await server.close();
    await store.close();
  }
});

// ------------------------------------------------------------------ F5

test('F5: portal requires CSRF header and accepts cookie proof', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(
    store,
    testConfig({ stripeSecretKey: 'sk_test_medium_audit' }),
  );
  try {
    // No CSRF header: refused before anything else.
    const noCsrf = await postJson(server.baseUrl, '/api/payments/stripe-portal', {
      appSlug: 'kalameh',
      packageId: 'featured',
    });
    assert.equal(noCsrf.status, 403);
    // CSRF header + cookie proof but no active subscription: the
    // request reaches the subscription lookup (404), proving the
    // cookie memo was accepted as proof shape.
    const proof = encodeURIComponent(
      JSON.stringify({ 'kalameh|featured': 'memo-from-cookie' }),
    );
    const withCookie = await postJson(
      server.baseUrl,
      '/api/payments/stripe-portal',
      { appSlug: 'kalameh', packageId: 'featured' },
      { 'x-minibazaar-csrf': '1', cookie: `mb_portal_proof=${proof}` },
    );
    assert.equal(withCookie.status, 404);
    // CSRF header, no memo anywhere: invalid request.
    const noProof = await postJson(
      server.baseUrl,
      '/api/payments/stripe-portal',
      { appSlug: 'kalameh', packageId: 'featured' },
      { 'x-minibazaar-csrf': '1' },
    );
    assert.equal(noProof.status, 400);
  } finally {
    await server.close();
    await store.close();
  }
});
