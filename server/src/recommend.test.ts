import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankForYou, rankSimilar, type RecommendableApp } from './recommend.js';
import type { TrustScoreInput } from './trust.js';

const NOW = Date.parse('2026-12-11T00:00:00.000Z');
const DAY = 86_400_000;
const isoDaysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

function trust(overrides: Partial<TrustScoreInput & { slug: string }> = {}): TrustScoreInput & { slug: string } {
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

function app(overrides: Partial<RecommendableApp> & { slug: string }): RecommendableApp {
  const greenCheck = overrides.greenCheck ?? false;
  return {
    category: 'games',
    languages: 'fa',
    greenCheck,
    paidPlacement: false,
    ...overrides,
    trust: trust({
      slug: overrides.slug,
      greenCheck,
      languages: overrides.languages ?? 'fa',
      monthlyUsers: overrides.trust?.monthlyUsers ?? 0,
      reviewCount: overrides.trust?.reviewCount ?? 0,
      reviewAverage: overrides.trust?.reviewAverage ?? null,
      upvotes: overrides.trust?.upvotes ?? 0,
      updatedAt: overrides.trust?.updatedAt ?? isoDaysAgo(400),
    }),
  };
}

test('similar: green preference beats same-category non-green, self and paid excluded', () => {
  const source = app({ slug: 'source', category: 'games', languages: 'fa,en' });
  const sameCatNonGreen = app({
    slug: 'same-cat-nongreen',
    category: 'games',
    languages: 'fa,en',
    trust: trust({ slug: 'same-cat-nongreen', monthlyUsers: 900_000, reviewCount: 100, reviewAverage: 5 }),
  });
  const otherCatGreen = app({ slug: 'other-cat-green', category: 'tools', languages: 'fa', greenCheck: true });
  const sameCatGreen = app({ slug: 'same-cat-green', category: 'games', languages: 'fa', greenCheck: true });
  const paidGreen = app({ slug: 'paid-green', category: 'games', languages: 'fa,en', greenCheck: true, paidPlacement: true });

  const ranked = rankSimilar(source, [sameCatNonGreen, otherCatGreen, sameCatGreen, paidGreen, source], 'fa', 6, NOW);
  assert.deepEqual(
    ranked.map((entry) => entry.slug),
    ['same-cat-green', 'other-cat-green', 'same-cat-nongreen'],
  );
});

test('similar: within the green tier, category then shared languages then trust order', () => {
  const source = app({ slug: 'source', category: 'games', languages: 'fa,ar,en', greenCheck: true });
  const twoLangs = app({ slug: 'two-langs', category: 'games', languages: 'fa,en', greenCheck: true });
  const threeLangsLowTrust = app({ slug: 'three-langs', category: 'games', languages: 'fa,ar,en', greenCheck: true });
  const threeLangsHighTrust = app({
    slug: 'three-langs-trusted',
    category: 'games',
    languages: 'fa,ar,en',
    greenCheck: true,
    trust: trust({ slug: 'three-langs-trusted', greenCheck: true, monthlyUsers: 500_000, reviewCount: 40, reviewAverage: 4.8 }),
  });
  const ranked = rankSimilar(source, [twoLangs, threeLangsLowTrust, threeLangsHighTrust], 'fa', 6, NOW);
  assert.deepEqual(
    ranked.map((entry) => entry.slug),
    ['three-langs-trusted', 'three-langs', 'two-langs'],
  );
});

test('similar: cap of 6 is honored', () => {
  const source = app({ slug: 'source' });
  const candidates = Array.from({ length: 10 }, (_, i) => app({ slug: `cand-${i}`, greenCheck: true }));
  assert.equal(rankSimilar(source, candidates, 'fa', 6, NOW).length, 6);
});

test('for-you: favorite category affinity leads, history and paid excluded', () => {
  const catalog = [
    app({ slug: 'fav-game', category: 'games', languages: 'fa', greenCheck: true }),
    app({ slug: 'game-green', category: 'games', languages: 'fa', greenCheck: true }),
    app({ slug: 'tool-green', category: 'tools', languages: 'fa', greenCheck: true }),
    app({ slug: 'game-paid', category: 'games', languages: 'fa', greenCheck: true, paidPlacement: true }),
    app({ slug: 'game-nongreen', category: 'games', languages: 'fa' }),
  ];
  const result = rankForYou(catalog, { favoriteSlugs: ['fav-game'], recentSlugs: [] }, 'fa', 8, NOW);
  assert.equal(result.personalized, true);
  assert.deepEqual(
    result.apps.map((entry) => entry.slug),
    ['game-green', 'tool-green', 'game-nongreen'],
  );
});

test('for-you: recent history weighs less than favorites but still personalizes', () => {
  const catalog = [
    app({ slug: 'recent-tool', category: 'tools', languages: 'fa', greenCheck: true }),
    app({ slug: 'fav-game', category: 'games', languages: 'fa', greenCheck: true }),
    app({ slug: 'game-green', category: 'games', languages: 'fa', greenCheck: true }),
    app({ slug: 'tool-green', category: 'tools', languages: 'fa', greenCheck: true }),
  ];
  const result = rankForYou(
    catalog,
    { favoriteSlugs: ['fav-game'], recentSlugs: ['recent-tool'] },
    'fa',
    8,
    NOW,
  );
  assert.equal(result.personalized, true);
  assert.deepEqual(
    result.apps.map((entry) => entry.slug),
    ['game-green', 'tool-green'],
  );
});

test('for-you: no usable history falls back to trust popular, personalized=false', () => {
  const catalog = [
    app({ slug: 'nongreen-popular', trust: trust({ slug: 'nongreen-popular', monthlyUsers: 2_000_000, reviewCount: 200, reviewAverage: 5 }) }),
    app({ slug: 'green-quiet', greenCheck: true }),
    app({ slug: 'paid-green', greenCheck: true, paidPlacement: true }),
  ];
  const result = rankForYou(catalog, { favoriteSlugs: ['missing-slug'], recentSlugs: [] }, 'fa', 8, NOW);
  assert.equal(result.personalized, false);
  assert.deepEqual(
    result.apps.map((entry) => entry.slug),
    ['green-quiet', 'nongreen-popular'],
  );
});
