import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from './store.js';
import {
  findImpersonation,
  foldUsername,
  levenshtein,
  parseTelegramUsername,
  scoreScamRisk,
} from './scam-risk.js';

test('parseTelegramUsername accepts usernames, @handles and t.me links', () => {
  assert.deepEqual(parseTelegramUsername('grouptoolkitbot'), { ok: true, username: 'grouptoolkitbot' });
  assert.deepEqual(parseTelegramUsername('@GroupToolkitBot'), { ok: true, username: 'grouptoolkitbot' });
  assert.deepEqual(parseTelegramUsername('t.me/kalameh_game_bot'), { ok: true, username: 'kalameh_game_bot' });
  assert.deepEqual(parseTelegramUsername('https://t.me/kalameh_game_bot/kalameh'), {
    ok: true,
    username: 'kalameh_game_bot',
  });
  assert.deepEqual(parseTelegramUsername('https://telegram.me/wallet?start=x'), { ok: true, username: 'wallet' });
});

test('parseTelegramUsername rejects non-Telegram links and invite links', () => {
  assert.equal(parseTelegramUsername('https://example.com/wallet').error, 'not_telegram_link');
  assert.equal(parseTelegramUsername('https://t.me/+AbCdEfGh').error, 'invalid_username');
  assert.equal(parseTelegramUsername('https://t.me/joinchat/AAAA').error, 'invalid_username');
  assert.equal(parseTelegramUsername('').error, 'empty');
  assert.equal(parseTelegramUsername('ab').error, 'invalid_username');
  assert.equal(parseTelegramUsername('1badname').error, 'invalid_username');
});

test('levenshtein and foldUsername basics', () => {
  assert.equal(levenshtein('wallet', 'wallet'), 0);
  assert.equal(levenshtein('wallet', 'walet'), 1);
  assert.equal(levenshtein('grouptoolkitbot', 'grouptoolkitb0t'), 1);
  assert.equal(foldUsername('grouptoolkitb0t'), foldUsername('grouptoolkitbot'));
  assert.equal(foldUsername('ka1ameh_game_bot'), foldUsername('kalamehgamebot'));
  assert.equal(foldUsername('rnarket'), foldUsername('market'));
});

test('findImpersonation catches typosquats but not exact or unrelated names', () => {
  const catalog = ['grouptoolkitbot', 'kalameh_game_bot', 'minibazaar_bot'];
  assert.equal(findImpersonation('grouptoolkitbot', catalog), null);
  assert.equal(findImpersonation('totally_unrelated_name', catalog), null);

  const clone = findImpersonation('grouptoolkitb0t', catalog);
  assert.equal(clone?.target, 'grouptoolkitbot');
  assert.equal(clone?.foldedEqual, true);

  const brand = findImpersonation('tonkeeperr', catalog);
  assert.equal(brand?.target, 'tonkeeper');
  assert.equal(brand?.isBrand, true);

  const underscore = findImpersonation('kalamehgamebot', catalog);
  assert.equal(underscore?.target, 'kalameh_game_bot');
});

test('findImpersonation is case-insensitive (Telegram usernames are)', () => {
  // Regression: @BlumCryptoBot and @PremiumBot were flagged as
  // impersonating the brand-listed @blumcryptobot / @premiumbot —
  // themselves — because the exact-match check compared raw case.
  assert.equal(findImpersonation('BlumCryptoBot', ['BlumCryptoBot']), null);
  assert.equal(findImpersonation('PremiumBot', []), null);
  assert.equal(findImpersonation('GROUPTOOLKITBOT', ['grouptoolkitbot']), null);
  // Case must not inflate edit distance for genuine typosquats either.
  const clone = findImpersonation('TonKeeperR', []);
  assert.equal(clone?.target, 'tonkeeper');
  assert.equal(clone?.distance, 1);
});

const NOW = Date.parse('2026-12-09T00:00:00.000Z');

test('confirmed report scores 100 / confirmed-scam', () => {
  const result = scoreScamRisk({
    username: 'example_scam_bot',
    reports: [{ reason: 'fake giveaway', category: 'fake-giveaway', createdAt: '2026-12-01T09:00:00.000Z' }],
    app: null,
    catalogUsernames: [],
    now: NOW,
  });
  assert.equal(result.score, 100);
  assert.equal(result.level, 'confirmed-scam');
  assert.equal(result.factors[0].key, 'confirmed_report');
  assert.equal(result.factors[0].data?.count, 1);
});

test('green-checked established catalog app has no risk indicators', async () => {
  const result = scoreScamRisk({
    username: 'grouptoolkitbot',
    reports: [],
    app: {
      greenCheck: true,
      rating: 4.8,
      reviewCount: 12,
      reviewAverage: 4.8,
      monthlyUsers: 50_000,
      createdAt: '2026-05-01T00:00:00.000Z',
    },
    catalogUsernames: ['grouptoolkitbot'],
    now: NOW,
  });
  // Three-state semantics: no "safe" verdict exists; a clean record
  // is 'no-known-reports' with an indicator-only score of 0.
  assert.equal(result.level, 'no-known-reports');
  assert.equal(result.score, 0);
  assert.ok(result.factors.some((f) => f.key === 'green_check' && f.points === 0));
  assert.equal(result.impersonation, null);
});

test('green check never zeroes out real risk indicators', async () => {
  const result = scoreScamRisk({
    username: 'grouptoolkitbot',
    reports: [],
    app: {
      greenCheck: true,
      rating: 2.1,
      reviewCount: 5,
      reviewAverage: 2.1,
      monthlyUsers: 50_000,
      createdAt: '2026-12-05T00:00:00.000Z',
    },
    catalogUsernames: ['grouptoolkitbot'],
    now: NOW,
  });
  // low_rating (+10) survives the green check.
  assert.equal(result.score, 10);
  assert.equal(result.level, 'risk-indicators');
});

test('new catalog app without green check: context factors, no baseline points', async () => {
  const result = scoreScamRisk({
    username: 'newappbot',
    reports: [],
    app: {
      greenCheck: false,
      rating: 0,
      reviewCount: 0,
      reviewAverage: null,
      monthlyUsers: 10,
      createdAt: '2026-12-05T00:00:00.000Z',
    },
    catalogUsernames: ['newappbot'],
    now: NOW,
  });
  // No reviews and a recent listing are context, not risk evidence:
  // score stays 0 and the verdict is 'no-known-reports'.
  assert.equal(result.score, 0);
  assert.equal(result.level, 'no-known-reports');
  assert.ok(result.factors.some((f) => f.key === 'new_listing' && f.points === 0));
  assert.ok(result.factors.some((f) => f.key === 'no_green_check' && f.points === 0));
  assert.ok(result.factors.some((f) => f.key === 'in_catalog' && f.points === 0));
});

test('unknown name has no baseline penalty; typosquat flags indicators', async () => {
  const unknown = scoreScamRisk({
    username: 'some_random_bot',
    reports: [],
    app: null,
    catalogUsernames: ['grouptoolkitbot'],
    now: NOW,
  });
  // Not being listed is not evidence of risk: score 0, and the
  // verdict is 'no-known-reports', never 'safe'.
  assert.equal(unknown.score, 0);
  assert.equal(unknown.level, 'no-known-reports');
  assert.ok(unknown.factors.some((f) => f.key === 'not_in_catalog' && f.points === 0));

  const squat = scoreScamRisk({
    username: 'grouptoolkitb0t',
    reports: [],
    app: null,
    catalogUsernames: ['grouptoolkitbot'],
    now: NOW,
  });
  assert.equal(squat.level, 'risk-indicators');
  assert.ok(squat.score >= 35, `score ${squat.score}`);
  assert.equal(squat.impersonation?.target, 'grouptoolkitbot');
});

test('risky tokens add capped points', async () => {
  const result = scoreScamRisk({
    username: 'free_gift_claim_bot',
    reports: [],
    app: null,
    catalogUsernames: [],
    now: NOW,
  });
  const tokenFactor = result.factors.find((f) => f.key === 'risky_tokens');
  assert.ok(tokenFactor);
  assert.ok(tokenFactor.points <= 20);
  // Indicator points only — no unknown-listing baseline underneath.
  assert.equal(result.score, tokenFactor.points + 3); // +3 for 3 underscores
  assert.equal(result.level, 'risk-indicators');
});

test('store.checkScam returns structured risk for seeded data', async () => {
  const store = await createStore(':memory:');
  try {
    const scam = await store.checkScam('example_scam_bot');
    assert.equal(scam.status, 'warning');
    assert.equal(scam.score, 100);
    assert.equal(scam.level, 'confirmed-scam');
    assert.equal(scam.reportCount, 1);

    // Green check requires the bot-existence step; confirm it first.
    await store.setBotVerified('grouptoolkitbot', true);
    const verified = await store.checkScam('grouptoolkitbot');
    assert.equal(verified.status, 'verified');
    assert.equal(verified.level, 'no-known-reports');
    assert.ok(verified.factors.length > 0);

    const squat = await store.checkScam('grouptoolkitb0t');
    assert.equal(squat.level, 'risk-indicators');
    assert.equal(squat.impersonation?.target, 'grouptoolkitbot');

    const unknown = await store.checkScam('never_seen_bot');
    assert.equal(unknown.status, 'unknown');
    assert.equal(unknown.level, 'no-known-reports');
    assert.equal(unknown.score, 0);
  } finally {
    await store.close();
  }
});

test('scam report lifecycle: submit → approve → blocklist + warnings wall', async () => {
  const store = await createStore(':memory:');
  try {
    const submission = await store.createScamReportSubmission({
      username: 'evil_drainer_bot',
      category: 'drainer',
      description: 'Asks users to connect wallet and drains funds.',
      evidenceUrl: '',
      reporterContact: '',
    });
    assert.equal(submission.status, 'pending');
    // Pending reports never affect checks or the wall.
    assert.equal((await store.checkScam('evil_drainer_bot')).reportCount, 0);
    assert.equal((await store.listScamWarnings()).length, 0);

    const approved = await store.approveScamReportSubmission(submission.id);
    assert.equal(approved?.status, 'approved');
    const check = await store.checkScam('evil_drainer_bot');
    assert.equal(check.score, 100);
    assert.equal(check.level, 'confirmed-scam');

    const warnings = await store.listScamWarnings();
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].username, 'evil_drainer_bot');
    assert.equal(warnings[0].category, 'drainer');
    // Seeded demos stay off the wall.
    assert.ok(!warnings.some((w) => w.username === 'example_scam_bot'));

    const second = await store.createScamReportSubmission({
      username: 'maybe_bad_bot',
      category: 'other',
      description: 'Suspicious behavior reported by a user.',
      evidenceUrl: '',
      reporterContact: '',
    });
    assert.equal((await store.rejectScamReportSubmission(second.id))?.status, 'rejected');
    assert.equal((await store.checkScam('maybe_bad_bot')).reportCount, 0);
    // Double-review is refused.
    assert.equal(await store.approveScamReportSubmission(second.id), null);
  } finally {
    await store.close();
  }
});
