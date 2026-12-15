import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import {
  eurCentsToPayPalValue,
  PayPalClient,
  payPalValueToCents,
  type PayPalFetchFn,
} from './paypal.js';
import { createStore, type MiniBazaarStore } from './store.js';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), ...overrides };
}

function paypalConfig(overrides: Partial<Config> = {}): Config {
  return testConfig({
    paypalClientId: 'test-client-id',
    paypalClientSecret: 'test-client-secret',
    paypalWebhookId: 'test-webhook-id',
    paypalEnv: 'sandbox',
    ...overrides,
  });
}

async function startServer(
  config: Config,
  store: MiniBazaarStore,
  paypalFetch?: PayPalFetchFn,
) {
  const app = createApp(config, store, paypalFetch ? { paypalFetch } : {});
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function postJson(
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

// ---------------------------------------------------------------------
// Mock PayPal HTTP transport. Implements the four endpoints the client
// uses (token, create order, capture order, get order, verify webhook
// signature) with per-test knobs for capture status/amount and the
// signature verdict.
// ---------------------------------------------------------------------

interface MockOrder {
  id: string;
  customId: string;
  amountCents: number;
  captured: boolean;
  captureId: string;
}

interface MockPayPal {
  fetchFn: PayPalFetchFn;
  tokenCalls: number;
  createOrderBodies: Array<Record<string, unknown>>;
  verifyCalls: Array<Record<string, unknown>>;
  orders: Map<string, MockOrder>;
  /** Capture status returned by the capture endpoint. */
  captureStatus: string;
  /** Capture amount override in cents (null = order amount). */
  captureAmountCents: number | null;
  /** Capture currency override. */
  captureCurrency: string;
  /** verify-webhook-signature verdict. */
  verifySuccess: boolean;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function orderPayload(mock: MockPayPal, order: MockOrder): Record<string, unknown> {
  const captureCents = mock.captureAmountCents ?? order.amountCents;
  const completed = order.captured && mock.captureStatus === 'COMPLETED';
  return {
    id: order.id,
    status: completed ? 'COMPLETED' : order.captured ? 'APPROVED' : 'CREATED',
    payer: { email_address: 'buyer@example.com' },
    purchase_units: [
      {
        custom_id: order.customId,
        amount: {
          currency_code: 'EUR',
          value: eurCentsToPayPalValue(order.amountCents),
        },
        payee: { email_address: 'merchant@example.com' },
        payments: {
          captures: order.captured
            ? [
                {
                  id: order.captureId,
                  status: mock.captureStatus,
                  amount: {
                    currency_code: mock.captureCurrency,
                    value: eurCentsToPayPalValue(captureCents),
                  },
                },
              ]
            : [],
        },
      },
    ],
  };
}

function makeMockPayPal(): MockPayPal {
  const mock: MockPayPal = {
    tokenCalls: 0,
    createOrderBodies: [],
    verifyCalls: [],
    orders: new Map(),
    captureStatus: 'COMPLETED',
    captureAmountCents: null,
    captureCurrency: 'EUR',
    verifySuccess: true,
    fetchFn: async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/v1/oauth2/token') {
        mock.tokenCalls += 1;
        assert.match(String(init.headers && (init.headers as Record<string, string>).Authorization), /^Basic /);
        return jsonResponse({ access_token: 'test-access-token', expires_in: 3600 });
      }
      if (path === '/v2/checkout/orders' && init.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        mock.createOrderBodies.push(body);
        const unit = (body.purchase_units as Array<Record<string, unknown>>)[0];
        const amount = unit.amount as { value: string };
        const id = `ORDER-${mock.orders.size + 1}`;
        const order: MockOrder = {
          id,
          customId: String(unit.custom_id),
          amountCents: payPalValueToCents(amount.value) ?? 0,
          captured: false,
          captureId: `CAPTURE-${mock.orders.size + 1}`,
        };
        mock.orders.set(id, order);
        return jsonResponse(
          {
            id,
            status: 'CREATED',
            links: [
              { rel: 'approve', href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}` },
            ],
          },
          201,
        );
      }
      const captureMatch = /^\/v2\/checkout\/orders\/([^/]+)\/capture$/.exec(path);
      if (captureMatch && init.method === 'POST') {
        const order = mock.orders.get(decodeURIComponent(captureMatch[1]));
        if (!order) return jsonResponse({ message: 'not found' }, 404);
        order.captured = true;
        return jsonResponse(orderPayload(mock, order));
      }
      const getMatch = /^\/v2\/checkout\/orders\/([^/]+)$/.exec(path);
      if (getMatch) {
        const order = mock.orders.get(decodeURIComponent(getMatch[1]));
        if (!order) return jsonResponse({ message: 'not found' }, 404);
        return jsonResponse(orderPayload(mock, order));
      }
      if (path === '/v1/notifications/verify-webhook-signature') {
        mock.verifyCalls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({
          verification_status: mock.verifySuccess ? 'SUCCESS' : 'FAILURE',
        });
      }
      return jsonResponse({ message: `unmocked path ${path}` }, 404);
    },
  };
  return mock;
}

const WEBHOOK_HEADERS = {
  'paypal-auth-algo': 'SHA256withRSA',
  'paypal-cert-url': 'https://api-m.sandbox.paypal.com/v1/notifications/certs/CERT-1',
  'paypal-transmission-id': 'transmission-1',
  'paypal-transmission-sig': 'test-signature',
  'paypal-transmission-time': '2026-12-11T12:00:00Z',
};

function captureCompletedEvent(order: MockOrder, amountCents: number, currency = 'EUR') {
  return {
    id: 'WH-TEST-1',
    event_type: 'PAYMENT.CAPTURE.COMPLETED',
    resource: {
      id: order.captureId,
      status: 'COMPLETED',
      custom_id: order.customId,
      amount: { currency_code: currency, value: eurCentsToPayPalValue(amountCents) },
      supplementary_data: { related_ids: { order_id: order.id } },
    },
  };
}

async function createFeaturedOrder(baseUrl: string, appSlug: string) {
  const res = await postJson(baseUrl, '/api/payments/paypal/create-order', {
    appSlug,
    packageId: 'featured',
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    orderId: string;
    approveUrl: string;
    payment: { id: number; memo: string; amount: number; method: string; providerRef: string };
  };
  return body;
}

// ---------------------------------------------------------------------
// Client units
// ---------------------------------------------------------------------

test('paypal amount conversion is strict', () => {
  assert.equal(eurCentsToPayPalValue(4900), '49.00');
  assert.equal(eurCentsToPayPalValue(500), '5.00');
  assert.equal(payPalValueToCents('49.00'), 4900);
  assert.equal(payPalValueToCents('5'), 500);
  assert.equal(payPalValueToCents('5.5'), 550);
  assert.equal(payPalValueToCents('5.555'), null);
  assert.equal(payPalValueToCents('-5.00'), null);
  assert.equal(payPalValueToCents(''), null);
  assert.equal(payPalValueToCents(49), null);
});

test('paypal client caches the OAuth token across calls', async () => {
  const mock = makeMockPayPal();
  const client = new PayPalClient({
    clientId: 'id',
    clientSecret: 'secret',
    webhookId: 'wh',
    env: 'sandbox',
    fetchFn: mock.fetchFn,
  });
  const first = await client.createOrder({ amountCents: 500, customId: 'memo-1', description: 'x' });
  const second = await client.createOrder({ amountCents: 500, customId: 'memo-2', description: 'x' });
  assert.notEqual(first.id, second.id);
  assert.equal(mock.tokenCalls, 1);
  assert.equal(first.approveUrl, `https://www.sandbox.paypal.com/checkoutnow?token=${first.id}`);
});

// ---------------------------------------------------------------------
// Disabled behavior
// ---------------------------------------------------------------------

test('paypal endpoints are inert (503) when PayPal is not configured', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig(), store);
  try {
    const configRes = await fetch(`${server.baseUrl}/api/payments/config`);
    assert.equal(configRes.status, 200);
    const configBody = (await configRes.json()) as {
      paypal: { enabled: boolean; env: string; clientId: string | null };
    };
    assert.equal(configBody.paypal.enabled, false);
    assert.equal(configBody.paypal.env, 'sandbox');
    assert.equal(configBody.paypal.clientId, null);

    const packagesRes = await fetch(`${server.baseUrl}/api/packages`);
    const packages = (await packagesRes.json()) as { paymentModes: { paypalEnabled: boolean } };
    assert.equal(packages.paymentModes.paypalEnabled, false);

    const createRes = await postJson(server.baseUrl, '/api/payments/paypal/create-order', {
      appSlug: 'kalameh',
      packageId: 'featured',
    });
    assert.equal(createRes.status, 503);
    assert.equal(((await createRes.json()) as { error: string }).error, 'paypal_not_configured');

    const captureRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: 'ORDER-1',
    });
    assert.equal(captureRes.status, 503);
    assert.equal(((await captureRes.json()) as { error: string }).error, 'paypal_not_configured');

    const webhookRes = await postJson(server.baseUrl, '/api/payments/paypal/webhook', {
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
    });
    assert.equal(webhookRes.status, 503);

    const auditRes = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'paypal',
      target: '@somebot',
      contact: 'buyer@example.com',
    });
    assert.equal(auditRes.status, 503);
    assert.equal(((await auditRes.json()) as { error: string }).error, 'paypal_not_configured');
  } finally {
    await server.close();
    await store.close();
  }
});

test('payments config exposes the public client id when configured', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(paypalConfig({ paypalEnv: 'live' }), store, makeMockPayPal().fetchFn);
  try {
    const res = await fetch(`${server.baseUrl}/api/payments/config`);
    const body = (await res.json()) as {
      paypal: { enabled: boolean; env: string; clientId: string | null };
    };
    assert.deepEqual(body.paypal, { enabled: true, env: 'live', clientId: 'test-client-id' });
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Create order
// ---------------------------------------------------------------------

test('paypal create-order validates target and prices from the server package', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const invalid = await postJson(server.baseUrl, '/api/payments/paypal/create-order', {});
    assert.equal(invalid.status, 400);

    const missing = await postJson(server.baseUrl, '/api/payments/paypal/create-order', {
      appSlug: 'no-such-app',
      packageId: 'featured',
    });
    assert.equal(missing.status, 404);

    const app = (await store.listApps({}))[0];
    assert.ok(app);
    // A client-sent amount must be ignored: the price is the package's.
    const res = await postJson(server.baseUrl, '/api/payments/paypal/create-order', {
      appSlug: app.slug,
      packageId: 'featured',
      amount: 1,
      amountCents: 1,
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      orderId: string;
      payment: { id: number; amount: number; currency: string; method: string; status: string; providerRef: string; memo: string };
    };
    assert.equal(body.payment.method, 'paypal');
    assert.equal(body.payment.amount, 500);
    assert.equal(body.payment.currency, 'EUR');
    assert.equal(body.payment.status, 'pending');
    assert.equal(body.payment.providerRef, body.orderId);

    const sent = mock.createOrderBodies[0] as {
      intent: string;
      purchase_units: Array<{ custom_id: string; amount: { currency_code: string; value: string } }>;
    };
    assert.equal(sent.intent, 'CAPTURE');
    assert.equal(sent.purchase_units[0].amount.value, '5.00');
    assert.equal(sent.purchase_units[0].amount.currency_code, 'EUR');
    assert.equal(sent.purchase_units[0].custom_id, body.payment.memo);
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Capture settlement
// ---------------------------------------------------------------------

test('paypal capture with COMPLETED status and matching amount fulfills once', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);
    const created = await createFeaturedOrder(server.baseUrl, app.slug);

    const captureRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: created.orderId,
    });
    assert.equal(captureRes.status, 200);
    const captureBody = (await captureRes.json()) as {
      ok: boolean;
      payment: { status: string; providerRef: string };
    };
    assert.equal(captureBody.payment.status, 'paid');
    const order = mock.orders.get(created.orderId);
    assert.ok(order);
    // Public DTO: providerRef/memo never leave in capture responses;
    // the capture id is recorded on the stored payment row.
    assert.equal(
      (captureBody.payment as { providerRef?: string }).providerRef,
      undefined,
    );
    assert.equal(
      (await store.getPayment(created.payment.id))?.providerRef,
      order.captureId,
    );
    const featuredUntil = (await store.getApp(app.slug))?.featuredUntil;
    assert.ok(featuredUntil, 'featured slot activated');

    // Double capture: ok, no re-fulfillment.
    const again = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: created.orderId,
    });
    assert.equal(again.status, 200);
    assert.equal(((await again.json()) as { alreadyPaid?: boolean }).alreadyPaid, true);
    assert.equal((await store.getApp(app.slug))?.featuredUntil, featuredUntil);
  } finally {
    await server.close();
    await store.close();
  }
});

test('paypal capture rejects amount mismatch and non-COMPLETED captures without fulfilling', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);

    // Amount mismatch: PayPal captured €1.00 against a €5.00 payment.
    const mismatch = await createFeaturedOrder(server.baseUrl, app.slug);
    mock.captureAmountCents = 100;
    const mismatchRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: mismatch.orderId,
    });
    assert.equal(mismatchRes.status, 422);
    assert.equal(((await mismatchRes.json()) as { error: string }).error, 'paypal_amount_mismatch');
    assert.equal((await store.getPayment(mismatch.payment.id))?.status, 'pending');
    assert.equal((await store.getApp(app.slug))?.featuredUntil ?? null, app.featuredUntil);
    mock.captureAmountCents = null;

    // Non-COMPLETED capture (still pending at PayPal).
    const pending = await createFeaturedOrder(server.baseUrl, app.slug);
    mock.captureStatus = 'PENDING';
    const pendingRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: pending.orderId,
    });
    assert.equal(pendingRes.status, 422);
    assert.equal(((await pendingRes.json()) as { error: string }).error, 'paypal_capture_incomplete');
    assert.equal((await store.getPayment(pending.payment.id))?.status, 'pending');
    mock.captureStatus = 'COMPLETED';

    // Unknown order id.
    const unknown = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: 'ORDER-UNKNOWN',
    });
    assert.equal(unknown.status, 404);
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Webhook settlement + idempotency across both paths
// ---------------------------------------------------------------------

test('paypal webhook verifies signature, settles once, and acks unknown events', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);
    const created = await createFeaturedOrder(server.baseUrl, app.slug);
    const order = mock.orders.get(created.orderId);
    assert.ok(order);
    const event = captureCompletedEvent(order, 500);

    // Bad signature verdict: rejected, nothing settles.
    mock.verifySuccess = false;
    const bad = await postJson(server.baseUrl, '/api/payments/paypal/webhook', event, WEBHOOK_HEADERS);
    assert.equal(bad.status, 400);
    assert.equal((await store.getPayment(created.payment.id))?.status, 'pending');

    // The verify call carried the webhook ID, transmission headers and event.
    const verifyBody = mock.verifyCalls.at(-1) as Record<string, unknown>;
    assert.equal(verifyBody.webhook_id, 'test-webhook-id');
    assert.equal(verifyBody.transmission_id, WEBHOOK_HEADERS['paypal-transmission-id']);
    assert.equal(verifyBody.transmission_sig, WEBHOOK_HEADERS['paypal-transmission-sig']);
    assert.equal(verifyBody.auth_algo, WEBHOOK_HEADERS['paypal-auth-algo']);
    assert.equal(verifyBody.cert_url, WEBHOOK_HEADERS['paypal-cert-url']);
    assert.equal(verifyBody.transmission_time, WEBHOOK_HEADERS['paypal-transmission-time']);
    assert.deepEqual(verifyBody.webhook_event, event);

    // Good signature: settles and fulfills.
    mock.verifySuccess = true;
    const good = await postJson(server.baseUrl, '/api/payments/paypal/webhook', event, WEBHOOK_HEADERS);
    assert.equal(good.status, 200);
    const paid = await store.getPayment(created.payment.id);
    assert.equal(paid?.status, 'paid');
    assert.equal(paid?.providerRef, order.captureId);
    const featuredUntil = (await store.getApp(app.slug))?.featuredUntil;
    assert.ok(featuredUntil);

    // Redelivery: still 200, no double-apply.
    const again = await postJson(server.baseUrl, '/api/payments/paypal/webhook', event, WEBHOOK_HEADERS);
    assert.equal(again.status, 200);
    assert.equal((await store.getApp(app.slug))?.featuredUntil, featuredUntil);

    // Unknown event types are acknowledged and ignored.
    const unknown = await postJson(
      server.baseUrl,
      '/api/payments/paypal/webhook',
      { id: 'WH-2', event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: order.id } },
      WEBHOOK_HEADERS,
    );
    assert.equal(unknown.status, 200);
    assert.equal((await store.getApp(app.slug))?.featuredUntil, featuredUntil);
  } finally {
    await server.close();
    await store.close();
  }
});

test('paypal webhook with mismatched amount is acked but never fulfills', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);
    const created = await createFeaturedOrder(server.baseUrl, app.slug);
    const order = mock.orders.get(created.orderId);
    assert.ok(order);

    const res = await postJson(
      server.baseUrl,
      '/api/payments/paypal/webhook',
      captureCompletedEvent(order, 100),
      WEBHOOK_HEADERS,
    );
    assert.equal(res.status, 200);
    assert.equal((await store.getPayment(created.payment.id))?.status, 'pending');
    assert.equal((await store.getApp(app.slug))?.featuredUntil ?? null, app.featuredUntil);
  } finally {
    await server.close();
    await store.close();
  }
});

test('paypal capture-then-webhook and webhook-then-capture each fulfill exactly once', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const apps = await store.listApps({});
    assert.ok(apps.length >= 2);

    // Capture first, webhook second.
    const first = await createFeaturedOrder(server.baseUrl, apps[0].slug);
    const firstOrder = mock.orders.get(first.orderId);
    assert.ok(firstOrder);
    assert.equal(
      (await postJson(server.baseUrl, '/api/payments/paypal/capture', { orderId: first.orderId })).status,
      200,
    );
    const firstUntil = (await store.getApp(apps[0].slug))?.featuredUntil;
    assert.ok(firstUntil);
    assert.equal(
      (
        await postJson(
          server.baseUrl,
          '/api/payments/paypal/webhook',
          captureCompletedEvent(firstOrder, 500),
          WEBHOOK_HEADERS,
        )
      ).status,
      200,
    );
    assert.equal((await store.getApp(apps[0].slug))?.featuredUntil, firstUntil);

    // Webhook first, capture second.
    const second = await createFeaturedOrder(server.baseUrl, apps[1].slug);
    const secondOrder = mock.orders.get(second.orderId);
    assert.ok(secondOrder);
    secondOrder.captured = true; // buyer approved+captured at PayPal; webhook lands first
    assert.equal(
      (
        await postJson(
          server.baseUrl,
          '/api/payments/paypal/webhook',
          captureCompletedEvent(secondOrder, 500),
          WEBHOOK_HEADERS,
        )
      ).status,
      200,
    );
    const secondUntil = (await store.getApp(apps[1].slug))?.featuredUntil;
    assert.ok(secondUntil);
    const captureAfter = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: second.orderId,
    });
    assert.equal(captureAfter.status, 200);
    assert.equal(((await captureAfter.json()) as { alreadyPaid?: boolean }).alreadyPaid, true);
    assert.equal((await store.getApp(apps[1].slug))?.featuredUntil, secondUntil);
  } finally {
    await server.close();
    await store.close();
  }
});

// ---------------------------------------------------------------------
// Audit + fast-track products
// ---------------------------------------------------------------------

test('paypal settles a €49 security-audit order', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const pricingRes = await fetch(`${server.baseUrl}/api/audit/pricing`);
    const pricing = (await pricingRes.json()) as { paymentModes: { paypalEnabled: boolean } };
    assert.equal(pricing.paymentModes.paypalEnabled, true);

    const orderRes = await postJson(server.baseUrl, '/api/audit/orders', {
      currency: 'paypal',
      target: '@somebot',
      contact: 'buyer@example.com',
    });
    assert.equal(orderRes.status, 201);
    const orderBody = (await orderRes.json()) as {
      order: { id: number; currency: string; amount: number; paymentId: number; memo: string; status: string };
      paypal: { orderId: string; approveUrl: string };
    };
    assert.equal(orderBody.order.currency, 'paypal');
    assert.equal(orderBody.order.amount, 4900);
    assert.equal(orderBody.order.status, 'pending');

    const sent = mock.createOrderBodies.at(-1) as {
      purchase_units: Array<{ amount: { value: string } }>;
    };
    assert.equal(sent.purchase_units[0].amount.value, '49.00');

    const captureRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: orderBody.paypal.orderId,
      paymentId: orderBody.order.paymentId,
    });
    assert.equal(captureRes.status, 200);
    const captureBody = (await captureRes.json()) as {
      payment: { status: string };
      order: { status: string } | null;
    };
    assert.equal(captureBody.payment.status, 'paid');
    assert.equal(captureBody.order?.status, 'paid');

    const statusRes = await fetch(
      `${server.baseUrl}/api/audit/orders/${orderBody.order.id}?memo=${encodeURIComponent(orderBody.order.memo)}`,
    );
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { order: { status: string } };
    assert.equal(statusBody.order.status, 'paid');
  } finally {
    await server.close();
    await store.close();
  }
});

test('paypal settles a fast-track review payment', async () => {
  const store = await createStore(':memory:');
  const mock = makeMockPayPal();
  const server = await startServer(paypalConfig(), store, mock.fetchFn);
  try {
    const app = (await store.listApps({}))[0];
    assert.ok(app);
    const submissionId = await store.createSubmission({
      name: 'Fast Bot',
      username: 'fast_bot_test',
      link: 'https://t.me/fast_bot_test/app',
      category: app.category,
      description: 'A test submission for fast-track PayPal tests.',
      contact: '@fast',
      origin: 'iran',
      supportsPersian: true,
      languages: 'fa',
      nameAr: '',
      descriptionAr: '',
      nameEn: '',
      screenshots: [],
      submitterTgId: null,
    });

    const createRes = await postJson(server.baseUrl, '/api/payments/paypal/create-order', {
      submissionId,
      packageId: 'fast-track',
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { orderId: string; payment: { amount: number } };
    assert.equal(created.payment.amount, 200);

    const captureRes = await postJson(server.baseUrl, '/api/payments/paypal/capture', {
      orderId: created.orderId,
    });
    assert.equal(captureRes.status, 200);
    const submission = await store.getSubmission(submissionId);
    assert.equal(submission?.priority, true);
  } finally {
    await server.close();
    await store.close();
  }
});
