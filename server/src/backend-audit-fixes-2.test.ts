import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { AuthStore } from './auth.js';
import { loadConfig, type Config } from './config.js';
import { createDb } from './db.js';
import { makePaymentMemo } from './payments.js';
import { SQLITE_SCHEMA } from './schema.js';
import { createRateLimiter } from './security.js';
import { createStore, type MiniBazaarStore } from './store.js';

// Regression tests for the second backend audit pass: email
// pre-hijacking (H1), payment DTO leaks (H2), slot reservation
// window (H3), Worker proxy header spoofing (H4), review identity
// (H5), memo strength / settled-after-failed / entitlement (H6),
// plus medium hardening (health, CORS, CSV, wishlist, caches).

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), analyticsSalt: 'audit2-test-salt', ...overrides };
}

async function startServer(
  store: MiniBazaarStore,
  config: Config = testConfig(),
  deps: Parameters<typeof createApp>[2] = {},
) {
  const server = createApp(config, store, deps).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function withStore(fn: (store: MiniBazaarStore) => Promise<void>): Promise<void> {
  const store = await createStore(':memory:');
  try {
    await fn(store);
  } finally {
    await store.close();
  }
}

async function freshAuth(): Promise<AuthStore> {
  const db = createDb({ mode: 'sqlite', sqlitePath: ':memory:' });
  await db.exec(SQLITE_SCHEMA);
  return new AuthStore(db);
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

// ------------------------------------------------------------------ H1

test('H1: verified Google claim detaches unverified pre-hijack account', async () => {
  const auth = await freshAuth();
  const attacker = await auth.registerWithEmail('victim@example.com', 'attacker-pass-1', 'A');
  assert.ok('user' in attacker);
  if (!('user' in attacker)) return;
  const { token: attackerToken } = await auth.createSession(attacker.user.id, 'ua');

  const victim = await auth.findOrCreateUser({
    provider: 'google',
    providerId: 'victim-google-sub',
    email: 'victim@example.com',
    emailVerified: true,
  });
  assert.notEqual(victim.id, attacker.user.id);
  assert.equal(victim.emailVerified, true);
  assert.equal(victim.hasPassword, false);
  // Attacker password + session are dead; their shell account lost
  // the email claim.
  assert.equal(await auth.loginWithEmail('victim@example.com', 'attacker-pass-1'), null);
  assert.equal(await auth.userForSession(attackerToken), null);
  const shell = await auth.getUser(attacker.user.id);
  assert.equal(shell?.email, null);
  assert.equal(shell?.hasPassword, false);
});

test('H1: magic-link claim detaches unverified pre-hijack account', async () => {
  const auth = await freshAuth();
  const attacker = await auth.registerWithEmail('victim2@example.com', 'attacker-pass-1', 'A');
  assert.ok('user' in attacker);
  if (!('user' in attacker)) return;
  const token = await auth.createMagicToken('victim2@example.com');
  const victim = await auth.consumeMagicToken(token);
  assert.ok(victim);
  assert.notEqual(victim.id, attacker.user.id);
  assert.equal(await auth.loginWithEmail('victim2@example.com', 'attacker-pass-1'), null);
});

test('H1: signed-in claim then verified owner arrives: no merge into attacker', async () => {
  const auth = await freshAuth();
  // Attacker signs in with Telegram, claims victim email + password.
  const attacker = await auth.findOrCreateUser({ provider: 'telegram', telegramId: 999001 });
  const claimed = await auth.linkIdentity(attacker.id, {
    provider: 'email',
    email: 'victim3@example.com',
  });
  assert.ok('user' in claimed);
  await auth.setPassword(attacker.id, 'attacker-pass-1');
  const { token: attackerToken } = await auth.createSession(attacker.id, 'ua');

  const victim = await auth.findOrCreateUser({
    provider: 'apple',
    providerId: 'victim-apple-sub',
    email: 'victim3@example.com',
    emailVerified: true,
  });
  assert.notEqual(victim.id, attacker.id);
  assert.equal(victim.telegramLinked, false);
  assert.equal(await auth.loginWithEmail('victim3@example.com', 'attacker-pass-1'), null);
  assert.equal(await auth.userForSession(attackerToken), null);
  // Attacker keeps only their own Telegram identity.
  const shell = await auth.getUser(attacker.id);
  assert.equal(shell?.telegramId, 999001);
  assert.equal(shell?.email, null);
});

test('H1: verified merge never inherits the other account password', async () => {
  const auth = await freshAuth();
  const main = await auth.findOrCreateUser({ provider: 'telegram', telegramId: 999002 });
  const other = await auth.findOrCreateUser({
    provider: 'google',
    providerId: 'other-google-sub',
    email: 'other@example.com',
    emailVerified: true,
  });
  await auth.setPassword(other.id, 'other-pass-123');
  const linked = await auth.linkIdentity(main.id, {
    provider: 'google',
    providerId: 'other-google-sub',
    email: 'other@example.com',
    emailVerified: true,
  });
  assert.ok('user' in linked);
  if (!('user' in linked)) return;
  assert.equal(linked.user.hasPassword, false);
  assert.equal(await auth.loginWithEmail('other@example.com', 'other-pass-123'), null);
});

test('H1: password change requires current password and revokes other sessions', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const registered = await postJson(server.baseUrl, '/api/auth/email/register', {
        email: 'owner@example.com',
        password: 'owner-pass-123',
        displayName: 'Owner',
      });
      assert.equal(registered.status, 200);
      const { token } = (await registered.json()) as { token: string };
      const authHeaders = {
        authorization: `Bearer ${token}`,
        'x-minibazaar-csrf': '1',
      };
      // No current password: refused.
      const refused = await postJson(
        server.baseUrl,
        '/api/auth/email/register',
        { email: 'owner@example.com', password: 'new-pass-12345' },
        authHeaders,
      );
      assert.equal(refused.status, 403);
      assert.equal((await refused.json()).error, 'current_password_required');
      // With current password: rotated, old password dead.
      const rotated = await postJson(
        server.baseUrl,
        '/api/auth/email/register',
        {
          email: 'owner@example.com',
          password: 'new-pass-12345',
          currentPassword: 'owner-pass-123',
        },
        authHeaders,
      );
      assert.equal(rotated.status, 200);
      const oldLogin = await postJson(server.baseUrl, '/api/auth/email/login', {
        email: 'owner@example.com',
        password: 'owner-pass-123',
      });
      assert.equal(oldLogin.status, 401);
    } finally {
      await server.close();
    }
  });
});

// ------------------------------------------------------------------ H2

test('H2: verify-ton/demo/PayPal/audit responses are public DTOs only', async () => {
  await withStore(async (store) => {
    const config = testConfig({
      demoMode: true,
      paypalClientId: 'test-client-id',
      paypalClientSecret: 'test-client-secret',
    });
    const server = await startServer(store, config);
    try {
      const category = (await store.listCategories())[0].name;
      const submissionId = await store.createSubmission({
        name: 'DTO Bot',
        username: 'dto_bot_test',
        link: 'https://t.me/dto_bot_test',
        category,
        description: 'A test app.',
        contact: 'secret-contact@example.com',
        origin: 'iran',
        supportsPersian: true,
        languages: 'fa',
        nameAr: '',
        descriptionAr: '',
        nameEn: 'DTO Bot',
        screenshots: [],
        submitterTgId: 424242,
      });

      // demo-confirm: no memo/providerRef/contact/full submission.
      const demoPayment = await store.createPayment({
        appSlug: null,
        submissionId,
        packageId: 'fast-track',
        method: 'stars',
        amount: 100,
        currency: 'XTR',
        memo: 'MB-STARS-sub-secret-memo',
        demo: true,
        providerRef: 'DEMO-REF-SECRET',
      });
      const demoRes = await postJson(
        server.baseUrl,
        `/api/payments/${demoPayment.id}/demo-confirm`,
        {},
      );
      assert.equal(demoRes.status, 200);
      const demoBody = await demoRes.json();
      assert.equal(demoBody.payment.memo, undefined);
      assert.equal(demoBody.payment.providerRef, undefined);
      assert.equal(demoBody.submission.contact, undefined);
      assert.equal(demoBody.submission.submitterTgId, undefined);
      assert.equal(demoBody.submission.priority, true);
      assert.ok(!JSON.stringify(demoBody).includes('secret-contact'));

      // verify-ton on a paid TON payment: DTO only.
      const tonPayment = await store.createPayment({
        appSlug: null,
        submissionId,
        packageId: 'fast-track',
        method: 'ton',
        amount: 1,
        currency: 'TON',
        memo: 'MB-TON-sub-secret-memo',
        demo: false,
        providerRef: 'wallet-address',
      });
      await store.confirmPaidPayment(tonPayment.id, 'tx-hash-secret');
      const verifyRes = await postJson(
        server.baseUrl,
        `/api/payments/${tonPayment.id}/verify-ton`,
        {},
      );
      assert.equal(verifyRes.status, 200);
      const verifyBody = await verifyRes.json();
      assert.equal(verifyBody.payment.memo, undefined);
      assert.equal(verifyBody.payment.providerRef, undefined);
      assert.ok(!JSON.stringify(verifyBody).includes('secret-contact'));
      assert.ok(!JSON.stringify(verifyBody).includes('tx-hash-secret'));

      // PayPal already-paid capture: DTO only, no captureId echo.
      const paypalPayment = await store.createPayment({
        appSlug: null,
        submissionId,
        packageId: 'fast-track',
        method: 'paypal',
        amount: 500,
        currency: 'EUR',
        memo: 'MB-PAYPAL-sub-secret-memo',
        demo: false,
        providerRef: 'ORDER-123',
      });
      await store.confirmPaidPayment(paypalPayment.id, 'CAPTURE-SECRET');
      // providerRef is now the capture id; capture lookup by order id
      // reconciles through getOrder — instead point providerRef back
      // to the order id to exercise the already-paid branch.
      await store.updatePayment(paypalPayment.id, { providerRef: 'ORDER-123' });
      const captureRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
        orderId: 'ORDER-123',
        paymentId: paypalPayment.id,
      });
      assert.equal(captureRes.status, 200);
      const captureBody = await captureRes.json();
      assert.equal(captureBody.payment.memo, undefined);
      assert.equal(captureBody.payment.providerRef, undefined);
      assert.equal(captureBody.captureId, undefined);
      assert.ok(!JSON.stringify(captureBody).includes('secret-contact'));

      // Audit: creation hands the memo to the buyer once; status
      // reads never echo it (and never carry contact).
      const auditRes = await postJson(server.baseUrl, '/api/audit/orders', {
        currency: 'stars',
        target: '@dto_bot_test',
        contact: 'buyer-secret@example.com',
      });
      assert.equal(auditRes.status, 201);
      const auditBody = await auditRes.json();
      assert.ok(auditBody.order.memo);
      assert.ok(!JSON.stringify(auditBody).includes('buyer-secret'));
      const statusRes = await fetch(
        `${server.baseUrl}/api/audit/orders/${auditBody.order.id}?memo=${encodeURIComponent(auditBody.order.memo)}`,
      );
      assert.equal(statusRes.status, 200);
      const statusBody = await statusRes.json();
      assert.equal(statusBody.order.memo, undefined);
      assert.ok(!JSON.stringify(statusBody).includes('buyer-secret'));
    } finally {
      await server.close();
    }
  });
});

// ------------------------------------------------------------------ H3

test('H3: pending slot reservation expires after 20 minutes', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const { remaining } = (await store.slotAvailability()).hero;
    const rootDb = (store as unknown as { rootDb: { run: Function } }).rootDb;
    for (let i = 0; i < remaining; i += 1) {
      const payment = await store.createPayment({
        appSlug: apps[i].slug,
        packageId: 'hero',
        method: 'stars',
        amount: 1000,
        currency: 'XTR',
        memo: `reserve-${i}`,
        demo: false,
      });
      await rootDb.run('UPDATE payments SET created_at = ? WHERE id = ?', [
        new Date(Date.now() - 21 * 60 * 1000).toISOString(),
        payment.id,
      ]);
    }
    // Aged-out intents no longer squat the slots.
    assert.equal((await store.slotAvailability()).hero.remaining, remaining);
  });
});

// ------------------------------------------------------------------ H4

test('H4: Worker proxy overwrites XFF and strips spoofable headers', async () => {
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
        'x-forwarded-for': '1.2.3.4',
        'x-forwarded-proto': 'http',
        'cf-ipcountry': 'XX',
        'x-real-ip': '5.6.7.8',
        forwarded: 'for=9.9.9.9',
        authorization: 'Bearer keep-me',
      },
    });
    await mod.onRequest({ request, params: { path: ['apps'] } });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.ok(seenHeaders);
  const headers = seenHeaders as Headers;
  assert.equal(headers.get('x-forwarded-for'), '203.0.113.7');
  assert.equal(headers.get('x-forwarded-proto'), 'https');
  assert.equal(headers.get('cf-connecting-ip'), null);
  assert.equal(headers.get('cf-ipcountry'), null);
  assert.equal(headers.get('x-real-ip'), null);
  assert.equal(headers.get('forwarded'), null);
  assert.equal(headers.get('authorization'), 'Bearer keep-me');

  // Both functions copies stay identical.
  for (const rel of ['api/[[path]].js', 'badge/[[path]].js', '_middleware.js']) {
    const root = await readFile(new URL(`../../functions/${rel}`, import.meta.url), 'utf8');
    const client = await readFile(
      new URL(`../../client/functions/${rel}`, import.meta.url),
      'utf8',
    );
    assert.equal(root, client, rel);
  }
});

// ------------------------------------------------------------------ H5

test('H5: signed-in review stores user_id, unique per account, DTO hides ids', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const registered = await postJson(server.baseUrl, '/api/auth/email/register', {
        email: 'reviewer@example.com',
        password: 'reviewer-pass-1',
        displayName: 'Reviewer',
      });
      const { token, user } = (await registered.json()) as {
        token: string;
        user: { id: number };
      };
      const headers = { authorization: `Bearer ${token}`, 'x-minibazaar-csrf': '1' };
      const first = await postJson(
        server.baseUrl,
        '/api/apps/kalameh/reviews',
        { authorName: 'Reviewer', rating: 5, text: 'Great app, works well.' },
        headers,
      );
      assert.equal(first.status, 201);
      const firstBody = await first.json();
      assert.equal(firstBody.review.tgUserId, null);
      assert.equal(firstBody.review.userId, undefined);
      const stored = await store.getReview(firstBody.review.id);
      assert.equal(stored?.userId, user.id);

      const second = await postJson(
        server.baseUrl,
        '/api/apps/kalameh/reviews',
        { authorName: 'Reviewer', rating: 1, text: 'Second review attempt.' },
        headers,
      );
      assert.equal(second.status, 409);
      assert.equal((await second.json()).error, 'duplicate_review');

      // Pagination caps the page; count/average cover all approved.
      for (let i = 0; i < 3; i += 1) {
        await store.createReview({
          appSlug: 'kalameh',
          tgUserId: 7000 + i,
          authorName: `T${i}`,
          rating: 4,
          text: `Review number ${i}.`,
          status: 'approved',
        });
      }
      const page = await (
        await fetch(`${server.baseUrl}/api/apps/kalameh/reviews?limit=2&offset=0`)
      ).json();
      assert.equal(page.reviews.length, 2);
      assert.equal(page.count, 4);
      assert.equal(page.limit, 2);
      for (const review of page.reviews) {
        assert.equal(review.tgUserId, null);
        assert.equal(review.userId, undefined);
      }
      const badPage = await fetch(`${server.baseUrl}/api/apps/kalameh/reviews?limit=999`);
      assert.equal(badPage.status, 400);

      // Helpful vote: cookie auth without CSRF header is refused;
      // bearer auth works.
      const cookie = registered.headers.get('set-cookie') ?? '';
      const reviewId = firstBody.review.id;
      const csrfRefused = await postJson(
        server.baseUrl,
        `/api/reviews/${reviewId}/helpful`,
        {},
        { cookie: cookie.split(';')[0] },
      );
      assert.equal(csrfRefused.status, 403);
      const voted = await postJson(
        server.baseUrl,
        `/api/reviews/${reviewId}/helpful`,
        {},
        headers,
      );
      assert.equal(voted.status, 200);
      assert.deepEqual(await voted.json(), { helpful: 1, voted: true });
    } finally {
      await server.close();
    }
  });
});

// ------------------------------------------------------------------ H6

test('H6: memo carries a 96-bit random suffix', () => {
  const memo = makePaymentMemo('kalameh', 'hero', 'ton');
  assert.match(memo, /^MB-TON-kalameh-hero-[0-9a-f]{24}$/);
  assert.notEqual(makePaymentMemo('kalameh', 'hero', 'ton'), memo);
});

test('H6: one-off entitlement never shortens an existing longer window', async () => {
  await withStore(async (store) => {
    const rootDb = (store as unknown as { rootDb: { run: Function } }).rootDb;
    const longUntil = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();
    await rootDb.run('UPDATE apps SET hero_until = ? WHERE slug = ?', [longUntil, 'kalameh']);
    const payment = await store.createPayment({
      appSlug: 'kalameh',
      packageId: 'hero',
      method: 'stars',
      amount: 1000,
      currency: 'XTR',
      memo: 'entitlement-max',
      demo: false,
    });
    const confirmed = await store.confirmPaidPayment(payment.id, 'ref-max');
    assert.equal(confirmed?.app?.heroUntil, longUntil);
  });
});

test('H6: settled-after-failed grants fast-track and audit; refunded never resurrects', async () => {
  await withStore(async (store) => {
    const category = (await store.listCategories())[0].name;
    const submissionId = await store.createSubmission({
      name: 'Late Bot',
      username: 'late_bot_test',
      link: 'https://t.me/late_bot_test',
      category,
      description: 'A test app.',
      contact: '@tester',
      origin: 'iran',
      supportsPersian: true,
      languages: 'fa',
      nameAr: '',
      descriptionAr: '',
      nameEn: 'Late Bot',
      screenshots: [],
      submitterTgId: null,
    });
    const fastTrack = await store.createPayment({
      appSlug: null,
      submissionId,
      packageId: 'fast-track',
      method: 'stars',
      amount: 100,
      currency: 'XTR',
      memo: 'late-fast-track',
      demo: false,
    });
    await store.updatePayment(fastTrack.id, { status: 'failed' });
    // Without provider evidence it stays failed...
    assert.equal(await store.confirmPaidPayment(fastTrack.id), null);
    // ...with verified settlement evidence it grants.
    const settled = await store.confirmPaidPayment(fastTrack.id, 'charge-1', {
      allowFailedSettlement: true,
    });
    assert.equal(settled?.payment.status, 'paid');
    assert.equal((await store.getSubmission(submissionId))?.priority, true);

    // Audit order failed at creation, then settlement lands.
    const auditPayment = await store.createPayment({
      appSlug: null,
      submissionId: null,
      packageId: 'audit',
      method: 'stars',
      amount: 1000,
      currency: 'XTR',
      memo: 'late-audit',
      demo: false,
    });
    const order = await store.createAuditOrder({
      paymentId: auditPayment.id,
      tier: 'standard',
      currency: 'stars',
      amount: 1000,
      target: '@late_bot_test',
      contact: 'buyer@example.com',
      note: '',
    });
    await store.updatePayment(auditPayment.id, { status: 'failed' });
    await store.markAuditOrderFailed(auditPayment.id);
    const auditSettled = await store.confirmPaidPayment(auditPayment.id, 'charge-2', {
      allowFailedSettlement: true,
    });
    assert.equal(auditSettled?.payment.status, 'paid');
    assert.equal((await store.getAuditOrder(order.id))?.status, 'paid');

    // Refunded (paid_at set) can never resurrect.
    await store.refundPayment(auditPayment.id);
    assert.equal((await store.getAuditOrder(order.id))?.status, 'failed');
    assert.equal(
      await store.confirmPaidPayment(auditPayment.id, 'charge-2', {
        allowFailedSettlement: true,
      }),
      null,
    );
  });
});

test('H6: stale pending payment expires instead of settling', async () => {
  await withStore(async (store) => {
    const first = await store.createPayment({
      appSlug: 'kalameh',
      packageId: 'featured',
      method: 'stars',
      amount: 500,
      currency: 'XTR',
      memo: 'expiry-memo',
      demo: false,
    });

    const rootDb = (store as unknown as { rootDb: { run: Function } }).rootDb;
    await rootDb.run('UPDATE payments SET created_at = ? WHERE id = ?', [
      new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
      first.id,
    ]);
    const expired = await store.confirmPaidPayment(first.id, 'late-charge', {
      allowFailedSettlement: true,
    });
    assert.equal(expired?.expired, true);
    assert.equal(expired?.payment.status, 'failed');
  });
});

// --------------------------------------------------------------- medium

test('medium: health reports DB readiness; detail is no-store; search/full caps', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const health = await fetch(`${server.baseUrl}/api/health`);
      assert.equal(health.status, 200);
      assert.equal((await health.json()).db, 'ok');

      const detail = await fetch(`${server.baseUrl}/api/apps/kalameh`);
      assert.equal(detail.status, 200);
      assert.match(detail.headers.get('cache-control') ?? '', /no-store/);

      const longSearch = await fetch(
        `${server.baseUrl}/api/apps?search=${'x'.repeat(201)}`,
      );
      assert.equal(longSearch.status, 400);

      const full = await (await fetch(`${server.baseUrl}/api/apps?full=1`)).json();
      assert.ok(full.pagination.limit <= 500);
      assert.ok(full.pagination.returned <= 500);
    } finally {
      await server.close();
    }
  });
});

test('medium: localhost CORS is dev-only', async () => {
  await withStore(async (store) => {
    const prod = await startServer(
      store,
      testConfig({ corsOrigins: loadConfig({ NODE_ENV: 'production' }).corsOrigins }),
    );
    try {
      const res = await fetch(`${prod.baseUrl}/api/health`, {
        headers: { origin: 'http://localhost:5173' },
      });
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      const site = await fetch(`${prod.baseUrl}/api/health`, {
        headers: { origin: 'https://minibazaar.app' },
      });
      assert.equal(
        site.headers.get('access-control-allow-origin'),
        'https://minibazaar.app',
      );
    } finally {
      await prod.close();
    }
    assert.ok(loadConfig({}).corsOrigins.includes('http://localhost:5173'));
    assert.ok(!loadConfig({ NODE_ENV: 'production' }).corsOrigins.includes('http://localhost:5173'));
  });
});

test('medium: rate limiter sends Retry-After and never clears all keys', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
  const makeReq = (ip: string) => ({ ip, socket: {} }) as never;
  let status = 0;
  const headers = new Map<string, string>();
  const res = {
    setHeader: (name: string, value: string) => headers.set(name, value),
    status: (code: number) => {
      status = code;
      return { json: () => undefined };
    },
  } as never;
  let nextCalls = 0;
  limiter(makeReq('203.0.113.1'), res, () => { nextCalls += 1; });
  limiter(makeReq('203.0.113.1'), res, () => { nextCalls += 1; });
  assert.equal(nextCalls, 1);
  assert.equal(status, 429);
  const retryAfter = Number(headers.get('Retry-After'));
  assert.ok(retryAfter >= 1 && retryAfter <= 60);
});

test('medium: wishlist validates slugs and caps; list cache invalidates on edit/review', async () => {
  await withStore(async (store) => {
    const server = await startServer(store);
    try {
      const registered = await postJson(server.baseUrl, '/api/auth/email/register', {
        email: 'wish@example.com',
        password: 'wish-pass-1234',
        displayName: 'Wish',
      });
      const { token } = (await registered.json()) as { token: string };
      const headers = { authorization: `Bearer ${token}`, 'x-minibazaar-csrf': '1' };
      const bogus = await postJson(
        server.baseUrl,
        '/api/auth/wishlist',
        { slug: 'no-such-app-xyz' },
        headers,
      );
      assert.equal(bogus.status, 404);
      const merged = await postJson(
        server.baseUrl,
        '/api/auth/wishlist/merge',
        { slugs: ['kalameh', 'no-such-app-xyz', 'kalameh'] },
        headers,
      );
      assert.deepEqual((await merged.json()).slugs, ['kalameh']);

      // Warm the list cache, then edit + review: next list read
      // must reflect both immediately.
      const before = await (await fetch(`${server.baseUrl}/api/apps?search=kalameh`)).json();
      const beforeApp = before.apps.find((app: { slug: string }) => app.slug === 'kalameh');
      assert.ok(beforeApp);
      await store.updateAppCuration('kalameh', { nameEn: 'Kalameh Renamed' });
      await store.createReview({
        appSlug: 'kalameh',
        tgUserId: 88001,
        authorName: 'Cache Tester',
        rating: 5,
        text: 'Cache invalidation review.',
        status: 'approved',
      });
      const after = await (await fetch(`${server.baseUrl}/api/apps?search=kalameh`)).json();
      const afterApp = after.apps.find((app: { slug: string }) => app.slug === 'kalameh');
      assert.equal(afterApp.nameEn, 'Kalameh Renamed');
      assert.equal(afterApp.reviewCount, (beforeApp.reviewCount ?? 0) + 1);
    } finally {
      await server.close();
    }
  });
});

test('medium: analytics CSV neutralizes spreadsheet formulas', async () => {
  await withStore(async (store) => {
    const botToken = '123456:test-bot-token';
    const server = await startServer(store, testConfig({ botToken }));
    try {
      const rootDb = (store as unknown as { rootDb: { run: Function } }).rootDb;
      await rootDb.run(
        "UPDATE apps SET owner_tg_id = ?, name_fa = ? WHERE slug = 'kalameh'",
        [777001, '=2+2+cmd'],
      );
      const sub = await store.createDevSubscription({
        userId: null,
        tgUserId: 777001,
        method: 'stars',
        paymentId: null,
      });
      await store.updateDevSubscription(sub.id, {
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      });
      const fields: Record<string, string> = {
        query_id: 'AAE1testquery',
        user: JSON.stringify({ id: 777001, first_name: 'Dev' }),
        auth_date: String(Math.floor(Date.now() / 1000)),
      };
      const checkString = Object.entries(fields)
        .map(([k, v]) => `${k}=${v}`)
        .sort()
        .join('\n');
      const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
      const hash = createHmac('sha256', secret).update(checkString).digest('hex');
      void createHash;
      const initData = new URLSearchParams({ ...fields, hash }).toString();
      const res = await fetch(`${server.baseUrl}/api/dev/analytics.csv`, {
        headers: { 'x-telegram-init-data': initData },
      });
      assert.equal(res.status, 200);
      const csv = await res.text();
      assert.ok(csv.includes("'=2+2+cmd"), csv.slice(0, 400));
      assert.ok(!/(^|,)=2\+2/m.test(csv));
    } finally {
      await server.close();
    }
  });
});
