/**
 * Persian/Arabic-aware search matching.
 * Folds Arabic/Persian letter variants, strips diacritics and
 * normalizes ZWNJ so «نات‌كوين», «نات کوین» and "notcoin" all find
 * the same app. Applied to both the query and the indexed text.
 */
import type { MarketplaceApp } from '../types';

const FOLD: Record<string, string> = {
  'ي': 'ی', // Arabic yeh → Persian yeh
  'ى': 'ی', // alef maksura → yeh
  'ك': 'ک', // Arabic kaf → Persian kaf
  'ة': 'ه', // teh marbuta → heh
  'ؤ': 'و', // waw with hamza → waw
  'إ': 'ا',
  'أ': 'ا',
  'آ': 'ا',
  'ٱ': 'ا',
  'ئ': 'ی',
  'ء': '',
  'ـ': '', // tatweel
  '‌': ' ', // ZWNJ → space
  ' ': ' ',
};

export function normalizeText(value: string): string {
  let out = '';
  for (const ch of value.toLowerCase()) {
    const code = ch.codePointAt(0) ?? 0;
    // Strip Arabic diacritics (fatha, damma, kasra, shadda, sukun, …).
    if (code >= 0x064b && code <= 0x0652) continue;
    out += FOLD[ch] ?? ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Space-joined and space-free forms, so ZWNJ variants both match. */
function forms(value: string): string[] {
  const spaced = normalizeText(value);
  const joined = spaced.replace(/ /g, '');
  return joined === spaced ? [spaced] : [spaced, joined];
}

/**
 * Transliteration aliases: Latin brand name ↔ Persian/Arabic spelling.
 * Extended from catalog names; matching works in both directions.
 */
export const SEARCH_ALIASES: Record<string, string[]> = {
  notcoin: ['نات کوین', 'ناتکوین'],
  hamster: ['همستر', 'همستر کامبت'],
  blum: ['بلوم'],
  catizen: ['کتیزن', 'کتی زن'],
  wallet: ['کیف پول', 'والت'],
  telegram: ['تلگرام'],
  ton: ['تون'],
  stars: ['استارز', 'ستاره'],
  game: ['بازی'],
  music: ['موسیقی'],
  news: ['خبر', 'اخبار'],
  tools: ['ابزار'],
  admin: ['مدیریت', 'ادمین'],
  kalameh: ['کلمه'],
  minibazaar: ['مینی بازار', 'مینی‌بازار'],
  quran: ['قرآن', 'قران'],
  prayer: ['نماز', 'صلاة', 'مواقيت الصلاة'],
  quiz: ['آزمون', 'اختبار', 'مسابقة'],
  translate: ['ترجمه', 'ترجمة'],
  reminder: ['یادآور', 'تذكير'],
  games: ['بازی', 'ألعاب', 'العاب'],
};

function aliasExpansions(queryForms: string[]): string[] {
  const extra: string[] = [];
  for (const [latin, persian] of Object.entries(SEARCH_ALIASES)) {
    const latinForms = forms(latin);
    const persianForms = persian.flatMap(forms);
    if (queryForms.some((q) => latinForms.includes(q))) extra.push(...persianForms);
    if (queryForms.some((q) => persianForms.includes(q))) extra.push(...latinForms);
  }
  return extra;
}

function appHaystack(app: MarketplaceApp): string[] {
  const parts = [
    app.nameFa,
    app.nameEn,
    app.nameAr ?? '',
    app.username,
    app.shortFa,
    app.shortAr ?? '',
    app.descriptionAr ?? '',
    app.category,
    app.developer,
    ...(app.tags ?? []),
  ];
  return parts.flatMap(forms);
}

/** Instant client-side match: every query token must hit the app text. */
export function matchesQuery(app: MarketplaceApp, rawQuery: string): boolean {
  const query = normalizeText(rawQuery);
  if (!query) return true;
  const haystack = appHaystack(app);
  const joinedHaystack = haystack.join(' ');
  const tokens = query.split(' ').filter(Boolean);
  return tokens.every((token) => {
    const tokenForms = [...forms(token), ...aliasExpansions(forms(token))];
    return tokenForms.some((form) => form && joinedHaystack.includes(form));
  });
}
