/**
 * Approximate fiat hints for in-app prices.
 * These are STATIC, clearly-labelled approximations (the UI always
 * says "approximate") — never live exchange rates. One place to update.
 */
import type { Locale } from '../i18n';

/** Approximate USD value of one Telegram Star. */
export const STAR_USD_APPROX = 0.02;
/** Approximate USD value of one TON (static placeholder rate). */
export const TON_USD_APPROX = 5.0;

export function approxUsdForStars(stars: number): number {
  return stars * STAR_USD_APPROX;
}

export function approxUsdForTon(ton: number): number {
  return ton * TON_USD_APPROX;
}

/** "≈ $1.20" with locale digits (Persian numerals for fa). */
export function formatApproxUsd(locale: Locale, usd: number): string {
  const tag = locale === 'fa' ? 'fa-IR' : 'en-US';
  const value = new Intl.NumberFormat(tag, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(usd);
  return `≈ $${value}`;
}
