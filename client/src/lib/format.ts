const faNumber = new Intl.NumberFormat('fa-IR');
const faDecimal = new Intl.NumberFormat('fa-IR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatFaNumber(value: number): string {
  return faNumber.format(value);
}

export function formatRating(value: number): string {
  return faDecimal.format(value);
}

export function formatStars(value: number): string {
  return value === 0 ? 'رایگان' : `${faNumber.format(value)} ⭐`;
}

export function formatTon(value: number): string {
  if (value === 0) return 'رایگان';
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(value)} TON`;
}

/** Card price from EUR cents (e.g. 1900 → «۱۹ €»). */
export function formatEur(cents: number): string {
  if (cents === 0) return 'رایگان';
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(cents / 100)} €`;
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

export function formatCompactUsers(value: number): string {
  if (value >= 1_000_000) return `${faDecimal.format(value / 1_000_000)}M`;
  if (value >= 1_000) return `${faNumber.format(Math.round(value / 1_000))}K`;
  return faNumber.format(value);
}

export function formatDateFa(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

export function languageLabel(languages: string): string {
  const labels: Record<string, string> = {
    fa: 'فارسی',
    en: 'انگلیسی',
    ar: 'عربی',
    tr: 'ترکی',
    es: 'اسپانیایی',
    ru: 'روسی',
    zh: 'چینی',
    hi: 'هندی',
  };
  return languages
    .split(',')
    .map((code) => labels[code.trim()] ?? code.trim())
    .join('، ');
}
