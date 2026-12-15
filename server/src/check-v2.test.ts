import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { createApp } from './app.js';
import {
  assertPublicHost,
  crc16Xmodem,
  findLookalike,
  foldConfusable,
  foldedSimilarity,
  isPrivateIp,
  parseCheckInput,
  resolveRedirects,
  slugForCheck,
  validateEvmAddress,
  validateSolanaAddress,
  validateTonAddress,
  verdictForScore,
  type UrlResolution,
} from './check-v2.js';
import { loadConfig, type Config } from './config.js';
import { computeDataSafety, developerSlugFor } from './data-safety.js';
import { createStore, type MiniBazaarStore } from './store.js';

function makeTonFriendlyAddress(): string {
  const bytes = Buffer.alloc(36);
  bytes[0] = 0x51; // non-bounceable mainnet tag
  bytes[1] = 0; // workchain 0
  for (let i = 2; i < 34; i++) bytes[i] = i;
  const crc = crc16Xmodem(bytes.subarray(0, 34));
  bytes[34] = crc >> 8;
  bytes[35] = crc & 0xff;
  return bytes.toString('base64url');
}

const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const SOLANA_ADDRESS = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

test('parseCheckInput classifies telegram inputs', () => {
  for (const [input, username] of [
    ['grouptoolkitbot', 'grouptoolkitbot'],
    ['@GroupToolkitBot', 'grouptoolkitbot'],
    ['t.me/kalameh_game_bot', 'kalameh_game_bot'],
    ['https://t.me/kalameh_game_bot/kalameh', 'kalameh_game_bot'],
    ['https://telegram.me/wallet?start=x', 'wallet'],
    ['telegram.dog/wallet', 'wallet'],
  ] as const) {
    const parsed = parseCheckInput(input);
    assert.equal(parsed.inputType, 'telegram', input);
    assert.equal(parsed.normalized, username, input);
  }
  // Cyrillic 'а' homoglyph clone of "wallet".
  const homoglyph = parseCheckInput('wаllet');
  assert.equal(homoglyph.inputType, 'telegram');
  assert.equal(homoglyph.normalized, 'wallet');
  assert.equal(homoglyph.homoglyph, true);
});

test('parseCheckInput classifies urls, wallets and unknowns', () => {
  const url = parseCheckInput('https://example.com/claim?x=1');
  assert.equal(url.inputType, 'url');
  assert.equal(url.normalized, 'example.com/claim');

  assert.equal(parseCheckInput('evil-drop.example.net/free').inputType, 'url');

  const invite = parseCheckInput('https://t.me/+AbCdEfGhIjKl');
  assert.equal(invite.inputType, 'url');
  assert.equal(invite.inviteLink, true);

  const evm = parseCheckInput(EVM_ADDRESS);
  assert.equal(evm.inputType, 'wallet-evm');
  assert.equal(evm.normalized, EVM_ADDRESS.toLowerCase());
  assert.equal(evm.wallet?.valid, true);

  const badEvm = parseCheckInput('0x1234');
  assert.equal(badEvm.inputType, 'wallet-evm');
  assert.equal(badEvm.wallet?.valid, false);

  const ton = parseCheckInput(makeTonFriendlyAddress());
  assert.equal(ton.inputType, 'wallet-ton');
  assert.equal(ton.wallet?.valid, true);

  const tonRaw = parseCheckInput(`0:${'ab'.repeat(32)}`);
  assert.equal(tonRaw.inputType, 'wallet-ton');
  assert.equal(tonRaw.wallet?.valid, true);

  const solana = parseCheckInput(SOLANA_ADDRESS);
  assert.equal(solana.inputType, 'wallet-solana');
  assert.equal(solana.wallet?.valid, true);

  assert.equal(parseCheckInput('!!!').inputType, 'unknown');
  assert.equal(parseCheckInput('').inputType, 'unknown');

  const seed = parseCheckInput(
    'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima',
  );
  assert.equal(seed.inputType, 'unknown');
  assert.equal(seed.seedPhraseLike, true);
  assert.equal(seed.normalized, 'redacted-secret');
});

test('slugForCheck follows the slug contract', () => {
  assert.equal(slugForCheck(parseCheckInput('some_bot')), 'some_bot');
  assert.equal(slugForCheck(parseCheckInput('kalameh_game_bot'), 'kalameh'), 'kalameh');
  assert.equal(slugForCheck(parseCheckInput(EVM_ADDRESS)), EVM_ADDRESS.toLowerCase());
  assert.match(slugForCheck(parseCheckInput(SOLANA_ADDRESS)), /^sol-[0-9a-f]{16}$/);
  assert.match(slugForCheck(parseCheckInput(makeTonFriendlyAddress())), /^ton-[0-9a-f]{16}$/);
  assert.match(slugForCheck(parseCheckInput('https://example.com/a/b')), /^example-com-a-b-[0-9a-f]{8}$/);
});

test('confusable folding and lookalike thresholds', () => {
  assert.equal(foldConfusable('t0nkeeper'), foldConfusable('tonkeeper'));
  assert.equal(foldConfusable('wаllet'), foldConfusable('wallet')); // Cyrillic а
  assert.equal(foldConfusable('wal​let'), foldConfusable('wallet')); // zero-width
  assert.equal(foldedSimilarity('grouptoolkitb0t', 'grouptoolkitbot'), 1);
  assert.ok(foldedSimilarity('tonkeeperr', 'tonkeeper') >= 0.8);

  const catalog = ['grouptoolkitbot', 'kalameh_game_bot'];
  assert.equal(findLookalike('grouptoolkitbot', catalog), null);
  assert.equal(findLookalike('totally_unrelated_name', catalog), null);

  const clone = findLookalike('grouptoolkitb0t', catalog);
  assert.equal(clone?.similarTo, 'grouptoolkitbot');
  assert.equal(clone?.kind, 'catalog');
  assert.equal(clone?.similarity, 1);

  const brand = findLookalike('binanse', catalog);
  assert.equal(brand?.similarTo, 'binance');
  assert.equal(brand?.kind, 'brand');
  assert.ok((brand?.similarity ?? 0) >= 0.8);

  const foldedOnly = findLookalike('t0nkeeper', catalog);
  assert.equal(foldedOnly?.similarTo, 'tonkeeper');
  assert.equal(foldedOnly?.distance, 0);
});

test('wallet format validation', () => {
  assert.equal(validateEvmAddress(EVM_ADDRESS).valid, true);
  assert.equal(validateEvmAddress('0x123').valid, false);
  assert.equal(validateEvmAddress('0x0000000000000000000000000000000000000000').zeroAddress, true);
  assert.equal(validateEvmAddress('0x000000000000000000000000000000000000dEaD').burnAddress, true);

  const ton = makeTonFriendlyAddress();
  assert.equal(validateTonAddress(ton).valid, true);
  const corrupted = `${ton.slice(0, 47)}${ton.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(validateTonAddress(corrupted).valid, false);
  assert.equal(validateTonAddress(`0:${'00'.repeat(32)}`).zeroAddress, true);

  assert.equal(validateSolanaAddress(SOLANA_ADDRESS).valid, true);
  assert.equal(validateSolanaAddress('11111111111111111111111111111111').zeroAddress, true);
  assert.equal(validateSolanaAddress('0OIl-not-base58').valid, false);
});

test('isPrivateIp covers v4, v6 and mapped ranges', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.3.4',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'not-an-ip',
  ]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});

test('assertPublicHost rejects private answers and bad hosts', async () => {
  const publicLookup = async () => ['93.184.216.34'];
  const privateLookup = async () => ['93.184.216.34', '10.0.0.1'];
  const failingLookup = async (): Promise<string[]> => {
    throw new Error('NXDOMAIN');
  };
  assert.deepEqual(await assertPublicHost('example.com', publicLookup), { allowed: true });
  assert.equal((await assertPublicHost('example.com', privateLookup)).reason, 'private_ip');
  assert.equal((await assertPublicHost('example.com', failingLookup)).reason, 'dns_failed');
  assert.equal((await assertPublicHost('localhost', publicLookup)).allowed, false);
  assert.equal((await assertPublicHost('metadata.internal', publicLookup)).allowed, false);
  assert.equal((await assertPublicHost('169.254.169.254', publicLookup)).reason, 'private_ip');
  assert.deepEqual(await assertPublicHost('8.8.8.8', publicLookup), { allowed: true });
});

test('resolveRedirects follows chains and blocks private hops', async () => {
  const publicLookup = async () => ['93.184.216.34'];
  const redirectFetch = async (url: string): Promise<Response> => {
    if (url === 'https://bit.ly/abc') {
      return new Response(null, { status: 302, headers: { location: 'https://t.me/wallet' } });
    }
    return new Response(null, { status: 200 });
  };
  const resolved = await resolveRedirects('https://bit.ly/abc', {
    fetchFn: redirectFetch,
    lookupFn: publicLookup,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.finalUrl, 'https://t.me/wallet');
  assert.equal(resolved.chain.length, 2);

  const privateFetch = async (): Promise<Response> =>
    new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } });
  const blocked = await resolveRedirects('https://example.com/x', {
    fetchFn: privateFetch,
    lookupFn: publicLookup,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockedPrivate, true);

  const loopFetch = async (): Promise<Response> =>
    new Response(null, { status: 302, headers: { location: 'https://example.com/loop' } });
  const looped = await resolveRedirects('https://example.com/loop', {
    fetchFn: loopFetch,
    lookupFn: publicLookup,
  });
  assert.equal(looped.error, 'too_many_redirects');
});

test('verdictForScore mapping (three states, never "safe")', async () => {
  // Confirmed evidence is the only route to 'confirmed-scam'.
  assert.equal(verdictForScore(100, { confirmed: true, hardDanger: false, inputType: 'telegram' }), 'confirmed-scam');
  assert.equal(verdictForScore(0, { confirmed: true, hardDanger: false, inputType: 'wallet-evm' }), 'confirmed-scam');
  // Any indicator points (or a hard-danger factor) → risk-indicators,
  // however high the score: heuristics alone never "confirm" a scam.
  assert.equal(verdictForScore(90, { confirmed: false, hardDanger: false, inputType: 'telegram' }), 'risk-indicators');
  assert.equal(verdictForScore(1, { confirmed: false, hardDanger: false, inputType: 'telegram' }), 'risk-indicators');
  assert.equal(verdictForScore(0, { confirmed: false, hardDanger: true, inputType: 'url' }), 'risk-indicators');
  // Zero indicators → 'no-known-reports' (explicitly not "safe"),
  // for every input type.
  assert.equal(verdictForScore(0, { confirmed: false, hardDanger: false, inputType: 'telegram' }), 'no-known-reports');
  assert.equal(verdictForScore(0, { confirmed: false, hardDanger: false, inputType: 'wallet-evm' }), 'no-known-reports');
  assert.equal(verdictForScore(0, { confirmed: false, hardDanger: false, inputType: 'unknown' }), 'no-known-reports');
});

test('runScamCheck: catalog app returns v2 + legacy shape with app slug', async () => {
  const store = await createStore(':memory:');
  try {
    await store.setBotVerified('kalameh_game_bot', true);
    const result = await store.runScamCheck('https://t.me/kalameh_game_bot');
    assert.equal(result.inputType, 'telegram');
    assert.equal(result.normalized, 'kalameh_game_bot');
    assert.equal(result.slug, 'kalameh');
    assert.equal(result.catalogMatch?.slug, 'kalameh');
    assert.equal(result.catalogMatch?.greenCheck, true);
    assert.equal(result.verdict, 'no-known-reports');
    assert.equal(result.impersonation, null);
    assert.ok(result.checkedAt.endsWith('Z'));
    // Legacy fields preserved additively.
    assert.equal(result.status, 'verified');
    assert.equal(result.username, 'kalameh_game_bot');
    assert.equal(result.app?.slug, 'kalameh');
    assert.ok(result.messageFa.length > 0);
    // Dual-shaped factors.
    const green = result.factors.find((f) => f.id === 'catalog_green_check');
    assert.ok(green);
    assert.equal(green.key, 'catalog_green_check');
    assert.equal(green.severity, 'info');
    assert.ok(green.detail.length > 0);

    const bySlug = await store.getScamCheckBySlug('kalameh');
    assert.equal(bySlug?.normalized, 'kalameh_game_bot');
    const byUsername = await store.getScamCheckBySlug('kalameh_game_bot');
    assert.equal(byUsername?.slug, 'kalameh');
    assert.equal(await store.getScamCheckBySlug('never_checked_bot'), null);
  } finally {
    await store.close();
  }
});

test('runScamCheck: typosquat, brand combos, digit stuffing, exact brand', async () => {
  const store = await createStore(':memory:');
  try {
    const squat = await store.runScamCheck('grouptoolkitb0t');
    assert.equal(squat.verdict, 'risk-indicators');
    assert.equal(squat.impersonation?.similarTo, 'grouptoolkitbot');
    assert.equal(squat.impersonation?.kind, 'catalog');
    assert.equal(squat.impersonation?.similarity, 1);
    assert.equal(squat.impersonation?.target, 'grouptoolkitbot'); // legacy alias
    assert.ok(squat.factors.some((f) => f.id === 'impersonates_app' && f.severity === 'danger'));

    const combo = await store.runScamCheck('binance_support_official');
    assert.equal(combo.verdict, 'risk-indicators');
    const comboFactor = combo.factors.find((f) => f.id === 'brand_suffix_combo');
    assert.equal(comboFactor?.severity, 'danger');
    assert.equal(comboFactor?.data?.brand, 'binance');

    const giftBot = await store.runScamCheck('wallet_gift_claim_bot');
    assert.ok(giftBot.factors.some((f) => f.id === 'brand_suffix_combo'));
    assert.ok(giftBot.factors.some((f) => f.id === 'bot_suffix_brand_misuse'));

    const digits = await store.runScamCheck('somebot1234');
    assert.ok(digits.factors.some((f) => f.id === 'digit_stuffing'));

    const underscores = await store.runScamCheck('some__bot_name');
    assert.ok(underscores.factors.some((f) => f.id === 'underscore_stuffing'));

    const brand = await store.runScamCheck('binance');
    assert.equal(brand.verdict, 'no-known-reports');
    assert.equal(brand.score, 0);
    assert.ok(brand.factors.some((f) => f.id === 'exact_brand_match'));
    assert.equal(brand.impersonation, null);

    const homoglyph = await store.runScamCheck('wаllet');
    assert.ok(homoglyph.factors.some((f) => f.id === 'homoglyph_username' && f.severity === 'danger'));
    // A clone never inherits the genuine account's catalog trust.
    assert.equal(homoglyph.catalogMatch, null);
    assert.equal(homoglyph.verdict, 'risk-indicators');
    assert.equal(homoglyph.impersonation?.similarTo, 'wallet');
    assert.equal(homoglyph.status, 'warning');
    assert.equal(homoglyph.app, undefined);
  } finally {
    await store.close();
  }
});

test('runScamCheck: confirmed report dominates and cache never serves stale', async () => {
  const store = await createStore(':memory:');
  try {
    const demo = await store.runScamCheck('example_scam_bot');
    assert.equal(demo.score, 100);
    assert.equal(demo.verdict, 'confirmed-scam');
    assert.ok(demo.factors.some((f) => f.id === 'confirmed_report'));

    const t0 = Date.parse('2026-12-10T00:00:00.000Z');
    const before = await store.runScamCheck('cachetest_bot', { now: t0 });
    assert.equal(before.verdict, 'no-known-reports');
    const submission = await store.createScamReportSubmission({
      username: 'cachetest_bot',
      category: 'drainer',
      description: 'Drains wallets after connect.',
      evidenceUrl: '',
      reporterContact: '',
    });
    await store.approveScamReportSubmission(submission.id);
    const after = await store.runScamCheck('cachetest_bot', { now: t0 + 60_000 });
    assert.equal(after.verdict, 'confirmed-scam');
    assert.equal(after.score, 100);
  } finally {
    await store.close();
  }
});

test('runScamCheck: 1h cache serves identical inputs and still logs hits', async () => {
  const store = await createStore(':memory:');
  try {
    const t0 = Date.parse('2026-12-10T00:00:00.000Z');
    const first = await store.runScamCheck('kalameh_game_bot', { now: t0 });
    assert.equal(first.catalogMatch?.greenCheck, false); // bot not verified yet
    await store.setBotVerified('kalameh_game_bot', true);
    const cached = await store.runScamCheck('@kalameh_game_bot', { now: t0 + 10 * 60_000 });
    assert.equal(cached.catalogMatch?.greenCheck, false); // served from cache
    assert.equal(cached.checkedAt, new Date(t0 + 10 * 60_000).toISOString());
    const fresh = await store.runScamCheck('kalameh_game_bot', { now: t0 + 2 * 60 * 60_000 });
    assert.equal(fresh.catalogMatch?.greenCheck, true); // cache expired
    assert.equal((await store.scamStats()).checksRun, 3); // hits are logged too
  } finally {
    await store.close();
  }
});

test('runScamCheck: URL handling with injected resolver', async () => {
  const store = await createStore(':memory:');
  try {
    const toTelegram = async (url: string): Promise<UrlResolution> => ({
      ok: true,
      finalUrl: 'https://t.me/wallet_gift_bot',
      chain: [url, 'https://t.me/wallet_gift_bot'],
      status: 200,
    });
    const redirected = await store.runScamCheck('https://bit.ly/abc123', { resolveUrl: toTelegram });
    assert.equal(redirected.inputType, 'telegram');
    assert.equal(redirected.normalized, 'wallet_gift_bot');
    assert.ok(redirected.factors.some((f) => f.id === 'url_shortener'));
    assert.ok(redirected.factors.some((f) => f.id === 'url_redirects_to_telegram'));
    assert.equal(redirected.verdict, 'risk-indicators');

    const blocked = async (url: string): Promise<UrlResolution> => ({
      ok: false,
      finalUrl: url,
      chain: [url],
      status: null,
      blockedPrivate: true,
      error: 'blocked_private',
    });
    const privateResult = await store.runScamCheck('https://internal.example.com/x', {
      resolveUrl: blocked,
    });
    assert.equal(privateResult.inputType, 'url');
    assert.equal(privateResult.verdict, 'risk-indicators');
    assert.ok(privateResult.factors.some((f) => f.id === 'url_private_ip_blocked'));

    const identity = async (url: string): Promise<UrlResolution> => ({
      ok: true,
      finalUrl: url,
      chain: [url],
      status: 200,
    });
    const official = await store.runScamCheck('https://telegram.org/', { resolveUrl: identity });
    assert.equal(official.verdict, 'no-known-reports');
    assert.equal(official.score, 0);
    assert.ok(official.factors.some((f) => f.id === 'url_known_official'));

    const impersonating = await store.runScamCheck('https://telegram-verify.example.com/login', {
      resolveUrl: identity,
    });
    assert.equal(impersonating.verdict, 'risk-indicators');
    assert.ok(impersonating.factors.some((f) => f.id === 'url_impersonates_brand'));

    const homoglyph = await store.runScamCheck('https://tеlegram.org/', { resolveUrl: identity });
    assert.ok(homoglyph.factors.some((f) => f.id === 'url_punycode_host'));
    assert.ok(homoglyph.factors.some((f) => f.id === 'url_homoglyph_host'));

    const invite = await store.runScamCheck('https://t.me/+AbCdEfGhIjKl', { resolveUrl: identity });
    assert.equal(invite.inputType, 'url');
    assert.ok(invite.factors.some((f) => f.id === 'url_telegram_invite_link'));
  } finally {
    await store.close();
  }
});

test('runScamCheck: wallet verdicts and blocklist', async () => {
  const store = await createStore(':memory:');
  try {
    const evm = await store.runScamCheck(EVM_ADDRESS);
    assert.equal(evm.inputType, 'wallet-evm');
    assert.equal(evm.verdict, 'no-known-reports');
    assert.equal(evm.score, 0);
    assert.ok(evm.factors.some((f) => f.id === 'wallet_format_valid'));
    assert.equal(evm.slug, EVM_ADDRESS.toLowerCase());

    const invalid = await store.runScamCheck('0x1234');
    assert.equal(invalid.verdict, 'risk-indicators');
    assert.ok(invalid.factors.some((f) => f.id === 'wallet_format_invalid'));

    const zero = await store.runScamCheck('0x0000000000000000000000000000000000000000');
    assert.ok(zero.factors.some((f) => f.id === 'wallet_zero_address'));

    const ton = await store.runScamCheck(makeTonFriendlyAddress());
    assert.equal(ton.inputType, 'wallet-ton');
    assert.equal(ton.verdict, 'no-known-reports');

    const solana = await store.runScamCheck(SOLANA_ADDRESS);
    assert.equal(solana.inputType, 'wallet-solana');
    assert.equal(solana.verdict, 'no-known-reports');

    const blockedAddress = '0x1111111111111111111111111111111111111111';
    const submission = await store.createScamReportSubmission({
      username: blockedAddress,
      category: 'drainer',
      description: 'Drainer wallet reported by victims.',
      evidenceUrl: '',
      reporterContact: '',
    });
    await store.approveScamReportSubmission(submission.id);
    const blocked = await store.runScamCheck(blockedAddress);
    assert.equal(blocked.verdict, 'confirmed-scam');
    assert.equal(blocked.score, 100);
    assert.ok(blocked.factors.some((f) => f.id === 'wallet_blocklisted'));
  } finally {
    await store.close();
  }
});

test('runScamCheck: unknown and seed-phrase inputs', async () => {
  const store = await createStore(':memory:');
  try {
    const unknown = await store.runScamCheck('!!!');
    assert.equal(unknown.inputType, 'unknown');
    assert.equal(unknown.verdict, 'no-known-reports');
    assert.ok(unknown.factors.some((f) => f.id === 'unrecognized_input'));

    const seed = await store.runScamCheck(
      'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima',
    );
    assert.equal(seed.verdict, 'risk-indicators');
    assert.equal(seed.normalized, 'redacted-secret');
    assert.ok(seed.factors.some((f) => f.id === 'possible_seed_phrase'));
    // The raw phrase never lands in the check log.
    const stats = await store.scamStats();
    assert.ok(!stats.recentlyFlagged.some((entry) => entry.label.includes('alpha')));
  } finally {
    await store.close();
  }
});

test('scamStats aggregates checks, flags, reports and screening counters', async () => {
  const store = await createStore(':memory:');
  try {
    await store.runScamCheck('grouptoolkitb0t');
    await store.runScamCheck('kalameh_game_bot');
    await store.runScamCheck('example_scam_bot'); // demo: excluded from wall/flags
    await store.bumpIntakeCounter('intake_scam_rejected');
    await store.bumpIntakeCounter('intake_scam_rejected');
    const submission = await store.createScamReportSubmission({
      username: 'evil_drainer_bot',
      category: 'drainer',
      description: 'Drains wallets after connect.',
      evidenceUrl: '',
      reporterContact: '',
    });
    await store.approveScamReportSubmission(submission.id);

    const stats = await store.scamStats();
    assert.equal(stats.checksRun, 3);
    assert.equal(stats.scamsFlagged, 1); // only the typosquat; demo excluded
    assert.equal(stats.recentlyFlagged.length, 1);
    assert.equal(stats.recentlyFlagged[0].slug, 'grouptoolkitb0t');
    assert.equal(stats.recentlyFlagged[0].verdict, 'risk-indicators');
    assert.equal(stats.reportsReceived, 1);
    assert.equal(stats.reportsConfirmed, 1); // demo seeds excluded
    assert.equal(stats.appsListed, 23);
    assert.equal(stats.appsScreened, 2); // 0 stored submissions + 2 intake rejects
    assert.equal(stats.scamsRejected, 3); // 1 blocklisted + 2 intake rejects
    assert.ok(stats.intakeCountersSince.length > 0);
    assert.equal(typeof stats.greenCheckCount, 'number');
    assert.equal(typeof stats.identityVerifiedCount, 'number');
  } finally {
    await store.close();
  }
});

test('relatedChecks: same-session co-checks and category fallback', async () => {
  const store = await createStore(':memory:');
  try {
    await store.runScamCheck('kalameh_game_bot', { sessionToken: 'session-token-123' });
    const second = await store.runScamCheck('grouptoolkitbot', { sessionToken: 'session-token-123' });
    assert.ok(second.relatedChecks.some((entry) => entry.slug === 'kalameh'));

    // Category fallback: kalameh and puzzle-baza share the games category.
    const categoryResult = await store.runScamCheck('puzzlebazabot');
    assert.ok(categoryResult.relatedChecks.some((entry) => entry.slug === 'kalameh'));

    const lonely = await store.runScamCheck('never_seen_bot');
    assert.deepEqual(lonely.relatedChecks, []);
  } finally {
    await store.close();
  }
});

test('helpful votes are per-user toggles and sort reviews by helpfulness', async () => {
  const store = await createStore(':memory:');
  try {
    const review = await store.createReview({
      appSlug: 'kalameh',
      tgUserId: null,
      authorName: 'Tester',
      rating: 5,
      text: 'Great word game, works in Persian.',
      status: 'approved',
    });
    assert.equal(review.helpful, 0);
    // One vote per user; a second click toggles it off.
    assert.deepEqual(await store.toggleReviewHelpful(review.id, 101), { helpful: 1, voted: true });
    assert.deepEqual(await store.toggleReviewHelpful(review.id, 102), { helpful: 2, voted: true });
    assert.deepEqual(await store.toggleReviewHelpful(review.id, 101), { helpful: 1, voted: false });
    assert.deepEqual(await store.toggleReviewHelpful(review.id, 101), { helpful: 2, voted: true });
    assert.equal(await store.toggleReviewHelpful(999999, 101), null);

    // votedByMe reflects the asking user; anonymous listing has none.
    const asUser = await store.listAppReviews('kalameh', 101);
    assert.equal(asUser.reviews[0].helpful, 2);
    assert.equal(asUser.reviews[0].votedByMe, true);
    const asOther = await store.listAppReviews('kalameh', 103);
    assert.equal(asOther.reviews[0].votedByMe, false);
    const anonymous = await store.listAppReviews('kalameh');
    assert.equal(anonymous.reviews[0].votedByMe, false);

    // Sort: helpful desc, then newest.
    const newer = await store.createReview({
      appSlug: 'kalameh',
      tgUserId: null,
      authorName: 'Newer',
      rating: 4,
      text: 'Newer but less helpful.',
      status: 'approved',
    });
    assert.deepEqual(await store.toggleReviewHelpful(newer.id, 104), { helpful: 1, voted: true });
    const sorted = await store.listAppReviews('kalameh');
    assert.equal(sorted.reviews[0].id, review.id);
    assert.equal(sorted.reviews[1].id, newer.id);

    const pending = await store.createReview({
      appSlug: 'kalameh',
      tgUserId: null,
      authorName: 'Pending',
      rating: 1,
      text: 'Awaiting moderation.',
      status: 'pending',
    });
    assert.equal(await store.toggleReviewHelpful(pending.id, 101), null);
  } finally {
    await store.close();
  }
});

test('developer slugs match the SEO canonical list', async () => {
  const expected: Array<[string, string]> = [
    ['تله‌ران', 'tlh-ran'],
    ['توسعه‌دهنده مستقل', 'tvsah-dhndh-mstghl'],
    ['نیما مدرس', 'nima-mdrs'],
    ['Telegram Wallet', 'telegram-wallet'],
    ['ملوبیت', 'mlvbit'],
    ['عماد قاسمی', 'amad-ghasmi'],
    ['Notcoin', 'notcoin'],
    ['رسانه خبری مستقل', 'rsanh-khbri-mstghl'],
    ['Catizen', 'catizen'],
    ['Hamster Kombat', 'hamster-kombat'],
    ['Blum', 'blum'],
  ];
  for (const [name, slug] of expected) {
    assert.equal(developerSlugFor(name), slug, name);
  }
  assert.equal(developerSlugFor(''), null);
});

test('developer pages and app payload developer fields', async () => {
  const store = await createStore(':memory:');
  try {
    const nima = await store.getDeveloper('nima-mdrs');
    assert.ok(nima);
    assert.equal(nima.name, 'نیما مدرس');
    assert.equal(nima.verified, false); // seeded listings have no linked owner
    assert.deepEqual(
      nima.apps.map((app) => app.slug).sort(),
      ['admin-tools', 'kalameh'],
    );
    assert.ok(nima.joinedAt);

    const generic = await store.getDeveloper('tvsah-dhndh-mstghl');
    assert.ok(generic);
    assert.equal(generic.verified, false);
    assert.ok(generic.apps.length >= 2);

    assert.equal(await store.getDeveloper('no-such-developer'), null);

    const directory = await store.listDevelopers();
    const nimaSummary = directory.find((dev) => dev.slug === 'nima-mdrs');
    assert.ok(nimaSummary);
    assert.equal(nimaSummary.name, 'نیما مدرس');
    assert.equal(nimaSummary.appCount, 2);
    assert.deepEqual([...nimaSummary.appSlugs].sort(), ['admin-tools', 'kalameh']);
    assert.equal(nimaSummary.followerCount, 0);
    assert.ok(nimaSummary.greenCheckCount >= 0 && nimaSummary.greenCheckCount <= 2);
    assert.ok(nimaSummary.joinedAt);
    // Generic placeholders aggregate strangers: no directory row.
    assert.equal(directory.some((dev) => dev.slug === 'tvsah-dhndh-mstghl'), false);
    // Sorted by app count descending.
    for (let i = 1; i < directory.length; i += 1) {
      assert.ok(directory[i - 1].appCount >= directory[i].appCount);
    }

    const app = await store.getApp('kalameh');
    assert.equal(app?.developerSlug, 'nima-mdrs');
    assert.equal(app?.developerVerified, false);
  } finally {
    await store.close();
  }
});

test('dataSafety derives honest facts from listing text', async () => {
  const store = await createStore(':memory:');
  try {
    const app = await store.getApp('kalameh');
    assert.ok(app);
    assert.equal(app.dataSafety.greenCheckSteps.length, 6);
    assert.deepEqual(app.dataSafety.greenCheckSteps, app.security.steps);
    assert.equal(app.dataSafety.seedPhraseAsk, false);
    assert.equal(typeof app.dataSafety.payments.stars, 'boolean');
    assert.equal(typeof app.dataSafety.payments.ton, 'boolean');
    assert.equal(typeof app.dataSafety.payments.card, 'boolean');
    assert.ok(app.dataSafety.dataCollected.includes('telegram_id'));
    assert.ok(app.dataSafety.dataCollected.includes('unknown'));
  } finally {
    await store.close();
  }

  const badge = { greenCheck: false, steps: [] };
  const walletApp = computeDataSafety(
    {
      nameFa: 'x',
      nameEn: 'x',
      shortFa: 'connect your wallet to play',
      descriptionFa: 'پرداخت با استارز و TON',
      descriptionEn: '',
      featuresFa: [],
      screenshots: ['https://example.com/shot.png'],
      isMiniApp: true,
    },
    badge,
  );
  assert.equal(walletApp.walletConnect, true);
  assert.equal(walletApp.payments.stars, true);
  assert.equal(walletApp.payments.ton, true);
  assert.equal(walletApp.externalLinks, true);

  const seedApp = computeDataSafety(
    {
      nameFa: 'x',
      nameEn: 'x',
      shortFa: 'enter your seed phrase to verify',
      descriptionFa: '',
      descriptionEn: '',
      featuresFa: [],
      screenshots: [],
      isMiniApp: false,
    },
    badge,
  );
  assert.equal(seedApp.seedPhraseAsk, true);
  assert.deepEqual(seedApp.dataCollected, ['unknown']);
});

// ---------------------------------------------------------------------------
// HTTP integration
// ---------------------------------------------------------------------------

function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), ...overrides };
}

interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(store: MiniBazaarStore): Promise<RunningServer> {
  const app = createApp(testConfig(), store);
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('HTTP: scam-check v2 endpoints, stats, helpful votes, developers', async () => {
  const store = await createStore(':memory:');
  const server = await startServer(store);
  try {
    const post = async (path: string, body: unknown) => {
      const response = await fetch(`${server.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };

    const checked = await post('/api/scam-check', { input: '@GroupToolkitBot' });
    assert.equal(checked.status, 200);
    assert.equal(checked.json.inputType, 'telegram');
    assert.equal(checked.json.slug, 'admin-tools');
    assert.equal((checked.json.catalogMatch as { slug: string }).slug, 'admin-tools');
    assert.equal(checked.json.username, 'grouptoolkitbot'); // legacy field

    const legacy = await post('/api/scam-check', { username: 'grouptoolkitb0t' });
    assert.equal(legacy.status, 200);
    assert.equal(legacy.json.verdict, 'risk-indicators');
    assert.equal(legacy.json.status, 'warning'); // legacy status mirrors indicator warnings
    assert.ok(Array.isArray(legacy.json.factors));

    const wallet = await post('/api/scam-check', { input: EVM_ADDRESS });
    assert.equal(wallet.json.inputType, 'wallet-evm');
    assert.equal(wallet.json.verdict, 'no-known-reports');

    const empty = await post('/api/scam-check', {});
    assert.equal(empty.status, 400);
    assert.equal(empty.json.error, 'input_required');

    const bySlug = await fetch(`${server.baseUrl}/api/scam-check/admin-tools`);
    assert.equal(bySlug.status, 200);
    const missing = await fetch(`${server.baseUrl}/api/scam-check/never-checked`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'not_found' });

    const legacyGet = await fetch(`${server.baseUrl}/api/scam-check?username=kalameh_game_bot`);
    assert.equal(legacyGet.status, 200);
    const legacyBad = await fetch(`${server.baseUrl}/api/scam-check?username=ab`);
    assert.equal(legacyBad.status, 400);

    const stats = await fetch(`${server.baseUrl}/api/trust-stats`);
    assert.equal(stats.status, 200);
    const statsJson = (await stats.json()) as Record<string, unknown>;
    assert.equal(typeof statsJson.appsScreened, 'number');
    assert.equal(typeof statsJson.scamsRejected, 'number');
    assert.equal(typeof statsJson.checksRun, 'number');
    assert.equal(typeof statsJson.reportsConfirmed, 'number');
    assert.ok(Array.isArray(statsJson.recentlyFlagged));

    const scamStats = await fetch(`${server.baseUrl}/api/scam-stats`);
    assert.equal(scamStats.status, 200);

    const review = await store.createReview({
      appSlug: 'kalameh',
      tgUserId: null,
      authorName: 'HTTP Tester',
      rating: 4,
      text: 'Solid Persian word game.',
      status: 'approved',
    });
    // Helpful votes require a signed-in user and toggle per user.
    const anonVote = await post(`/api/reviews/${review.id}/helpful`, {});
    assert.equal(anonVote.status, 401);
    assert.equal(anonVote.json.error, 'login_required');

    const registered = await post('/api/auth/email/register', {
      email: 'voter@example.com',
      password: 'password-123',
      displayName: 'Voter',
    });
    assert.equal(registered.status, 200);
    const voterToken = registered.json.token as string;
    assert.ok(voterToken);
    const postAsVoter = async (path: string) => {
      const response = await fetch(`${server.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${voterToken}` },
        body: '{}',
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    const vote1 = await postAsVoter(`/api/reviews/${review.id}/helpful`);
    assert.equal(vote1.status, 200);
    assert.deepEqual(vote1.json, { helpful: 1, voted: true });
    const vote2 = await postAsVoter(`/api/reviews/${review.id}/helpful`);
    assert.deepEqual(vote2.json, { helpful: 0, voted: false });
    const missingVote = await postAsVoter('/api/reviews/999999/helpful');
    assert.equal(missingVote.status, 404);

    const developer = await fetch(`${server.baseUrl}/api/developers/nima-mdrs`);
    assert.equal(developer.status, 200);
    const developerJson = (await developer.json()) as { slug: string; apps: unknown[] };
    assert.equal(developerJson.slug, 'nima-mdrs');
    assert.equal(developerJson.apps.length, 2);
    const missingDeveloper = await fetch(`${server.baseUrl}/api/developers/nope`);
    assert.equal(missingDeveloper.status, 404);

    const directory = await fetch(`${server.baseUrl}/api/developers`);
    assert.equal(directory.status, 200);
    const directoryJson = (await directory.json()) as {
      developers: Array<{ slug: string; appCount: number; appSlugs: string[] }>;
    };
    assert.ok(Array.isArray(directoryJson.developers));
    const nimaRow = directoryJson.developers.find((dev) => dev.slug === 'nima-mdrs');
    assert.ok(nimaRow);
    assert.equal(nimaRow.appCount, 2);
    assert.deepEqual([...nimaRow.appSlugs].sort(), ['admin-tools', 'kalameh']);

    const apps = await fetch(`${server.baseUrl}/api/apps`);
    const appsJson = (await apps.json()) as { apps: Array<Record<string, unknown>> };
    const kalameh = appsJson.apps.find((app) => app.slug === 'kalameh');
    assert.equal(kalameh?.developerSlug, 'nima-mdrs');
    // Slim list payload (app-list.ts): false/default fields and the
    // detail-only dataSafety panel are absent; failed security step
    // keys ride along for cards (absent means all six passed).
    assert.equal(kalameh?.developerVerified, undefined);
    assert.equal(kalameh?.dataSafety, undefined);
    const security = kalameh?.security as { greenCheck: boolean; failedSteps?: string[] };
    assert.equal(typeof security.greenCheck, 'boolean');
    assert.ok(Array.isArray(security.failedSteps) && security.failedSteps.length > 0);
  } finally {
    await server.close();
    await store.close();
  }
});
