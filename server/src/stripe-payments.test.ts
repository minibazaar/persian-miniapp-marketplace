import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import Stripe from 'stripe';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';

const WEBHOOK_SECRET = 'whsec_test_secret_for_unit_tests';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), ...overrides };
}

interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(config: Config, store: MiniBazaarStore): Promise<RunningServer> {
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

function checkoutCompletedPayload(memo: string, amountTotal: number): string {
  return JSON.stringify({
    id: 'evt_test_checkout_completed',
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test_session',
        object: 'checkout.session',
        client_reference_id: memo,
        currency: 'eur',
        amount_total: amountTotal,
        payment_intent: 'pi_test_intent',
      },
    },
  });
}

function signedHeaders(payload: string, secret: string = WEBHOOK_SECRET): Record<string, string> {
  const stripe = new Stripe('sk_test_fake');
  return {
    'Content-Type': 'application/json',
    'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }),
  };
}

test('stripe endpoints are inert (503) when Stripe is not configured', async () => {
  const store = createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const packagesRes = await fetch(`${server.baseUrl}/api/packages`);
    assert.equal(packagesRes.status, 200);
    const packages = (await packagesRes.json()) as {
      paymentModes: { stripeEnabled: boolean };
      packages: Array<{ id: string; eurAmount: number }>;
    };
    assert.equal(packages.paymentModes.stripeEnabled, false);
    assert.equal(packages.packages.find((pkg) => pkg.id === 'hero')?.eurAmount, 1900);

    const checkoutRes = await fetch(`${server.baseUrl}/api/payments/stripe-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'kalameh', packageId: 'featured' }),
    });
    assert.equal(checkoutRes.status, 503);
    assert.equal(((await checkoutRes.json()) as { error: string }).error, 'stripe_not_configured');

    const webhookRes = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(webhookRes.status, 503);
  } finally {
    await server.close();
    store.close();
  }
});

test('stripe-checkout validates the target before any Stripe call', async () => {
  const store = createStore(':memory:');
  const server = await startServer(testConfig({ stripeSecretKey: 'sk_test_fake' }), store);
  try {
    const invalidRes = await fetch(`${server.baseUrl}/api/payments/stripe-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(invalidRes.status, 400);

    const missingAppRes = await fetch(`${server.baseUrl}/api/payments/stripe-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'no-such-app', packageId: 'featured' }),
    });
    assert.equal(missingAppRes.status, 404);
  } finally {
    await server.close();
    store.close();
  }
});

test('stripe webhook settles a payment once and is idempotent on redelivery', async () => {
  const store = createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  try {
    const app = store.listApps({})[0];
    assert.ok(app, 'seed apps exist');
    const payment = store.createPayment({
      appSlug: app.slug,
      packageId: 'featured',
      method: 'stripe',
      amount: 500,
      currency: 'EUR',
      memo: 'MB-STRIPE-test-featured-12345678',
      demo: false,
    });

    const payload = checkoutCompletedPayload(payment.memo, 500);
    const first = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload),
      body: payload,
    });
    assert.equal(first.status, 200);

    const paid = store.getPayment(payment.id);
    assert.equal(paid?.status, 'paid');
    assert.equal(paid?.providerRef, 'pi_test_intent');
    const featuredUntilAfterFirst = store.getApp(app.slug)?.featuredUntil;
    assert.ok(featuredUntilAfterFirst, 'featured slot activated');

    // Stripe redelivers the same event: still 200, no double-apply.
    const second = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload),
      body: payload,
    });
    assert.equal(second.status, 200);
    assert.equal(store.getPayment(payment.id)?.status, 'paid');
    assert.equal(store.getApp(app.slug)?.featuredUntil, featuredUntilAfterFirst);
  } finally {
    await server.close();
    store.close();
  }
});

test('stripe webhook rejects bad signatures and ignores amount mismatches', async () => {
  const store = createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  try {
    const app = store.listApps({})[0];
    assert.ok(app);
    const verifiedBefore = app.verified;
    const payment = store.createPayment({
      appSlug: app.slug,
      packageId: 'verified',
      method: 'stripe',
      amount: 900,
      currency: 'EUR',
      memo: 'MB-STRIPE-test-verified-87654321',
      demo: false,
    });

    const payload = checkoutCompletedPayload(payment.memo, 900);
    const badSig = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload, 'whsec_wrong_secret'),
      body: payload,
    });
    assert.equal(badSig.status, 400);
    assert.equal(store.getPayment(payment.id)?.status, 'pending');

    const wrongAmountPayload = checkoutCompletedPayload(payment.memo, 100);
    const wrongAmount = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(wrongAmountPayload),
      body: wrongAmountPayload,
    });
    assert.equal(wrongAmount.status, 200);
    assert.equal(store.getPayment(payment.id)?.status, 'pending');
    assert.equal(store.getApp(app.slug)?.verified, verifiedBefore);
  } finally {
    await server.close();
    store.close();
  }
});
