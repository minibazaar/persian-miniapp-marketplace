/**
 * Trust-weighted ranking + security tri-state (workstreams 5+6).
 *
 * The trust score (0–100) orders MiniBazaar's organic trust
 * surfaces: charts, the "popular" sort, home recommendations and
 * similar-app lists. Paid placement contributes 0 points and paid
 * apps are excluded from those surfaces by the client; this module
 * never reads any paid-window field.
 *
 * SECURITY GATE (hard rule): the green check is an independent
 * gate, not just points. Green apps form the top tier and every
 * non-green app sorts below every green app on trust surfaces, no
 * matter how many completeness/freshness/engagement points it has.
 * Within each tier, apps sort by the extended trust score.
 *
 * Score components (total 100, mirrored in client/src/lib/catalog.ts
 * and documented on the /trust methodology page):
 * - green check:            40  (all 6 security steps pass)
 * - real reviews:           20  approved-review average × count confidence
 * - locale text depth:       5  listing carries text in the UI language
 * - profile completeness:   20  description length (6) + screenshots (6)
 *                               + language count (4) + developer info (4)
 * - freshness:              15  recency of the latest of (last security
 *                               re-check, last listing update)
 * Seed-era monthly-user/upvote counts were removed 13 Dec 2026
 * (user decision): they were invented, so they earn no points.
 */
import { GENERIC_DEVELOPER_NAMES } from './data-safety.js';

export const TRUST_WEIGHTS = {
  greenCheck: 40,
  reviews: 20,
  localeText: 5,
  completeness: 20,
  freshness: 15,
} as const;

export type TrustLocale = 'fa' | 'ar' | 'en';

/** Display tri-state for an app's security standing. */
export type SecurityStatus = 'verified' | 'unverified' | 'reported';

/**
 * Derives the display tri-state. An open (pending, unresolved) user
 * report overrides both other states until an admin resolves it —
 * "reported" means reports are under review, never that guilt is
 * established. Otherwise a passing green check is "verified" and
 * anything else (checks not passed or not yet run) is "unverified".
 */
export function deriveSecurityStatus(
  greenCheck: boolean,
  openReportCount: number,
  confirmedReportCount = 0,
): SecurityStatus {
  // One anonymous pending report must not publicly flip an app to
  // "reported" (griefing): it takes a confirmed report or at least
  // two independent open reports.
  if (confirmedReportCount > 0 || openReportCount >= 2) return 'reported';
  return greenCheck ? 'verified' : 'unverified';
}

export interface TrustScoreInput {
  greenCheck: boolean;
  monthlyUsers: number;
  reviewCount: number;
  /** Approved-review average, null when there are no real reviews. */
  reviewAverage: number | null;
  upvotes: number;
  descriptionFa: string;
  descriptionEn: string;
  descriptionAr: string;
  screenshotCount: number;
  /** Comma-separated UI language codes the app supports. */
  languages: string;
  developer: string;
  /** True when the developer claimed the listing (owner linked). */
  developerVerified: boolean;
  /** Listing text presence per site language (locale-depth input). */
  localeText: Record<TrustLocale, boolean>;
  /** Whether the app's UI supports the given locale. */
  supportsLocale: Record<TrustLocale, boolean>;
  /** Last listing content edit (ISO). */
  updatedAt: string;
  /** Last recorded security scan (ISO), null when never scanned. */
  securityCheckedAt: string | null;
}

function languageCount(languages: string): number {
  return languages
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean).length;
}

/**
 * Profile completeness (0–20): how fully the listing describes the
 * app. Pure listing facts — nothing here can be bought.
 * - longest description: ≥300 chars → 3, ≥150 → 2, ≥60 → 1
 * - screenshots: ≥3 → 3, 1–2 → 1
 * - supported languages: ≥3 → 2, 2 → 1
 * - developer info: named (non-placeholder) developer → 1,
 *   claimed/verified developer → +1
 */
export function completenessScore(input: TrustScoreInput): number {
  const longest = Math.max(
    input.descriptionFa.trim().length,
    input.descriptionEn.trim().length,
    input.descriptionAr.trim().length,
  );
  let score = longest >= 300 ? 3 : longest >= 150 ? 2 : longest >= 60 ? 1 : 0;
  score += input.screenshotCount >= 3 ? 3 : input.screenshotCount >= 1 ? 1 : 0;
  const langs = languageCount(input.languages);
  score += langs >= 3 ? 2 : langs === 2 ? 1 : 0;
  const developer = input.developer.trim();
  if (developer && !GENERIC_DEVELOPER_NAMES.has(developer.toLowerCase())) score += 1;
  if (input.developerVerified) score += 1;
  return Math.min(TRUST_WEIGHTS.completeness, score * 2);
}

/**
 * Freshness (0–15) from the most recent of the last security
 * re-check and the last listing update:
 * ≤7d → 10, ≤30d → 8, ≤90d → 5, ≤180d → 3, ≤365d → 1, older → 0.
 * Missing/unparseable dates score 0; future dates count as fresh.
 */
export function freshnessScore(input: TrustScoreInput, now: number = Date.now()): number {
  const candidates = [input.securityCheckedAt, input.updatedAt]
    .map((value) => (value ? Date.parse(value) : NaN))
    .filter((value) => Number.isFinite(value));
  if (candidates.length === 0) return 0;
  const ageDays = (now - Math.max(...candidates)) / 86_400_000;
  if (ageDays <= 7) return 15;
  if (ageDays <= 30) return 12;
  if (ageDays <= 90) return 8;
  if (ageDays <= 180) return 5;
  if (ageDays <= 365) return 2;
  return 0;
}

/** Extended trust score (0–100). Paid placement never contributes. */
export function trustScore(input: TrustScoreInput, locale: TrustLocale, now: number = Date.now()): number {
  let score = 0;
  if (input.greenCheck) score += TRUST_WEIGHTS.greenCheck;
  if (input.reviewAverage !== null && input.reviewCount > 0) {
    score += (input.reviewAverage / 5) * 15 + Math.min(5, input.reviewCount * 0.5);
  }
  if (input.supportsLocale[locale] && input.localeText[locale]) score += TRUST_WEIGHTS.localeText;
  score += completenessScore(input);
  score += freshnessScore(input, now);
  return Math.round(score * 10) / 10;
}

/** Gate tier: green apps (0) always outrank non-green apps (1). */
export function trustTier(input: Pick<TrustScoreInput, 'greenCheck'>): 0 | 1 {
  return input.greenCheck ? 0 : 1;
}

/**
 * Trust-surface ordering: security gate first (green tier above
 * non-green tier, unconditionally), then extended trust score,
 * then real review count and slug for stability.
 */
export function compareByTrust(
  a: TrustScoreInput & { slug: string },
  b: TrustScoreInput & { slug: string },
  locale: TrustLocale,
  now: number = Date.now(),
): number {
  return (
    trustTier(a) - trustTier(b) ||
    trustScore(b, locale, now) - trustScore(a, locale, now) ||
    b.reviewCount - a.reviewCount ||
    a.slug.localeCompare(b.slug)
  );
}
