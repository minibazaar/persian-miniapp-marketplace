import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { test } from 'node:test';
import { createApp } from './app.js';
import { looksLikeSecret, parseCheckInput, resolveRedirects, urlCacheKey } from './check-v2.js';
import { loadConfig, type Config } from './config.js';
import { scanSubmissionText } from './security.js';
import { createStore, type MiniBazaarStore } from './store.js';
import { deriveSecurityStatus } from './trust.js';

// Regression tests for audit findings 4, 5 and the MEDIUM batch
// (12 Dec 2026). Each test names the finding it pins down.

test('finding 4: secret shapes are redacted before persistence', () => {
  const mnemonic = 'Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident';
  assert.equal(parseCheckInput(mnemonic).normalized, 'redacted-secret');
  const numbered = mnemonic
    .split(' ')
    .map((word, i) => `${i + 1}. ${word.toLowerCase()}`)
    .join(' ');
  assert.equal(parseCheckInput(numbered).normalized, 'redacted-secret');
  assert.equal(parseCheckInput('a'.repeat(64)).normalized, 'redacted-secret'); // bare private key
  assert.equal(parseCheckInput(`0x${'b'.repeat(64)}`).normalized, 'redacted-secret');
  assert.equal(looksLikeSecret(`xprv${'A'.repeat(107)}`), true);
  assert.equal(looksLikeSecret('-----BEGIN PRIVATE KEY-----\nabc'), true);
  // Unknown free text is stored only as an opaque hash label.
  const unknown = parseCheckInput('my wallet password is hunter2 please help');
  assert.match(unknown.normalized, /^unknown-[0-9a-f]{16}$/);
  assert.ok(!unknown.normalized.includes('hunter2'));
});

test('finding 4: stored scam-check never contains the pasted secret', async () => {
  const store = await createStore(':memory:');
  try {
    const secret = 'c'.repeat(64);
    const result = await store.runScamCheck(secret, { sessionToken: 'sess-a' });
    assert.equal(result.normalized, 'redacted-secret');
    const bySlug = await store.getScamCheckBySlug(result.slug);
    assert.ok(bySlug);
    assert.ok(!JSON.stringify(bySlug).includes(secret));
    // Co-checked inputs of the original session do not leak via slug.
    await store.runScamCheck('@some_other_bot', { sessionToken: 'sess-a' });
    const again = await store.getScamCheckBySlug(result.slug);
    assert.ok(!(again?.relatedChecks ?? []).some((r) => r.label.includes('some_other_bot')));
  } finally {
    await store.close();
  }
});

test('medium: SSRF port allowlist and URL cache identity', async () => {
  const blocked = await resolveRedirects('https://example.com:8443/x', {
    lookupFn: async () => ['93.184.216.34'],
    fetchFn: async () => new Response(null, { status: 200 }),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'bad_url');
  assert.notEqual(
    urlCacheKey(new URL('https://example.com/a?x=1')),
    urlCacheKey(new URL('https://example.com/a?x=2')),
  );
  assert.notEqual(
    urlCacheKey(new URL('http://example.com/a')),
    urlCacheKey(new URL('https://example.com/a')),
  );
});

test('medium: one pending report cannot flip security status', () => {
  assert.equal(deriveSecurityStatus(true, 1, 0), 'verified');
  assert.equal(deriveSecurityStatus(true, 2, 0), 'reported');
  assert.equal(deriveSecurityStatus(true, 1, 1), 'reported');
});

test('medium: submission scan normalization defeats separator evasion', () => {
  assert.ok(scanSubmissionText('send your s e e d phrase now').hard.length > 0);
  assert.ok(scanSubmissionText('seed-phrase required').hard.length > 0);
  assert.ok(scanSubmissionText('guaranteed\u200B profit daily').hard.length > 0);
});

async function withStore(fn: (store: MiniBazaarStore) => Promise<void>): Promise<void> {
  const store = await createStore(':memory:');
  try {
    await fn(store);
  } finally {
    await store.close();
  }
}

test('medium: claim cannot resurrect a paid payment; refund revokes grant', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const slug = apps[0].slug;
    const payment = await store.createPayment({
      appSlug: slug,
      packageId: 'hero',
      method: 'ton',
      amount: 6,
      currency: 'TON',
      memo: 'test-memo-claim',
      demo: false,
    });
    const confirmed = await store.confirmPaidPayment(payment.id, 'txhash-1');
    assert.equal(confirmed?.payment.status, 'paid');
    const claimed = await store.claimPayment(payment.id);
    assert.equal(claimed?.status, 'paid'); // not resurrected to pending
    const refunded = await store.refundPayment(payment.id);
    assert.equal(refunded?.status, 'failed');
    const app = await store.getApp(slug);
    assert.ok(!app?.heroUntil || Date.parse(app.heroUntil) <= Date.now());
    // Idempotent second refund.
    assert.equal((await store.refundPayment(payment.id))?.status, 'failed');
  });
});

test('medium: pending intents reserve premium slots', async () => {
  await withStore(async (store) => {
    const apps = await store.listApps({});
    const before = (await store.slotAvailability()).hero.remaining;
    for (let i = 0; i < before; i += 1) {
      await store.createPayment({
        appSlug: apps[i].slug,
        packageId: 'hero',
        method: 'stars',
        amount: 1000,
        currency: 'XTR',
        memo: `reserve-${i}`,
        demo: false,
      });
    }
    assert.equal((await store.slotAvailability()).hero.remaining, 0);
  });
});

test('medium: upvotes are one-per-voter', async () => {
  await withStore(async (store) => {
    const slug = (await store.listApps({}))[0].slug;
    const first = await store.upvoteApp(slug, 'v:abc');
    const second = await store.upvoteApp(slug, 'v:abc');
    assert.equal(second?.upvotes, first?.upvotes);
    const third = await store.upvoteApp(slug, 'v:xyz');
    assert.equal(third?.upvotes, (first?.upvotes ?? 0) + 1);
  });
});

test('finding 5: approval does not assign ownership; claim challenge does', async () => {
  await withStore(async (store) => {
    const id = await store.createSubmission(
      {
        name: 'Claim Test',
        username: 'claim_test_bot',
        link: 'https://t.me/claim_test_bot',
        category: (await store.listCategories())[0].name,
        description: 'A test app.',
        contact: '@tester',
        origin: 'iran',
        supportsPersian: true,
        languages: 'fa',
        nameAr: '',
        descriptionAr: '',
        nameEn: 'Claim Test',
        screenshots: [],
        submitterTgId: 424242,
      },
      { needsReview: false, reviewReasons: [], botVerified: true },
    );
    const approved = await store.approveSubmission(id);
    assert.ok(approved);
    assert.equal(approved.app.developerVerified, false);
    assert.equal((await store.getAppOwnerView(approved.app.slug))?.ownerTgId, null);
    const claim = await store.startOwnerClaim(approved.app.slug, 424242);
    assert.ok(claim?.code.startsWith('MB-VERIFY-'));
    assert.equal(await store.completeOwnerClaim(approved.app.slug, 111), false);
    assert.equal(await store.completeOwnerClaim(approved.app.slug, 424242), true);
    assert.equal((await store.getApp(approved.app.slug))?.developerVerified, true);
    // A second claimant cannot steal a verified listing.
    assert.equal(await store.startOwnerClaim(approved.app.slug, 999999), null);
  });
});

test('medium: anonymous review is held for moderation (HTTP)', async () => {
  const store = await createStore(':memory:');
  const config: Config = { ...loadConfig({}) };
  const server: Server = createServer(createApp(config, store));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const slug = (await store.listApps({}))[0].slug;
    const response = await fetch(`http://127.0.0.1:${port}/api/apps/${slug}/reviews`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authorName: 'Anon', rating: 5, text: 'Great app, works well.' }),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as { review: { status: string } };
    assert.equal(body.review.status, 'pending');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});
