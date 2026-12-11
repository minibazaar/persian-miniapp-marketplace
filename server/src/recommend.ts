/**
 * Recommendations v1 (workstreams 3+4): rule-based, no ML.
 *
 * Two surfaces share one honesty rule: recommendations are organic
 * trust surfaces, so apps in an active paid placement are excluded
 * entirely (never surfaced as if organic), and ordering always
 * respects the security gate (green-check tier above non-green),
 * then the extended trust score from trust.ts.
 *
 * Similar apps (AppDetail): candidates are ranked by
 *   1. security gate tier (green first — hard preference),
 *   2. same category as the source app,
 *   3. number of shared UI languages with the source app,
 *   4. trust ordering (compareByTrust).
 * The source app itself is excluded; the list is capped at 6.
 *
 * "For you" (home): affinity is computed from the user's own
 * favorites (weight 3 per app) and recently-viewed apps (weight 2):
 * each history app contributes its category and its languages.
 * Candidates (excluding the history apps themselves and paid
 * placements) rank by gate tier, then category affinity, then
 * language affinity, then trust ordering. With no usable history
 * the result is the trust-weighted popular order and
 * `personalized` is false, so the client must not label it
 * "For you".
 */
import { compareByTrust, trustTier, type TrustLocale, type TrustScoreInput } from './trust.js';

export interface RecommendableApp {
  slug: string;
  category: string;
  /** Comma-separated UI language codes. */
  languages: string;
  greenCheck: boolean;
  /** True while the app occupies a paid placement window. */
  paidPlacement: boolean;
  trust: TrustScoreInput & { slug: string };
}

export const SIMILAR_LIMIT = 6;
export const FOR_YOU_LIMIT = 8;

export function languageSet(languages: string): Set<string> {
  return new Set(
    languages
      .split(',')
      .map((code) => code.trim().toLowerCase())
      .filter(Boolean),
  );
}

function sharedLanguages(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const code of a) if (b.has(code)) count += 1;
  return count;
}

/**
 * Ranks `candidates` as similar to `source`. Paid placements and
 * the source app are excluded. Pure and deterministic (slug breaks
 * final ties via compareByTrust).
 */
export function rankSimilar<T extends RecommendableApp>(
  source: RecommendableApp,
  candidates: T[],
  locale: TrustLocale,
  limit: number = SIMILAR_LIMIT,
  now: number = Date.now(),
): T[] {
  const sourceLangs = languageSet(source.languages);
  return candidates
    .filter((candidate) => candidate.slug !== source.slug && !candidate.paidPlacement)
    .sort((a, b) => {
      const tier = trustTier(a.trust) - trustTier(b.trust);
      if (tier !== 0) return tier;
      const category = (b.category === source.category ? 1 : 0) - (a.category === source.category ? 1 : 0);
      if (category !== 0) return category;
      const langs =
        sharedLanguages(languageSet(b.languages), sourceLangs) -
        sharedLanguages(languageSet(a.languages), sourceLangs);
      if (langs !== 0) return langs;
      return compareByTrust(a.trust, b.trust, locale, now);
    })
    .slice(0, limit);
}

export interface ForYouHistory {
  /** Favorite (wishlist) app slugs, any order. */
  favoriteSlugs: string[];
  /** Recently-viewed app slugs, newest first. */
  recentSlugs: string[];
}

export interface ForYouResult<T extends RecommendableApp> {
  apps: T[];
  /** True only when real history drove the ranking. */
  personalized: boolean;
}

const FAVORITE_WEIGHT = 3;
const RECENT_WEIGHT = 2;

/**
 * "For you" ranking. History slugs that do not resolve to catalog
 * apps are ignored; if none resolve, falls back to trust-weighted
 * popular (paid placements excluded) with personalized=false.
 */
export function rankForYou<T extends RecommendableApp>(
  catalog: T[],
  history: ForYouHistory,
  locale: TrustLocale,
  limit: number = FOR_YOU_LIMIT,
  now: number = Date.now(),
): ForYouResult<T> {
  const bySlug = new Map(catalog.map((app) => [app.slug, app]));
  const categoryAffinity = new Map<string, number>();
  const languageAffinity = new Map<string, number>();
  const historySlugs = new Set<string>();

  const addHistory = (slugs: string[], weight: number) => {
    for (const slug of slugs) {
      const app = bySlug.get(slug);
      if (!app || historySlugs.has(slug)) continue;
      historySlugs.add(slug);
      categoryAffinity.set(app.category, (categoryAffinity.get(app.category) ?? 0) + weight);
      for (const code of languageSet(app.languages)) {
        languageAffinity.set(code, (languageAffinity.get(code) ?? 0) + weight);
      }
    }
  };
  addHistory(history.favoriteSlugs, FAVORITE_WEIGHT);
  addHistory(history.recentSlugs, RECENT_WEIGHT);

  const organic = catalog.filter((app) => !app.paidPlacement);
  if (historySlugs.size === 0) {
    return {
      apps: [...organic].sort((a, b) => compareByTrust(a.trust, b.trust, locale, now)).slice(0, limit),
      personalized: false,
    };
  }

  const languageScore = (app: RecommendableApp): number => {
    let score = 0;
    for (const code of languageSet(app.languages)) score += languageAffinity.get(code) ?? 0;
    return score;
  };

  const apps = organic
    .filter((app) => !historySlugs.has(app.slug))
    .sort((a, b) => {
      const tier = trustTier(a.trust) - trustTier(b.trust);
      if (tier !== 0) return tier;
      const category =
        (categoryAffinity.get(b.category) ?? 0) - (categoryAffinity.get(a.category) ?? 0);
      if (category !== 0) return category;
      const langs = languageScore(b) - languageScore(a);
      if (langs !== 0) return langs;
      return compareByTrust(a.trust, b.trust, locale, now);
    })
    .slice(0, limit);
  return { apps, personalized: true };
}
