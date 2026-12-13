import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from './store.js';
import {
  TRUST_WEIGHTS,
  compareByTrust,
  completenessScore,
  deriveSecurityStatus,
  freshnessScore,
  trustScore,
  type TrustScoreInput,
} from './trust.js';

const NOW = Date.parse('2026-12-11T00:00:00.000Z');
const DAY = 86_400_000;
const isoDaysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

function input(overrides: Partial<TrustScoreInput & { slug: string }> = {}): TrustScoreInput & { slug: string } {
  return {
    slug: 'app',
    greenCheck: false,
    monthlyUsers: 0,
    reviewCount: 0,
    reviewAverage: null,
    upvotes: 0,
    descriptionFa: '',
    descriptionEn: '',
    descriptionAr: '',
    screenshotCount: 0,
    languages: 'fa',
    developer: '',
    developerVerified: false,
    localeText: { fa: true, ar: false, en: false },
    supportsLocale: { fa: true, ar: false, en: false },
    updatedAt: isoDaysAgo(400),
    securityCheckedAt: null,
    ...overrides,
  };
}

test('trust weights sum to 100 and paid placement has no component', () => {
  const total = Object.values(TRUST_WEIGHTS).reduce((sum, value) => sum + value, 0);
  assert.equal(total, 100);
  // No monthly-users/upvotes component: seed counts were invented
  // and purged 13 Dec 2026 (user decision).
  assert.deepEqual({ ...TRUST_WEIGHTS }, {
    greenCheck: 40,
    reviews: 20,
    localeText: 5,
    completeness: 20,
    freshness: 15,
  });
});

test('security gate: a maximal non-green app never outranks a minimal green app', () => {
  const greenMinimal = input({ slug: 'green-minimal', greenCheck: true });
  const nonGreenMaximal = input({
    slug: 'nongreen-maximal',
    greenCheck: false,
    monthlyUsers: 5_000_000,
    reviewCount: 500,
    reviewAverage: 5,
    upvotes: 10_000,
    descriptionFa: 'x'.repeat(400),
    screenshotCount: 5,
    languages: 'fa,ar,en',
    developer: 'Real Dev',
    developerVerified: true,
    updatedAt: isoDaysAgo(0),
    securityCheckedAt: isoDaysAgo(0),
  });
  // The non-green app earns far more points…
  assert.ok(trustScore(nonGreenMaximal, 'fa', NOW) > trustScore(greenMinimal, 'fa', NOW));
  // …but the gate keeps it below every green app.
  assert.ok(compareByTrust(greenMinimal, nonGreenMaximal, 'fa', NOW) < 0);
  const sorted = [nonGreenMaximal, greenMinimal].sort((a, b) => compareByTrust(a, b, 'fa', NOW));
  assert.equal(sorted[0].slug, 'green-minimal');
});

test('within a tier, the extended score decides', () => {
  const weaker = input({ slug: 'weaker', greenCheck: true });
  const stronger = input({ slug: 'stronger', greenCheck: true, reviewCount: 20, reviewAverage: 5 });
  const sorted = [weaker, stronger].sort((a, b) => compareByTrust(a, b, 'fa', NOW));
  assert.equal(sorted[0].slug, 'stronger');
  const nonGreenA = input({ slug: 'a' });
  const nonGreenB = input({ slug: 'b', reviewCount: 20, reviewAverage: 5 });
  const sortedNonGreen = [nonGreenA, nonGreenB].sort((a, b) => compareByTrust(a, b, 'fa', NOW));
  assert.equal(sortedNonGreen[0].slug, 'b');
});

test('completeness factors move the score as documented', () => {
  assert.equal(completenessScore(input()), 0);
  // Description length tiers (longest of fa/en/ar).
  assert.equal(completenessScore(input({ descriptionFa: 'x'.repeat(59) })), 0);
  assert.equal(completenessScore(input({ descriptionFa: 'x'.repeat(60) })), 2);
  assert.equal(completenessScore(input({ descriptionEn: 'x'.repeat(150) })), 4);
  assert.equal(completenessScore(input({ descriptionAr: 'x'.repeat(300) })), 6);
  // Screenshots.
  assert.equal(completenessScore(input({ screenshotCount: 1 })), 2);
  assert.equal(completenessScore(input({ screenshotCount: 3 })), 6);
  // Language count.
  assert.equal(completenessScore(input({ languages: 'fa,ar' })), 2);
  assert.equal(completenessScore(input({ languages: 'fa,ar,en' })), 4);
  // Developer info: placeholder names earn nothing; named +1, claimed +1 more.
  assert.equal(completenessScore(input({ developer: 'توسعه‌دهنده مستقل' })), 0);
  assert.equal(completenessScore(input({ developer: 'Real Dev' })), 2);
  assert.equal(completenessScore(input({ developer: 'Real Dev', developerVerified: true })), 4);
  // Full profile caps at the completeness weight.
  const full = input({
    descriptionFa: 'x'.repeat(500),
    screenshotCount: 5,
    languages: 'fa,ar,en',
    developer: 'Real Dev',
    developerVerified: true,
  });
  assert.equal(completenessScore(full), TRUST_WEIGHTS.completeness);
  assert.ok(trustScore(full, 'fa', NOW) > trustScore(input(), 'fa', NOW));
});

test('freshness tiers follow the latest of security re-check and update', () => {
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(7) }), NOW), 15);
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(30) }), NOW), 12);
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(90) }), NOW), 8);
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(180) }), NOW), 5);
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(365) }), NOW), 2);
  assert.equal(freshnessScore(input({ updatedAt: isoDaysAgo(366) }), NOW), 0);
  // A recent security re-check refreshes an old listing…
  assert.equal(
    freshnessScore(input({ updatedAt: isoDaysAgo(300), securityCheckedAt: isoDaysAgo(2) }), NOW),
    15,
  );
  // …and a recent listing update refreshes an old scan.
  assert.equal(
    freshnessScore(input({ updatedAt: isoDaysAgo(2), securityCheckedAt: isoDaysAgo(300) }), NOW),
    15,
  );
  // Unparseable dates earn nothing.
  assert.equal(freshnessScore(input({ updatedAt: '', securityCheckedAt: null }), NOW), 0);
});

test('tri-state derivation: reported overrides verified and unverified', () => {
  assert.equal(deriveSecurityStatus(true, 0), 'verified');
  assert.equal(deriveSecurityStatus(false, 0), 'unverified');
  assert.equal(deriveSecurityStatus(true, 1), 'verified'); // one pending report cannot flip status
  assert.equal(deriveSecurityStatus(true, 1, 1), 'reported'); // confirmed report flips
  assert.equal(deriveSecurityStatus(false, 3), 'reported');
});

test('store: backfill seeds one scan per app; re-check appends, never overwrites', async () => {
  const store = await createStore(':memory:');
  try {
    const apps = await store.listApps();
    assert.ok(apps.length > 0);
    for (const app of apps) {
      assert.ok(app.securityScanCount >= 1, `${app.slug} has backfilled scan`);
      assert.ok(app.securityCheckedAt, `${app.slug} has last-checked date`);
      assert.equal(app.security.scanCount, app.securityScanCount);
      assert.equal(app.security.checkedAt, app.securityCheckedAt);
    }

    const before = await store.listSecurityScans('kalameh');
    assert.equal(before.length, 1);
    assert.equal(before[0].trigger, 'backfill');

    const rechecked = await store.recheckAppSecurity('kalameh');
    assert.ok(rechecked);
    assert.equal(rechecked.securityScanCount, 2);

    const after = await store.listSecurityScans('kalameh');
    assert.equal(after.length, 2);
    assert.equal(after[0].trigger, 'admin-recheck');
    // The backfilled row survives untouched (append-only).
    assert.equal(after[1].id, before[0].id);
    assert.equal(after[1].scannedAt, before[0].scannedAt);
    assert.equal(after[1].trigger, 'backfill');

    // A Bot-API re-verification is also a recorded re-run.
    await store.setBotVerified('kalameh_game_bot', true);
    const afterBot = await store.listSecurityScans('kalameh');
    assert.equal(afterBot.length, 3);
    assert.equal(afterBot[0].trigger, 'bot-refresh');
    assert.equal(afterBot[0].passed, true);

    assert.equal(await store.recheckAppSecurity('no-such-app'), null);
  } finally {
    await store.close();
  }
});

test('store: two open reports flip the payload to reported until resolved', async () => {
  const store = await createStore(':memory:');
  try {
    await store.setBotVerified('kalameh_game_bot', true);
    const verified = await store.getApp('kalameh');
    assert.ok(verified);
    assert.equal(verified.security.greenCheck, true);
    assert.equal(verified.securityStatus, 'verified');
    assert.equal(verified.openReportCount, 0);

    const report = await store.createScamReportSubmission({
      username: 'kalameh_game_bot',
      category: 'other',
      description: 'Suspicious behaviour reported by a user.',
      evidenceUrl: '',
      reporterContact: '',
    });
    // One pending report alone cannot flip the public status
    // (anti-griefing threshold); a second independent report can.
    const single = await store.getApp('kalameh');
    assert.equal(single?.securityStatus, 'verified');
    assert.equal(single?.openReportCount, 1);
    const report2 = await store.createScamReportSubmission({
      username: 'kalameh_game_bot',
      category: 'other',
      description: 'Second independent report.',
      evidenceUrl: '',
      reporterContact: '',
    });
    const reported = await store.getApp('kalameh');
    assert.ok(reported);
    assert.equal(reported.security.greenCheck, true);
    assert.equal(reported.securityStatus, 'reported');
    assert.equal(reported.openReportCount, 2);

    await store.rejectScamReportSubmission(report.id);
    await store.rejectScamReportSubmission(report2.id);
    const resolved = await store.getApp('kalameh');
    assert.ok(resolved);
    assert.equal(resolved.securityStatus, 'verified');
    assert.equal(resolved.openReportCount, 0);

    // An app whose bot was never verified has not passed the checks.
    const apps = await store.listApps();
    const unverified = apps.find((app) => !app.security.greenCheck && app.openReportCount === 0);
    assert.ok(unverified);
    assert.equal(unverified.securityStatus, 'unverified');
  } finally {
    await store.close();
  }
});

test('store: similar-app recommendations respect the security gate', async () => {
  const store = await createStore(':memory:');
  try {
    await store.setBotVerified('kalameh_game_bot', true);
    const apps = await store.listApps();
    for (const app of apps.slice(0, 12)) {
      const detail = await store.getApp(app.slug);
      assert.ok(detail);
      let seenNonGreen = false;
      for (const similar of detail.similar) {
        if (!similar.security.greenCheck) seenNonGreen = true;
        assert.ok(
          !(seenNonGreen && similar.security.greenCheck),
          `${app.slug}: green ${similar.slug} ranked below a non-green app`,
        );
      }
    }
  } finally {
    await store.close();
  }
});
