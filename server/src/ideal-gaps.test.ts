import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { AuthStore } from './auth.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';

const ADMIN_TOKEN = 'test-admin-token';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), adminToken: ADMIN_TOKEN, ...overrides };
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

// ---------------------------------------------------------------------------
// Homepage curation fields: editor notes, has_payments, beginner_friendly
// ---------------------------------------------------------------------------

test('ideal-gap seed marks editor notes, no-payments and beginner picks', async () => {
  const store = await createStore(':memory:');
  try {
    const kalameh = await store.getApp('kalameh');
    assert.equal(kalameh?.hasPayments, 'no');
    assert.equal(kalameh?.beginnerFriendly, true);
    assert.ok((kalameh?.editorNoteFa ?? '').length > 0);
    assert.ok((kalameh?.editorNoteEn ?? '').length > 0);
    assert.ok((kalameh?.editorNoteAr ?? '').length > 0);

    const adminTools = await store.getApp('admin-tools');
    assert.equal(adminTools?.hasPayments, 'yes'); // Pro is sold in Stars
    assert.ok((adminTools?.editorNoteEn ?? '').length > 0);

    // Unverified apps stay 'unknown' — payment status is never guessed.
    const qrCode = await store.getApp('qr-code');
    assert.equal(qrCode?.hasPayments, 'unknown');
    assert.equal(qrCode?.beginnerFriendly, true);

    // tonkeeper-bot / quizzy-chatbot exist only in the live catalog
    // (not the static seed); their seeded notes apply there.
    const tonkeeper = await store.getApp('tonkeeper-bot');
    if (tonkeeper) {
      assert.ok((tonkeeper.editorNoteEn ?? '').includes('safety'));
    }
    const quizzy = await store.getApp('quizzy-chatbot');
    if (quizzy) {
      assert.equal(quizzy.hasPayments, 'yes');
    }
  } finally {
    await store.close();
  }
});

test('curation PATCH validates and persists the new fields', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const patch = (body: unknown) =>
      fetch(`${server.baseUrl}/api/admin/apps/reminder`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
        body: JSON.stringify(body),
      });

    const bad = await patch({ hasPayments: 'maybe' });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as { error: string }).error, 'invalid_has_payments');

    const badShots = await patch({ screenshots: ['javascript:alert(1)'] });
    assert.equal(badShots.status, 400);

    const ok = await patch({
      editorNoteFa: 'یادآور ساده برای کارهای روزانه.',
      editorNoteEn: 'A simple daily reminder bot.',
      editorNoteAr: 'بوت تذكير بسيط للمهام اليومية.',
      hasPayments: 'no',
      beginnerFriendly: true,
      screenshots: ['/screenshots/reminder-1.png'],
    });
    assert.equal(ok.status, 200);
    const app = ((await ok.json()) as { app: Record<string, unknown> }).app;
    assert.equal(app.editorNoteEn, 'A simple daily reminder bot.');
    assert.equal(app.hasPayments, 'no');
    assert.equal(app.beginnerFriendly, true);
    assert.deepEqual(app.screenshots, ['/screenshots/reminder-1.png']);
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------------
// Audit tiers
// ---------------------------------------------------------------------------

test('audit pricing exposes standard and advanced tiers with scopes', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const res = await fetch(`${server.baseUrl}/api/audit/pricing`);
    assert.equal(res.status, 200);
    const pricing = (await res.json()) as {
      tiers: {
        standard: { eurAmount: number; starsAmount: number; scope: string[] };
        advanced: { eurAmount: number; starsAmount: number; tonAmount: number; scope: string[] };
      };
      paymentModes: { stripeAdvancedEnabled: boolean };
    };
    assert.equal(pricing.tiers.standard.eurAmount, 4900);
    assert.equal(pricing.tiers.standard.starsAmount, 2500);
    assert.equal(pricing.tiers.advanced.eurAmount, 12900);
    assert.equal(pricing.tiers.advanced.starsAmount, 6800);
    assert.equal(pricing.tiers.advanced.tonAmount, 41);
    assert.ok(pricing.tiers.advanced.scope.includes('payment_flow_testing'));
    assert.ok(pricing.tiers.advanced.scope.includes('remediation_guidance'));
    assert.ok(!pricing.tiers.standard.scope.includes('payment_flow_testing'));
    assert.equal(pricing.paymentModes.stripeAdvancedEnabled, false);
  } finally {
    await server.close();
    await store.close();
  }
});

test('advanced audit order: Stars amount, tier validation, settlement', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const post = (body: unknown) =>
      fetch(`${server.baseUrl}/api/audit/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    const badTier = await post({ currency: 'stars', tier: 'premium', target: '@kalameh_game_bot' });
    assert.equal(badTier.status, 400);

    const res = await post({ currency: 'stars', tier: 'advanced', target: '@kalameh_game_bot' });
    assert.equal(res.status, 201);
    const created = (await res.json()) as {
      order: { tier: string; amount: number; scope: string[]; paymentId: number; status: string };
    };
    assert.equal(created.order.tier, 'advanced');
    assert.equal(created.order.amount, 6800);
    assert.ok(created.order.scope.includes('deeper_server_side_review'));

    const confirmed = await store.confirmPaidPayment(created.order.paymentId, 'test-ref');
    assert.equal(confirmed?.payment.status, 'paid');
    const order = await store.getAuditOrderByPaymentId(created.order.paymentId);
    assert.equal(order?.status, 'paid');
    assert.equal(order?.tier, 'advanced');

    // Default tier stays standard.
    const standard = await post({ currency: 'stars', target: '@kalameh_game_bot' });
    const standardJson = (await standard.json()) as { order: { tier: string; amount: number } };
    assert.equal(standardJson.order.tier, 'standard');
    assert.equal(standardJson.order.amount, 2500);
  } finally {
    await server.close();
    await store.close();
  }
});

test('advanced audit EUR checkout is unavailable until its Stripe price ID is set', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(
    testConfig({ stripeSecretKey: 'sk_test_123', stripePriceAuditAdvanced: '' }),
    store,
  );
  try {
    const res = await fetch(`${server.baseUrl}/api/audit/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currency: 'eur', tier: 'advanced', target: '@kalameh_game_bot' }),
    });
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, 'checkout_unavailable');
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------------
// Developer Pro
// ---------------------------------------------------------------------------

test('dev pro: 30-day passes stack, expire, and gate 90-day analytics', async () => {
  const store = await createStore(':memory:');
  try {
    const tgUserId = 555001;
    await store.authDb().run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [tgUserId, 'kalameh']);

    const buyPass = async () => {
      const payment = await store.createPayment({
        appSlug: null,
        submissionId: null,
        packageId: 'dev-pro',
        method: 'stars',
        amount: 475,
        currency: 'XTR',
        memo: `devpro-test-${Math.random()}`,
        demo: true,
      });
      await store.createDevSubscription({
        userId: null,
        tgUserId,
        method: 'stars',
        paymentId: payment.id,
      });
      const confirmed = await store.confirmPaidPayment(payment.id, 'test-ref');
      assert.equal(confirmed?.payment.status, 'paid');
    };

    assert.equal((await store.devProStatus(tgUserId, null)).active, false);
    await buyPass();
    const first = await store.devProStatus(tgUserId, null);
    assert.equal(first.active, true);
    assert.equal(first.autoRenew, false); // Stars pass never auto-renews
    assert.equal(first.method, 'stars');
    const firstEnd = Date.parse(first.currentPeriodEnd ?? '');
    assert.ok(firstEnd > Date.now() + 29 * 24 * 60 * 60 * 1000);

    await buyPass();
    const stacked = await store.devProStatus(tgUserId, null);
    const stackedEnd = Date.parse(stacked.currentPeriodEnd ?? '');
    assert.ok(stackedEnd >= firstEnd + 29 * 24 * 60 * 60 * 1000, 'second pass stacks 30 days');

    // After the period ends the entitlement lapses.
    const afterExpiry = new Date(stackedEnd + 60 * 1000);
    const expired = await store.devProStatus(tgUserId, null, afterExpiry);
    assert.equal(expired.active, false);
    assert.equal(expired.status, 'expired');

    // Pro analytics carry the 90d fields; free analytics do not.
    const pro = await store.devAnalyticsPro(tgUserId);
    assert.equal(pro.length, 1);
    assert.equal(typeof pro[0].views90d, 'number');
    assert.equal(pro[0].viewShare90d, null); // no views recorded yet
    const free = await store.devAnalytics(tgUserId);
    assert.equal(free[0].views90d, undefined);
  } finally {
    await store.close();
  }
});

test('dev pro HTTP: checkout, settlement, CSV gate', async () => {
  const store = await createStore(':memory:');
  // No bot token: Stars checkout runs in demo mode, and the
  // developer identity comes from a session with a linked
  // Telegram id (the same path web users take).
  const server = await startServer(testConfig(), store);
  try {
    const tgUserId = 777001;
    await store.authDb().run('UPDATE apps SET owner_tg_id = ? WHERE slug = ?', [tgUserId, 'kalameh']);
    const auth = new AuthStore(store.authDb());
    const user = await auth.findOrCreateUser({ provider: 'telegram', telegramId: tgUserId });
    const { token } = await auth.createSession(user.id, 'test-agent');
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };

    // CSV is Pro-only.
    const csvFree = await fetch(`${server.baseUrl}/api/dev/analytics.csv`, { headers });
    assert.equal(csvFree.status, 403);
    assert.equal(((await csvFree.json()) as { error: string }).error, 'pro_required');

    const statusBefore = await fetch(`${server.baseUrl}/api/dev/pro/status`, { headers });
    assert.equal(statusBefore.status, 200);
    const before = (await statusBefore.json()) as {
      pro: { active: boolean };
      pricing: { starsPassAmount: number; tonPassAmount: number; stripeEnabled: boolean };
    };
    assert.equal(before.pro.active, false);
    assert.equal(before.pricing.starsPassAmount, 475);
    assert.equal(before.pricing.tonPassAmount, 3);
    assert.equal(before.pricing.stripeEnabled, false);

    // Stripe checkout without a price ID → graceful 503.
    const stripeRes = await fetch(`${server.baseUrl}/api/dev/pro/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ method: 'stripe' }),
    });
    assert.equal(stripeRes.status, 503);

    const checkout = await fetch(`${server.baseUrl}/api/dev/pro/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ method: 'stars' }),
    });
    assert.equal(checkout.status, 201);
    const checkoutJson = (await checkout.json()) as { paymentId: number; demo: boolean };
    assert.equal(checkoutJson.demo, true); // no bot token in test config

    await store.confirmPaidPayment(checkoutJson.paymentId, 'test-ref');

    const analytics = await fetch(`${server.baseUrl}/api/dev/analytics`, { headers });
    const analyticsJson = (await analytics.json()) as {
      pro: { active: boolean };
      apps: Array<{ views90d?: number }>;
    };
    assert.equal(analyticsJson.pro.active, true);
    assert.equal(typeof analyticsJson.apps[0].views90d, 'number');

    const csvPro = await fetch(`${server.baseUrl}/api/dev/analytics.csv`, { headers });
    assert.equal(csvPro.status, 200);
    const csv = await csvPro.text();
    assert.ok(csv.includes('views90d'));
    assert.ok(csv.includes('kalameh'));
  } finally {
    await server.close();
    await store.close();
  }
});
