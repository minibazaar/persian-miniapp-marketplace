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

export function normalizeText(value: string | null | undefined): string {
  // Prerender-embedded slim apps omit description/name fields the
  // full API record carries; a missing field must read as empty
  // text, never throw (direct /search/?q=… blanked the whole main).
  if (!value) return '';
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
    // Sibling spellings too, so «خبر» also reaches «اخبار» now that
    // fa/ar tokens no longer substring-match descriptions.
    if (queryForms.some((q) => persianForms.includes(q))) extra.push(...latinForms, ...persianForms);
  }
  return extra;
}

function appParts(app: MarketplaceApp): string[] {
  return [
    app.nameFa,
    app.nameEn,
    app.nameAr ?? '',
    (app.username ?? '').replace(/^@/, ''),
    app.shortFa,
    app.shortEn ?? '',
    app.shortAr ?? '',
    app.descriptionFa,
    app.descriptionEn,
    app.descriptionAr ?? '',
    app.category,
    app.developer,
    ...(app.tags ?? []),
  ];
}

/** Persian/Arabic-script token (after normalization). */
function isFaArToken(token: string): boolean {
  return /[\u0600-\u06ff]/.test(token);
}

/**
 * Instant client-side match: every query token must hit the app text.
 *
 * Persian/Arabic tokens match as whole tokens (or token prefixes
 * for tokens of 4+ chars, covering suffixes like ابزارها) in the
 * normalized text, so «کیف» no longer substring-matches «کیفیت» in
 * a description; substring matching is kept for names/usernames
 * (so «نات» still finds «نات‌کوین») and for Latin tokens. Multi-word
 * alias phrases («کیف پول» for "wallet") match as a phrase or in
 * joined (ZWNJ-free) form.
 */
export function matchesQuery(app: MarketplaceApp, rawQuery: string): boolean {
  const query = normalizeText(rawQuery.trim().replace(/^@+/, ''));
  if (!query) return true;
  const parts = appParts(app);
  const spacedText = parts.map(normalizeText).filter(Boolean).join(' ');
  const joinedText = spacedText.replace(/ /g, '');
  const haystackTokens = spacedText.split(' ').filter(Boolean);
  const nameText = [app.nameFa, app.nameEn, app.nameAr ?? '', (app.username ?? '').replace(/^@/, '')]
    .map(normalizeText)
    .join(' ');
  const joinedNameText = nameText.replace(/ /g, '');

  const formMatches = (form: string): boolean => {
    if (!form) return false;
    if (form.includes(' ')) {
      return spacedText.includes(form) || joinedText.includes(form.replace(/ /g, ''));
    }
    if (isFaArToken(form)) {
      if (nameText.includes(form) || joinedNameText.includes(form)) return true;
      return haystackTokens.some((token) => {
        if (token === form) return true;
        if (!token.startsWith(form)) return false;
        // Prefix hits: long tokens (suffixes like ابزارها), or a
        // known inflectional suffix on a short token (خبری، پولها).
        // Derivational suffixes (کیفیت) deliberately do not match.
        const suffix = token.slice(form.length);
        return form.length >= 4 || ['ی', 'ها', 'های', 'هایی', 'ای', 'ان', 'ات', 'ون', 'ین', 'ه'].includes(suffix);
      });
    }
    return spacedText.includes(form) || joinedText.includes(form);
  };

  const tokens = query.split(' ').filter(Boolean);
  return tokens.every((token) => {
    const tokenForms = [...forms(token), ...aliasExpansions(forms(token))];
    return tokenForms.some(formMatches);
  });
}
