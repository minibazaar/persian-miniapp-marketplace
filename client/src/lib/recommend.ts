/**
 * Client mirror of the server recommendation ranking
 * (server/src/recommend.ts), used only as a fallback when the
 * recommendations endpoint is unreachable (e.g. the API is still
 * waking) — the catalog is fully client-available, so the home
 * page can rank locally with identical rules:
 * security gate first, paid placements excluded, then category /
 * language affinity from the user's own favorites + recent views,
 * then trust ordering. `personalized` is false without history.
 */
import type { Locale } from '../i18n';
import type { MarketplaceApp } from '../types';
import { byTrustScore, isPaidPlacement, trustTier } from './catalog';

function languageSet(languages: string): Set<string> {
  return new Set(
    languages
      .split(',')
      .map((code) => code.trim().toLowerCase())
      .filter(Boolean),
  );
}

export interface ForYouResult {
  apps: MarketplaceApp[];
  personalized: boolean;
}

export function rankForYouLocal(
  catalog: MarketplaceApp[],
  history: { favorites: string[]; recent: string[] },
  locale: Locale,
  limit = 8,
): ForYouResult {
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
  addHistory(history.favorites, 3);
  addHistory(history.recent, 2);

  const organic = catalog.filter((app) => !isPaidPlacement(app));
  if (historySlugs.size === 0) {
    return { apps: [...organic].sort(byTrustScore(locale)).slice(0, limit), personalized: false };
  }

  const languageScore = (app: MarketplaceApp): number => {
    let score = 0;
    for (const code of languageSet(app.languages)) score += languageAffinity.get(code) ?? 0;
    return score;
  };

  const apps = organic
    .filter((app) => !historySlugs.has(app.slug))
    .sort(
      (a, b) =>
        trustTier(a) - trustTier(b) ||
        (categoryAffinity.get(b.category) ?? 0) - (categoryAffinity.get(a.category) ?? 0) ||
        languageScore(b) - languageScore(a) ||
        byTrustScore(locale)(a, b),
    )
    .slice(0, limit);
  return { apps, personalized: true };
}
