/**
 * MiniBazaar i18n layer.
 *
 * Locales: `fa` (default, unprefixed URLs), `ar` (URLs under /ar)
 * and `en` (URLs under /en). Resolution order: path prefix →
 * ?lang= → stored explicit choice → Telegram language_code →
 * navigator.languages → fa. Only an explicit switch (or ?lang=)
 * is persisted, so detection never fights the manual switcher and
 * a shared /ar/ link does not overwrite a stored Persian choice.
 * Switching language rewrites the path prefix, so shared links stay
 * stable and crawlers see one canonical URL per locale
 * (see prerender.mjs).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getTelegramLanguageCode } from '../lib/telegram';
import type { MessageKey } from './fa';
import { faCore } from './fa-core';

export type Locale = 'fa' | 'ar' | 'en';

export const LOCALES: Locale[] = ['fa', 'ar', 'en'];
const STORAGE_KEY = 'minibazaar-locale';
/**
 * fa-core ships in the main bundle (shell, header/footer, home hero,
 * cards — everything first paint renders). The remaining fa strings
 * (fa-rest) and the ar/en dictionaries load on demand right after
 * first paint; until they arrive, translate() falls back to fa-core
 * (prerender shells are already localized for crawlers and first
 * paint). Lazy pages gate on `dictReady` so they never flash raw
 * message keys. fa.ts stays the canonical merged dictionary for
 * types and the i18n/prerender scripts; scripts/split-fa.mjs
 * regenerates fa-core.ts + fa-rest.ts from it.
 */
const faDict: Record<string, string> = { ...faCore };
const DICTS: Partial<Record<Locale, Record<MessageKey, string>>> & {
  fa: Record<MessageKey, string>;
} = { fa: faDict as Record<MessageKey, string> };

let faRestLoaded = false;
let serverMessages: typeof import('./server-messages') | null = null;
let serverMessagesLoading = false;

/** The small server-message map, loaded on its own: ar/en sessions
 * need it for localized errors but must never pay for fa-rest. */
function loadServerMessages(onReady?: () => void): void {
  if (serverMessages) {
    onReady?.();
    return;
  }
  if (serverMessagesLoading) return;
  serverMessagesLoading = true;
  void import('./server-messages')
    .then((messages) => {
      serverMessages = messages;
      onReady?.();
    })
    .catch(() => {
      serverMessagesLoading = false;
    });
}

function loadFaRest(onReady: () => void, attempt = 0): void {
  if (faRestLoaded) {
    onReady();
    return;
  }
  loadServerMessages();
  void import('./fa-rest')
    .then((rest) => {
      Object.assign(faDict, rest.faRest);
      faRestLoaded = true;
      onReady();
    })
    .catch(() => {
      // One retry, then open the gate on the fa-core fallback: a
      // failed chunk must never leave DictGate pages on the loading
      // card forever (blank main on a flaky connection).
      if (attempt === 0) {
        window.setTimeout(() => loadFaRest(onReady, 1), 1000);
      } else {
        faRestLoaded = true;
        onReady();
      }
    });
}

/** Routes whose strings live in fa-rest (submit/pricing/guides…). */
// Every DictGate route in App.tsx must appear here: a gated route
// missing from this list (signin/contact/privacy/trending/… were)
// waited for the 6s idle warmup below, showing the loading card
// for six seconds on a direct load. frontend.test.mjs guards the
// App.tsx <-> this-regex correspondence.
const FA_REST_ROUTE = /^\/(ar\/|en\/)?(finder|trust|submit|my-apps|rules|promote|pricing|admin|about|contact|privacy|audit|guides|persian-mini-apps|arabic-mini-apps|compare|trending|rankings|reviews|developers|signin|account|settings)(\/|$)/;

const dictLoaders: Record<Exclude<Locale, 'fa'>, () => Promise<Record<MessageKey, string>>> = {
  ar: () => import('./ar').then((m) => m.ar),
  en: () => import('./en').then((m) => m.en),
};

function ensureDict(locale: Locale, onReady: () => void, attempt = 0): void {
  if (locale === 'fa' || DICTS[locale]) return;
  void dictLoaders[locale]()
    .then((dict) => {
      DICTS[locale] = dict;
      onReady();
    })
    .catch(() => {
      // Retry once, then mark the locale loaded-but-empty so
      // dictReady opens on the fa fallback instead of gating lazy
      // pages behind the loading card forever.
      if (attempt === 0) {
        window.setTimeout(() => ensureDict(locale, onReady, 1), 1000);
      } else {
        DICTS[locale] = {} as Record<MessageKey, string>;
        onReady();
      }
    });
}

/**
 * Loads the dictionary the first paint needs BEFORE React mounts
 * (called from main.tsx with a short timeout race). The prerendered
 * shell is already in the page locale; without this, mounting React
 * replaced it with fa-fallback strings until the ar/en (or fa-rest)
 * chunk arrived — the mixed-language staged hydration in the
 * 15 Dec audit. Resolves even on failure (fa-core fallback remains).
 */
export async function preloadLocaleDict(pathname: string, search: string): Promise<void> {
  const locale = detectInitialLocale(pathname, search);
  const jobs: Array<Promise<void>> = [];
  if (locale !== 'fa' && !DICTS[locale]) {
    jobs.push(
      dictLoaders[locale]()
        .then((dict) => {
          DICTS[locale] = dict;
        })
        .catch(() => undefined),
    );
  }
  if (locale === 'fa' && FA_REST_ROUTE.test(pathname) && !faRestLoaded) {
    jobs.push(new Promise<void>((resolve) => loadFaRest(resolve)));
  }
  await Promise.all(jobs);
}

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'fa' || value === 'ar' || value === 'en';
}

/** Locale implied by a pathname (/ar/... → ar, /en/... → en). */
export function localeFromPath(pathname: string): Locale {
  if (pathname === '/ar' || pathname.startsWith('/ar/')) return 'ar';
  if (pathname === '/en' || pathname.startsWith('/en/')) return 'en';
  return 'fa';
}

/** Strip the /ar or /en prefix, returning the canonical fa path. */
export function stripLocalePrefix(pathname: string): string {
  if (pathname === '/ar' || pathname === '/en') return '/';
  if (pathname.startsWith('/ar/') || pathname.startsWith('/en/')) return pathname.slice(3);
  return pathname;
}

/** Prefix an internal path for a locale (fa paths stay unprefixed). */
export function localePath(locale: Locale, path: string): string {
  if (locale === 'fa') return path;
  if (path === '/') return `/${locale}`;
  return `/${locale}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Maps a BCP-47-ish code ("ar-EG", "fa", "en-US") to a site locale. */
export function localeFromLanguageCode(code: string | null | undefined): Locale | null {
  if (!code) return null;
  const lower = code.toLowerCase();
  if (lower.startsWith('ar')) return 'ar';
  if (lower.startsWith('fa')) return 'fa';
  if (lower.startsWith('en')) return 'en';
  return null;
}

function readStoredLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

function persistLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* storage unavailable */
  }
}

function detectInitialLocale(pathname: string, search: string): Locale {
  // URL language prefixes win when present.
  const fromPath = localeFromPath(pathname);
  if (fromPath !== 'fa') return fromPath;
  const params = new URLSearchParams(search);
  const langParam = params.get('lang');
  if (isLocale(langParam)) return langParam;
  // The visitor's explicit earlier choice.
  const stored = readStoredLocale();
  if (stored) return stored;
  // Inside Telegram: the user's Telegram language.
  const fromTelegram = localeFromLanguageCode(getTelegramLanguageCode());
  if (fromTelegram) return fromTelegram;
  // Plain web: the browser's preferred languages, in order.
  const navLanguages =
    typeof navigator !== 'undefined'
      ? [...(navigator.languages ?? []), navigator.language].filter(Boolean)
      : [];
  for (const code of navLanguages) {
    const fromNavigator = localeFromLanguageCode(code);
    if (fromNavigator) return fromNavigator;
  }
  return 'fa';
}

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string;

interface I18nContextValue {
  locale: Locale;
  t: TFunction;
  /** True once every string the lazy pages need is loaded. */
  dictReady: boolean;
  /** Whether a message key exists in the merged fa dictionary. */
  has: (key: MessageKey) => boolean;
  /** Prefix an internal path for the active locale. */
  lp: (path: string) => string;
  setLocale: (locale: Locale) => void;
  /** Localize a category by slug (falls back to the API's Persian name). */
  categoryName: (slug: string | undefined, fallback: string) => string;
  categoryDesc: (slug: string | undefined, fallback: string) => string;
  /** Localize a category given its Persian API name (app.category). */
  categoryNameByFa: (faName: string) => string;
  categorySlugByFa: (faName: string) => string | undefined;
  /** Localize a promotion package's display fields by id. */
  packageName: (id: string, fallback: string) => string;
  packageDesc: (id: string, fallback: string) => string;
  packageFeatures: (id: string, fallback: string[]) => string[];
  /** Translate a server messageFa / ApiError into the active locale. */
  serverMessage: (message: string, errorCode?: string) => string;
  /** Localize a caught error (ApiError code/message) with a fallback key. */
  errorMessage: (err: unknown, fallbackKey: MessageKey) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function translate(locale: Locale, key: MessageKey, params?: Record<string, string | number>): string {
  let text = DICTS[locale]?.[key] ?? faDict[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

/** Persian category names are the API/DB keys (server/src/categories.ts). */
const CATEGORY_SLUG_BY_FA: Record<string, string> = {
  'بازی': 'games',
  'ابزار': 'tools',
  'آموزش': 'education',
  'ابزار مدیریت': 'admin-tools',
  'سرگرمی': 'entertainment',
  'دستیار': 'assistants',
  'موسیقی': 'music',
  'اخبار': 'news',
  'مالی': 'finance',
  'هوش مصنوعی': 'ai',
  'وب۳ و دیفای': 'web3-defi',
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [locale, setLocaleState] = useState<Locale>(() =>
    detectInitialLocale(location.pathname, location.search),
  );
  const [dictVersion, setDictVersion] = useState(0);

  useEffect(() => {
    ensureDict(locale, () => setDictVersion((v) => v + 1));
  }, [locale]);

  // fa-rest (submit/pricing/guides copy) loads only when a route
  // that needs it is entered — core routes (home, app, browse,
  // charts, trust, check, scam-check) render from fa-core alone, so
  // the 100KB+ rest chunk never taxes their first paint or TBT.
  // A late idle warmup keeps later navigation instant.
  useEffect(() => {
    // fa-rest is Persian-only copy: ar/en dictionaries are complete,
    // so warming fa-rest there was pure payload waste. Non-fa
    // sessions load only the small server-message map.
    if (locale !== 'fa') {
      loadServerMessages(() => setDictVersion((v) => v + 1));
      return;
    }
    if (FA_REST_ROUTE.test(location.pathname)) {
      loadFaRest(() => setDictVersion((v) => v + 1));
      return;
    }
    const timer = window.setTimeout(() => {
      loadFaRest(() => setDictVersion((v) => v + 1));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [location.pathname, locale]);

  // The /ar and /en prefixes are authoritative; ?lang=ar|en on an
  // unprefixed URL upgrades the URL to its prefixed form once, then
  // behaves like a switch.
  useEffect(() => {
    const pathLocale = localeFromPath(location.pathname);
    const langParam = new URLSearchParams(location.search).get('lang');
    if (pathLocale !== 'fa') {
      if (locale !== pathLocale) setLocaleState(pathLocale);
      return;
    }
    if (isLocale(langParam)) {
      // An explicit ?lang= link is a deliberate choice: persist it.
      persistLocale(langParam);
      if (langParam !== locale) setLocaleState(langParam);
      return;
    }
    // Keep URL and locale consistent: an ar/en session (from storage,
    // Telegram, or ?lang=) on an unprefixed URL moves to its prefixed form.
    if (locale !== 'fa') {
      const params = new URLSearchParams(location.search);
      params.delete('lang');
      const query = params.toString();
      navigate(
        `${localePath(locale, location.pathname)}${query ? `?${query}` : ''}${location.hash}`,
        { replace: true },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'en' ? 'ltr' : 'rtl'; // fa/ar RTL, en LTR
    // Title/meta are owned centrally by RouteMeta (App.tsx) via
    // lib/page-meta. This effect used to stamp the HOME title and
    // description over whatever page was open whenever a dictionary
    // chunk landed (dictVersion) — never again.
    // No persistence here: only explicit switches (setLocale / ?lang=)
    // write storage, so auto-detection stays free to re-detect and a
    // shared prefixed link never overwrites the visitor's own choice.
  }, [locale]);

  const setLocale = useCallback(
    (next: Locale) => {
      persistLocale(next);
      setLocaleState(next);
      const base = stripLocalePrefix(location.pathname);
      const params = new URLSearchParams(location.search);
      params.delete('lang');
      const query = params.toString();
      navigate(`${localePath(next, base)}${query ? `?${query}` : ''}${location.hash}`);
    },
    [location.pathname, location.search, location.hash, navigate],
  );

  const value = useMemo<I18nContextValue>(() => {
    const t: TFunction = (key, params) => translate(locale, key, params);
    return {
      locale,
      t,
      dictReady: locale === 'fa' ? faRestLoaded : Boolean(DICTS[locale]),
      has: (key) => key in faDict || (DICTS[locale] ? key in DICTS[locale] : false),
      lp: (path) => localePath(locale, path),
      setLocale,
      categoryName: (slug, fallback) => {
        if (!slug) return fallback;
        const key = `cat.${slug}.name` as MessageKey;
        return key in faDict ? t(key) : fallback;
      },
      categoryDesc: (slug, fallback) => {
        if (!slug) return fallback;
        const key = `cat.${slug}.desc` as MessageKey;
        return key in faDict ? t(key) : fallback;
      },
      categoryNameByFa: (faName) => {
        const slug = CATEGORY_SLUG_BY_FA[faName];
        if (!slug) return faName;
        const key = `cat.${slug}.name` as MessageKey;
        return key in faDict ? t(key) : faName;
      },
      categorySlugByFa: (faName) => CATEGORY_SLUG_BY_FA[faName],
      packageName: (id, fallback) => {
        const key = `pkg.${id}.name` as MessageKey;
        return key in faDict ? t(key) : fallback;
      },
      packageDesc: (id, fallback) => {
        const key = `pkg.${id}.desc` as MessageKey;
        return key in faDict ? t(key) : fallback;
      },
      packageFeatures: (id, fallback) => {
        const keys = serverMessages?.PACKAGE_FEATURE_KEYS[id];
        return keys ? keys.map((key) => t(key)) : fallback;
      },
      serverMessage: (message, errorCode) => {
        if (locale === 'fa') return message;
        if (errorCode) {
          const key = `server.err.${errorCode}` as MessageKey;
          if (key in faDict) return t(key);
        }
        const match = serverMessages?.SERVER_MESSAGE_KEYS.find(([faText]) => faText === message);
        return match ? t(match[1]) : message;
      },
      errorMessage: (err, fallbackKey) => {
        if (err instanceof Error) {
          const code = (err as { code?: string }).code;
          if (locale !== 'fa') {
            if (code) {
              const key = `server.err.${code}` as MessageKey;
              if (key in faDict) return t(key);
            }
            const match = serverMessages?.SERVER_MESSAGE_KEYS.find(([faText]) => faText === err.message);
            if (match) return t(match[1]);
            // Network failures carry status 0 and a known fa message.
            if ((err as { status?: number }).status === 0) return t('common.errorNetwork');
            if (err.message === faDict['common.errorGeneric']) return t('common.errorGeneric');
            return err.message;
          }
          return err.message;
        }
        return t(fallbackKey);
      },
    };
  }, [locale, setLocale, dictVersion]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
