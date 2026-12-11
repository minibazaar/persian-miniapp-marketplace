/**
 * Green check (تیک سبز امنیتی) — MiniBazaar's security badge.
 *
 * A listed app earns the green check only when it passes EVERY
 * security step in the directory's pipeline:
 *
 * 1. link_valid        — username is a valid Telegram username and the
 *                        listing link is an https t.me URL for exactly
 *                        that username (no shorteners, no look-alikes).
 * 2. scan_clean        — name/descriptions/features contain no scam
 *                        phrasing at all: neither hard drainer patterns
 *                        nor soft flags (airdrop/earn/bonus claims…).
 * 3. bot_verified      — the Telegram Bot API confirmed the username
 *                        exists and is a bot (stored flag, refreshed at
 *                        submission, approval and server boot).
 * 4. no_reports        — zero confirmed (admin-approved) scam reports
 *                        against the username.
 * 5. no_impersonation  — the username does not imitate another catalog
 *                        app or a known brand (edit distance / fold).
 * 6. screenshots_valid — every screenshot URL is auditable (https,
 *                        non-shortener, or a MiniBazaar static asset).
 *
 * The badge is computed on read from live data, so it appears and
 * disappears automatically as an app's facts change (e.g. a confirmed
 * scam report removes it immediately).
 */
import { findImpersonation } from './scam-risk.js';
import {
  isValidBotLink,
  isValidScreenshotUrl,
  isValidTelegramUsername,
  scanSubmissionText,
} from './security.js';
import type { SecurityBadge, SecurityStepKey } from './types.js';

export interface GreenCheckInput {
  username: string;
  link: string;
  nameFa: string;
  nameEn: string;
  shortFa: string;
  shortEn: string;
  descriptionFa: string;
  descriptionEn: string;
  nameAr: string;
  shortAr: string;
  descriptionAr: string;
  featuresAr: string[];
  featuresEn: string[];
  featuresFa: string[];
  screenshots: string[];
  /** Stored Bot-API verification flag. */
  botVerified: boolean;
}

export interface GreenCheckContext {
  /** Confirmed scam-report count for this username. */
  reportCount: number;
  /** All catalog usernames (for the impersonation check). */
  catalogUsernames: readonly string[];
}

const STEP_KEYS: SecurityStepKey[] = [
  'link_valid',
  'scan_clean',
  'bot_verified',
  'no_reports',
  'no_impersonation',
  'screenshots_valid',
];

/** Computes the green-check badge for one app. Pure and synchronous. */
export function computeSecurityBadge(
  app: GreenCheckInput,
  context: GreenCheckContext,
): SecurityBadge {
  const scan = scanSubmissionText(
    app.nameFa,
    app.nameEn,
    app.nameAr,
    app.shortFa,
    app.shortEn,
    app.shortAr,
    app.descriptionFa,
    app.descriptionEn,
    app.descriptionAr,
    ...app.featuresFa,
    ...app.featuresAr,
    ...app.featuresEn,
  );

  const passed: Record<SecurityStepKey, boolean> = {
    link_valid:
      isValidTelegramUsername(app.username) && isValidBotLink(app.username, app.link),
    scan_clean: scan.hard.length === 0 && scan.soft.length === 0,
    bot_verified: app.botVerified,
    no_reports: context.reportCount === 0,
    no_impersonation: findImpersonation(app.username, context.catalogUsernames) === null,
    screenshots_valid: app.screenshots.every((url) => isValidScreenshotUrl(url)),
  };

  const steps = STEP_KEYS.map((key) => ({ key, passed: passed[key] }));
  // checkedAt/scanCount describe the recorded scan history; the
  // store fills them in from security_scans (null/0 = no scan yet).
  return { greenCheck: steps.every((step) => step.passed), steps, checkedAt: null, scanCount: 0 };
}
