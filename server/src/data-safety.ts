/**
 * Data-safety facts + developer identity derivation for app payloads.
 *
 * Everything here is derived from data MiniBazaar already holds: the
 * listing text run through the submission security scan, the listing
 * metadata (Mini App or plain bot, screenshot/link URLs) and the
 * green-check pipeline. Nothing is invented: payment flags mean
 * "advertised in the listing text", `walletConnect: 'unknown'` means
 * the listing mentions wallets without advertising a connect flow,
 * and `dataCollected` names only the fields Telegram exposes to Mini
 * Apps (plus 'unknown' for anything beyond that, which MiniBazaar
 * cannot observe).
 */
import { createHash } from 'node:crypto';
import { extractUrls, scanSubmissionText } from './security.js';
import type { DataSafety, SecurityBadge } from './types.js';

export interface DataSafetyInput {
  nameFa: string;
  nameEn: string;
  shortFa: string;
  descriptionFa: string;
  descriptionEn: string;
  featuresFa: string[];
  featuresEn?: string[];
  screenshots: string[];
  isMiniApp: boolean;
}

const STARS_RE = /stars|استارز|⭐/i;
const TON_RE = /\bton\b|toncoin|تون‌کوین|تون کوین/i;
const CARD_RE = /stripe|card payment|کارت بانکی|پرداخت آنلاین|پرداخت با کارت/i;
const WALLET_MENTION_RE = /wallet|کیف پول|tonconnect/i;

export function computeDataSafety(
  app: DataSafetyInput,
  security: SecurityBadge,
): DataSafety {
  const texts = [
    app.nameFa,
    app.nameEn,
    app.shortFa,
    app.descriptionFa,
    app.descriptionEn,
    ...app.featuresFa,
    ...(app.featuresEn ?? []),
  ];
  const combined = texts.join('\n');
  const scan = scanSubmissionText(...texts);

  const walletConnect: boolean | 'unknown' = scan.soft.includes('wallet_connect')
    ? true
    : WALLET_MENTION_RE.test(combined)
      ? 'unknown'
      : false;

  const externalLinks =
    extractUrls(combined).length > 0 ||
    app.screenshots.some((url) => url.startsWith('https://'));

  return {
    walletConnect,
    seedPhraseAsk: scan.hard.includes('seed_phrase_request'),
    payments: {
      stars: STARS_RE.test(combined),
      ton: TON_RE.test(combined),
      card: CARD_RE.test(combined),
    },
    externalLinks,
    // Telegram exposes the user's id and username to Mini Apps via
    // initData; whether an app stores them (or anything else) is not
    // observable from the listing, hence the trailing 'unknown'.
    dataCollected: app.isMiniApp ? ['telegram_id', 'username', 'unknown'] : ['unknown'],
    greenCheckSteps: security.steps,
  };
}

// ---------------------------------------------------------------------------
// Developer identity
// ---------------------------------------------------------------------------

/**
 * Placeholder developer names shared by unrelated listings. They keep
 * a canonical slug (the SEO workstream generated /developer/<slug>
 * shells for them), but a generic developer page is never marked
 * verified — claiming one app must not "verify" every stranger who
 * shares the placeholder name.
 */
export const GENERIC_DEVELOPER_NAMES = new Set([
  'توسعه‌دهنده مستقل',
  'independent developer',
  'unknown',
]);

/**
 * Persian/Arabic letter-by-letter transliteration for developer
 * slugs. This is the canonical algorithm shared with the SEO
 * workstream (e.g. نیما مدرس → "nima-mdrs", تله‌ران → "tlh-ran",
 * توسعه‌دهنده مستقل → "tvsah-dhndh-mstghl") so API slugs, page
 * URLs and sitemap entries always agree.
 */
const FA_TRANSLITERATION: Record<string, string> = {
  'ا': 'a', 'آ': 'a', 'أ': 'a', 'إ': 'a', 'ٱ': 'a', 'ى': 'a',
  'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch',
  'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z',
  'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't',
  'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'gh', 'ک': 'k',
  'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'و': 'v',
  'ؤ': 'v', 'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'i',
  'ء': '',
};

/**
 * Canonical developer slug for a developer display name: Latin names
 * slugify readably ("Telegram Wallet" → "telegram-wallet");
 * Persian/Arabic names transliterate letter by letter (see
 * FA_TRANSLITERATION). Names with no mappable characters fall back
 * to a short hash slug; empty names return null.
 */
export function developerSlugFor(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const normalized = trimmed.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  let slug = '';
  for (const ch of normalized) {
    const transliterated = FA_TRANSLITERATION[ch];
    if (transliterated !== undefined) {
      slug += transliterated;
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      slug += ch.toLowerCase();
    } else {
      slug += '-';
    }
  }
  slug = slug.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (slug) return slug;
  const hash = createHash('sha256').update(trimmed).digest('hex').slice(0, 8);
  return `dev-${hash}`;
}
