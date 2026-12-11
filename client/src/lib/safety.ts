/**
 * Trust-layer derivations from an app payload.
 * The server's data-safety fields are optional while the server
 * workstream lands them; every helper falls back to 'unknown' and
 * the UI renders "Not verified" instead of guessing.
 */
import type { DataSafetyPayments, MarketplaceApp, SafetySignal, SecurityStep } from '../types';

export interface ResolvedDataSafety {
  walletConnect: SafetySignal;
  seedPhraseAsk: SafetySignal;
  payments: DataSafetyPayments | null;
  externalLinks: SafetySignal;
  dataCollected: string[] | null;
}

export function securitySteps(app: MarketplaceApp): SecurityStep[] {
  return app.greenCheckSteps ?? app.security?.steps ?? [];
}

function stepPassed(app: MarketplaceApp, key: SecurityStep['key']): boolean | null {
  const step = securitySteps(app).find((s) => s.key === key);
  return step ? step.passed : null;
}

export function resolveDataSafety(app: MarketplaceApp): ResolvedDataSafety {
  const ds = app.dataSafety ?? {};
  const scanClean = stepPassed(app, 'scan_clean');
  return {
    walletConnect: ds.walletConnect ?? app.walletConnect ?? 'unknown',
    // A clean intro-text scan is evidence about seed-phrase asks in the
    // listing text; an explicit server field always wins over inference.
    seedPhraseAsk: ds.seedPhraseAsk ?? app.seedPhraseAsk ?? (scanClean === null ? 'unknown' : !scanClean),
    payments: ds.payments ?? app.payments ?? null,
    externalLinks: ds.externalLinks ?? app.externalLinks ?? 'unknown',
    dataCollected: ds.dataCollected ?? app.dataCollected ?? null,
  };
}

/** True only when the server explicitly flags a wallet-connect ask. */
export function asksWalletConnect(app: MarketplaceApp): boolean {
  return resolveDataSafety(app).walletConnect === true;
}

export interface ResolvedDeveloper {
  name: string;
  slug: string;
  verified: boolean;
}

/**
 * Developer slug fallback — identical transliteration to the SEO
 * prerender (client/scripts/prerender.mjs slugifyDeveloper), so
 * client links match the prerendered /developer/<slug> shells
 * (tlh-ran, nima-mdrs, …) even before the API sends developerSlug.
 */
const FA_TRANSLIT: Record<string, string> = {
  'ا': 'a', 'آ': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch',
  'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's',
  'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'gh', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'و': 'v',
  'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'i', 'ؤ': 'o', 'ء': '', '‌': '-',
};

export function developerSlugify(name: string): string {
  const transliterated = [...String(name || '')]
    .map((ch) => FA_TRANSLIT[ch] ?? ch)
    .join('')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (transliterated) return transliterated;
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return `developer-${hash.toString(36)}`;
}

export function resolveDeveloper(app: MarketplaceApp): ResolvedDeveloper {
  // developerName is the developer-chosen display name; the slug
  // still resolves from the catalog developer identity.
  const name = app.developerName ?? app.developerInfo?.name ?? app.developer;
  return {
    name,
    slug: app.developerInfo?.slug ?? app.developerSlug ?? developerSlugify(name),
    verified: app.developerInfo?.verified ?? app.developerVerified ?? false,
  };
}

export interface ResolvedPricing {
  stars: number | null;
  ton: number | null;
}

export function resolvePricing(app: MarketplaceApp): ResolvedPricing {
  return {
    stars: app.pricing?.stars ?? app.priceStars ?? null,
    ton: app.pricing?.ton ?? app.priceTon ?? null,
  };
}
