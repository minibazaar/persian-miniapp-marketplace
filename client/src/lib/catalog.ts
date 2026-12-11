/**
 * Catalog trust/discovery derivations (workstreams C+D+E).
 *
 * Everything here is derived from fields the API already sends —
 * nothing is invented:
 * - Paid placement: an active paid window (`heroUntil`,
 *   `categoryTopUntil`, or `featuredUntil` on a featured app).
 *   A featured app with no paid window is an editorial pick.
 * - Reviews: `reviewCount` / `reviewAverage` only. The curated
 *   `rating` field is never presented as user reviews.
 * - Purchases: a set price, or any true payment signal in the
 *   data-safety disclosure (Stars/TON/card in-app purchases).
 * - Wallet: the data-safety `walletConnect` signal; 'unknown'
 *   stays unknown and matches neither wallet filter.
 * - Verification date: a per-app `security.checkedAt` when the
 *   server sends one; otherwise the catalog snapshot date
 *   (prerender `refreshedAt`), labelled as a catalog-wide run.
 *   The server recomputes the badge on every request, so the
 *   live-fetch date is the render date when no snapshot exists.
 */
import type { Locale } from '../i18n';
import type { MarketplaceApp } from '../types';
import { appSupportsLang } from './lang';
import { getPrerenderData } from './prerender';
import { resolveDataSafety, resolvePricing } from './safety';

function windowActive(until: string | null | undefined): boolean {
  return !!until && Date.parse(until) > Date.now();
}

/** True when the app currently occupies a paid placement. */
export function isPaidPlacement(app: MarketplaceApp): boolean {
  return (
    windowActive(app.heroUntil) ||
    windowActive(app.categoryTopUntil) ||
    (app.featured && windowActive(app.featuredUntil))
  );
}

/** True when the app is featured editorially (no paid window). */
export function isEditorialPick(app: MarketplaceApp): boolean {
  return app.featured && !windowActive(app.featuredUntil) && !windowActive(app.heroUntil) && !windowActive(app.categoryTopUntil);
}

/** Real user-review average, or null when there are no reviews. */
export function reviewRating(app: MarketplaceApp): number | null {
  if (!app.reviewCount || app.reviewCount <= 0) return null;
  return app.reviewAverage ?? null;
}

export type WalletState = 'required' | 'none' | 'unknown';

/** Wallet-connect state from the data-safety signal. */
export function walletState(app: MarketplaceApp): WalletState {
  const signal = resolveDataSafety(app).walletConnect;
  if (signal === true) return 'required';
  if (signal === false) return 'none';
  return 'unknown';
}

/**
 * True when the app is known to take in-app payments (a set price
 * or a true Stars/TON/card payment signal). Apps are free to open;
 * this flags purchases inside the app, derived from existing data.
 */
export function hasPurchases(app: MarketplaceApp): boolean {
  const pricing = resolvePricing(app);
  if (pricing.stars !== null || pricing.ton !== null) return true;
  const payments = resolveDataSafety(app).payments;
  return !!payments && (payments.stars === true || payments.ton === true || payments.card === true);
}

/**
 * Date of the verification run behind the green check.
 * Per-app when the server provides it; otherwise the catalog
 * snapshot date (global — callers must label it as such).
 */
export function verificationDate(app?: MarketplaceApp): { date: string; perApp: boolean } {
  const perApp = app?.security?.checkedAt ?? app?.securityCheckedAt;
  if (perApp) return { date: perApp, perApp: true };
  const snapshot = getPrerenderData()?.refreshedAt;
  if (snapshot) return { date: snapshot, perApp: false };
  return { date: new Date().toISOString(), perApp: false };
}

/**
 * Trust-weighted catalog score (0–100), used by charts, category
 * tops and the "popular" sort tiebreak. Paid placement never
 * contributes. Components (documented on the charts page):
 * - green check: 40
 * - real engagement: up to 30 from monthly users (log scale)
 * - real reviews: up to 20 (average × confidence from count)
 * - locale depth: 5 when the listing carries text in the UI
 *   language beyond the fallback (fa/ar usefulness)
 * - upvotes: up to 5
 */
export function trustScore(app: MarketplaceApp, locale: Locale): number {
  let score = 0;
  if (app.security?.greenCheck) score += 40;
  score += Math.min(30, Math.log10(Math.max(0, app.monthlyUsers) + 1) * 5);
  const rating = reviewRating(app);
  if (rating !== null) {
    score += (rating / 5) * 14 + Math.min(6, app.reviewCount * 0.6);
  }
  if (appSupportsLang(app, locale) && hasLocaleText(app, locale)) score += 5;
  score += Math.min(5, Math.max(0, app.upvotes) / 20);
  return Math.round(score * 10) / 10;
}

function hasLocaleText(app: MarketplaceApp, locale: Locale): boolean {
  if (locale === 'ar') return !!(app.nameAr || app.shortAr || app.descriptionAr);
  if (locale === 'en') return !!(app.nameEn || app.descriptionEn);
  return !!app.nameFa;
}

/** Trust-score ordering; ties break on real engagement, then name. */
export function byTrustScore(locale: Locale) {
  return (a: MarketplaceApp, b: MarketplaceApp): number =>
    trustScore(b, locale) - trustScore(a, locale) ||
    b.reviewCount - a.reviewCount ||
    b.monthlyUsers - a.monthlyUsers ||
    a.slug.localeCompare(b.slug);
}

/**
 * Small-category handling (catalog balance): a category with a
 * single app is hidden from category browsing and its apps are
 * folded into a broader category until it reaches 2+ apps.
 * App pages and the category URL itself stay reachable.
 */
export const MERGED_CATEGORY_SLUGS: Record<string, string> = {
  music: 'entertainment',
  news: 'entertainment',
};

export const MIN_VISIBLE_CATEGORY_APPS = 2;

/** Category slugs whose apps fold into `slug` while they are tiny. */
export function mergedInto(slug: string): string[] {
  return Object.entries(MERGED_CATEGORY_SLUGS)
    .filter(([, target]) => target === slug)
    .map(([source]) => source);
}
