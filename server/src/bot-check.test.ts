import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import {
  BotRateLimiter,
  checkReportUrl,
  detectBotLanguage,
  extractCheckTarget,
  formatVerdictReply,
  handleBotMessage,
  type TelegramBotMessage,
} from './bot-check.js';
import { loadConfig, type Config } from './config.js';
import { createStore, type MiniBazaarStore } from './store.js';
import type { ScamCheckResponse } from './types.js';

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), ...overrides };
}

async function startServer(
  config: Config,
  store: MiniBazaarStore,
  sent: Array<{ chatId: number; text: string }>,
) {
  const app = createApp(config, store, {
    telegramSendMessage: async (chatId, text) => {
      sent.push({ chatId, text });
    },
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function postWebhook(baseUrl: string, update: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
}

function message(overrides: Partial<TelegramBotMessage> = {}): TelegramBotMessage {
  return {
    message_id: 1,
    from: { id: 42, language_code: 'fa' },
    chat: { id: 42, type: 'private' },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Target extraction.
// ---------------------------------------------------------------------------

test('extractCheckTarget: forwarded message checks the original sender', () => {
  assert.deepEqual(
    extractCheckTarget(
      message({
        text: 'You won 5 TON! Claim now',
        forward_origin: { type: 'user', sender_user: { id: 7, username: 'fake_prize_claim' } },
      }),
    ),
    { kind: 'input', input: '@fake_prize_claim' },
  );
  assert.deepEqual(
    extractCheckTarget(
      message({
        forward_origin: { type: 'channel', chat: { id: -100, username: 'scam_channel' } },
      }),
    ),
    { kind: 'input', input: '@scam_channel' },
  );
  assert.deepEqual(
    extractCheckTarget(
      message({
        forward_origin: { type: 'chat', sender_chat: { id: -101, username: 'scam_group' } },
      }),
    ),
    { kind: 'input', input: '@scam_group' },
  );
  // Legacy forward fields (pre Bot API 7.0).
  assert.deepEqual(
    extractCheckTarget(message({ forward_from: { id: 8, username: 'legacy_bot' } })),
    { kind: 'input', input: '@legacy_bot' },
  );
});

test('extractCheckTarget: hidden forwards fall back to text tokens, else ask', () => {
  assert.deepEqual(
    extractCheckTarget(
      message({
        text: 'Send 1 TON to t.me/double_your_ton to double it',
        forward_origin: { type: 'hidden_user', sender_user_name: 'Support' },
      }),
    ),
    { kind: 'input', input: 't.me/double_your_ton' },
  );
  assert.deepEqual(
    extractCheckTarget(
      message({
        text: 'Your account will be blocked. Verify now!',
        forward_origin: { type: 'hidden_user', sender_user_name: 'Support' },
      }),
    ),
    { kind: 'hidden-origin' },
  );
  // Forwarded from a user without a username: same hidden handling.
  assert.deepEqual(
    extractCheckTarget(
      message({
        text: 'hello',
        forward_origin: { type: 'user', sender_user: { id: 9 } },
      }),
    ),
    { kind: 'hidden-origin' },
  );
});

test('extractCheckTarget: plain text usernames, links, wallets, commands', () => {
  assert.deepEqual(extractCheckTarget(message({ text: '@some_bot' })), {
    kind: 'input',
    input: '@some_bot',
  });
  assert.deepEqual(extractCheckTarget(message({ text: 'some_bot' })), {
    kind: 'input',
    input: 'some_bot',
  });
  assert.deepEqual(
    extractCheckTarget(message({ text: 'is t.me/suspicious_bot safe?' })),
    { kind: 'input', input: 't.me/suspicious_bot' },
  );
  assert.deepEqual(
    extractCheckTarget(
      message({ text: 'check https://free-ton.example.com/claim please' }),
    ),
    { kind: 'input', input: 'https://free-ton.example.com/claim' },
  );
  assert.deepEqual(
    extractCheckTarget(
      message({ text: '0xff29f7075bf4f6bf7fd070ae7c1aa02988e555c5' }),
    ),
    { kind: 'input', input: '0xff29f7075bf4f6bf7fd070ae7c1aa02988e555c5' },
  );
  assert.deepEqual(extractCheckTarget(message({ text: '/start' })), { kind: 'help' });
  assert.deepEqual(extractCheckTarget(message({ text: '/check @some_bot' })), {
    kind: 'input',
    input: '@some_bot',
  });
  // Ordinary sentences are not checks.
  assert.deepEqual(extractCheckTarget(message({ text: 'سلام، خوبی؟' })), { kind: 'none' });
  assert.deepEqual(extractCheckTarget(message({ text: 'thanks a lot friend' })), {
    kind: 'none',
  });
});

// ---------------------------------------------------------------------------
// Language detection.
// ---------------------------------------------------------------------------

test('detectBotLanguage: script of typed text wins, default fa', () => {
  assert.equal(
    detectBotLanguage(message({ text: 'این ربات کلاهبرداری است؟', from: { id: 1 } })),
    'fa',
  );
  assert.equal(
    detectBotLanguage(message({ text: 'هل هذا البوت آمن؟', from: { id: 1 } })),
    'ar',
  );
  assert.equal(
    detectBotLanguage(message({ text: 'is this bot safe to use?', from: { id: 1 } })),
    'en',
  );
  // Bare username carries no script signal: language_code decides.
  assert.equal(
    detectBotLanguage(message({ text: '@some_bot', from: { id: 1, language_code: 'ar-EG' } })),
    'ar',
  );
  assert.equal(detectBotLanguage(message({ text: '@some_bot', from: { id: 1 } })), 'fa');
  // Forwarded English scam text: the user's own language wins.
  assert.equal(
    detectBotLanguage(
      message({
        text: 'You won a prize, claim now!',
        from: { id: 1, language_code: 'fa' },
        forward_origin: { type: 'hidden_user', sender_user_name: 'X' },
      }),
    ),
    'fa',
  );
});

// ---------------------------------------------------------------------------
// Reply formatting.
// ---------------------------------------------------------------------------

function fakeResult(overrides: Partial<ScamCheckResponse> = {}): ScamCheckResponse {
  return {
    inputType: 'telegram',
    normalized: 'fake_prize_claim',
    slug: 'fake-prize-claim',
    score: 92,
    verdict: 'confirmed-scam',
    factors: [
      {
        id: 'confirmed_report',
        severity: 'danger',
        detail: '3 confirmed scam report(s) on file.',
        key: 'confirmed_report',
        points: 60,
        data: { count: 3 },
      },
      {
        id: 'risky_tokens',
        severity: 'warn',
        detail: 'Username contains risky tokens.',
        key: 'risky_tokens',
        points: 10,
        data: { tokens: 'prize, claim' },
      },
    ],
    catalogMatch: null,
    impersonation: null,
    checkedAt: '2026-12-11T00:00:00.000Z',
    relatedChecks: [],
    status: 'warning',
    messageFa: '',
    username: 'fake_prize_claim',
    level: 'confirmed-scam',
    reportCount: 3,
    ...overrides,
  };
}

test('formatVerdictReply: localized verdict, factors, and report link', () => {
  const fa = formatVerdictReply(fakeResult(), 'fa', 'https://minibazaar.app');
  assert.match(fa, /🔴 @fake_prize_claim/);
  assert.match(fa, /کلاهبرداری تأییدشده/);
  assert.match(fa, /92\/100/);
  assert.match(fa, /3 گزارش کلاهبرداری تأییدشده/);
  assert.match(fa, /https:\/\/minibazaar\.app\/check\/fake-prize-claim/);

  const en = formatVerdictReply(fakeResult(), 'en', 'https://minibazaar.app');
  assert.match(en, /Confirmed scam reports/);
  assert.match(en, /3 confirmed scam report\(s\) on file\./);
  assert.match(en, /https:\/\/minibazaar\.app\/en\/check\/fake-prize-claim/);

  const ar = formatVerdictReply(fakeResult(), 'ar', 'https://minibazaar.app');
  assert.match(ar, /احتيال مؤكد/);
  assert.match(ar, /https:\/\/minibazaar\.app\/ar\/check\/fake-prize-claim/);

  assert.equal(
    checkReportUrl('https://minibazaar.app', 'fa', 'x'),
    'https://minibazaar.app/check/x',
  );
});

// ---------------------------------------------------------------------------
// Handler behavior with injected deps.
// ---------------------------------------------------------------------------

test('handleBotMessage: replies to forwards, respects rate limit and groups', async () => {
  const sent: Array<{ chatId: number; text: string }> = [];
  let checks = 0;
  const deps = {
    runScamCheck: async () => {
      checks += 1;
      return fakeResult();
    },
    sendMessage: async (chatId: number, text: string) => {
      sent.push({ chatId, text });
    },
    siteUrl: 'https://minibazaar.app',
    botUsername: 'minibazaar_bot',
  };

  const replied = await handleBotMessage(
    {
      message: message({
        forward_origin: { type: 'user', sender_user: { id: 7, username: 'fake_prize_claim' } },
      }),
    },
    deps,
    new BotRateLimiter(),
  );
  assert.equal(replied, true);
  assert.equal(checks, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /@fake_prize_claim/);

  // Bot senders and payment updates are ignored.
  assert.equal(
    await handleBotMessage(
      { message: message({ text: '@x_bot', from: { id: 5, is_bot: true } }) },
      deps,
      new BotRateLimiter(),
    ),
    false,
  );
  assert.equal(
    await handleBotMessage(
      { message: message({ successful_payment: { invoice_payload: 'x' } }) },
      deps,
      new BotRateLimiter(),
    ),
    false,
  );

  // Groups: silent unless addressed.
  assert.equal(
    await handleBotMessage(
      { message: message({ text: '@some_bot', chat: { id: -5, type: 'supergroup' } }) },
      deps,
      new BotRateLimiter(),
    ),
    false,
  );
  assert.equal(
    await handleBotMessage(
      {
        message: message({
          text: '@minibazaar_bot @some_bot',
          chat: { id: -5, type: 'supergroup' },
        }),
      },
      deps,
      new BotRateLimiter(),
    ),
    true,
  );

  // Rate limit: 13th request inside a minute gets the limit notice.
  const limiter = new BotRateLimiter(() => 1_000_000);
  for (let i = 0; i < 12; i += 1) {
    await handleBotMessage({ message: message({ text: '@some_bot' }) }, deps, limiter);
  }
  const checksBefore = checks;
  await handleBotMessage({ message: message({ text: '@some_bot' }) }, deps, limiter);
  assert.equal(checks, checksBefore);
  assert.match(sent[sent.length - 1].text, /درخواست‌های زیادی/);
});

// ---------------------------------------------------------------------------
// Integration: simulated webhook payloads against a local server.
// The sender is injected, so no real Telegram account or message is
// involved; the scam-check itself is the real store.runScamCheck.
// ---------------------------------------------------------------------------

test('webhook: forwarded message gets a real scam-check verdict reply', async () => {
  const store = await createStore(':memory:');
  const sent: Array<{ chatId: number; text: string }> = [];
  const server = await startServer(testConfig(), store, sent);
  try {
    const res = await postWebhook(server.baseUrl, {
      update_id: 1001,
      message: {
        message_id: 10,
        from: { id: 4242, language_code: 'fa' },
        chat: { id: 4242, type: 'private' },
        date: 1765400000,
        forward_origin: {
          type: 'user',
          date: 1765390000,
          sender_user: { id: 777, is_bot: true, username: 'telegram', first_name: 'Telegram' },
        },
        text: 'Official announcement',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chatId, 4242);
    assert.match(sent[0].text, /@telegram/);
    assert.match(sent[0].text, /\/100/);
    assert.match(sent[0].text, /https:\/\/minibazaar\.app\/check\//);

    // Plain username message in Arabic gets an Arabic reply + /ar link.
    const res2 = await postWebhook(server.baseUrl, {
      update_id: 1002,
      message: {
        message_id: 11,
        from: { id: 4243, language_code: 'ar' },
        chat: { id: 4243, type: 'private' },
        date: 1765400001,
        text: 't.me/telegram',
      },
    });
    assert.equal(res2.status, 200);
    assert.equal(sent.length, 2);
    assert.match(sent[1].text, /درجة الخطر/);
    assert.match(sent[1].text, /https:\/\/minibazaar\.app\/ar\/check\//);

    // Hidden forward with no checkable token asks for a username.
    const res3 = await postWebhook(server.baseUrl, {
      update_id: 1003,
      message: {
        message_id: 12,
        from: { id: 4244, language_code: 'en' },
        chat: { id: 4244, type: 'private' },
        date: 1765400002,
        forward_origin: { type: 'hidden_user', date: 1765390000, sender_user_name: 'Support' },
        text: 'Your wallet will be frozen. Act now!',
      },
    });
    assert.equal(res3.status, 200);
    assert.equal(sent.length, 3);
    assert.match(sent[2].text, /hides/);

    // /start returns localized help.
    const res4 = await postWebhook(server.baseUrl, {
      update_id: 1004,
      message: {
        message_id: 13,
        from: { id: 4245, language_code: 'fa' },
        chat: { id: 4245, type: 'private' },
        date: 1765400003,
        text: '/start',
      },
    });
    assert.equal(res4.status, 200);
    assert.equal(sent.length, 4);
    assert.match(sent[3].text, /فوروارد کنید/);
  } finally {
    await server.close();
    await store.close();
  }
});

test('webhook: Stars settlement still works alongside bot replies', async () => {
  const store = await createStore(':memory:');
  const sent: Array<{ chatId: number; text: string }> = [];
  const server = await startServer(testConfig(), store, sent);
  try {
    const payment = await store.createPayment({
      appSlug: 'kalameh',
      submissionId: null,
      packageId: 'featured',
      method: 'stars',
      amount: 250,
      currency: 'XTR',
      memo: 'MB-STARS-kalameh-featured-test1234',
      demo: false,
    });
    const res = await postWebhook(server.baseUrl, {
      update_id: 2001,
      message: {
        message_id: 20,
        from: { id: 4242 },
        chat: { id: 4242, type: 'private' },
        date: 1765400100,
        successful_payment: {
          currency: 'XTR',
          total_amount: 250,
          invoice_payload: payment.memo,
          telegram_payment_charge_id: 'charge_test_1',
        },
      },
    });
    assert.equal(res.status, 200);
    assert.equal((await store.getPayment(payment.id))?.status, 'paid');
    // No bot reply for payment updates.
    assert.equal(sent.length, 0);
  } finally {
    await server.close();
    await store.close();
  }
});
