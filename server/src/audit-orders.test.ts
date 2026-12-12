import assert from 'node:assert/strict';
import { test } from 'node:test';
import Stripe from 'stripe';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';

const WEBHOOK_SECRET = 'whsec_test_secret_for_unit_tests';
const TON_WALLET = 'UQCE0V686wLcE9OrsvxPAu1LyHg30AUTPbHTbi3FxrwCjSpa';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), ...overrides };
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

async function postJson(baseUrl: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

interface AuditOrderResponse {
  ok: boolean;
  demo?: boolean;
  order: {
    id: number;
    currency: string;
    amount: number;
    target: string;
    status: string;
    paymentId: number;
    paymentStatus: string;
    memo: string;
    demo: boolean;
  };
  invoiceRef?: string;
  invoiceLink?: string;
  walletAddress?: string;
  amountTon?: number;
  amountNano?: string;
  memo?: string;
  checkoutUrl?: string;
  verified?: boolean;
}

test('audit pricing exposes EUR base and Stars/TON equivalents with basis', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const res = await fetch(`${server.baseUrl}/api/audit/pricing`);
    assert.equal(res.status, 200);
    const pricing = (await res.json()) as {
      eurAmount: number;
      starsAmount: number;
      tonAmount: number;
      basis: string;
      paymentModes: { stripeEnabled: boolean };
    };
    assert.equal(pricing.eurAmount, 4900);
    assert.equal(pricing.starsAmount, 2500);
    assert.equal(pricing.tonAmount, 15);
    assert.match(pricing.basis, /€49/);
    assert.equal(pricing.paymentModes.stripeEnabled, false);
  } finally {
    await server.close();
    await store.close();
  }
});

test('audit order creation validates currency and target', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const badCurrency = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'btc',
      target: '@some_bot',
    });
    assert.equal(badCurrency.status, 400);

    const walletTarget = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'stars',
      target: '0xff29f7075bf4f6bf7fd070ae7c1aa02988e555c5',
    });
    assert.equal(walletTarget.status, 400);

    const noTarget = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'stars',
      target: '',
    });
    assert.equal(noTarget.status, 400);

    // EUR without Stripe keys: 503, no order created.
    const eur = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'eur',
      target: '@some_bot',
    });
    assert.equal(eur.status, 503);
    assert.equal(((await eur.json()) as { error: string }).error, 'stripe_not_configured');
    assert.equal((await store.listAuditOrders()).length, 0);
  } finally {
    await server.close();
    await store.close();
  }
});

test('stars audit order (demo) settles to paid via demo-confirm', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ demoMode: true }), store);
  try {
    const res = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'stars',
      target: 't.me/some_bot',
      contact: '@buyer',
      note: 'please check the wallet connect flow',
    });
    assert.equal(res.status, 201);
    const created = (await res.json()) as AuditOrderResponse;
    assert.equal(created.demo, true);
    assert.equal(created.order.currency, 'stars');
    assert.equal(created.order.amount, 2500);
    assert.equal(created.order.target, '@some_bot');
    assert.equal(created.order.status, 'pending');
    assert.match(created.invoiceRef ?? '', /^DEMO-STARS-/);

    // Order status requires the memo proof.
    const noMemo = await fetch(`${server.baseUrl}/api/audit/orders/${created.order.id}`);
    assert.equal(noMemo.status, 403);

    // Unauthenticated payment read must not leak memo/providerRef.
    const paymentRes = await fetch(`${server.baseUrl}/api/payments/${created.order.paymentId}`);
    assert.equal(paymentRes.status, 200);
    const paymentBody = (await paymentRes.json()) as { payment: Record<string, unknown> };
    assert.equal('memo' in paymentBody.payment, false);
    assert.equal('providerRef' in paymentBody.payment, false);

    const confirm = await postJson(
      server.baseUrl,
      `/api/payments/${created.order.paymentId}/demo-confirm`,
      {},
    );
    assert.equal(confirm.status, 200);

    const statusRes = await fetch(
      `${server.baseUrl}/api/audit/orders/${created.order.id}?memo=${encodeURIComponent(created.order.memo)}`,
    );
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as AuditOrderResponse;
    assert.equal(status.order.status, 'paid');
    assert.equal(status.order.paymentStatus, 'paid');
  } finally {
    await server.close();
    await store.close();
  }
});

test('stars audit order settles via Telegram successful_payment webhook', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ demoMode: true }), store);
  try {
    const res = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'stars',
      target: '@audit_me_bot',
    });
    assert.equal(res.status, 201);
    const created = (await res.json()) as AuditOrderResponse;

    // Amount mismatch must not settle.
    await postJson(server.baseUrl, '/api/telegram/webhook', {
      update_id: 3001,
      message: {
        message_id: 1,
        chat: { id: 1, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 2499,
          invoice_payload: created.order.memo,
          telegram_payment_charge_id: 'charge_wrong_amount',
        },
      },
    });
    assert.equal((await store.getAuditOrder(created.order.id))?.status, 'pending');

    await postJson(server.baseUrl, '/api/telegram/webhook', {
      update_id: 3002,
      message: {
        message_id: 2,
        chat: { id: 1, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 2500,
          invoice_payload: created.order.memo,
          telegram_payment_charge_id: 'charge_audit_1',
        },
      },
    });
    const order = await store.getAuditOrder(created.order.id);
    assert.equal(order?.status, 'paid');
    assert.ok(order?.paidAt);
  } finally {
    await server.close();
    await store.close();
  }
});

test('ton audit order verifies on-chain via toncenter and settles', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ tonWalletAddress: TON_WALLET }), store);
  const realFetch = globalThis.fetch;
  try {
    const res = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'ton',
      target: '@audit_me_bot',
    });
    assert.equal(res.status, 201);
    const created = (await res.json()) as AuditOrderResponse;
    assert.equal(created.demo, false);
    assert.equal(created.walletAddress, TON_WALLET);
    assert.equal(created.amountTon, 15);
    assert.equal(created.amountNano, '15000000000');
    assert.equal(created.memo, created.order.memo);

    // Stub Toncenter: one incoming transfer with the order memo and
    // exactly 15 TON. All other fetches (the test's own HTTP calls)
    // go to the real fetch.
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('https://toncenter.com/')) {
        return new Response(
          JSON.stringify({
            transactions: [
              {
                hash: 'ton_tx_hash_audit_1',
                in_msg: {
                  value: '15000000000',
                  decoded_body: { type: 'text_comment', comment: created.order.memo },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return realFetch(input as never, init);
    }) as typeof fetch;

    const verify = await postJson(
      server.baseUrl,
      `/api/audit/orders/${created.order.id}/verify-ton`,
      { memo: created.order.memo },
    );
    assert.equal(verify.status, 200);
    const verified = (await verify.json()) as AuditOrderResponse;
    assert.equal(verified.verified, true);
    assert.equal(verified.order.status, 'paid');
    assert.equal((await store.getPayment(created.order.paymentId))?.providerRef, 'ton_tx_hash_audit_1');
  } finally {
    globalThis.fetch = realFetch;
    await server.close();
    await store.close();
  }
});

test('eur audit order settles via signed Stripe webhook; mismatch ignored', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(
    testConfig({ stripeSecretKey: 'sk_test_fake', stripeWebhookSecret: WEBHOOK_SECRET }),
    store,
  );
  try {
    // Order creation with a fake key would call the real Stripe API;
    // create the pending order through the store instead and settle
    // it through the real signed-webhook path.
    const payment = await store.createPayment({
      appSlug: null,
      submissionId: null,
      packageId: 'audit',
      method: 'stripe',
      amount: 4900,
      currency: 'EUR',
      memo: 'MB-STRIPE-audit-audit-eurtest1',
      demo: false,
    });
    const order = await store.createAuditOrder({
      paymentId: payment.id,
      currency: 'eur',
      amount: 4900,
      target: '@audit_me_bot',
      contact: 'buyer@example.com',
      note: '',
    });

    const stripe = new Stripe('sk_test_fake');
    const sendEvent = async (amountTotal: number, eventId: string) => {
      const payload = JSON.stringify({
        id: eventId,
        object: 'event',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_audit',
            object: 'checkout.session',
            mode: 'payment',
            client_reference_id: payment.memo,
            currency: 'eur',
            amount_total: amountTotal,
            payment_intent: 'pi_test_audit',
          },
        },
      });
      return fetch(`${server.baseUrl}/api/payments/stripe-webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': stripe.webhooks.generateTestHeaderString({
            payload,
            secret: WEBHOOK_SECRET,
          }),
        },
        body: payload,
      });
    };

    assert.equal((await sendEvent(4800, 'evt_audit_wrong_amount')).status, 200);
    assert.equal((await store.getAuditOrder(order.id))?.status, 'pending');

    assert.equal((await sendEvent(4900, 'evt_audit_paid')).status, 200);
    assert.equal((await store.getAuditOrder(order.id))?.status, 'paid');
    assert.equal((await store.getPayment(payment.id))?.status, 'paid');
  } finally {
    await server.close();
    await store.close();
  }
});

test('promotion endpoints refuse the audit package; admin queue is guarded', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ adminToken: 'test-admin-token' }), store);
  try {
    const promo = await postJson(server.baseUrl, '/api/payments/stars-invoice', {
      appSlug: 'kalameh',
      packageId: 'audit',
    });
    assert.equal(promo.status, 400);

    const created = (await (
      await postJson(server.baseUrl, '/api/audit/orders', {
        currency: 'ton',
        target: '@audit_me_bot',
        contact: '@buyer',
      })
    ).json()) as AuditOrderResponse;

    const noToken = await fetch(`${server.baseUrl}/api/admin/audit-orders`);
    assert.equal(noToken.status, 401);

    const withToken = await fetch(`${server.baseUrl}/api/admin/audit-orders`, {
      headers: { 'x-admin-token': 'test-admin-token' },
    });
    assert.equal(withToken.status, 200);
    const listed = (await withToken.json()) as {
      orders: Array<{ id: number; contact: string; currency: string }>;
    };
    assert.equal(listed.orders.length, 1);
    assert.equal(listed.orders[0].id, created.order.id);
    assert.equal(listed.orders[0].contact, '@buyer');
    assert.equal(listed.orders[0].currency, 'ton');
  } finally {
    await server.close();
    await store.close();
  }
});
