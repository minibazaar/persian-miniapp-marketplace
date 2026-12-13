/**
 * Trust Framework product statuses (13 Dec 2026).
 * Exactly one status per product, derived only from recorded
 * evidence — payment never influences it:
 * - warning: open user report / risk signal under review
 * - security: passed all six security checks (green check)
 * - identity: developer identity verified (no green check yet)
 * - unverified: everything else, labelled honestly
 */
import type { MarketplaceApp } from '../types';
import { securityStatus, verificationDate } from './catalog';
import { resolveDeveloper } from './safety';

export type TrustStatus = 'identity' | 'security' | 'unverified' | 'warning';

export function trustStatus(app: MarketplaceApp): TrustStatus {
  if (securityStatus(app) === 'reported') return 'warning';
  if (app.security?.greenCheck) return 'security';
  if (resolveDeveloper(app).verified) return 'identity';
  return 'unverified';
}

/** Next scheduled re-review: 30 days after the last check. */
export function nextReviewDate(app: MarketplaceApp): string {
  const { date } = verificationDate(app);
  return new Date(Date.parse(date) + 30 * 24 * 60 * 60 * 1000).toISOString();
}
