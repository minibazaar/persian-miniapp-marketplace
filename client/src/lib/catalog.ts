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
import { appSupportsLang, nativeTier } from './lang';
import { getPrerenderData } from './prerender';
import { resolveDataSafety, resolveDeveloper, resolvePricing } from './safety';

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
 * tops, home recommendations and the "popular" sort. Paid
 * placement never contributes. Components (documented on the
 * /trust methodology page; mirrored in server/src/trust.ts):
 * - green check: 30
 * - real engagement: up to 25 from monthly users (log scale)
 * - real reviews: up to 15 (average × confidence from count)
 * - locale depth: 5 when the listing carries text in the UI language
 * - upvotes: up to 5
 * - profile completeness: up to 10 (description length 3,
 *   screenshots 3, language count 2, developer info 2)
 * - freshness: up to 10 (recency of the latest security re-check
 *   or listing update)
 *
 * SECURITY GATE: ordering is tiered — green-check apps always sort
 * above non-green apps on trust surfaces, regardless of points.
 * The score only orders apps within their tier.
 */
export const TRUST_WEIGHTS = {
  greenCheck: 30,
  users: 25,
  reviews: 15,
  localeText: 5,
  upvotes: 5,
  completeness: 10,
  freshness: 10,
} as const;

/** Placeholder developer names that earn no completeness points. */
const GENERIC_DEVELOPER_NAMES = new Set(['توسعه‌دهنده مستقل', 'independent developer', 'unknown']);

/** Profile completeness (0–10): pure listing facts, never bought. */
export function completenessScore(app: MarketplaceApp): number {
  const longest = Math.max(
    (app.descriptionFa ?? '').trim().length,
    (app.descriptionEn ?? '').trim().length,
    (app.descriptionAr ?? '').trim().length,
  );
  let score = longest >= 300 ? 3 : longest >= 150 ? 2 : longest >= 60 ? 1 : 0;
  const shots = app.screenshots?.length ?? 0;
  score += shots >= 3 ? 3 : shots >= 1 ? 1 : 0;
  const langs = (app.languages ?? '').split(',').map((code) => code.trim()).filter(Boolean).length;
  score += langs >= 3 ? 2 : langs === 2 ? 1 : 0;
  const developer = resolveDeveloper(app);
  if (developer.name.trim() && !GENERIC_DEVELOPER_NAMES.has(developer.name.trim().toLowerCase())) score += 1;
  if (developer.verified) score += 1;
  return Math.min(TRUST_WEIGHTS.completeness, score);
}

/**
 * Freshness (0–10) from the most recent of the last security
 * re-check and the last listing update:
 * ≤7d → 10, ≤30d → 8, ≤90d → 5, ≤180d → 3, ≤365d → 1, older → 0.
 */
export function freshnessScore(app: MarketplaceApp, now: number = Date.now()): number {
  const candidates = [app.securityCheckedAt ?? app.security?.checkedAt, app.updatedAt]
    .map((value) => (value ? Date.parse(value) : NaN))
    .filter((value) => Number.isFinite(value));
  if (candidates.length === 0) return 0;
  const ageDays = (now - Math.max(...candidates)) / 86_400_000;
  if (ageDays <= 7) return 10;
  if (ageDays <= 30) return 8;
  if (ageDays <= 90) return 5;
  if (ageDays <= 180) return 3;
  if (ageDays <= 365) return 1;
  return 0;
}

export function trustScore(app: MarketplaceApp, locale: Locale): number {
  let score = 0;
  if (app.security?.greenCheck) score += TRUST_WEIGHTS.greenCheck;
  score += Math.min(TRUST_WEIGHTS.users, Math.log10(Math.max(0, app.monthlyUsers) + 1) * (TRUST_WEIGHTS.users / 6));
  const rating = reviewRating(app);
  if (rating !== null) {
    score += (rating / 5) * 10 + Math.min(5, app.reviewCount * 0.5);
  }
  if (appSupportsLang(app, locale) && hasLocaleText(app, locale)) score += TRUST_WEIGHTS.localeText;
  score += Math.min(TRUST_WEIGHTS.upvotes, Math.max(0, app.upvotes) / 20);
  score += completenessScore(app);
  score += freshnessScore(app);
  return Math.round(score * 10) / 10;
}

function hasLocaleText(app: MarketplaceApp, locale: Locale): boolean {
  if (locale === 'ar') return !!(app.nameAr || app.shortAr || app.descriptionAr);
  if (locale === 'en') return !!(app.nameEn || app.descriptionEn);
  return !!app.nameFa;
}

/** Gate tier: green-check apps (0) always outrank non-green apps (1). */
export function trustTier(app: MarketplaceApp): 0 | 1 {
  return app.security?.greenCheck ? 0 : 1;
}

/**
 * Trust-surface ordering: security gate first (green tier above
 * non-green tier, unconditionally), then extended trust score;
 * ties break on real engagement, then slug.
 */
export function byTrustScore(locale: Locale) {
  return (a: MarketplaceApp, b: MarketplaceApp): number =>
    trustTier(a) - trustTier(b) ||
    trustScore(b, locale) - trustScore(a, locale) ||
    b.reviewCount - a.reviewCount ||
    b.monthlyUsers - a.monthlyUsers ||
    a.slug.localeCompare(b.slug);
}

/**
 * Security display tri-state. The server computes it from the
 * green check + open user reports; older payloads without the
 * field fall back to the green check alone (never inventing a
 * "reported" state the server did not send).
 */
export function securityStatus(app: MarketplaceApp): 'verified' | 'unverified' | 'reported' {
  if (app.securityStatus === 'reported' || app.securityStatus === 'verified' || app.securityStatus === 'unverified') {
    return app.securityStatus;
  }
  if ((app.openReportCount ?? 0) > 0) return 'reported';
  return app.security?.greenCheck ? 'verified' : 'unverified';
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

/* ---------------- discovery rankings (pass 2) ----------------
 * All lists are organic: paid placements never appear. Every
 * metric is a real recorded count (0 when the server has no
 * events); apps without the underlying data are excluded rather
 * than ranked on invented numbers.
 */

/** Real 7-day activity: recorded views + recorded clicks. */
export function activity7d(app: MarketplaceApp): number {
  return (app.views7d ?? 0) + (app.clicks7d ?? 0);
}

/** Trending: 7-day activity desc, trust breaks ties. */
/** Native-first tiering for featured/popular surfaces: apps native
 * to the UI language order before merely-supporting/global apps;
 * the section's own metric orders within each tier. Payment
 * never contributes (paid placements are excluded by callers). */
export function byNativeFirst(locale: Locale) {
  return (a: MarketplaceApp, b: MarketplaceApp): number => nativeTier(a, locale) - nativeTier(b, locale);
}

export function trendingApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  const byTrust = byTrustScore(locale);
  return apps
    .filter((app) => !isPaidPlacement(app) && activity7d(app) > 0)
    .sort((a, b) => byNativeFirst(locale)(a, b) || activity7d(b) - activity7d(a) || byTrust(a, b));
}

/** Most used: all-time recorded clicks desc, trust breaks ties. */
export function mostUsedApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  const byTrust = byTrustScore(locale);
  return apps
    .filter((app) => !isPaidPlacement(app) && (app.clickCount ?? 0) > 0)
    .sort((a, b) => byNativeFirst(locale)(a, b) || (b.clickCount ?? 0) - (a.clickCount ?? 0) || byTrust(a, b));
}

/** Top rated: real review average desc, then review count, then trust. */
export function topRatedApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  const byTrust = byTrustScore(locale);
  return apps
    .filter((app) => !isPaidPlacement(app) && app.reviewCount >= 1 && app.reviewAverage !== null)
    .sort(
      (a, b) =>
        byNativeFirst(locale)(a, b) ||
        (b.reviewAverage ?? 0) - (a.reviewAverage ?? 0) ||
        b.reviewCount - a.reviewCount ||
        byTrust(a, b),
    );
}

/** Verified strip: security status 'verified', trust order. */
export function verifiedApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps
    .filter((app) => !isPaidPlacement(app) && securityStatus(app) === 'verified')
    .sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}

/**
 * Editor's Choice: the admin-set `editorChoice` flag only.
 * Reported apps and currently-paid placements are excluded so a
 * paid slot can never look like an editorial pick.
 */
export function editorChoiceApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps
    .filter(
      (app) =>
        app.editorChoice === true &&
        !isPaidPlacement(app) &&
        securityStatus(app) !== 'reported',
    )
    .sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}

/** "Useful Mini Apps" editorial collection: everyday-utility picks
 * (admin-editable usefulPick flag). Editorial only — payment never
 * buys a place here, same rule as Editor's Choice. */
export function usefulApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps
    .filter(
      (app) =>
        app.usefulPick === true &&
        !isPaidPlacement(app) &&
        securityStatus(app) !== 'reported',
    )
    .sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}

/** Trust ranking: every organic app in trust order. */
export function trustRankingApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps.filter((app) => !isPaidPlacement(app)).sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}

/**
 * "Free, no in-app payments": only apps the editors explicitly
 * marked `hasPayments: 'no'` (verified no in-app payments).
 * 'unknown' never appears here — payment status is not guessed.
 * Paid placements and reported apps are excluded, trust order.
 */
export function freeNoPaymentApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps
    .filter(
      (app) =>
        app.hasPayments === 'no' &&
        !isPaidPlacement(app) &&
        securityStatus(app) !== 'reported',
    )
    .sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}

/**
 * Beginner-friendly: the editorial `beginnerFriendly` flag
 * (simple apps that need no wallet or prior knowledge). Labelled
 * editorial wherever shown; payment never buys a place here.
 */
export function beginnerApps(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps
    .filter(
      (app) =>
        app.beginnerFriendly === true &&
        !isPaidPlacement(app) &&
        securityStatus(app) !== 'reported',
    )
    .sort((a, b) => byNativeFirst(locale)(a, b) || byTrustScore(locale)(a, b));
}
