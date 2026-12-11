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
  if (locale === 'ar') return app.nameAr || app.nameFa || app.nameEn;
  if (locale === 'en') return app.nameEn || app.nameFa || app.nameAr || '';
  return app.nameFa || app.nameAr || app.nameEn;
}

/** First ~140 chars of a text, trimmed at a word boundary with an ellipsis. */
function excerpt(text: string, max = 140): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function localizedShort(app: MarketplaceApp, locale: Locale): string {
  if (locale === 'ar') return app.shortAr || app.shortFa;
  if (locale === 'en') {
    if (app.shortEn) return app.shortEn;
    if (app.descriptionEn) return excerpt(app.descriptionEn);
    return app.shortFa || app.shortAr || '';
  }
  return app.shortFa || app.shortAr || '';
}

export function localizedDescription(app: MarketplaceApp, locale: Locale): string {
  if (locale === 'ar') return app.descriptionAr || app.descriptionFa;
  if (locale === 'en') return app.descriptionEn || app.descriptionFa;
  return app.descriptionFa || app.descriptionAr || '';
}

export function localizedFeatures(app: MarketplaceApp, locale: Locale): string[] {
  const fa = app.featuresFa ?? [];
  const ar = app.featuresAr ?? [];
  const en = app.featuresEn ?? [];
  if (locale === 'en') return en.length > 0 ? en : fa;
  if (locale === 'ar') return ar.length > 0 ? ar : en.length > 0 ? en : fa;
  return fa.length > 0 ? fa : en;
}

/** One-line editorial reason for an Editor's Choice pick ('' when none). */
export function localizedEditorNote(app: MarketplaceApp, locale: Locale): string {
  if (locale === 'ar') return app.editorNoteAr || app.editorNoteFa || app.editorNoteEn || '';
  if (locale === 'en') return app.editorNoteEn || app.editorNoteFa || app.editorNoteAr || '';
  return app.editorNoteFa || app.editorNoteEn || app.editorNoteAr || '';
}
