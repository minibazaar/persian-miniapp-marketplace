// Payment regression gate (14 Dec 2026, TeleTop point): MiniBazaar
// ships instantly with no store review queue, so a buggy release
// reaches every user at once. These tests pin the money paths —
// Stars invoice + webhook settlement, pre-checkout validation, TON
// verification, premium/fast-track state transitions, replay and
// amount/currency mismatch rejection, admin guard — with all
// external calls mocked. No real payments, no secrets.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import { packageById, FAST_TRACK_PACKAGE } from './packages.js';
import {
  buildStarsInvoicePayloadFor,
  makePaymentMemo,
  tonAmountNano,
  verifyTonPayment,
} from './payments.js';
import { createStore, type MiniBazaarStore } from './store.js';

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

async function starsPayment(store: MiniBazaarStore, slug = 'kalameh', packageId = 'hero') {
  const pkg = packageById(packageId)!;
  const memo = makePaymentMemo(slug, packageId, 'stars');
  const payment = await store.createPayment({
    appSlug: slug, packageId, method: 'stars',
    amount: pkg.starsAmount, currency: 'XTR', memo, demo: false,
  });
  return { pkg, memo, payment };
}

test('stars invoice payload: XTR, server amount, telegram length limits', () => {
  const pkg = packageById('hero')!;
  const payload = buildStarsInvoicePayloadFor('x'.repeat(200), pkg, 'm'.repeat(200));
  assert.equal(payload.currency, 'XTR');
  assert.equal(payload.provider_token, '');
  assert.equal(payload.prices[0].amount, 1000);
  assert.ok(payload.title.length <= 32);
  assert.ok(payload.description.length <= 255);
  assert.ok(payload.payload.length <= 128);
  assert.ok(payload.prices[0].label.length <= 64);
  assert.equal(FAST_TRACK_PACKAGE.starsAmount, 100);
  assert.equal(tonAmountNano(3.5), '3500000000');
});

test('webhook: wrong secret rejected, forged settlement never pays', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ webhookSecret: 'test-secret' }), store);
  try {
    const { memo, payment } = await starsPayment(store);
    const res = await postJson(server.baseUrl, '/api/telegram/webhook', {
      message: { successful_payment: { invoice_payload: memo, currency: 'XTR', total_amount: 1000, telegram_payment_charge_id: 'chg1' } },
    }, { 'x-telegram-bot-api-secret-token': 'wrong' });
    assert.equal(res.status, 403);
    assert.equal((await store.getPayment(payment.id))?.status, 'pending');
  } finally { await server.close(); await store.close(); }
});

test('webhook: amount/currency mismatch does not settle; exact settles once, replay idempotent', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ webhookSecret: 'test-secret' }), store);
  const headers = { 'x-telegram-bot-api-secret-token': 'test-secret' };
  try {
    const { memo, payment } = await starsPayment(store);
    for (const bad of [
      { invoice_payload: memo, currency: 'XTR', total_amount: 999, telegram_payment_charge_id: 'a' },
      { invoice_payload: memo, currency: 'USD', total_amount: 1000, telegram_payment_charge_id: 'b' },
      { invoice_payload: 'MB-unknown', currency: 'XTR', total_amount: 1000, telegram_payment_charge_id: 'c' },
    ]) {
      const res = await postJson(server.baseUrl, '/api/telegram/webhook', { message: { successful_payment: bad } }, headers);
      assert.equal(res.status, 200);
      assert.equal((await store.getPayment(payment.id))?.status, 'pending');
    }
    const good = { message: { successful_payment: { invoice_payload: memo, currency: 'XTR', total_amount: 1000, telegram_payment_charge_id: 'chg-good' } } };
    await postJson(server.baseUrl, '/api/telegram/webhook', good, headers);
    const paid = await store.getPayment(payment.id);
    assert.equal(paid?.status, 'paid');
    const heroUntil = (await store.getApp('kalameh'))?.heroUntil;
    assert.ok(heroUntil && Date.parse(heroUntil) > Date.now());
    // Replay: same update again must not extend the grant.
    await postJson(server.baseUrl, '/api/telegram/webhook', good, headers);
    assert.equal((await store.getApp('kalameh'))?.heroUntil, heroUntil);
    assert.equal((await store.getPayment(payment.id))?.paidAt, paid?.paidAt);
  } finally { await server.close(); await store.close(); }
});

test('pre-checkout: only exact pending stars payment is approved', async () => {
  const store = await createStore(':memory:');
  const answers: Array<{ ok: boolean }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('api.telegram.org')) {
      answers.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return realFetch(url, init);
  }) as typeof fetch;
  const server = await startServer(
    testConfig({ webhookSecret: 'test-secret', botToken: 'test-bot-token' }), store);
  const headers = { 'x-telegram-bot-api-secret-token': 'test-secret' };
  try {
    const { memo } = await starsPayment(store);
    for (const q of [
      { id: '1', invoice_payload: memo, currency: 'XTR', total_amount: 1000 },
      { id: '2', invoice_payload: memo, currency: 'XTR', total_amount: 1 },
      { id: '3', invoice_payload: memo, currency: 'EUR', total_amount: 1000 },
      { id: '4', invoice_payload: 'nope', currency: 'XTR', total_amount: 1000 },
    ]) {
      await postJson(server.baseUrl, '/api/telegram/webhook', { pre_checkout_query: q }, headers);
    }
    assert.deepEqual(answers.map((a) => a.ok), [true, false, false, false]);
  } finally {
    globalThis.fetch = realFetch;
    await server.close(); await store.close();
  }
});

test('ton verify: exact memo + covering amount only; underpay/wrong memo rejected', async () => {
  const store = await createStore(':memory:');
  const pkg = packageById('category-top')!;
  const memo = makePaymentMemo('kalameh', pkg.id, 'ton');
  const payment = await store.createPayment({
    appSlug: 'kalameh', packageId: pkg.id, method: 'ton',
    amount: pkg.tonAmount, currency: 'TON', memo, demo: false,
  });
  const config = testConfig({ tonWalletAddress: 'UQTestWalletAddress' });
  const realFetch = globalThis.fetch;
  const mockToncenter = (txs: unknown[]) => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ transactions: txs }), { status: 200 })) as typeof fetch;
  };
  try {
    mockToncenter([{ hash: 'h1', in_msg: { value: tonAmountNano(pkg.tonAmount), decoded_body: { comment: memo } } }]);
    assert.deepEqual(await verifyTonPayment(config, payment, pkg), { verified: true, txHash: 'h1' });

    mockToncenter([{ hash: 'h2', in_msg: { value: '1', decoded_body: { comment: memo } } }]);
    assert.equal((await verifyTonPayment(config, payment, pkg)).verified, false);

    mockToncenter([{ hash: 'h3', in_msg: { value: tonAmountNano(100), decoded_body: { comment: 'other' } } }]);
    assert.equal((await verifyTonPayment(config, payment, pkg)).verified, false);

    globalThis.fetch = (async () => new Response('err', { status: 503 })) as typeof fetch;
    await assert.rejects(() => verifyTonPayment(config, payment, pkg), /503/);
  } finally {
    globalThis.fetch = realFetch;
    await store.close();
  }
});

test('confirmPaidPayment: double-confirm applies once; failed payment cannot confirm', async () => {
  const store = await createStore(':memory:');
  try {
    const { payment } = await starsPayment(store, 'kalameh', 'featured');
    const first = await store.confirmPaidPayment(payment.id, 'ref-1');
    const until = first?.app?.featuredUntil;
    const second = await store.confirmPaidPayment(payment.id, 'ref-2');
    assert.equal(second?.payment.status, 'paid');
    assert.equal(second?.app?.featuredUntil, until);
    assert.equal(second?.payment.providerRef, 'ref-1');

    const { payment: doomed } = await starsPayment(store, 'kalameh', 'featured');
    await store.updatePayment(doomed.id, { status: 'failed' });
    assert.equal(await store.confirmPaidPayment(doomed.id), null);
    assert.equal((await store.getPayment(doomed.id))?.status, 'failed');
  } finally { await store.close(); }
});

test('fast-track: paid payment sets submission priority, never approves', async () => {
  const store = await createStore(':memory:');
  try {
    const submissionId = await store.createSubmission({
      name: 'Regression Test App', username: 'regression_test_bot',
      link: 'https://t.me/regression_test_bot/app', category: 'tools',
      description: 'Regression test submission.', contact: '@tester',
      origin: 'iran', supportsPersian: true, languages: 'fa',
      nameAr: '', descriptionAr: '', nameEn: '', screenshots: [],
      submitterTgId: null,
    } as never);
    const submission = (await store.getSubmission(submissionId))!;
    const memo = makePaymentMemo(`sub${submission.id}`, 'fast-track', 'stars');
    const payment = await store.createPayment({
      appSlug: null, submissionId: submission.id, packageId: 'fast-track',
      method: 'stars', amount: FAST_TRACK_PACKAGE.starsAmount,
      currency: 'XTR', memo, demo: false,
    });
    const confirmed = await store.confirmPaidPayment(payment.id, 'chg-ft');
    assert.equal(confirmed?.payment.status, 'paid');
    const after = await store.getSubmission(submission.id);
    assert.equal(after?.priority, true);
    assert.equal(after?.status, submission.status);
    assert.notEqual(after?.status, 'approved');
  } finally { await store.close(); }
});

test('admin actions require the admin token', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(testConfig({ adminToken: 'test-admin-token' }), store);
  try {
    for (const path of ['/api/admin/audit-orders', '/api/admin/submissions', '/api/admin/payments']) {
      const res = await fetch(`${server.baseUrl}${path}`);
      assert.ok([401, 403, 404].includes(res.status), `${path} -> ${res.status}`);
      if (res.status !== 404) {
        const wrong = await fetch(`${server.baseUrl}${path}`, { headers: { 'x-admin-token': 'wrong' } });
        assert.ok([401, 403].includes(wrong.status), `${path} wrong token -> ${wrong.status}`);
      }
    }
  } finally { await server.close(); await store.close(); }
});
