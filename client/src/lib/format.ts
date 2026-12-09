/**
 * Locale-aware formatting.
 * fa → Persian digits (fa-IR). ar → Western digits with grouping
 * (standard in MENA tech UIs) and Gregorian dates in Arabic.
 * The legacy fa-only exports are kept as wrappers so existing
 * imports keep working; localized code uses the *Locale variants.
 */
import type { Locale } from '../i18n';

const faNumber = new Intl.NumberFormat('fa-IR');
const faDecimal = new Intl.NumberFormat('fa-IR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const arNumber = new Intl.NumberFormat('en-US');
const arDecimal = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatNumber(locale: Locale, value: number): string {
  return (locale === 'fa' ? faNumber : arNumber).format(value);
}

export function formatDecimal(locale: Locale, value: number): string {
  return (locale === 'fa' ? faDecimal : arDecimal).format(value);
}

export function formatFaNumber(value: number): string {
  return faNumber.format(value);
}

export function formatRating(value: number): string {
  return faDecimal.format(value);
}

export function formatRatingLocale(locale: Locale, value: number): string {
  return formatDecimal(locale, value);
}

export function formatStars(value: number): string {
  return value === 0 ? 'رایگان' : `${faNumber.format(value)} ⭐`;
}

export function formatStarsLocale(locale: Locale, value: number, freeLabel: string): string {
  return value === 0 ? freeLabel : `${formatNumber(locale, value)} ⭐`;
}

export function formatTon(value: number): string {
  if (value === 0) return 'رایگان';
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(value)} TON`;
}

export function formatTonLocale(locale: Locale, value: number, freeLabel: string): string {
  if (value === 0) return freeLabel;
  const tag = locale === 'fa' ? 'fa-IR' : 'en-US';
  return `${new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }).format(value)} TON`;
}

/** Card price from EUR cents (e.g. 1900 → «۱۹ €»). */
export function formatEur(cents: number): string {
  return formatEurLocale('fa', cents, 'رایگان');
}

export function formatEurLocale(locale: Locale, cents: number, freeLabel: string): string {
  if (cents === 0) return freeLabel;
  const tag = locale === 'fa' ? 'fa-IR' : 'en-US';
  return `${new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(cents / 100)} €`;
}

export function originLabel(origin: 'iran' | 'global'): string {
  return origin === 'iran' ? 'ساخته‌شده در ایران' : 'جهانی با پشتیبانی فارسی';
}

export function formatMonthlyUsers(value: number): string {
  if (value >= 1_000_000) {
    return `${faDecimal.format(value / 1_000_000)} میلیون کاربر ماهانه`;
  }
  if (value >= 1_000) {
    return `${faNumber.format(Math.round(value / 1_000))} هزار کاربر ماهانه`;
  }
  return `${faNumber.format(value)} کاربر ماهانه`;
}

export function formatMonthlyUsersLocale(
  locale: Locale,
  value: number,
  labels: { million: string; thousand: string; plain: string },
): string {
  if (value >= 1_000_000) {
    return labels.million.replace('{value}', formatDecimal(locale, value / 1_000_000));
  }
  if (value >= 1_000) {
    return labels.thousand.replace('{value}', formatNumber(locale, Math.round(value / 1_000)));
  }
  return labels.plain.replace('{value}', formatNumber(locale, value));
}

export function formatCompactUsers(value: number): string {
  if (value >= 1_000_000) return `${faDecimal.format(value / 1_000_000)}M`;
  if (value >= 1_000) return `${faNumber.format(Math.round(value / 1_000))}K`;
  return faNumber.format(value);
}

export function formatCompactUsersLocale(locale: Locale, value: number): string {
  if (value >= 1_000_000) return `${formatDecimal(locale, value / 1_000_000)}M`;
  if (value >= 1_000) return `${formatNumber(locale, Math.round(value / 1_000))}K`;
  return formatNumber(locale, value);
}

export function formatDateFa(iso: string): string {
  return formatDateLocale('fa', iso);
}

export function formatDateLocale(locale: Locale, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-ca-gregory-nu-latn' : locale === 'en' ? 'en-US' : 'fa-IR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

const LANGUAGE_LABELS: Record<Locale, Record<string, string>> = {
  fa: {
    fa: 'فارسی',
    en: 'انگلیسی',
    ar: 'عربی',
    tr: 'ترکی',
    es: 'اسپانیایی',
    ru: 'روسی',
    zh: 'چینی',
    hi: 'هندی',
  },
  ar: {
    fa: 'الفارسية',
    en: 'الإنجليزية',
    ar: 'العربية',
    tr: 'التركية',
    es: 'الإسبانية',
    ru: 'الروسية',
    zh: 'الصينية',
    hi: 'الهندية',
  },
  en: {
    fa: 'Persian',
    en: 'English',
    ar: 'Arabic',
    tr: 'Turkish',
    es: 'Spanish',
    ru: 'Russian',
    zh: 'Chinese',
    hi: 'Hindi',
  },
};

export function languageLabel(languages: string): string {
  return languageLabelLocale('fa', languages);
}

export function languageLabelLocale(locale: Locale, languages: string): string {
  const labels = LANGUAGE_LABELS[locale];
  return languages
    .split(',')
    .map((code) => labels[code.trim()] ?? code.trim())
    .join(locale === 'en' ? ', ' : '، ');
}
