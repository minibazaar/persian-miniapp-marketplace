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
  const store = await createStore(':memory:');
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

    const subCheckoutRes = await fetch(`${server.baseUrl}/api/payments/stripe-subscription-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'kalameh', packageId: 'featured' }),
    });
    assert.equal(subCheckoutRes.status, 503);
    assert.equal(((await subCheckoutRes.json()) as { error: string }).error, 'stripe_not_configured');

    const portalRes = await fetch(`${server.baseUrl}/api/payments/stripe-portal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-minibazaar-csrf': '1' },
      body: JSON.stringify({ appSlug: 'kalameh', packageId: 'featured', memo: 'x' }),
    });
    assert.equal(portalRes.status, 503);

    const webhookRes = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(webhookRes.status, 503);
  } finally {
    await server.close();
    await store.close();
  }
});

test('stripe-checkout validates the target before any Stripe call', async () => {
  const store = await createStore(':memory:');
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

    // Subscription checkout rejects fast-track and missing apps before
    // any Stripe call.
    const fastTrackRes = await fetch(`${server.baseUrl}/api/payments/stripe-subscription-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId: 1, packageId: 'fast-track' }),
    });
    assert.equal(fastTrackRes.status, 400);
    assert.equal(
      ((await fastTrackRes.json()) as { error: string }).error,
      'subscription_not_available',
    );

    const subMissingAppRes = await fetch(`${server.baseUrl}/api/payments/stripe-subscription-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'no-such-app', packageId: 'featured' }),
    });
    assert.equal(subMissingAppRes.status, 404);

    const subsRes = await fetch(`${server.baseUrl}/api/payments/subscriptions?appSlug=kalameh`);
    assert.equal(subsRes.status, 200);
    assert.deepEqual(((await subsRes.json()) as { subscriptions: unknown[] }).subscriptions, []);
  } finally {
    await server.close();
    await store.close();
  }
});

test('stripe webhook settles a payment once and is idempotent on redelivery', async () => {
  const store = await createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app, 'seed apps exist');
    const payment = await store.createPayment({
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

    const paid = await store.getPayment(payment.id);
    assert.equal(paid?.status, 'paid');
    assert.equal(paid?.providerRef, 'pi_test_intent');
    const featuredUntilAfterFirst = (await store.getApp(app.slug))?.featuredUntil;
    assert.ok(featuredUntilAfterFirst, 'featured slot activated');

    // Stripe redelivers the same event: still 200, no double-apply.
    const second = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload),
      body: payload,
    });
    assert.equal(second.status, 200);
    assert.equal((await store.getPayment(payment.id))?.status, 'paid');
    assert.equal((await store.getApp(app.slug))?.featuredUntil, featuredUntilAfterFirst);
  } finally {
    await server.close();
    await store.close();
  }
});

test('stripe webhook rejects bad signatures and ignores amount mismatches', async () => {
  const store = await createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);
    const verifiedBefore = app.verified;
    const payment = await store.createPayment({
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
    assert.equal((await store.getPayment(payment.id))?.status, 'pending');

    const wrongAmountPayload = checkoutCompletedPayload(payment.memo, 100);
    const wrongAmount = await fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(wrongAmountPayload),
      body: wrongAmountPayload,
    });
    assert.equal(wrongAmount.status, 200);
    assert.equal((await store.getPayment(payment.id))?.status, 'pending');
    assert.equal((await store.getApp(app.slug))?.verified, verifiedBefore);
  } finally {
    await server.close();
    await store.close();
  }
});

function stripeEventPayload(eventId: string, type: string, object: Record<string, unknown>): string {
  return JSON.stringify({ id: eventId, object: 'event', type, data: { object } });
}

test('stripe subscription lifecycle: activation, renewal, failure, deletion', async () => {
  const store = await createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  const postEvent = async (payload: string) =>
    fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload),
      body: payload,
    });
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app, 'seed apps exist');
    const payment = await store.createPayment({
      appSlug: app.slug,
      packageId: 'featured',
      method: 'stripe',
      billing: 'subscription',
      amount: 400,
      currency: 'EUR',
      memo: 'MB-STRIPE-test-sub-12345678',
      demo: false,
    });

    // 1) Subscription checkout completes: payment paid, 30-day
    // promotion, subscription record active.
    const checkoutPayload = stripeEventPayload('evt_sub_checkout', 'checkout.session.completed', {
      id: 'cs_test_sub_session',
      object: 'checkout.session',
      mode: 'subscription',
      client_reference_id: payment.memo,
      currency: 'eur',
      amount_total: 400,
      subscription: 'sub_test_123',
      customer: 'cus_test_123',
    });
    assert.equal((await postEvent(checkoutPayload)).status, 200);
    assert.equal((await store.getPayment(payment.id))?.status, 'paid');
    const firstUntil = (await store.getApp(app.slug))?.featuredUntil;
    assert.ok(firstUntil, 'featured activated');
    const firstMs = Date.parse(firstUntil);
    assert.ok(firstMs > Date.now() + 29 * 24 * 3600 * 1000, 'roughly 30 days granted');
    const sub = await store.getSubscriptionByStripeId('sub_test_123');
    assert.equal(sub?.status, 'active');
    assert.equal(sub?.stripeCustomerId, 'cus_test_123');
    assert.equal((await store.activeSubscriptionFor(app.slug, 'featured'))?.id, sub?.id);

    // Duplicate subscription checkout is refused while one is live.
    const dupRes = await fetch(`${server.baseUrl}/api/payments/stripe-subscription-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: app.slug, packageId: 'featured' }),
    });
    assert.equal(dupRes.status, 409);
    assert.equal(((await dupRes.json()) as { error: string }).error, 'already_subscribed');

    // 2) The creating invoice does not double-extend.
    const createInvoice = stripeEventPayload('evt_inv_create', 'invoice.paid', {
      id: 'in_create',
      object: 'invoice',
      currency: 'eur',
      amount_paid: 400,
      billing_reason: 'subscription_create',
      subscription: 'sub_test_123',
      lines: { data: [{ period: { end: Math.floor(firstMs / 1000) } }] },
    });
    assert.equal((await postEvent(createInvoice)).status, 200);
    assert.equal((await store.getApp(app.slug))?.featuredUntil, firstUntil);

    // 3) A renewal invoice extends to its period end.
    const renewalEndSec = Math.floor(firstMs / 1000) + 30 * 24 * 3600;
    const renewalPayload = stripeEventPayload('evt_inv_cycle', 'invoice.paid', {
      id: 'in_cycle_1',
      object: 'invoice',
      currency: 'eur',
      amount_paid: 400,
      billing_reason: 'subscription_cycle',
      subscription: 'sub_test_123',
      lines: { data: [{ period: { end: renewalEndSec } }] },
    });
    assert.equal((await postEvent(renewalPayload)).status, 200);
    const renewedUntil = (await store.getApp(app.slug))?.featuredUntil;
    assert.equal(renewedUntil, new Date(renewalEndSec * 1000).toISOString());

    // 4) Redelivery of the same event does not extend again.
    assert.equal((await postEvent(renewalPayload)).status, 200);
    assert.equal((await store.getApp(app.slug))?.featuredUntil, renewedUntil);

    // 5) A failed renewal payment flags past_due but keeps the promotion.
    const failedPayload = stripeEventPayload('evt_inv_failed', 'invoice.payment_failed', {
      id: 'in_cycle_2',
      object: 'invoice',
      currency: 'eur',
      amount_paid: 0,
      billing_reason: 'subscription_cycle',
      subscription: 'sub_test_123',
    });
    assert.equal((await postEvent(failedPayload)).status, 200);
    assert.equal((await store.getSubscriptionByStripeId('sub_test_123'))?.status, 'past_due');
    assert.equal((await store.getApp(app.slug))?.featuredUntil, renewedUntil);

    // 6) Deletion cancels and clamps the promotion to the period end.
    const clampSec = Math.floor(firstMs / 1000) + 10 * 24 * 3600;
    const deletedPayload = stripeEventPayload('evt_sub_deleted', 'customer.subscription.deleted', {
      id: 'sub_test_123',
      object: 'subscription',
      status: 'canceled',
      current_period_end: clampSec,
    });
    assert.equal((await postEvent(deletedPayload)).status, 200);
    const ended = await store.getSubscriptionByStripeId('sub_test_123');
    assert.equal(ended?.status, 'canceled');
    assert.equal((await store.getApp(app.slug))?.featuredUntil, new Date(clampSec * 1000).toISOString());
    assert.equal(await store.activeSubscriptionFor(app.slug, 'featured'), null);

    // Public status view reflects the canceled subscription.
    const statusRes = await fetch(
      `${server.baseUrl}/api/payments/subscriptions?appSlug=${encodeURIComponent(app.slug)}`,
    );
    assert.equal(statusRes.status, 200);
    const statuses = ((await statusRes.json()) as {
      subscriptions: Array<{ packageId: string; status: string }>;
    }).subscriptions;
    assert.deepEqual(
      statuses.map((s) => [s.packageId, s.status]),
      [['featured', 'canceled']],
    );
  } finally {
    await server.close();
    await store.close();
  }
});

test('retired verified package: not sold; legacy settlement grants Priority Review, never a badge', async () => {
  const store = await createStore(':memory:');
  const config = testConfig({
    stripeSecretKey: 'sk_test_fake',
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  const server = await startServer(config, store);
  const postEvent = async (payload: string) =>
    fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
      method: 'POST',
      headers: signedHeaders(payload),
      body: payload,
    });
  try {
    // The verified badge is no longer a purchasable package.
    const packagesRes = await fetch(`${server.baseUrl}/api/packages`);
    const packages = (await packagesRes.json()) as { packages: Array<{ id: string }> };
    assert.equal(packages.packages.some((pkg) => pkg.id === 'verified'), false);
    const buyRes = await fetch(`${server.baseUrl}/api/payments/stripe-checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'kalameh', packageId: 'verified' }),
    });
    assert.equal(buyRes.status, 400);

    // A legacy verified subscription payment that still settles buys
    // Priority Review queue position only — the badge flag stays off.
    const app = (await store.listApps({})).find((row) => !row.verified) ?? (await store.listApps({}))[0];
    assert.ok(app);
    assert.equal(app.priorityReview, false);
    const payment = await store.createPayment({
      appSlug: app.slug,
      packageId: 'verified',
      method: 'stripe',
      billing: 'subscription',
      amount: 700,
      currency: 'EUR',
      memo: 'MB-STRIPE-test-subv-12345678',
      demo: false,
    });
    const checkoutPayload = stripeEventPayload('evt_subv_checkout', 'checkout.session.completed', {
      id: 'cs_test_subv_session',
      object: 'checkout.session',
      mode: 'subscription',
      client_reference_id: payment.memo,
      currency: 'eur',
      amount_total: 700,
      subscription: 'sub_test_verified',
      customer: 'cus_test_verified',
    });
    assert.equal((await postEvent(checkoutPayload)).status, 200);
    const after = await store.getApp(app.slug);
    assert.equal(after?.verified, false, 'payment must never grant the verified badge');
    assert.equal(after?.verifiedUntil, null);
    assert.equal(after?.priorityReview, true, 'legacy settlement grants Priority Review');

    // A renewal keeps Priority Review and still never touches the badge.
    const renewalPayload = stripeEventPayload('evt_subv_renewal', 'invoice.paid', {
      id: 'in_test_subv_renewal',
      object: 'invoice',
      subscription: 'sub_test_verified',
      currency: 'eur',
      amount_paid: 700,
      billing_reason: 'subscription_cycle',
      lines: { data: [{ period: { end: Math.floor(Date.now() / 1000) + 30 * 24 * 3600 } }] },
    });
    assert.equal((await postEvent(renewalPayload)).status, 200);
    const renewed = await store.getApp(app.slug);
    assert.equal(renewed?.verified, false);
    assert.equal(renewed?.priorityReview, true);
  } finally {
    await server.close();
    await store.close();
  }
});
