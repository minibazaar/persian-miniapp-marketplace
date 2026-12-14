/**
 * Scam-risk scoring engine for the public scam-check tool.
 *
 * Pure functions only — the store gathers facts (blocklist reports,
 * catalog listing, catalog usernames) and this module turns them into a
 * 0–100 risk score (higher = riskier), a level, and an explainable
 * factor list. The client localizes factor keys; `data` carries the
 * interpolation values (counts, imitated username, dates).
 */

import type { ScamRiskFactor, ScamRiskLevel } from './types.js';

/** Categories a public scam report can claim. */
export const SCAM_REPORT_CATEGORIES = [
  'drainer',
  'seed-ask',
  'fake-support',
  'fake-giveaway',
  'impersonation',
  'other',
] as const;

export type ScamReportCategory = (typeof SCAM_REPORT_CATEGORIES)[number];

/**
 * Well-known Telegram-ecosystem usernames that impersonators commonly
 * clone. Kept modest and factual: official platform/brand handles only.
 * A close-but-not-exact match against one of these is a strong signal.
 */
export const KNOWN_BRAND_USERNAMES: readonly string[] = [
  'telegram',
  'wallet',
  'tonkeeper',
  'toncoin',
  'notcoin',
  'hamster_kombat',
  'dogs_community',
  'catsgang',
  'blumcryptobot',
  'major',
  'pocketfi',
  'tapswap',
  'xempire',
  'memefi',
  'yescoin',
  'gemz',
  'vertus',
  'hotwallet',
  'binance',
  'okx',
  'bybit',
  'kucoin',
  'trustwallet',
  'metamask',
  'phantom',
  'getgems',
  'fragment',
  'durov',
  'telegramtips',
  'premiumbot',
  'stickers',
  'gif',
  'vote',
  'quizbot',
  'gamee',
  'cryptobot',
  'send',
  'xrocket',
  'tribute',
  'donate',
];

/** Username tokens that correlate with impersonation/scam bots. */
const RISKY_TOKENS: readonly string[] = [
  'support',
  'official',
  'admin',
  'free',
  'gift',
  'airdrop',
  'giveaway',
  'verify',
  'wallet',
  'bonus',
  'claim',
  'prize',
  'reward',
  'helpdesk',
  'security',
  'recovery',
  'unlock',
  'mint',
  'presale',
  'double',
];

/** Demo usernames seeded for education; never shown on the warnings wall. */
export const DEMO_SCAM_USERNAMES: ReadonlySet<string> = new Set([
  'example_scam_bot',
  'fake_prize_claim',
]);

export interface ParsedUsername {
  ok: boolean;
  /** Normalized username (lowercase, no @, no link parts) when ok. */
  username: string;
  /** Machine-readable error code when not ok. */
  error?: 'empty' | 'not_telegram_link' | 'invalid_username';
}

const USERNAME_RE = /^[a-z][a-z0-9_]{3,31}$/;

/**
 * Normalizes user input — plain username, @username, or any t.me link
 * (t.me/name, t.me/name/app, https://t.me/name?start=...) — to the bare
 * Telegram username. Non-Telegram URLs are rejected so the tool never
 * silently checks the wrong thing.
 */
export function parseTelegramUsername(input: string): ParsedUsername {
  const raw = input.trim();
  if (!raw) return { ok: false, username: '', error: 'empty' };

  let candidate = raw;
  const looksLikeUrl = /^(https?:\/\/)?(www\.)?[^/\s]+\.[a-z]{2,}(\/\S*)?$/i.test(raw);
  if (looksLikeUrl) {
    const hostMatch = raw.match(/^(?:https?:\/\/)?(?:www\.)?([^/\s]+)(?:\/(\S*))?$/i);
    const host = (hostMatch?.[1] ?? '').toLowerCase();
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
      return { ok: false, username: '', error: 'not_telegram_link' };
    }
    candidate = (hostMatch?.[2] ?? '').split(/[/?#]/)[0] ?? '';
    // t.me/+invite and t.me/joinchat/... are invite links, not usernames.
    if (!candidate || candidate.startsWith('+') || candidate.toLowerCase() === 'joinchat') {
      return { ok: false, username: '', error: 'invalid_username' };
    }
  } else {
    candidate = raw.replace(/^@+/, '').split(/[/?#\s]/)[0] ?? '';
  }

  const username = candidate.toLowerCase();
  if (!USERNAME_RE.test(username)) {
    return { ok: false, username: '', error: 'invalid_username' };
  }
  return { ok: true, username };
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

const HOMOGLYPHS: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  '$': 's',
};

/**
 * Folds a username for lookalike comparison: digit/letter homoglyphs
 * collapse (0→o, 1→l, …), underscores drop out, and the common
 * "rn"→"m" / "vv"→"w" visual tricks normalize. Two usernames with the
 * same folded form are visual clones even at edit distance > 2.
 */
export function foldUsername(username: string): string {
  let folded = '';
  for (const ch of username.toLowerCase()) {
    if (ch === '_') continue;
    folded += HOMOGLYPHS[ch] ?? ch;
  }
  return folded.replace(/rn/g, 'm').replace(/vv/g, 'w');
}

export interface ImpersonationMatch {
  /** The genuine username being imitated. */
  target: string;
  /** Edit distance on the lowercased usernames (0 when only the fold matches). */
  distance: number;
  /** True when the folded forms are identical (visual clone). */
  foldedEqual: boolean;
  /** True when the target is a known brand rather than a catalog app. */
  isBrand: boolean;
}

/**
 * Finds the closest genuine username (catalog or known brand) that the
 * checked name imitates. Exact matches return null — the name IS the
 * genuine one. A match needs edit distance ≤ 2 or an identical folded
 * form, and the checked name must not be a strict prefix/suffix
 * extension of a very short target (avoids flagging every "ton*" name).
 */
export function findImpersonation(
  username: string,
  catalogUsernames: readonly string[],
): ImpersonationMatch | null {
  // Telegram usernames are case-insensitive: @BlumCryptoBot IS the
  // brand-listed @blumcryptobot and @PremiumBot IS @premiumbot.
  // Comparing raw case flagged both as impersonating themselves
  // (folded forms match, exact-match check did not) and inflated
  // edit distances for every mixed-case catalog username.
  const normalized = username.toLowerCase();
  const folded = foldUsername(normalized);
  let best: ImpersonationMatch | null = null;

  const consider = (target: string, isBrand: boolean) => {
    const normalizedTarget = target.toLowerCase();
    if (normalizedTarget === normalized) return;
    const foldedEqual = foldUsername(normalizedTarget) === folded;
    const distance = levenshtein(normalized, normalizedTarget);
    if (!foldedEqual && distance > 2) return;
    // A much longer name that merely starts with a short brand is a
    // different product, not a clone ("tonkeeper" vs "tonkeeperx" is
    // distance 1 and stays flagged; "ton" vs "tonkeeper" is not).
    if (!foldedEqual && Math.abs(username.length - target.length) > 2) return;
    const candidate: ImpersonationMatch = { target, distance, foldedEqual, isBrand };
    if (
      !best ||
      (candidate.foldedEqual && !best.foldedEqual) ||
      (candidate.foldedEqual === best.foldedEqual && candidate.distance < best.distance)
    ) {
      best = candidate;
    }
  };

  for (const target of catalogUsernames) consider(target, false);
  for (const target of KNOWN_BRAND_USERNAMES) consider(target, true);
  return best;
}

export interface ScamRiskFacts {
  username: string;
  /** Confirmed blocklist reports for this username (approved only). */
  reports: Array<{ reason: string; category: string; createdAt: string }>;
  /** Catalog listing facts when the username is listed, else null. */
  app: {
    /** Security green check (all six steps pass at last check). */
    greenCheck: boolean;
    rating: number;
    reviewCount: number;
    reviewAverage: number | null;
    monthlyUsers: number;
    createdAt: string;
  } | null;
  /** All catalog usernames (for impersonation comparison). */
  catalogUsernames: readonly string[];
  /** Injectable clock for tests. */
  now?: number;
}

export interface ScamRiskResult {
  score: number;
  level: ScamRiskLevel;
  factors: ScamRiskFactor[];
  impersonation: ImpersonationMatch | null;
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Maps an indicator-only score to the three-state level. A score of
 * 100 is reserved for confirmed reports (set by scoreScamRisk, never
 * reached by indicators alone in practice); any positive indicator
 * total is 'risk-indicators'; zero means no evidence either way —
 * 'no-known-reports', which is explicitly not a safety claim.
 */
export function levelForScore(score: number): ScamRiskLevel {
  if (score >= 100) return 'confirmed-scam';
  if (score > 0) return 'risk-indicators';
  return 'no-known-reports';
}

function ageDays(createdAt: string, now: number): number {
  const t = Date.parse(createdAt);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((now - t) / 86_400_000));
}

/**
 * Scores a username from gathered facts. Every point is explained by a
 * factor so the UI can show the full breakdown — no black box.
 *
 * Trust-pass semantics (11 Dec 2026):
 * - Risk points come only from evidence factors (reports,
 *   impersonation, username heuristics, poor real reviews, brand-new
 *   listing). Simply not being listed on MiniBazaar adds NO points.
 * - Positive signals (catalog listing, green check, good reviews,
 *   established listing, large user base) are shown as 0-point
 *   factors: they inform, but never subtract from — and so can never
 *   zero out — real risk indicators.
 */
export function scoreScamRisk(facts: ScamRiskFacts): ScamRiskResult {
  const now = facts.now ?? Date.now();
  const factors: ScamRiskFactor[] = [];
  const username = facts.username;

  // 1) Confirmed reports dominate everything.
  if (facts.reports.length > 0) {
    const latest = facts.reports[0];
    factors.push({
      key: 'confirmed_report',
      points: 100,
      data: {
        count: facts.reports.length,
        reason: latest.reason,
        category: latest.category,
        date: latest.createdAt,
      },
    });
    return { score: 100, level: 'confirmed-scam', factors, impersonation: null };
  }

  let score = 0;

  if (facts.app) {
    // 2) Listed in the catalog: informational only, no baseline.
    factors.push({ key: 'in_catalog', points: 0 });
    const app = facts.app;

    if (app.greenCheck) {
      factors.push({ key: 'green_check', points: 0 });
    } else {
      factors.push({ key: 'no_green_check', points: 0 });
    }

    if (app.reviewCount >= 10) {
      factors.push({ key: 'many_reviews', points: 0, data: { count: app.reviewCount } });
    } else if (app.reviewCount === 0) {
      // No reviews yet is absence of evidence, not evidence of risk.
      factors.push({ key: 'no_reviews', points: 0 });
    }

    const avg = app.reviewAverage;
    if (avg !== null && avg >= 4.5 && app.reviewCount >= 3) {
      factors.push({ key: 'high_rating', points: 0, data: { rating: avg } });
    } else if (avg !== null && avg < 3) {
      score += 10;
      factors.push({ key: 'low_rating', points: 10, data: { rating: avg } });
    } else if (app.rating > 0 && app.rating < 3) {
      score += 6;
      factors.push({ key: 'low_rating', points: 6, data: { rating: app.rating } });
    }

    const days = ageDays(app.createdAt, now);
    if (days >= 90) {
      factors.push({ key: 'established_listing', points: 0, data: { days } });
    } else if (days < 14) {
      // A recent listing is context, not a risk indicator by itself.
      factors.push({ key: 'new_listing', points: 0, data: { days } });
    }

    // No "large user base" factor: monthly-user counts were seed
    // inventions, purged 13 Dec 2026 — never evidence of safety.
  } else {
    // 3) Unknown to MiniBazaar: neither listed nor reported. Absence
    // from the catalog is not evidence of risk, so it adds no points;
    // the factor only explains the limits of what we know.
    factors.push({ key: 'not_in_catalog', points: 0 });
  }

  // 4) Impersonation of a catalog app or known brand.
  const impersonation = facts.app ? null : findImpersonation(username, facts.catalogUsernames);
  if (impersonation) {
    const points = impersonation.foldedEqual || impersonation.distance <= 1 ? 35 : 25;
    score += points;
    factors.push({
      key: impersonation.isBrand ? 'impersonates_brand' : 'impersonates_app',
      points,
      data: { target: impersonation.target, distance: impersonation.distance },
    });
  }

  // 5) Username heuristics (apply to listed apps too, but a listed app
  // with a risky token is usually a legit product name — half weight).
  const tokenHits = RISKY_TOKENS.filter((token) => username.includes(token));
  if (tokenHits.length > 0) {
    const per = facts.app ? 2 : 5;
    const points = Math.min(per * tokenHits.length, facts.app ? 8 : 20);
    score += points;
    factors.push({ key: 'risky_tokens', points, data: { tokens: tokenHits.join(', ') } });
  }

  const digitCount = (username.match(/\d/g) ?? []).length;
  if (digitCount >= 4) {
    score += 4;
    factors.push({ key: 'many_digits', points: 4, data: { count: digitCount } });
  }
  const underscoreCount = (username.match(/_/g) ?? []).length;
  if (underscoreCount >= 3) {
    score += 3;
    factors.push({ key: 'many_underscores', points: 3, data: { count: underscoreCount } });
  }
  if (username.length > 25) {
    score += 2;
    factors.push({ key: 'long_username', points: 2, data: { length: username.length } });
  }

  const finalScore = clampScore(score);
  return { score: finalScore, level: levelForScore(finalScore), factors, impersonation };
}
