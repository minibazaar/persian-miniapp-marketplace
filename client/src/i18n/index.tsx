/**
 * MiniBazaar i18n layer.
 *
 * Locales: `fa` (default, unprefixed URLs), `ar` (URLs under /ar)
 * and `en` (URLs under /en). Resolution order: path prefix →
 * ?lang= → localStorage → Telegram language_code → fa. Switching
 * language rewrites the path prefix and persists the choice, so
 * shared links stay stable and crawlers see one canonical URL per
 * locale (see prerender.mjs).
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
import { fa, type MessageKey } from './fa';

export type Locale = 'fa' | 'ar' | 'en';

export const LOCALES: Locale[] = ['fa', 'ar', 'en'];
const STORAGE_KEY = 'minibazaar-locale';
/**
 * fa ships in the main bundle (default locale + fallback). ar/en load
 * on demand so first paint doesn't parse three dictionaries; until a
 * dict arrives, translate() falls back to fa (prerender shells are
 * already localized for crawlers and first paint).
 */
const DICTS: Partial<Record<Locale, Record<MessageKey, string>>> & {
  fa: Record<MessageKey, string>;
} = { fa };

const dictLoaders: Record<Exclude<Locale, 'fa'>, () => Promise<Record<MessageKey, string>>> = {
  ar: () => import('./ar').then((m) => m.ar),
  en: () => import('./en').then((m) => m.en),
};

function ensureDict(locale: Locale, onReady: () => void): void {
  if (locale === 'fa' || DICTS[locale]) return;
  void dictLoaders[locale]()
    .then((dict) => {
      DICTS[locale] = dict;
      onReady();
    })
    .catch(() => {
      /* keep fa fallback */
    });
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

function detectInitialLocale(pathname: string, search: string): Locale {
  const fromPath = localeFromPath(pathname);
  if (fromPath !== 'fa') return fromPath;
  const params = new URLSearchParams(search);
  const langParam = params.get('lang');
  if (isLocale(langParam)) return langParam;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    /* storage unavailable */
  }
  const tgLang = getTelegramLanguageCode();
  if (tgLang && tgLang.toLowerCase().startsWith('ar')) return 'ar';
  if (tgLang && tgLang.toLowerCase().startsWith('en')) return 'en';
  return 'fa';
}

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string;

interface I18nContextValue {
  locale: Locale;
  t: TFunction;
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
  let text = DICTS[locale]?.[key] ?? DICTS.fa[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

/** Exact server messageFa strings → dictionary keys (see server/src/app.ts). */
const SERVER_MESSAGE_KEYS: Array<[string, MessageKey]> = [
  ['درخواست ثبت اپ شما دریافت شد و پس از بررسی در مینی‌بازار منتشر می‌شود.', 'server.msg.submitReceived'],
  ['این درخواست به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی، وعده سود تضمینی یا دو برابر کردن پول) رد شد.', 'server.msg.scamRejected'],
  ['برای این نام کاربری گزارش کلاهبرداری ثبت شده است و امکان ثبت آن در مینی‌بازار وجود ندارد.', 'server.msg.blocklisted'],
  ['این اپ قبلاً در مینی‌بازار ثبت شده یا در حال بررسی است.', 'server.msg.duplicate'],
  ['لینک ارسال‌شده در فهرست لینک‌های خطرناک (بدافزار یا فیشینگ) قرار دارد و درخواست رد شد.', 'server.msg.badLink'],
  ['رباتی با این نام کاربری در تلگرام پیدا نشد. نام کاربری و لینک را بررسی کنید.', 'server.msg.botNotFound'],
  ['نام، امتیاز (۱ تا ۵ ستاره) و متن نظر (حداکثر ۵۰۰ نویسه) را کامل کنید.', 'server.msg.reviewFields'],
  ['این نظر به دلیل نشانه‌های کلاهبرداری رد شد.', 'server.msg.reviewScam'],
  ['شما قبلاً برای این اپ نظر ثبت کرده‌اید.', 'server.msg.reviewDuplicate'],
  ['نظر شما ثبت شد و پس از بررسی منتشر می‌شود.', 'server.msg.reviewPending'],
  ['نظر شما منتشر شد. ممنون از مشارکتتان!', 'server.msg.reviewPublished'],
  ['فاکتور نمایشی استارز ساخته شد. در حالت دمو هیچ مبلغ واقعی پرداخت نمی‌شود.', 'server.msg.starsDemo'],
  ['لینک پرداخت استارز ساخته شد. پس از پرداخت، وضعیت پرداخت برای تأیید نهایی بررسی می‌شود.', 'server.msg.starsReal'],
  ['ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.', 'server.msg.starsFailed'],
  ['پرداخت شما ثبت شد و در وضعیت «در انتظار بررسی» قرار گرفت.', 'server.msg.claimed'],
  ['این پرداخت قبلاً تأیید شده است.', 'server.msg.alreadyVerified'],
  ['اعتبارسنجی ورود تلگرام ناموفق بود. لطفاً مینی‌اپ را دوباره باز کنید.', 'server.msg.authFailed'],
  ['برای مدیریت اپ‌هایتان، مینی‌بازار را از داخل تلگرام (ربات @minibazaar_bot) باز کنید.', 'server.msg.devAuth'],
  ['ظرفیت این اسلات تکمیل است. پس از پایان دوره نمایش فعلی دوباره تلاش کنید.', 'server.msg.slotFull'],
  ['لطفاً همه فیلدها را کامل کنید؛ اپ باید فارسی یا دارای پشتیبانی فارسی باشد و نام کاربری، لینک تلگرام و دسته‌بندی باید معتبر باشند. لینک باید دقیقاً به همین نام کاربری در t.me اشاره کند.', 'server.msg.invalidSubmission'],
  ['برای بررسی سریع، پرداخت را با استارز یا TON کامل کنید تا درخواست شما در ابتدای صف بررسی قرار بگیرد. تأیید نهایی همچنان پس از بررسی امنیتی انجام می‌شود.', 'server.msg.fastTrackOffer'],
  ['درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.', 'server.msg.tonDemo'],
  ['درخواست پرداخت TON ساخته شد. مبلغ دقیق را با همین یادداشت پرداخت کنید.', 'server.msg.tonReal'],
  ['پرداخت بررسی سریع تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.', 'server.msg.demoConfirmedSubmission'],
  ['پرداخت نمایشی تأیید شد و اثر پکیج روی اپ اعمال شد.', 'server.msg.demoConfirmed'],
  ['پرداخت TON تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.', 'server.msg.tonConfirmedSubmission'],
  ['پرداخت TON روی شبکه تأیید شد و اثر پکیج روی اپ اعمال شد.', 'server.msg.tonConfirmed'],
  ['پرداخت TON هنوز روی شبکه پیدا نشد. اگر پرداخت را انجام داده‌اید، چند دقیقه صبر کنید و دوباره بررسی کنید؛ مبلغ و یادداشت پرداخت باید دقیقاً مطابق درخواست باشد.', 'server.msg.tonNotFound'],
  ['ویرایش شما ثبت شد و پس از بررسی مدیریت منتشر می‌شود. تا آن زمان نسخه فعلی اپ نمایش داده می‌شود.', 'server.msg.editPending'],
  ['تغییرات اپ شما منتشر شد.', 'server.msg.editPublished'],
  ['این ویرایش به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی یا وعده سود تضمینی) رد شد.', 'server.msg.editScam'],
  ['یکی از لینک‌های اسکرین‌شات در فهرست لینک‌های خطرناک قرار دارد و ویرایش رد شد.', 'server.msg.editBadLink'],
  ['لینک اسکرین‌شات‌ها معتبر نیست.', 'server.msg.screenshotsInvalid'],
  ['درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.', 'server.msg.rateLimited'],
  ['این اپ در مینی‌بازار پیدا نشد.', 'server.err.app_not_found'],
  ['اپ یا پکیج پیدا نشد.', 'server.err.app_or_package_not_found'],
  ['اپ و پکیج معتبر را انتخاب کنید.', 'server.err.invalid_payment'],
  ['پکیج رایگان نیازی به پرداخت ندارد.', 'server.err.free_package'],
  ['این پرداخت پیدا نشد.', 'server.err.payment_not_found'],
  ['این درخواست ثبت پیدا نشد.', 'server.err.submission_not_found'],
  ['این درخواست قبلاً بررسی شده و بررسی سریع برای آن ممکن نیست.', 'server.err.submission_not_pending'],
  ['بررسی سریع برای این درخواست قبلاً فعال شده است.', 'server.err.already_fast_tracked'],
  ['ثبت ادعای پرداخت فقط برای TON است.', 'server.err.claim_not_supported'],
  ['بررسی روی شبکه فقط برای پرداخت‌های TON است.', 'server.err.verify_not_supported'],
  ['تأیید نمایشی فقط برای پرداخت‌های دمو فعال است.', 'server.err.demo_confirm_unavailable'],
  ['این پرداخت قابل تأیید نمایشی نیست.', 'server.err.payment_not_confirmable'],
  ['بررسی واقعی TON فقط برای پرداخت‌های غیردمو فعال است.', 'server.err.verify_unavailable_demo'],
  ['این پرداخت ناموفق ثبت شده و قابل بررسی نیست.', 'server.err.payment_failed'],
  ['بررسی پرداخت TON در حال حاضر ممکن نیست. لطفاً کمی بعد دوباره تلاش کنید.', 'server.err.ton_verify_failed'],
  ['نام کاربری تلگرام را وارد کنید.', 'server.err.username_required'],
  ['فقط توسعه‌دهنده‌ای که این اپ را ثبت کرده می‌تواند آن را ویرایش کند.', 'server.err.not_owner'],
  ['توضیح فارسی اپ نمی‌تواند خالی باشد.', 'server.err.invalid_edit'],
  ['دسته‌بندی انتخاب‌شده معتبر نیست.', 'server.err.invalid_category'],
  ['هیچ تغییری برای ذخیره ارسال نشده است.', 'server.err.empty_edit'],
];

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
};

const PACKAGE_FEATURE_KEYS: Record<string, MessageKey[]> = {
  free: ['pkg.free.f1', 'pkg.free.f2', 'pkg.free.f3'],
  featured: ['pkg.featured.f1', 'pkg.featured.f2', 'pkg.featured.f3', 'pkg.featured.f4'],
  verified: ['pkg.verified.f1', 'pkg.verified.f2', 'pkg.verified.f3'],
  hero: ['pkg.hero.f1', 'pkg.hero.f2', 'pkg.hero.f3', 'pkg.hero.f4'],
  'category-top': ['pkg.category-top.f1', 'pkg.category-top.f2', 'pkg.category-top.f3'],
  'fast-track': ['pkg.fast-track.f1', 'pkg.fast-track.f2'],
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [locale, setLocaleState] = useState<Locale>(() =>
    detectInitialLocale(location.pathname, location.search),
  );
  const [, setDictVersion] = useState(0);

  useEffect(() => {
    ensureDict(locale, () => setDictVersion((v) => v + 1));
  }, [locale]);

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
    if (isLocale(langParam) && langParam !== locale) {
      setLocaleState(langParam);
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
    document.title = translate(locale, 'meta.homeTitle');
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', translate(locale, 'meta.homeDesc'));
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* storage unavailable */
    }
  }, [locale]);

  const setLocale = useCallback(
    (next: Locale) => {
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
      lp: (path) => localePath(locale, path),
      setLocale,
      categoryName: (slug, fallback) => {
        if (!slug) return fallback;
        const key = `cat.${slug}.name` as MessageKey;
        return key in DICTS.fa ? t(key) : fallback;
      },
      categoryDesc: (slug, fallback) => {
        if (!slug) return fallback;
        const key = `cat.${slug}.desc` as MessageKey;
        return key in DICTS.fa ? t(key) : fallback;
      },
      categoryNameByFa: (faName) => {
        const slug = CATEGORY_SLUG_BY_FA[faName];
        if (!slug) return faName;
        const key = `cat.${slug}.name` as MessageKey;
        return key in DICTS.fa ? t(key) : faName;
      },
      categorySlugByFa: (faName) => CATEGORY_SLUG_BY_FA[faName],
      packageName: (id, fallback) => {
        const key = `pkg.${id}.name` as MessageKey;
        return key in DICTS.fa ? t(key) : fallback;
      },
      packageDesc: (id, fallback) => {
        const key = `pkg.${id}.desc` as MessageKey;
        return key in DICTS.fa ? t(key) : fallback;
      },
      packageFeatures: (id, fallback) => {
        const keys = PACKAGE_FEATURE_KEYS[id];
        return keys ? keys.map((key) => t(key)) : fallback;
      },
      serverMessage: (message, errorCode) => {
        if (locale === 'fa') return message;
        if (errorCode) {
          const key = `server.err.${errorCode}` as MessageKey;
          if (key in DICTS.fa) return t(key);
        }
        const match = SERVER_MESSAGE_KEYS.find(([faText]) => faText === message);
        return match ? t(match[1]) : message;
      },
      errorMessage: (err, fallbackKey) => {
        if (err instanceof Error) {
          const code = (err as { code?: string }).code;
          if (locale !== 'fa') {
            if (code) {
              const key = `server.err.${code}` as MessageKey;
              if (key in DICTS.fa) return t(key);
            }
            const match = SERVER_MESSAGE_KEYS.find(([faText]) => faText === err.message);
            if (match) return t(match[1]);
            // Network failures carry status 0 and a known fa message.
            if ((err as { status?: number }).status === 0) return t('common.errorNetwork');
            if (err.message === DICTS.fa['common.errorGeneric']) return t('common.errorGeneric');
            return err.message;
          }
          return err.message;
        }
        return t(fallbackKey);
      },
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
