/**
 * Per-language catalog filtering + localized app text.
 *
 * Every catalog surface (home rails, charts, search, category pages,
 * similar apps) shows only apps whose `languages` include the active
 * UI language: fa → Persian apps, ar → Arabic apps, en → English
 * apps. Direct app links always load, whatever the UI language.
 */
import type { Locale } from '../i18n';
import type { MarketplaceApp } from '../types';

/** Parses the stored comma-separated `languages` value into codes. */
export function parseLanguages(languages: string | string[] | undefined): string[] {
  if (Array.isArray(languages)) {
    return languages.map((code) => code.trim().toLowerCase()).filter(Boolean);
  }
  if (!languages) return [];
  return languages
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean);
}

/** True when the app's UI supports the given language code. */
export function appSupportsLang(app: MarketplaceApp, lang: string): boolean {
  return parseLanguages(app.languages).includes(lang.toLowerCase());
}

/** Catalog filter: only apps supporting the active UI language. */
export function filterAppsByLang(apps: MarketplaceApp[], locale: Locale): MarketplaceApp[] {
  return apps.filter((app) => appSupportsLang(app, locale));
}

/**
 * Native (default) language of an app — the language it was built
 * for, as opposed to languages it merely supports. Derived from
 * the catalog `languages` metadata, documented here because the
 * catalog has no explicit native-language flag:
 * - single-language app → that language;
 * - [fa, en] → fa and [ar, en] / [ar, fa, en] → ar (local app
 *   with an English/Arabic-Persian extra interface);
 * - [en, ru] → en (English-default global app);
 * - curated overrides for known local multi-language apps;
 * - anything else (wide multilingual global apps such as
 *   Hamster Kombat or Telegram Wallet, whose `languages` list
 *   starts with fa only because they support Persian) → null:
 *   native to none of the site languages.
 * Featured/popular surfaces order native apps of the UI language
 * first and fill with supporting apps; global apps stay
 * discoverable via catalog, search and categories.
 */
const NATIVE_OVERRIDES: Record<string, Locale> = {
  kalameh: 'fa',
  'admin-tools': 'fa',
};

export function nativeLanguageOf(app: MarketplaceApp): Locale | null {
  const override = NATIVE_OVERRIDES[app.slug];
  if (override) return override;
  const codes = parseLanguages(app.languages);
  const key = codes.join(',');
  if (codes.length === 1 && (key === 'fa' || key === 'ar' || key === 'en')) return key;
  if (key === 'fa,en') return 'fa';
  if (key === 'ar,en' || key === 'ar,fa,en') return 'ar';
  if (key === 'en,ru') return 'en';
  return null;
}

/** True when the app is native to (built for) the given language. */
export function isNativeTo(app: MarketplaceApp, locale: Locale): boolean {
  return nativeLanguageOf(app) === locale;
}

/** Sort tier: native apps of the UI language (0) before others (1). */
export function nativeTier(app: MarketplaceApp, locale: Locale): 0 | 1 {
  return isNativeTo(app, locale) ? 0 : 1;
}

/** Autonyms for the site languages (identical in every locale). */
export const LANGUAGE_AUTONYMS: Record<string, string> = {
  fa: 'فارسی',
  ar: 'العربية',
  en: 'English',
};

/** Site languages the app supports, in fa/ar/en order. */
export function siteLanguagesOf(app: MarketplaceApp): string[] {
  const codes = parseLanguages(app.languages);
  return ['fa', 'ar', 'en'].filter((code) => codes.includes(code));
}

export function localizedName(app: MarketplaceApp, locale: Locale): string {
  // Never present a Persian/Arabic title as an English one (or vice
  // versa) when the localized field is missing: the Telegram
  // username/slug is the honest, language-neutral identifier until
  // a real localized name is recorded. No invented transliteration
  // of a name we do not actually know.
  const identifier = app.username ? `@${app.username.replace(/^@/, '')}` : app.slug || '';
  if (locale === 'ar') return app.nameAr || app.nameEn || identifier;
  if (locale === 'en') return app.nameEn || identifier;
  return app.nameFa || identifier;
}

/** First ~140 chars of a text, trimmed at a word boundary with an ellipsis. */
function excerpt(text: string, max = 140): string {
  // Collapse ASCII whitespace only: ZWNJ (U+200C) is meaningful in
  // Persian/Arabic words and must never be treated as a space.
  const clean = text.trim().replace(/[ \t\r\n\f\v]+/g, ' ');
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\u200c\s]+$/u, '')}…`;
}

/**
 * Short/description text in the UI language only — no cross-language
 * fallback (same rule as localizedFeatures). The slim list DTO
 * strips descriptionEn and shortEn is empty catalog-wide, so EN
 * cards used to render the Persian shortFa under an English UI.
 * Callers show detail.summaryNotLocalized /
 * detail.descriptionNotLocalized when this returns '' — never
 * invented translations of app claims.
 */
export function localizedShort(app: MarketplaceApp, locale: Locale): string {
  if (locale === 'ar') {
    if (app.shortAr) return app.shortAr;
    if (app.descriptionAr) return excerpt(app.descriptionAr);
    return app.editorNoteAr ? excerpt(app.editorNoteAr) : '';
  }
  if (locale === 'en') {
    if (app.shortEn) return app.shortEn;
    if (app.descriptionEn) return excerpt(app.descriptionEn);
    return app.editorNoteEn ? excerpt(app.editorNoteEn) : '';
  }
  return app.shortFa || (app.editorNoteFa ? excerpt(app.editorNoteFa) : '');
}

export function localizedDescription(app: MarketplaceApp, locale: Locale): string {
  if (locale === 'ar') return app.descriptionAr || '';
  if (locale === 'en') return app.descriptionEn || '';
  return app.descriptionFa || '';
}

/**
 * Features in the UI language only. No cross-language fallback:
 * featuresEn is empty catalog-wide today, so EN detail pages used
 * to render the Persian feature list under an English heading.
 * Callers show an honest "not available in this language yet" note
 * (detail.featuresNotLocalized) when this returns [] but another
 * language has features — never invented translations of app claims.
 */
export function localizedFeatures(app: MarketplaceApp, locale: Locale): string[] {
  if (locale === 'en') return app.featuresEn ?? [];
  if (locale === 'ar') return app.featuresAr ?? [];
  return app.featuresFa ?? [];
}

/** True when features exist in some language (for the honest note). */
export function hasAnyFeatures(app: MarketplaceApp): boolean {
  return Boolean(app.featuresFa?.length || app.featuresAr?.length || app.featuresEn?.length);
}

/** One-line editorial reason for an Editor's Choice pick ('' when none). */
export function localizedEditorNote(app: MarketplaceApp, locale: Locale): string {
  // UI language only, like short/description/features above.
  if (locale === 'ar') return app.editorNoteAr || '';
  if (locale === 'en') return app.editorNoteEn || '';
  return app.editorNoteFa || '';
}
