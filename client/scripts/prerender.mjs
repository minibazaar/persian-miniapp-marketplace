/**
 * Post-build SEO prerender.
 *
 * MiniBazaar is a client-side SPA, so crawlers would otherwise see one
 * generic, empty shell for every route. This script runs after
 * `vite build` and writes a static HTML shell per public route
 * (home, browse, charts, trust, developers, every category, every
 * app, a /check/<slug> safety verdict per app, developer profiles,
 * guides and the static pages) with:
 *   - route-specific <title>, meta description, canonical, hreflang,
 *     robots, Open Graph (fa_IR) and Twitter tags,
 *   - JSON-LD structured data (WebSite/Organization/FAQPage on home,
 *     SoftwareApplication per app, ItemList per category/browse/
 *     charts/developer, FAQPage on guides/scam-check/check/trust,
 *     Organization/Person per developer, BreadcrumbList everywhere),
 *   - real crawlable Persian body content inside #root (headings,
 *     paragraphs, internal links). React's createRoot replaces #root
 *     content on boot, so users get the normal SPA while crawlers and
 *     no-JS visitors see the static content.
 * It also writes dist/sitemap.xml (lastmod/changefreq/priority +
 * image entries), dist/robots.txt and the IndexNow key file.
 *
 * Netlify serves existing static files before the SPA redirect (the
 * redirect in netlify.toml has no force), so shells win for crawlers.
 *
 * Data source: client/prerender-data.json — refresh it from the live
 * API with `node scripts/refresh-prerender-data.mjs`, then rebuild.
 * FAQ copy is shared with the React home page via src/lib/seo-faq.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = join(HERE, '..');
const DIST_DIR = join(CLIENT_DIR, 'dist');
const SITE = 'https://minibazaar.app';
const OG_IMAGE = `${SITE}/og-image.png`;
const INDEXNOW_KEY = 'b7e2c9a41f6d48e3a5c0d9f27b813e6a';
const BUILD_DATE = new Date().toISOString().slice(0, 10);

const data = JSON.parse(readFileSync(join(CLIENT_DIR, 'prerender-data.json'), 'utf8'));
const faqData = JSON.parse(readFileSync(join(CLIENT_DIR, 'src/lib/seo-faq.json'), 'utf8'));
const faq = faqData.faqs;
const faqAr = faqData.faqsAr;
// Real Telegram profile photos self-hosted per app (132 slugs); used
// as the OG/social image fallback while most apps have no screenshots
// yet (audit 13 Dec 2026) — never a fabricated screenshot.
const APP_ICON_SLUGS = new Set(JSON.parse(readFileSync(join(CLIENT_DIR, 'src/lib/app-icons.json'), 'utf8')));
const appOgImage = (app) =>
  app.screenshots?.length
    ? `${SITE}${app.screenshots[0]}`
    : APP_ICON_SLUGS.has(app.slug)
      ? `${SITE}/app-icons/${app.slug}.jpg`
      : OG_IMAGE;
const faqEn = faqData.faqsEn;
const shell = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');

/* Guide copy lives in the i18n dictionaries (single source of truth
 * shared with the React pages). Parse them the same way check-i18n.mjs
 * does so prerendered guide shells always match the SPA text. */
function parseDict(file) {
  const source = readFileSync(join(CLIENT_DIR, 'src/i18n', file), 'utf8');
  const entries = {};
  const pattern = /'((?:[^'\\]|\\.)*)':\s*'((?:[^'\\]|\\.)*)'/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    entries[match[1]] = match[2].replaceAll("\\'", "'").replaceAll('\\\\', '\\');
  }
  return entries;
}

const DICT = { fa: parseDict('fa.ts'), ar: parseDict('ar.ts'), en: parseDict('en.ts') };
const gt = (locale, key) => DICT[locale][key] || DICT.fa[key] || key;

// Seed-metric purge (13 Dec 2026): snapshot may still carry invented
// monthlyUsers/upvotes/rating — never render or rank by them.
const apps = data.apps.map((app) => ({ ...app, monthlyUsers: 0, upvotes: 0, rating: app.reviewAverage ?? 0 }));
const categories = data.categories;
const categoryByName = new Map(categories.map((cat) => [cat.name, cat]));
const appsInCategory = (name) => apps.filter((app) => app.category === name);

/* Per-language catalog: every listing surface (home, browse,
 * charts, categories, sitemap) shows only apps whose languages
 * include the shell's locale. App/check shells still generate for
 * every locale so direct links always load. */
const appLangs = (app) => String(app.languages || '').split(',').map((c) => c.trim().toLowerCase()).filter(Boolean);
const appSupports = (app, locale) => appLangs(app).includes(locale);
const appsForLocale = (locale) => apps.filter((app) => appSupports(app, locale));
const appsInCategoryForLocale = (name, locale) => apps.filter((app) => app.category === name && appSupports(app, locale));
const categoriesForLocale = (locale) => categories.filter((cat) => appsInCategoryForLocale(cat.name, locale).length > 0);
const faApps = appsForLocale('fa');
const arApps = appsForLocale('ar');
const enApps = appsForLocale('en');
/* SEO: app/check shells exist in every locale for direct links, but
 * only locales the app supports are indexable equivalents. Others
 * get noindex + no hreflang alternate (fallback-language copies). */
const appHreflang = (app) => ['fa', 'ar', 'en'].filter((loc) => appSupports(app, loc));
const appRobots = (app, locale) =>
  appSupports(app, locale) ? undefined : 'noindex,follow';

/* ---------------- helpers ---------------- */

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function safeTelegramLink(value) {
  try { const u = new URL(String(value ?? '')); return u.protocol === 'https:' && (u.hostname === 't.me' || u.hostname.endsWith('.t.me')) ? u.href : ''; } catch { return ''; }
}
function safeHttps(value) {
  try { const u = new URL(String(value ?? ''), 'https://minibazaar.app'); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; }
}
function truncate(value, max) {
  // Collapse ASCII whitespace only: ZWNJ (U+200C) is meaningful in
  // Persian/Arabic words and must survive truncation.
  const text = String(value ?? '').replace(/[ \t\r\n\f\v]+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\u200c\s]+$/u, '')}…`;
}

function faNumber(n) {
  return Number(n || 0).toLocaleString('fa-IR');
}

function setTag(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, replacement) : html.replace('</head>', `    ${replacement}\n  </head>`);
}

function jsonLdScript(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}</script>`;
}

function breadcrumbs(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: canonUrl(item.path),
    })),
  };
}

function breadcrumbNav(items, locale = 'fa') {
  const links = items
    .map((item, i) =>
      i === items.length - 1
        ? `<span aria-current="page">${esc(item.name)}</span>`
        : `<a href="${item.path}">${esc(item.name)}</a>`,
    )
    .join(' › ');
  return `<nav aria-label="${locale === 'ar' ? 'مسار الصفحة' : locale === 'en' ? 'Breadcrumb' : 'مسیر صفحه'}">${links}</nav>`;
}

/* Arabic chrome strings for the /ar shells. Listing content (app
 * names/descriptions) stays Persian — it is user-submitted. */
const AR_CATEGORY = {
  games: { name: 'الألعاب', desc: 'ألعاب تنافسية وكلمات وترفيه داخل تيليغرام' },
  tools: { name: 'الأدوات', desc: 'أدوات سريعة للمهام اليومية والملفات والتذكير' },
  education: { name: 'التعليم', desc: 'تعلّم اللغات والمذاكرة والتخطيط الدراسي' },
  'admin-tools': { name: 'أدوات الإدارة', desc: 'إدارة المجموعات والسحوبات والاستطلاعات ومكافحة الإزعاج' },
  entertainment: { name: 'الترفيه', desc: 'أبراج ونكات وشعر ومحتوى خفيف لأوقات الفراغ' },
  assistants: { name: 'المساعدون', desc: 'مساعدون يوميون للطقس والتقويم والمهام الشخصية' },
  music: { name: 'الموسيقى', desc: 'العثور على الموسيقى والاستماع إليها في تيليغرام' },
  news: { name: 'الأخبار', desc: 'أخبار وإشعارات سريعة بالفارسية' },
  finance: { name: 'المالية', desc: 'أسعار العملات والذهب وبيانات مالية لحظية' },
  ai: { name: 'الذكاء الاصطناعي', desc: 'روبوتات محادثة ومولّدات ومساعدون بالذكاء الاصطناعي' },
  'web3-defi': { name: 'ويب3 والتمويل اللامركزي', desc: 'محافظ ومبادلات وأدوات على السلسلة' },
};

function arNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function arPath(path) {
  return path === '/' ? '/ar/' : `/ar${path}`;
}

/** URL prefix for a locale (fa unprefixed). */
function localePrefix(locale) {
  return locale === 'fa' ? '' : `/${locale}`;
}

/* Cloudflare Pages serves each prerendered directory shell at its
 * trailing-slash URL (308 from the bare path), so the canonical form
 * of every non-root URL carries the slash. Canonical tags, hreflang,
 * og:url, sitemap locs/alternates and JSON-LD URLs all use it —
 * one canonical per page, pointing at the URL that actually serves
 * 200 (F1). */
function canonPath(path) {
  return path === '/' || path.endsWith('/') ? path : `${path}/`;
}

function canonUrl(path) {
  return `${SITE}${canonPath(path)}`;
}

/* Shell styling mirrors the app (container width, card surface,
   type scale) so the cold first paint reads as the page loading,
   not a bare SEO list flashing before React mounts. */
const STATIC_STYLE = `<style>
body{margin:0;background:#f7f5ef}
.seo-static{font-family:'Vazirmatn',Tahoma,Arial,sans-serif;width:min(1180px,calc(100% - 32px));margin:0 auto;padding:34px 0 48px;line-height:1.9;font-size:1.05rem;color:#172033}
.seo-static h1{font-size:clamp(1.7rem,4vw,2.6rem);line-height:1.4;font-weight:900;margin:0 0 14px}
.seo-static h2{font-size:1.3rem;font-weight:900;margin-top:1.6em}
.seo-static a{color:#0f766e;font-weight:700}
.seo-static ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.seo-static li{background:#fff;border:1px solid #e5e0d5;border-radius:16px;padding:12px 16px}
.seo-static img{max-width:100%;height:auto;border-radius:12px}
.seo-static dt{font-weight:700}.seo-static dd{margin:0 0 .4em}
footer.seo-static{border-top:1px solid #e5e0d5;padding-top:20px;font-size:.95rem}
</style>`;

/* ---- embedded first-paint data (perf) ----
 * Shells carry a JSON snapshot of the catalog/app data the page
 * renders, so React paints real content immediately instead of
 * waiting on the API (which also keeps working when the API is
 * waking up). The client refreshes from the API in the background.
 * See src/lib/prerender.ts. */
function slimApp(app, index, locale = 'fa') {
  /* First-paint snapshot, kept lean (audit 13 Dec 2026): list/card
   * consumers need the green-check boolean, not the six security
   * steps (detail shells embed the full app); dataSafety keeps the
   * wallet/seed/payment signals Finder filters use, minus the
   * detail-only dataCollected list and false payment flags; null
   * paid windows / pricing / reviewAverage are omitted (every
   * consumer treats absent like null); dates are day-precision
   * (cards show a date, sorts keep day order); name/short text is
   * stripped to the shell locale + fa fallback (the API refresh
   * restores the full record in the background). */
  const sec = app.security || {};
  const ds = app.dataSafety || null;
  const payments = ds?.payments
    ? Object.fromEntries(Object.entries(ds.payments).filter(([, v]) => v === true))
    : null;
  const pricing =
    app.pricing && (app.pricing.stars != null || app.pricing.ton != null) ? app.pricing : null;
  return {
    id: index + 1,
    slug: app.slug,
    nameFa: app.nameFa,
    // All localized name/short fields in every shell: an explicit
    // language filter (or client-side language switch) must render
    // that language's cards on first paint, not Persian titles /
    // "summary unavailable" until the API refresh lands.
    nameEn: app.nameEn || '',
    nameAr: app.nameAr || '',
    shortFa: app.shortFa,
    shortAr: app.shortAr || (app.descriptionAr ? truncate(app.descriptionAr, 140) : app.editorNoteAr ? truncate(app.editorNoteAr, 140) : ''),
    shortEn: app.shortEn || (app.descriptionEn ? truncate(app.descriptionEn, 140) : app.editorNoteEn ? truncate(app.editorNoteEn, 140) : ''),
    category: app.category,
    iconEmoji: app.iconEmoji,
    iconColor: app.iconColor,
    monthlyUsers: app.monthlyUsers,
    rating: app.rating,
    reviewCount: app.reviewCount,
    ...(app.reviewAverage != null ? { reviewAverage: app.reviewAverage } : {}),
    upvotes: app.upvotes,
    verified: app.verified,
    isMiniApp: app.isMiniApp,
    featured: app.featured,
    ...(app.featuredUntil ? { featuredUntil: app.featuredUntil } : {}),
    ...(app.heroUntil ? { heroUntil: app.heroUntil } : {}),
    ...(app.categoryTopUntil ? { categoryTopUntil: app.categoryTopUntil } : {}),
    supportsPersian: app.supportsPersian,
    origin: app.origin,
    languages: app.languages,
    developer: app.developer,
    developerSlug: app.developerSlug,
    username: app.username,
    link: app.link,
    screenshots: app.screenshots,
    createdAt: String(app.createdAt || '').slice(0, 10),
    updatedAt: String(app.updatedAt || '').slice(0, 10),
    security: {
      greenCheck: Boolean(sec.greenCheck),
      ...(sec.scanCount ? { scanCount: sec.scanCount } : {}),
      ...(sec.checkedAt ? { checkedAt: sec.checkedAt } : {}),
    },
    ...(ds
      ? {
          dataSafety: {
            walletConnect: ds.walletConnect ?? 'unknown',
            seedPhraseAsk: ds.seedPhraseAsk ?? 'unknown',
            externalLinks: ds.externalLinks ?? 'unknown',
            ...(payments && Object.keys(payments).length ? { payments } : {}),
          },
        }
      : {}),
    ...(pricing ? { pricing } : {}),
    developerVerified: Boolean(app.developerVerified),
  };
}

const slimAppsByLocale = {};
function slimAppsFor(locale) {
  if (!slimAppsByLocale[locale]) {
    slimAppsByLocale[locale] = apps.map((app, i) => slimApp(app, i, locale));
  }
  return slimAppsByLocale[locale];
}

const slimApps = apps.map(slimApp);
const embeddedCategories = categories.map((cat) => ({
  ...cat,
  count: apps.filter((app) => app.category === cat.name).length,
}));
const embeddedStats = {
  apps: apps.length,
  categories: categories.length,
  totalUsers: 0,
  persianApps: apps.filter((app) => app.supportsPersian).length,
  globalApps: apps.filter((app) => app.origin === 'global').length,
};
const embeddedScamStats = data.trustStats
  ? {
      checksRun: data.trustStats.checksRun ?? 0,
      scamsFlagged: data.trustStats.scamsFlagged ?? 0,
      reportsReceived: data.trustStats.reportsReceived ?? 0,
      recentlyFlagged: data.trustStats.recentlyFlagged ?? [],
    }
  : null;

function embeddedDataFor(faPath, locale = 'fa') {
  if (faPath === '/') {
    return { apps: slimAppsFor(locale), categories: embeddedCategories, stats: embeddedStats, scamStats: embeddedScamStats };
  }
  if (faPath === '/browse' || faPath === '/search' || faPath === '/charts' || faPath === '/compare' || faPath === '/trending' || faPath === '/rankings' || faPath === '/reviews' || faPath.startsWith('/category/')) {
    return { apps: slimAppsFor(locale), categories: embeddedCategories };
  }
  if (faPath === '/trust' || faPath === '/finder') {
    return { apps: slimAppsFor(locale), stats: embeddedStats, scamStats: embeddedScamStats, trustStats: data.trustStats ?? null };
  }
  const appMatch = faPath.match(/^\/app\/([^/]+)$/);
  if (appMatch) {
    const index = apps.findIndex((app) => app.slug === appMatch[1]);
    if (index >= 0) {
      const app = apps[index];
      const similar = apps
        .map((candidate, i) => ({ candidate, i }))
        .filter(({ candidate }) => candidate.slug !== app.slug && candidate.category === app.category)
        .sort((a, b) => b.candidate.reviewCount - a.candidate.reviewCount || a.candidate.slug.localeCompare(b.candidate.slug))
        .slice(0, 5)
        .map(({ candidate, i }) => slimApp(candidate, i, locale));
      return { app: { ...app, id: index + 1, similar } };
    }
  }
  return null;
}

/* Tiny footer snapshot (category order + top-6 names, shell locale
 * only) embedded in EVERY shell: the React footer used to download
 * the full catalog on static/app/guide pages just for six links. */
function footerDataFor(locale) {
  return {
    categorySlugs: [...categoriesForLocale(locale)]
      .filter((cat) => appsInCategoryForLocale(cat.name, locale).length >= 5)
      .sort(
        (a, b) =>
          appsInCategoryForLocale(b.name, locale).length -
            appsInCategoryForLocale(a.name, locale).length ||
          a.slug.localeCompare(b.slug),
      )
      .map((cat) => cat.slug),
    topApps: topAppsForLocale(locale).map((app) => ({
      slug: app.slug,
      nameFa: app.nameFa,
      ...(locale === 'ar' ? { nameAr: app.nameAr || '' } : {}),
      ...(locale === 'en' ? { nameEn: app.nameEn || '' } : {}),
    })),
  };
}

function buildShell({ path, title, description: rawDescription, body, jsonLd = [], robots = 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1', ogType = 'website', ogImage = OG_IMAGE, locale = 'fa', hreflangLocales = null }) {
  const description = truncate(rawDescription, 150);
  const url = canonUrl(path);
  const faPath = path === '/ar/' || path === '/en/' ? '/' : path.startsWith('/ar/') || path.startsWith('/en/') ? path.slice(3) : path;
  const faUrl = canonUrl(faPath);
  const arUrl = canonUrl(faPath === '/' ? '/ar' : `/ar${faPath}`);
  const enUrl = canonUrl(faPath === '/' ? '/en' : `/en${faPath}`);
  let html = shell;
  html = html.replace(/<html lang="[^"]*"/, `<html lang="${locale}"`);
  html = html.replace(/<html lang="[^"]*" dir="[^"]*"/, `<html lang="${locale}" dir="${locale === 'en' ? 'ltr' : 'rtl'}"`);
  html = setTag(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = setTag(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(description)}" />`);
  html = setTag(html, /<meta\s+name="robots"[^>]*\/>/, `<meta name="robots" content="${robots}" />`);
  html = setTag(html, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${esc(url)}" />`);
  /* hreflang: by default all three locales are equivalent. App/check
   * shells pass hreflangLocales = the locales the app actually
   * supports, so alternates never point at fallback-language copies
   * (those shells are noindex and excluded from the sitemap). */
  const altUrls = { fa: faUrl, ar: arUrl, en: enUrl };
  /* Category shells exist only for locales with apps in the
   * category (e.g. no ar entertainment/music/news), so their
   * hreflang set is the locales that actually have the page —
   * never an alternate that would 404 (audit 13 Dec 2026). */
  const categoryMatch = faPath.match(/^\/category\/([^/]+)$/);
  const categoryLocales = categoryMatch
    ? ['fa', 'ar', 'en'].filter((loc) =>
        categories.some(
          (cat) => cat.slug === categoryMatch[1] && appsInCategoryForLocale(cat.name, loc).length > 0,
        ),
      )
    : null;
  const altLocales =
    hreflangLocales && hreflangLocales.length
      ? hreflangLocales
      : categoryLocales && categoryLocales.length
        ? categoryLocales
        : ['fa', 'ar', 'en'];
  for (const loc of ['fa', 'ar', 'en']) {
    html = setTag(
      html,
      new RegExp(`<link rel="alternate" hreflang="${loc}"[^>]*\\/>`),
      altLocales.includes(loc) ? `<link rel="alternate" hreflang="${loc}" href="${altUrls[loc]}" />` : '',
    );
  }
  const xDefaultUrl = altUrls[altLocales.includes('fa') ? 'fa' : altLocales[0]];
  html = setTag(html, /<link rel="alternate" hreflang="x-default"[^>]*\/>/, `<link rel="alternate" hreflang="x-default" href="${xDefaultUrl}" />`);
  html = setTag(html, /<meta property="og:type"[^>]*\/>/, `<meta property="og:type" content="${ogType}" />`);
  html = setTag(html, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${esc(title)}" />`);
  html = setTag(html, /<meta property="og:description"[^>]*\/>/, `<meta property="og:description" content="${esc(description)}" />`);
  html = setTag(html, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${esc(url)}" />`);
  html = setTag(html, /<meta property="og:image"[^>]*\/>/, `<meta property="og:image" content="${esc(ogImage)}" />`);
  html = setTag(html, /<meta property="og:image:alt"[^>]*\/>/, `<meta property="og:image:alt" content="${esc(title)}" />`);
  /* Dimensions only for the site's own OG card (1280×640); app
   * screenshot sizes vary, so they are not claimed. */
  if (ogImage === OG_IMAGE) {
    html = setTag(html, /<meta property="og:image:width"[^>]*\/>/, '<meta property="og:image:width" content="1280" />');
    html = setTag(html, /<meta property="og:image:height"[^>]*\/>/, '<meta property="og:image:height" content="640" />');
  }
  html = setTag(html, /<meta property="og:locale"[^>]*\/>/, `<meta property="og:locale" content="${locale === 'ar' ? 'ar_AR' : locale === 'en' ? 'en_US' : 'fa_IR'}" />`);
  const alternateLocales = ['fa_IR', 'ar_AR', 'en_US'].filter(
    (loc) => loc !== (locale === 'ar' ? 'ar_AR' : locale === 'en' ? 'en_US' : 'fa_IR'),
  );
  html = html.replace(
    /<meta property="og:locale"[^>]*\/>/,
    (match) => `${match}\n    ${alternateLocales.map((loc) => `<meta property="og:locale:alternate" content="${loc}" />`).join('\n    ')}`,
  );
  html = setTag(html, /<meta property="og:site_name"[^>]*\/>/, `<meta property="og:site_name" content="${locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار'}" />`);
  html = setTag(html, /<meta name="twitter:card"[^>]*\/>/, '<meta name="twitter:card" content="summary_large_image" />');
  html = setTag(html, /<meta name="twitter:site"[^>]*\/>/, '<meta name="twitter:site" content="@minibazaarapp" />');
  html = setTag(html, /<meta name="twitter:title"[^>]*\/>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  html = setTag(html, /<meta name="twitter:description"[^>]*\/>/, `<meta name="twitter:description" content="${esc(description)}" />`);
  html = setTag(html, /<meta name="twitter:image"[^>]*\/>/, `<meta name="twitter:image" content="${esc(ogImage)}" />`);
  html = setTag(html, /<meta name="twitter:image:alt"[^>]*\/>/, `<meta name="twitter:image:alt" content="${esc(title)}" />`);
  if (jsonLd.length) {
    html = html.replace('</head>', `    ${jsonLd.map(jsonLdScript).join('\n    ')}\n  </head>`);
  }
  /* Canonical internal hrefs: every prerendered route serves at its
   * trailing-slash URL, so slash-less hrefs only earn a 308. Rewrite
   * root-relative hrefs in the static body/footer to the canonical
   * form (files with an extension and #anchors keep their shape;
   * the slash goes before any #fragment). */
  const canonHrefs = (markup) =>
    markup.replace(/href="(\/(?!\/)[^"]*)"/g, (match, href) => {
      const [pathPart, ...rest] = href.split(/(?=[?#])/);
      if (!pathPart || pathPart.endsWith('/') || /\.[a-z0-9]+$/i.test(pathPart)) return match;
      return `href="${pathPart}/${rest.join('')}"`;
    });
  html = html.replace(
    // Vite hoists the module script into <head>; #root is the last
    // element in <body>, so anchor on </body> (not the script tag).
    /<div id="root">[\s\S]*?(?=<\/body>)/,
    `<div id="root">${STATIC_STYLE}<main class="seo-static">${canonHrefs(body)}</main><footer class="seo-static">${canonHrefs(footerLinks(locale))}</footer></div>`,
  );
  // Per-route critical CSS: swap the full inline sheet the Vite
  // plugin emitted for the group this page's first paint needs.
  const criticalGroup =
    faPath === '/'
      ? 'home'
      : faPath.startsWith('/app/')
        ? 'app'
        : ['/browse', '/search', '/charts', '/compare', '/trending', '/rankings', '/trust', '/developers', '/wishlist', '/scam-check'].includes(faPath) ||
            faPath.startsWith('/category/') ||
            faPath.startsWith('/check/') ||
            faPath.startsWith('/developer/')
          ? 'list'
          : 'base';
  const groupCss = readFileSync(join(CLIENT_DIR, 'src', `critical-${criticalGroup}.css`), 'utf8');
  html = html.replace(/<style>[\s\S]*?<\/style>/, `<style>${groupCss}</style>`);
  const embedded = { ...(embeddedDataFor(faPath, locale) ?? {}), footer: footerDataFor(locale) };
  if (embedded) {
    const json = JSON.stringify(embedded).replaceAll('<', '\\u003c');
    html = html.replace('</body>', `    <script id="mb-prerender" type="application/json">${json}</script>\n  </body>`);
  }
  return html;
}

function writeShell(path, html) {
  const dir = path === '/' ? DIST_DIR : join(DIST_DIR, ...path.split('/').filter(Boolean));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}

function appListItem(app, locale = 'fa') {
  /* Guard: `.map((app) => appListItem(app))` passes the array index as `locale`,
   * which used to emit /0/app/<slug>, /1/check/<slug> hrefs. */
  if (!['fa', 'ar', 'en'].includes(locale)) locale = 'fa';
  const prefix = localePrefix(locale);
  const name = appDisplayName(app, locale);
  const checkLabel = locale === 'ar' ? 'فحص الأمان' : locale === 'en' ? 'Safety check' : 'بررسی امنیت';
  return `<li><a href="${prefix}/app/${app.slug}"><strong>${esc(name)}</strong></a> — ${esc(appDisplayShort(app, locale))} (<a href="${prefix}/check/${app.slug}">${checkLabel}</a>)</li>`;
}

/* ---------------- shared schema ---------------- */

const organization = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'مینی‌بازار',
  alternateName: ['MiniBazaar', 'ميني بازار', 'بازار مینی اپ تلگرام', 'Telegram Mini App Marketplace', 'سوق تطبيقات تيليجرام المصغرة'],
  url: SITE,
  logo: OG_IMAGE,
  description: 'مینی‌بازار، بازار مینی اپ تلگرام برای کاربران ایرانی و عربی؛ کشف، بررسی و باز کردن مینی‌اپ‌های فارسی و عربی داخل تلگرام.',
  sameAs: [
    'https://x.com/minibazaarapp',
    'https://t.me/minibazaar_fa',
    'https://tg.app/apps/minibazaar/',
    'https://github.com/mohammad-modares/persian-miniapp-marketplace',
  ],
};

const website = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'مینی‌بازار',
  alternateName: ['MiniBazaar', 'ميني بازار', 'بازار مینی اپ تلگرام'],
  url: SITE,
  inLanguage: 'fa',
  publisher: { '@type': 'Organization', name: 'مینی‌بازار', url: SITE },
};

const faqPage = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  inLanguage: 'fa',
  mainEntity: faq.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
};

function itemList(name, listApps, path, locale = 'fa') {
  const prefix = localePrefix(locale);
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url: canonUrl(path),
    inLanguage: locale,
    numberOfItems: listApps.length,
    itemListElement: listApps.map((app, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: locale === 'en' ? app.nameEn || app.nameFa : app.nameFa,
      url: canonUrl(`${prefix}/app/${app.slug}`),
    })),
  };
}

const CATEGORY_SCHEMA = {
  'بازی': 'GameApplication',
  'مالی': 'FinanceApplication',
  'آموزش': 'EducationalApplication',
  'موسیقی': 'MultimediaApplication',
  'اخبار': 'CommunicationApplication',
  'سرگرمی': 'EntertainmentApplication',
  'ابزار مدیریت': 'BusinessApplication',
  'ابزار': 'UtilitiesApplication',
  'دستیار': 'UtilitiesApplication',
  'هوش مصنوعی': 'UtilitiesApplication',
  'وب۳ و دیفای': 'FinanceApplication',
  'وب3 و دیفای': 'FinanceApplication',
};

function appSchema(app, locale = 'fa') {
  const prefix = localePrefix(locale);
  const languages = Array.isArray(app.languages)
    ? app.languages
    : String(app.languages || '')
        .split(',')
        .map((lang) => lang.trim())
        .filter(Boolean);
  const hasPrice = app.price != null && Number(app.price) > 0;
  /* Telegram Stars has no ISO 4217 code, so a Stars-priced premium
   * offer carries the amount in description text instead of a fake
   * priceCurrency. Free apps keep the conventional price 0 offer. */
  const isStarsPrice = /^(xtr|stars?|telegram stars)$/i.test(String(app.priceCurrency || ''));
  /* In-app purchases: declared payment methods (dataSafety) or a
   * numeric Stars/TON price. Stars and TON have no ISO 4217 code,
   * so the premium offer carries the amount/method in description
   * text instead of a fake priceCurrency. Opening the app itself
   * stays free, so the price-0 offer remains truthful alongside. */
  const payments = app.dataSafety?.payments ?? app.payments ?? null;
  const paymentNames = payments
    ? [
        payments.stars ? 'Telegram Stars' : null,
        payments.ton ? 'TON' : null,
        payments.card ? 'bank card' : null,
      ].filter(Boolean)
    : [];
  const pricingStars = app.pricing?.stars ?? app.priceStars ?? null;
  const pricingTon = app.pricing?.ton ?? app.priceTon ?? null;
  const iapParts = [
    ...(pricingStars != null ? [`${pricingStars} Telegram Stars`] : []),
    ...(pricingTon != null ? [`${pricingTon} TON`] : []),
    ...(pricingStars == null && pricingTon == null ? paymentNames : []),
  ];
  const freeOffer = { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' };
  const offers = !hasPrice
    ? iapParts.length
      ? [
          freeOffer,
          {
            '@type': 'Offer',
            description: `Free to open; in-app purchases available (${iapParts.join(', ')})`,
            availability: 'https://schema.org/InStock',
            url: canonUrl(`${prefix}/app/${app.slug}`),
          },
        ]
      : freeOffer
    : isStarsPrice
      ? {
          '@type': 'Offer',
          description: `Premium: ${app.price} Telegram Stars`,
          availability: 'https://schema.org/InStock',
          url: canonUrl(`${prefix}/app/${app.slug}`),
        }
      : {
          '@type': 'Offer',
          price: String(app.price),
          priceCurrency: app.priceCurrency || 'USD',
          availability: 'https://schema.org/InStock',
          url: canonUrl(`${prefix}/app/${app.slug}`),
        };
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: appDisplayName(app, locale),
    alternateName: locale === 'en' ? app.nameFa : app.nameEn,
    description: truncate(
      locale === 'ar'
        ? app.descriptionAr || app.shortAr || app.descriptionFa || app.shortFa
        : locale === 'en'
          ? app.descriptionEn || app.descriptionFa || app.shortFa
          : app.descriptionFa || app.shortFa,
      300,
    ),
    url: canonUrl(`${prefix}/app/${app.slug}`),
    applicationCategory: CATEGORY_SCHEMA[app.category] || 'UtilitiesApplication',
    operatingSystem: 'Telegram',
    inLanguage: languages.length ? languages : 'fa',
    offers,
    isAccessibleForFree: !hasPrice,
  };
  if (app.link) {
    schema.installUrl = app.link;
    schema.potentialAction = {
      '@type': 'InstallAction',
      target: app.link,
    };
  }
  /* Cover image: explicit icon/cover URL when the catalog provides
   * one, else the first screenshot is the cover. */
  const images = [
    ...(app.iconUrl ? [app.iconUrl.startsWith('http') ? app.iconUrl : `${SITE}${app.iconUrl}`] : []),
    ...(app.screenshots || []).map((src) => (src.startsWith('http') ? src : `${SITE}${src}`)),
  ];
  if (images.length) schema.image = images;
  const screenshotUrls = (app.screenshots || []).map((src) => (src.startsWith('http') ? src : `${SITE}${src}`));
  if (screenshotUrls.length) schema.screenshot = screenshotUrls;
  if (app.developer) {
    schema.author = {
      '@type': 'Organization',
      name: app.developer,
      url: canonUrl(`${prefix}/developer/${app.developerSlug || slugifyDeveloper(app.developer)}`),
    };
  }
  if (app.createdAt) schema.datePublished = String(app.createdAt).slice(0, 10);
  if (app.updatedAt) schema.dateModified = String(app.updatedAt).slice(0, 10);
  /* aggregateRating only from real approved reviews — never from the
   * curated display rating. */
  if (app.reviewCount > 0 && app.reviewAverage) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: String(app.reviewAverage),
      reviewCount: app.reviewCount,
      bestRating: '5',
      worstRating: '1',
    };
  }
  return schema;
}

/* ---------------- security / green-check helpers ---------------- */

const SECURITY_STEP_KEYS = ['link_valid', 'scan_clean', 'bot_verified', 'no_reports', 'no_impersonation', 'screenshots_valid'];

/** Green-check badge from prerender data; null when the snapshot
 * predates security capture (shells then explain the steps and link
 * to the live interactive check instead of inventing a verdict). */
function securityOf(app) {
  if (!app.security || !Array.isArray(app.security.steps)) return null;
  return { greenCheck: Boolean(app.security.greenCheck), steps: app.security.steps };
}

/* ---- Play-style app-page blocks ----
 * "About this app", ratings summary (real reviews only), data
 * safety (mirrors the SPA's resolveDataSafety + DataSafetySection
 * rows), price/languages/dates spec rows, a per-app FAQ composed
 * from the app's real catalog data, and "More by developer". */

function fill(template, vars) {
  return Object.entries(vars).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template);
}

function hasKey(locale, key) {
  return Boolean(DICT[locale]?.[key]);
}

const LANG_NAMES = {
  fa: { fa: 'فارسی', ar: 'عربی', en: 'انگلیسی', tr: 'ترکی', es: 'اسپانیایی', ru: 'روسی', zh: 'چینی', hi: 'هندی' },
  ar: { fa: 'الفارسية', ar: 'العربية', en: 'الإنجليزية', tr: 'التركية', es: 'الإسبانية', ru: 'الروسية', zh: 'الصينية', hi: 'الهندية' },
  en: { fa: 'Persian', ar: 'Arabic', en: 'English', tr: 'Turkish', es: 'Spanish', ru: 'Russian', zh: 'Chinese', hi: 'Hindi' },
};

function languageNames(locale, app) {
  return appLangs(app).map((code) => LANG_NAMES[locale][code] || code.toUpperCase());
}

function resolveDataSafety(app) {
  const ds = app.dataSafety ?? {};
  const steps = securityOf(app)?.steps ?? app.greenCheckSteps ?? [];
  const scanStep = steps.find((step) => step.key === 'scan_clean');
  const scanClean = scanStep ? scanStep.passed : null;
  return {
    walletConnect: ds.walletConnect ?? app.walletConnect ?? 'unknown',
    seedPhraseAsk: ds.seedPhraseAsk ?? app.seedPhraseAsk ?? (scanClean === null ? 'unknown' : !scanClean),
    payments: ds.payments ?? app.payments ?? null,
    externalLinks: ds.externalLinks ?? app.externalLinks ?? 'unknown',
    dataCollected: ds.dataCollected ?? app.dataCollected ?? null,
    steps,
  };
}

function paymentMethodNames(locale, payments) {
  if (!payments) return [];
  return [
    payments.stars ? gt(locale, 'detail.dsPayStars') : null,
    payments.ton ? gt(locale, 'detail.dsPayTon') : null,
    payments.card ? gt(locale, 'detail.dsPayCard') : null,
  ].filter(Boolean);
}

/** Honest price text: free to open; declared in-app purchases named. */
function priceText(locale, app) {
  const free = gt(locale, 'common.free');
  const pricingStars = app.pricing?.stars ?? app.priceStars ?? null;
  const pricingTon = app.pricing?.ton ?? app.priceTon ?? null;
  const priced = [
    ...(pricingStars != null ? [fill(gt(locale, 'detail.priceStars'), { stars: pricingStars })] : []),
    ...(pricingTon != null ? [fill(gt(locale, 'detail.priceTon'), { ton: pricingTon })] : []),
  ];
  if (priced.length) return `${free} · ${priced.join(' · ')}`;
  const names = paymentMethodNames(locale, resolveDataSafety(app).payments);
  if (names.length) {
    const iap = locale === 'ar' ? 'مشتريات داخل التطبيق' : locale === 'en' ? 'in-app purchases' : 'خرید درون‌برنامه‌ای';
    return `${free} · ${iap} (${names.join(locale === 'en' ? ', ' : '، ')})`;
  }
  return free;
}

function dataSafetyBody(locale, app) {
  const safety = resolveDataSafety(app);
  const signalState = (signal, goodWhen) => (signal === 'unknown' ? 'unknown' : signal === goodWhen ? 'pass' : 'fail');
  const warnOnFail = (signal) => {
    const state = signalState(signal, false);
    return state === 'fail' ? 'warn' : state;
  };
  const stepState = (key) => {
    const step = safety.steps.find((s) => s.key === key);
    return !step ? 'unknown' : step.passed ? 'pass' : 'warn';
  };
  const names = paymentMethodNames(locale, safety.payments);
  const paymentDetail =
    safety.payments === null
      ? gt(locale, 'detail.dsNotVerified')
      : names.length
        ? fill(gt(locale, 'detail.dsPaymentsList'), { methods: names.join(locale === 'en' ? ', ' : '، ') })
        : gt(locale, 'detail.dsPaymentsNone');
  const dataDetail =
    safety.dataCollected === null
      ? gt(locale, 'detail.dsNotVerified')
      : safety.dataCollected.length
        ? fill(gt(locale, 'detail.dsDataList'), {
            items: safety.dataCollected
              .map((code) => (hasKey(locale, `detail.dataItem.${code}`) ? gt(locale, `detail.dataItem.${code}`) : code))
              .join(locale === 'en' ? ', ' : '، '),
          })
        : gt(locale, 'detail.dsDataNone');
  const rows = [
    [
      warnOnFail(safety.walletConnect),
      gt(locale, 'detail.dsWalletConnect'),
      safety.walletConnect === 'unknown'
        ? gt(locale, 'detail.dsNotVerified')
        : safety.walletConnect
          ? gt(locale, 'detail.dsWalletYes')
          : gt(locale, 'detail.dsWalletNo'),
    ],
    [
      signalState(safety.seedPhraseAsk, false),
      gt(locale, 'detail.dsSeedPhrase'),
      safety.seedPhraseAsk === 'unknown'
        ? gt(locale, 'detail.dsNotVerified')
        : safety.seedPhraseAsk
          ? gt(locale, 'detail.dsSeedYes')
          : gt(locale, 'detail.dsSeedNo'),
    ],
    [safety.payments === null ? 'unknown' : 'pass', gt(locale, 'detail.dsPayments'), paymentDetail],
    [
      warnOnFail(safety.externalLinks),
      gt(locale, 'detail.dsExternalLinks'),
      safety.externalLinks === 'unknown'
        ? gt(locale, 'detail.dsNotVerified')
        : safety.externalLinks
          ? gt(locale, 'detail.dsExternalYes')
          : gt(locale, 'detail.dsExternalNo'),
    ],
    [
      safety.dataCollected === null ? 'unknown' : safety.dataCollected.length ? 'warn' : 'pass',
      gt(locale, 'detail.dsDataCollected'),
      dataDetail,
    ],
    [stepState('bot_verified'), gt(locale, 'detail.dsBot'), gt(locale, 'security.step.bot_verified')],
    [stepState('link_valid'), gt(locale, 'detail.dsLink'), gt(locale, 'security.step.link_valid')],
    [stepState('no_reports'), gt(locale, 'detail.dsReports'), gt(locale, 'security.step.no_reports')],
    [stepState('no_impersonation'), gt(locale, 'detail.dsImpersonation'), gt(locale, 'security.step.no_impersonation')],
  ];
  const pricingStars = app.pricing?.stars ?? app.priceStars ?? null;
  const pricingTon = app.pricing?.ton ?? app.priceTon ?? null;
  const pricingBlock =
    pricingStars != null || pricingTon != null
      ? `<h3>${esc(gt(locale, 'detail.priceTitle'))}</h3>\n${pricingStars != null ? `<p>${esc(fill(gt(locale, 'detail.priceStars'), { stars: pricingStars }))}</p>` : ''}${pricingTon != null ? `<p>${esc(fill(gt(locale, 'detail.priceTon'), { ton: pricingTon }))}</p>` : ''}`
      : '';
  return `<h2>${esc(gt(locale, 'detail.dataSafetyTitle'))}</h2>
<p>${esc(gt(locale, 'detail.dataSafetyIntro'))}</p>
<ul>
${rows.map(([state, label, detail]) => `<li><strong>${esc(label)}</strong> — ${esc(detail)} (${esc(gt(locale, `detail.dsState.${state}`))})</li>`).join('\n')}
</ul>
${pricingBlock}`;
}

function ratingsSummaryBody(locale, app) {
  const num = NUM[locale];
  const heading = gt(locale, 'detail.reviews');
  if (app.reviewCount > 0 && app.reviewAverage) {
    const rounded = Math.max(0, Math.min(5, Math.round(app.reviewAverage)));
    const stars = `${'★'.repeat(rounded)}${'☆'.repeat(5 - rounded)}`;
    const basedOn =
      locale === 'ar'
        ? `${num(app.reviewAverage)} من 5 — بناءً على ${num(app.reviewCount)} رأيًا معتمدًا من المستخدمين`
        : locale === 'en'
          ? `${num(app.reviewAverage)} out of 5 — based on ${num(app.reviewCount)} approved user reviews`
          : `${num(app.reviewAverage)} از ۵ — بر اساس ${num(app.reviewCount)} نظر تأییدشده کاربران`;
    return `<h2>${esc(heading)}</h2>\n<p><span aria-hidden="true">${stars}</span> ${esc(basedOn)}</p>`;
  }
  const noReviews =
    locale === 'ar'
      ? 'لم تُسجَّل آراء مستخدمين لهذا التطبيق بعد؛ لا يعرض ميني بازار تقييمًا دون آراء حقيقية.'
      : locale === 'en'
        ? 'No user reviews have been recorded for this app yet; MiniBazaar shows no rating without real reviews.'
        : 'هنوز نظر کاربری برای این اپ ثبت نشده است؛ مینی‌بازار بدون نظر واقعی امتیازی نمایش نمی‌دهد.';
  const signals = [
    ...(app.upvotes ? [`${locale === 'ar' ? 'أصوات مستخدمي ميني بازار' : locale === 'en' ? 'MiniBazaar user votes' : 'رأی کاربران مینی‌بازار'}: ${num(app.upvotes)}`] : []),
    ...(app.monthlyUsers ? [`${locale === 'ar' ? 'المستخدمون شهريًا' : locale === 'en' ? 'Monthly users' : 'کاربران ماهانه'}: ${num(app.monthlyUsers)}`] : []),
  ];
  return `<h2>${esc(heading)}</h2>\n<p>${esc(noReviews)}</p>${signals.length ? `\n<p>${esc(signals.join(' · '))}</p>` : ''}`;
}

function appSpecRows(locale, app) {
  const rows = [
    [gt(locale, 'detail.priceTitle'), priceText(locale, app)],
    [gt(locale, 'detail.infoUsername'), `@${app.username}`],
    [gt(locale, 'detail.infoType'), app.isMiniApp ? gt(locale, 'common.miniApp') : gt(locale, 'common.bot')],
    [gt(locale, 'detail.infoLanguages'), languageNames(locale, app).join(locale === 'en' ? ', ' : '، ')],
    ...(app.createdAt ? [[gt(locale, 'detail.infoListedSince'), String(app.createdAt).slice(0, 10)]] : []),
    ...(app.updatedAt ? [[gt(locale, 'common.lastUpdated'), String(app.updatedAt).slice(0, 10)]] : []),
  ];
  return rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('\n');
}

/** Per-app FAQ composed only from this app's real catalog data. */
function appFaqs(locale, app) {
  const name = appDisplayName(app, locale);
  const sec = securityOf(app);
  const passedCount = sec ? sec.steps.filter((step) => step.passed).length : 0;
  const price = priceText(locale, app);
  const langs = languageNames(locale, app).join(locale === 'en' ? ', ' : '، ');
  if (locale === 'ar') {
    return [
      {
        q: `هل ${name} مجاني؟`,
        a: `${name} مجاني للفتح داخل تيليغرام (${price}). تُعرض أي مشتريات داخل التطبيق داخل التطبيق نفسه، ولا يطلب ميني بازار أي دفع لفتح التطبيق.`,
      },
      {
        q: `كيف أفتح ${name}؟`,
        a: `افتح ${name} فقط من الرابط الرسمي في هذه الصفحة؛ اسم مستخدم البوت الدقيق هو @${app.username}. لا تثق بالأسماء المشابهة مع حرف زائد، وإن طلب التطبيق عبارة استرداد محفظتك أو مفتاحها الخاص فاخرج فورًا.`,
      },
      {
        q: `هل ${name} آمن؟`,
        a: sec
          ? `اجتاز ${name} ${arNumber(passedCount)} من ${arNumber(sec.steps.length)} فحوص أمنية آلية في ميني بازار${sec.greenCheck ? ' ويحمل العلامة الخضراء الأمنية' : ' ولا يحمل العلامة الخضراء الأمنية بعد'}. الفحوص الآلية تقلّل الخطر لكنها ليست ضمانًا للأمان؛ شاهد قسم سلامة البيانات ونتيجة فحص الأمان قبل الدفع أو ربط محفظتك.`
          : `تُحسب نتيجة فحوص ${name} الأمنية من البيانات الحيّة؛ شغّل فحص الاحتيال التفاعلي لمشاهدة النتيجة الحالية. الفحوص الآلية تقلّل الخطر لكنها ليست ضمانًا للأمان؛ طابِق اسم مستخدم البوت الدقيق مع هذه الصفحة قبل الدفع أو ربط محفظتك.`,
      },
      {
        q: `ما اللغات التي يدعمها ${name}؟`,
        a: `يدعم ${name} اللغات التالية حسب كتالوج ميني بازار: ${langs}.`,
      },
      ...(app.developer
        ? [
            {
              q: `من مطوّر ${name}؟`,
              a: `مطوّر ${name} هو ${app.developer}. تجد جميع تطبيقات هذا المطوّر في صفحة المطوّر في ميني بازار.`,
            },
          ]
        : []),
    ];
  }
  if (locale === 'en') {
    return [
      {
        q: `Is ${name} free?`,
        a: `${name} is free to open inside Telegram (${price}). Any in-app purchases are offered inside the app itself; MiniBazaar never charges to open an app.`,
      },
      {
        q: `How do I open ${name}?`,
        a: `Open ${name} only from the official link on this page; the bot’s exact username is @${app.username}. Do not trust look-alike names with one extra letter, and leave immediately if the app asks for your wallet recovery phrase or private key.`,
      },
      {
        q: `Is ${name} safe?`,
        a: sec
          ? `${name} passed ${passedCount} of ${sec.steps.length} automated MiniBazaar security checks${sec.greenCheck ? ' and holds the security green check' : ' and does not hold the security green check yet'}. Automated checks reduce risk but never guarantee safety; see the data-safety section and the safety-check result before paying or connecting a wallet.`
          : `${name}’s security-step results are computed from live data; run the interactive scam check for the current verdict. Automated checks reduce risk but never guarantee safety; match the bot’s exact username against this page before paying or connecting a wallet.`,
      },
      {
        q: `Which languages does ${name} support?`,
        a: `According to the MiniBazaar catalog, ${name} supports: ${langs}.`,
      },
      ...(app.developer
        ? [
            {
              q: `Who developed ${name}?`,
              a: `${name} was developed by ${app.developer}. You can find all of this developer’s apps on their MiniBazaar developer page.`,
            },
          ]
        : []),
    ];
  }
  return [
    {
      q: `آیا ${name} رایگان است؟`,
      a: `${name} برای باز کردن داخل تلگرام رایگان است (${price}). خریدهای درون‌برنامه‌ای، اگر وجود داشته باشند، داخل خود اپ عرضه می‌شوند و مینی‌بازار برای باز کردن اپ هیچ پرداختی نمی‌خواهد.`,
    },
    {
      q: `چطور ${name} را باز کنم؟`,
      a: `${name} را فقط از لینک رسمی همین صفحه باز کنید؛ نام کاربری دقیق ربات @${app.username} است. به نام‌های شبیه با یک حرف اضافه اعتماد نکنید و اگر اپ عبارت بازیابی یا کلید خصوصی کیف پول خواست، فوراً خارج شوید.`,
    },
    {
      q: `آیا ${name} امن است؟`,
      a: sec
        ? `${name} ${faNumber(passedCount)} از ${faNumber(sec.steps.length)} بررسی امنیتی خودکار مینی‌بازار را گذرانده است${sec.greenCheck ? ' و تیک سبز امنیتی دارد' : ' و هنوز تیک سبز امنیتی ندارد'}. بررسی‌های خودکار ریسک را کم می‌کنند اما تضمین امنیت نیستند؛ پیش از پرداخت یا وصل کردن کیف پول، بخش امنیت داده و نتیجه بررسی امنیت را ببینید.`
        : `نتیجه مراحل امنیتی ${name} از داده زنده محاسبه می‌شود؛ برای دیدن نتیجه فعلی بررسی تعاملی کلاهبرداری را اجرا کنید. بررسی‌های خودکار ریسک را کم می‌کنند اما تضمین امنیت نیستند؛ پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق ربات را با همین صفحه تطبیق دهید.`,
    },
    {
      q: `${name} چه زبان‌هایی را پشتیبانی می‌کند؟`,
      a: `طبق کاتالوگ مینی‌بازار، ${name} این زبان‌ها را پشتیبانی می‌کند: ${langs}.`,
    },
    ...(app.developer
      ? [
          {
            q: `توسعه‌دهنده ${name} کیست؟`,
            a: `توسعه‌دهنده ${name} ${app.developer} است. همه اپ‌های این توسعه‌دهنده را در صفحه توسعه‌دهنده او در مینی‌بازار می‌بینید.`,
          },
        ]
      : []),
  ];
}

function moreByDeveloperBody(locale, app) {
  const slug = app.developerSlug || (app.developer ? slugifyDeveloper(app.developer) : '');
  if (!slug) return '';
  const others = apps.filter((candidate) => candidate.slug !== app.slug && (candidate.developerSlug || slugifyDeveloper(candidate.developer || '')) === slug).slice(0, 5);
  if (!others.length) return '';
  const heading =
    locale === 'ar' ? `تطبيقات أخرى من ${app.developer}` : locale === 'en' ? `More by ${app.developer}` : `اپ‌های دیگر ${app.developer}`;
  return `<h2>${esc(heading)}</h2>\n<ul>\n${others.map((rel) => appListItem(rel, locale)).join('\n')}\n</ul>\n<p><a href="${localePrefix(locale)}/developer/${slug}">${esc(heading)}</a></p>`;
}

function faqPageLd(locale, pairs) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: pairs.map((pair) => ({
      '@type': 'Question',
      name: pair.q,
      acceptedAnswer: { '@type': 'Answer', text: pair.a },
    })),
  };
}

function faqBody(locale, pairs, heading) {
  return `<h2>${esc(heading)}</h2>\n${pairs.map((pair) => `<h3>${esc(pair.q)}</h3>\n<p>${esc(pair.a)}</p>`).join('\n')}`;
}

/** Display name for an app in a locale (catalog names are Persian;
 * English name used on /en when present). */
function appDisplayName(app, locale) {
  if (locale === 'ar') return app.nameAr || app.nameFa;
  return locale === 'en' ? app.nameEn || app.nameFa : app.nameFa;
}

function appDisplayShort(app, locale) {
  if (locale === 'ar') return app.shortAr || app.shortFa;
  if (locale === 'en') return app.descriptionEn ? truncate(app.descriptionEn.split(/(?<=[.!?])\s/)[0], 140) : app.shortFa;
  return app.shortFa;
}

function categoryDisplayName(cat, locale) {
  if (!cat) return '';
  if (locale === 'ar') return AR_CATEGORY[cat.slug]?.name || cat.name;
  if (locale === 'en') return gt('en', `cat.${cat.slug}.name`);
  return cat.name;
}

const BRAND = { fa: 'مینی‌بازار', ar: 'ميني بازار', en: 'MiniBazaar' };
const HOME_PATH = { fa: '/', ar: '/ar/', en: '/en/' };
const NUM = { fa: faNumber, ar: arNumber, en: arNumber };

/* ---- Play-style crawlable link blocks ----
 * Category chips (home/browse) and a footer link block on every
 * shell: top categories + top apps for the shell's locale, so
 * crawlers always see the same internal-link graph Play exposes. */

const LINK_COPY = {
  fa: {
    categories: 'دسته‌بندی‌های مینی‌اپ',
    topApps: 'محبوب‌ترین مینی‌اپ‌ها',
    quickAccess: 'دسترسی سریع',
    chipsLabel: 'دسته‌بندی‌های مینی‌اپ تلگرام',
    browse: 'همه مینی‌اپ‌ها',
    charts: 'جدول برترین‌ها',
    scamCheck: 'بررسی کلاهبرداری',
    trust: 'اعتماد و امنیت',
    developers: 'توسعه‌دهندگان',
    guides: 'راهنماها',
    audit: 'ممیزی مینی‌اپ — امنیت و کیفیت',
    pricing: 'قیمت‌ها — کیت شروع، ممیزی و ارتقای جایگاه',
    submit: 'ثبت رایگان اپ',
    categoryApps: (name) => `مینی‌اپ‌های ${name}`,
  },
  ar: {
    categories: 'تصنيفات التطبيقات المصغّرة',
    topApps: 'أشهر التطبيقات المصغّرة',
    quickAccess: 'وصول سريع',
    chipsLabel: 'تصنيفات تطبيقات تيليغرام المصغّرة',
    browse: 'جميع التطبيقات المصغّرة',
    charts: 'جداول الأفضل',
    scamCheck: 'فحص الاحتيال',
    trust: 'الثقة والأمان',
    developers: 'المطوّرون',
    guides: 'الأدلة',
    audit: 'تدقيق التطبيق المصغّر — الأمان والجودة',
    pricing: 'الأسعار — حقيبة البدء والتدقيق والترقية',
    submit: 'إضافة تطبيق مجانًا',
    categoryApps: (name) => `تطبيقات ${name} المصغّرة`,
  },
  en: {
    categories: 'Mini App categories',
    topApps: 'Most popular Mini Apps',
    quickAccess: 'Quick access',
    chipsLabel: 'Telegram Mini App categories',
    browse: 'All Mini Apps',
    charts: 'Top charts',
    scamCheck: 'Scam check',
    trust: 'Trust & safety',
    developers: 'Developers',
    guides: 'Guides',
    audit: 'Mini App audit — security & quality',
    pricing: 'Pricing — starter kit, audit & promotion',
    submit: 'List your app free',
    categoryApps: (name) => `${name} Mini Apps`,
  },
};

/* Native (default) language, mirroring client/src/lib/lang.ts:
 * single-language, [fa,en]->fa, [ar,en]/[ar,fa,en]->ar,
 * [en,ru]->en, curated overrides; wide multilingual global
 * apps are native to none. Featured/popular lists order
 * language-native apps first. */
const NATIVE_OVERRIDES = { kalameh: 'fa', 'admin-tools': 'fa' };
function nativeLanguageOf(app) {
  if (NATIVE_OVERRIDES[app.slug]) return NATIVE_OVERRIDES[app.slug];
  const codes = String(app.languages || '').split(',').map((c) => c.trim().toLowerCase()).filter(Boolean);
  const key = codes.join(',');
  if (codes.length === 1 && ['fa', 'ar', 'en'].includes(key)) return key;
  if (key === 'fa,en') return 'fa';
  if (key === 'ar,en' || key === 'ar,fa,en') return 'ar';
  if (key === 'en,ru') return 'en';
  return null;
}
function nativeTier(app, locale) {
  return nativeLanguageOf(app) === locale ? 0 : 1;
}

function topAppsForLocale(locale, limit = 6) {
  return [...appsForLocale(locale)]
    .sort(
      (a, b) =>
        nativeTier(a, locale) - nativeTier(b, locale) ||
        (b.reviewCount || 0) - (a.reviewCount || 0) ||
        a.slug.localeCompare(b.slug),
    )
    .slice(0, limit);
}

function topCategoriesForLocale(locale) {
  return [...categoriesForLocale(locale)].sort(
    (a, b) => appsInCategoryForLocale(b.name, locale).length - appsInCategoryForLocale(a.name, locale).length,
  );
}

function categoryChips(locale) {
  const prefix = localePrefix(locale);
  const copy = LINK_COPY[locale];
  const chips = topCategoriesForLocale(locale)
    .map(
      (cat) =>
        `<a href="${prefix}/category/${cat.slug}">${esc(copy.categoryApps(categoryDisplayName(cat, locale)))}</a>`,
    )
    .join(' · ');
  return `<nav aria-label="${esc(copy.chipsLabel)}"><p>${chips}</p></nav>`;
}

function footerLinks(locale) {
  const prefix = localePrefix(locale);
  const copy = LINK_COPY[locale];
  // Mirror the React Footer: quick access first, then categories
  // (locale count desc, slug tie-break, thin <5 categories omitted),
  // then top apps — so hydration does not reshuffle the footer.
  const categoryLinks = [...categoriesForLocale(locale)]
    .filter((cat) => appsInCategoryForLocale(cat.name, locale).length >= 5)
    .sort(
      (a, b) =>
        appsInCategoryForLocale(b.name, locale).length - appsInCategoryForLocale(a.name, locale).length ||
        a.slug.localeCompare(b.slug),
    )
    .map((cat) => `<li><a href="${prefix}/category/${cat.slug}">${esc(copy.categoryApps(categoryDisplayName(cat, locale)))}</a></li>`)
    .join('\n');
  const appLinks = topAppsForLocale(locale)
    .map((app) => `<li><a href="${prefix}/app/${app.slug}">${esc(appDisplayName(app, locale))}</a></li>`)
    .join('\n');
  return `
<h2>${esc(copy.quickAccess)}</h2>
<ul>
<li><a href="${prefix}/browse">${esc(copy.browse)}</a></li>
<li><a href="${prefix}/charts">${esc(copy.charts)}</a></li>
<li><a href="${prefix}/trending">${esc(gt(locale, 'nav.trending'))}</a></li>
<li><a href="${prefix}/rankings">${esc(gt(locale, 'nav.rankings'))}</a></li>
<li><a href="${prefix}/scam-check">${esc(copy.scamCheck)}</a></li>
<li><a href="${prefix}/finder">${esc(gt(locale, 'nav.finder'))}</a></li>
<li><a href="${prefix}/trust">${esc(copy.trust)}</a></li>
<li><a href="${prefix}/developers">${esc(copy.developers)}</a></li>
<li><a href="${prefix}/guides">${esc(copy.guides)}</a></li>
<li><a href="${prefix}/guides/what-is-telegram-mini-app">${esc(gt(locale, 'guides.whatis.short'))}</a></li>
<li><a href="${prefix}/persian-mini-apps">${esc(gt(locale, 'hub.persian.short'))}</a></li>
<li><a href="${prefix}/arabic-mini-apps">${esc(gt(locale, 'hub.arabic.short'))}</a></li>
<li><a href="${prefix}/guides/best-islamic-telegram-bots">${esc(gt(locale, 'guides.islamic.short'))}</a></li>
<li><a href="${prefix}/guides/telegram-translation-bots">${esc(gt(locale, 'guides.translate.short'))}</a></li>
<li><a href="${prefix}/audit">${esc(copy.audit)}</a></li>
<li><a href="${prefix}/pricing">${esc(copy.pricing)}</a></li>
<li><a href="${prefix}/submit">${esc(copy.submit)}</a></li>
</ul>
<h2>${esc(copy.categories)}</h2>
<ul>
${categoryLinks}
</ul>
<h2>${esc(copy.topApps)}</h2>
<ul>
${appLinks}
</ul>`;
}

/* ---------------- home ---------------- */

const topApps = [...faApps].sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0) || a.slug.localeCompare(b.slug)).slice(0, 8);

const homeBody = `
<h1>مینی‌بازار؛ بازار مینی اپ تلگرام برای کاربران ایرانی و عربی</h1>
<p>مینی‌بازار یک بازار مینی اپ تلگرام است که مینی‌اپ‌ها و ربات‌های فارسی و عربی تلگرام را یکجا جمع می‌کند: در این بازار مینی‌اپ‌های تلگرام هر اپ پیش از انتشار از بررسی امنیتی عبور می‌کند و صفحه اختصاصی با توضیح فارسی دارد و اسکرین‌شات و نظر واقعی کاربران، هرجا توسعه‌دهنده و کاربران فراهم کرده باشند، نمایش داده می‌شود. از <a href="/browse">فهرست همه مینی‌اپ‌ها</a> شروع کنید، <a href="/trending">مینی‌اپ‌های ترند</a> را ببینید یا اگر توسعه‌دهنده‌اید، اپ‌تان را در صفحه <a href="/developers">توسعه‌دهندگان</a> رایگان ثبت کنید.</p>
<h2>بررسی کلاهبرداری ربات و مینی‌اپ تلگرام</h2>
<p>نام کاربری یا لینک t.me هر ربات یا مینی‌اپی را در <a href="/scam-check">ابزار بررسی کلاهبرداری مینی‌بازار</a> وارد کنید تا امتیاز ریسک، وضعیت تیک سبز امنیتی و نشانه‌های جعل هویت آن را ببینید؛ پیش از پرداخت یا وصل کردن کیف پول، اول امنیتش را چک کنید.</p>
<h2>دسته‌بندی مینی‌اپ‌های فارسی تلگرام</h2>
<ul>
${categoriesForLocale('fa').map((cat) => `<li><a href="/category/${cat.slug}"><strong>مینی‌اپ‌های ${esc(cat.name)}</strong></a> — ${esc(cat.descriptionFa)} (${faNumber(appsInCategoryForLocale(cat.name, 'fa').length)} اپ)</li>`).join('\n')}
</ul>
<h2>محبوب‌ترین مینی‌اپ‌های فارسی</h2>
<ul>
${topApps.map((app) => appListItem(app)).join('\n')}
</ul>
<p><a href="/browse">مشاهده همه مینی‌اپ‌های فارسی تلگرام</a></p>
<p>مینی‌بازار · ميني بازار یک بازار مینی اپ تلگرام برای کاربران ایرانی و عربی است: مینی‌اپ‌ها و ربات‌های فارسی و عربی تلگرام، مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی یا عربی، همه در یک بازار سه‌زبانه. هر مینی‌اپ صفحه اختصاصی با توضیح فارسی، قابلیت‌ها، امتیاز و نظر کاربران و نشان تأیید دارد تا پیش از باز کردن یا پرداخت، انتخاب آگاهانه‌تری داشته باشید.</p>
<p>در حال حاضر ${faNumber(faApps.length)} مینی‌اپ و ربات فارسی در ${faNumber(categoriesForLocale('fa').length)} دسته‌بندی در مینی‌بازار ثبت شده است. همه اپ‌ها پیش از انتشار از بررسی امنیتی عبور می‌کنند تا ربات‌های کلاهبردار و درینرها به بازار نرسند. اگر دنبال بهترین مینی‌اپ‌های تلگرام به زبان فارسی هستید، از دسته‌بندی‌ها شروع کنید یا فهرست کامل را ببینید.</p>
<h2>چرا مینی‌بازار؟</h2>
<p>تلگرام پر از مینی‌اپ و ربات است، اما پیدا کردن نمونه‌های فارسیِ سالم میان انبوه ربات‌های جعلی آسان نیست. مینی‌بازار اپ‌های فارسی‌زبان را یکجا جمع می‌کند، برای هر کدام صفحه فارسی می‌سازد و اسکرین‌شات و نظر واقعی کاربران را هرجا موجود باشد نمایش می‌دهد و ابزار بررسی کلاهبرداری دارد تا نام کاربری مشکوک را پیش از پرداخت چک کنید. توسعه‌دهندگان هم می‌توانند مینی‌اپ یا رباتشان را رایگان ثبت کنند و با استارز یا TON جایگاهشان را ارتقا دهند.</p>
<p>${esc(gt('fa', 'home.seoP4'))}</p>
<h2>پرسش‌های پرتکرار درباره مینی‌اپ‌های فارسی تلگرام</h2>
${faq.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>راهنمای مینی‌اپ‌های تلگرام</h2>
<ul>
<li><a href="/guides/what-is-telegram-mini-app">مینی اپ تلگرام چیست؟ راهنمای ساده برای شروع امن</a></li>
<li><a href="/persian-mini-apps">مینی‌اپ‌های فارسی تلگرام؛ فهرست کامل و بررسی‌شده</a></li>
<li><a href="/guides/build-mini-app">ساخت مینی‌اپ تلگرام؛ آموزش گام‌به‌گام</a></li>
<li><a href="/guides/stars-payments">پرداخت با استارز تلگرام؛ خرید امن و فروش</a></li>
<li><a href="/guides/stay-safe">تشخیص مینی‌اپ کلاهبرداری تلگرام</a></li>
<li><a href="/guides/best-mini-apps">بهترین مینی‌اپ‌های تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-telegram-games">بهترین بازی‌های مینی‌اپ تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-telegram-finance-apps">بهترین مینی‌اپ‌های مالی تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-ai-telegram-mini-apps">بهترین مینی‌اپ‌های هوش مصنوعی تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides">همه راهنماها</a></li>
</ul>`;

writeShell(
  '/',
  buildShell({
    path: '/',
    title: 'بازار مینی اپ تلگرام — کشف و باز کردن امن مینی‌اپ‌ها | مینی‌بازار',
    description: `مینی‌بازار · ميني بازار — بازار مینی اپ تلگرام برای کاربران ایرانی و عربی. ${faNumber(faApps.length)} مینی‌اپ و ربات فارسی تلگرام را پیدا کنید، نتیجه بررسی امنیتی و تیک سبز را ببینید و با یک کلیک در تلگرام باز کنید.`,
    body: homeBody,
    jsonLd: [website, organization, faqPage, itemList('محبوب‌ترین مینی‌اپ‌های فارسی تلگرام', topApps, '/')],
  }),
);

/* ---------------- browse ---------------- */

const browseBody = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: 'همه مینی‌اپ‌ها', path: '/browse' }])}
<h1>همه مینی‌اپ‌های فارسی تلگرام</h1>
<p>فهرست کامل مینی‌اپ‌ها و ربات‌های فارسی‌زبان تلگرام در مینی‌بازار، مرتب‌شده بر اساس دسته‌بندی. روی نام هر اپ کلیک کنید تا توضیح فارسی، قابلیت‌ها و نظر کاربرانش را ببینید و مستقیم در تلگرام بازش کنید.</p>
${categoriesForLocale('fa')
  .map((cat) => {
    const list = appsInCategoryForLocale(cat.name, 'fa');
    if (!list.length) return '';
    return `<h2><a href="/category/${cat.slug}">مینی‌اپ‌های ${esc(cat.name)} تلگرام</a></h2>\n<ul>\n${list.map((app) => appListItem(app)).join('\n')}\n</ul>`;
  })
  .join('\n')}
<p><a href="/">بازگشت به صفحه اصلی مینی‌بازار</a></p>`;

writeShell(
  '/browse',
  buildShell({
    path: '/browse',
    title: 'همه مینی‌اپ‌های فارسی تلگرام | مینی‌بازار',
    description: `فهرست کامل ${faNumber(faApps.length)} مینی‌اپ و ربات فارسی‌زبان تلگرام در مینی‌بازار؛ بازی، ابزار مدیریت، آموزش، مالی و بیشتر — با توضیح فارسی و بررسی امنیتی.`,
    body: browseBody,
    jsonLd: [
      itemList('همه مینی‌اپ‌های فارسی تلگرام', faApps, '/browse'),
      breadcrumbs([{ name: 'مینی‌بازار', path: '/' }, { name: 'همه مینی‌اپ‌ها', path: '/browse' }]),
    ],
  }),
);

/* ---------------- categories ----------------
 * Landing intros + FAQs come from the i18n dictionaries
 * (categoryIntro.<slug>.*) so shells match the SPA category pages;
 * the hardcoded intros below remain only as a fallback for a slug
 * without dictionary copy. Category shells are data-driven: new
 * categories (ai, web3-defi) appear once prerender-data.json is
 * refreshed from the live API. */

function categoryIntroParas(locale, slug, fallback) {
  if (!hasKey(locale, `categoryIntro.${slug}.p1`)) return `<p>${esc(fallback)}</p>`;
  return [1, 2, 3].map((n) => `<p>${esc(gt(locale, `categoryIntro.${slug}.p${n}`))}</p>`).join('\n');
}

function categoryFaqBody(locale, slug, heading) {
  if (!hasKey(locale, `categoryIntro.${slug}.faq1q`)) return '';
  const items = [1, 2, 3, 4]
    .map((n) => `<h3>${esc(gt(locale, `categoryIntro.${slug}.faq${n}q`))}</h3>\n<p>${esc(gt(locale, `categoryIntro.${slug}.faq${n}a`))}</p>`)
    .join('\n');
  return `<h2>${esc(heading)}</h2>\n${items}`;
}

function categoryFaqLd(locale, slug) {
  if (!hasKey(locale, `categoryIntro.${slug}.faq1q`)) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: [1, 2, 3, 4].map((n) => ({
      '@type': 'Question',
      name: gt(locale, `categoryIntro.${slug}.faq${n}q`),
      acceptedAnswer: { '@type': 'Answer', text: gt(locale, `categoryIntro.${slug}.faq${n}a`) },
    })),
  };
}

const CATEGORY_GUIDE_LINK = {
  games: ['/guides/best-telegram-games', 'guides.games.short'],
  finance: ['/guides/best-telegram-finance-apps', 'guides.finance.short'],
  'web3-defi': ['/guides/best-telegram-finance-apps', 'guides.finance.short'],
  ai: ['/guides/best-ai-telegram-mini-apps', 'guides.ai.short'],
  'admin-tools': ['/guides/telegram-group-admin-bots', 'guides.adminbots.short'],
  tools: ['/guides/best-telegram-utility-bots', 'guides.utility.short'],
  assistants: ['/guides/best-telegram-utility-bots', 'guides.utility.short'],
};

function categoryGuideLink(locale, slug) {
  const hit = CATEGORY_GUIDE_LINK[slug];
  if (!hit) return '';
  return ` · <a href="${localePrefix(locale)}${hit[0]}">${esc(gt(locale, hit[1]))}</a>`;
}

const CATEGORY_INTRO = {
  games: 'بازی‌های تلگرامی فارسی، از حدس کلمه روزانه تا بازی‌های رقابتی گروهی، بدون نصب و مستقیم داخل تلگرام اجرا می‌شوند. در این دسته بهترین بازی‌های مینی‌اپ فارسی تلگرام را با توضیح و نظر کاربران می‌بینید.',
  tools: 'ابزارهای کاربردی تلگرام برای کارهای روزمره: تبدیل فایل، یادآوری، ساخت لینک و ابزارهای سریع فارسی که داخل تلگرام در دسترس‌اند.',
  education: 'مینی‌اپ‌های آموزشی فارسی تلگرام برای یادگیری زبان، مطالعه و برنامه‌ریزی درسی؛ یادگیری سبک و روزانه، بدون خروج از تلگرام.',
  'admin-tools': 'مینی‌اپ‌های مدیریت گروه تلگرام به زبان فارسی: قرعه‌کشی شفاف، نظرسنجی و آزمون، ثبت‌نام رویداد، ضداسپم و آمار گروه برای مدیران کانال و گروه‌های فارسی‌زبان.',
  entertainment: 'مینی‌اپ‌های سرگرمی فارسی تلگرام: فال، جوک، شعر و محتوای سبک برای اوقات فراغت، همه داخل تلگرام.',
  assistants: 'دستیارهای فارسی تلگرام برای آب‌وهوا، تقویم، یادآوری و کارهای شخصی روزانه؛ دستیار کوچک داخل تلگرام شما.',
  music: 'مینی‌اپ‌های موسیقی فارسی تلگرام برای پیدا کردن و گوش دادن به موسیقی، بدون نصب برنامه جداگانه.',
  news: 'مینی‌اپ‌های خبری فارسی تلگرام برای دنبال کردن خبرها و اطلاع‌رسانی سریع به زبان فارسی.',
  finance: 'مینی‌اپ‌های مالی فارسی تلگرام: قیمت لحظه‌ای ارز و طلا، داده‌های بازار و ابزارهای مالی فارسی داخل تلگرام.',
  ai: 'مینی‌اپ‌های هوش مصنوعی تلگرام: چت‌بات، آزمون‌ساز و سازنده‌های محتوا داخل تلگرام.',
  'web3-defi': 'مینی‌اپ‌های وب۳ و دیفای تلگرام: کیف پول، سواپ و ابزارهای روی زنجیره.',
};

// All categories get a shell in every locale (empty ones noindex,
// excluded from sitemap) so detail/guide category links never 404
// on direct load — e.g. /ar/category/entertainment had no shell.
for (const cat of categories) {
  const list = appsInCategoryForLocale(cat.name, 'fa');
  const path = `/category/${cat.slug}`;
  const body = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: `مینی‌اپ‌های ${cat.name}`, path }])}
<h1>مینی‌اپ‌های ${esc(cat.name)} تلگرام</h1>
${categoryIntroParas('fa', cat.slug, CATEGORY_INTRO[cat.slug] || cat.descriptionFa)}
<p>در این دسته ${faNumber(list.length)} مینی‌اپ فارسی‌زبان در مینی‌بازار ثبت شده است. هر اپ پیش از انتشار از بررسی امنیتی مینی‌بازار عبور کرده و صفحه اختصاصی فارسی دارد.</p>
<ul>
${list.map((app) => appListItem(app)).join('\n')}
</ul>
<h2>دسته‌های دیگر مینی‌اپ فارسی</h2>
<ul>
${categoriesForLocale('fa').filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/category/${c.slug}">مینی‌اپ‌های ${esc(c.name)} تلگرام</a></li>`).join('\n')}
</ul>
<p>برای انتخاب مطمئن‌تر، <a href="/guides/best-mini-apps">راهنمای بهترین مینی‌اپ‌های تلگرام</a>${categoryGuideLink('fa', cat.slug)} و <a href="/guides/stay-safe">راهنمای تشخیص مینی‌اپ کلاهبرداری</a> را بخوانید و پیش از اتصال کیف پول نام کاربری ربات را با <a href="/scam-check">ابزار بررسی کلاهبرداری</a> چک کنید؛ اگر توسعه‌دهنده هستید، <a href="/guides/build-mini-app">آموزش ساخت مینی‌اپ تلگرام</a> مسیر ثبت رایگان اپ شما را نشان می‌دهد.</p>
${categoryFaqBody('fa', cat.slug, `پرسش‌های پرتکرار درباره مینی‌اپ‌های ${cat.name}`)}
<p><a href="/browse">همه مینی‌اپ‌های فارسی تلگرام</a> · <a href="/charts">جدول برترین مینی‌اپ‌های تلگرام</a> · <a href="/trending">${esc(gt('fa', 'nav.trending'))}</a> · <a href="/rankings">${esc(gt('fa', 'nav.rankings'))}</a> · <a href="/trust">مینی‌بازار چطور اپ‌ها را بررسی می‌کند؟</a> · <a href="/">صفحه اصلی مینی‌بازار</a></p>`;
  const catFaqLd = categoryFaqLd('fa', cat.slug);
  writeShell(
    path,
    buildShell({
      path,
      robots: list.length ? undefined : 'noindex,follow',
      title: `مینی‌اپ‌های ${cat.name} تلگرام | مینی‌بازار`,
      description: truncate(`${cat.descriptionFa} — بهترین مینی‌اپ‌های ${cat.name} فارسی تلگرام در مینی‌بازار، با توضیح فارسی، قابلیت‌ها و بررسی امنیتی.`, 160),
      body,
      jsonLd: [
        itemList(`مینی‌اپ‌های ${cat.name} تلگرام`, list, path),
        ...(catFaqLd ? [catFaqLd] : []),
        breadcrumbs([
          { name: 'مینی‌بازار', path: '/' },
          { name: `مینی‌اپ‌های ${cat.name}`, path },
        ]),
      ],
    }),
  );
}

/* ---------------- apps ---------------- */

function relatedApps(app, locale = 'fa') {
  const byPopularity = (a, b) => (b.reviewCount || 0) - (a.reviewCount || 0) || a.slug.localeCompare(b.slug);
  const pool = appsForLocale(locale);
  const same = pool.filter((a) => a.slug !== app.slug && a.category === app.category).sort(byPopularity);
  /* Small categories (music, news) have <3 peers; pad with the most
   * popular apps of the same language so shells carry similar links. */
  const rest = pool.filter((a) => a.slug !== app.slug && a.category !== app.category).sort(byPopularity);
  return [...same, ...rest].slice(0, 5);
}

for (const app of apps) {
  const path = `/app/${app.slug}`;
  const cat = categoryByName.get(app.category);
  const catPath = cat ? `/category/${cat.slug}` : '/browse';
  const related = relatedApps(app, 'fa');
  const screenshots = (app.screenshots || [])
    .map((src, i) => `<img src="${esc(src)}" alt="اسکرین‌شات ${esc(app.nameFa)} — مینی‌اپ فارسی تلگرام ${i + 1}" loading="lazy" />`)
    .join('\n');
  const features = app.featuresFa?.length
    ? `<h2>قابلیت‌های ${esc(app.nameFa)}</h2>\n<ul>\n${app.featuresFa.map((f) => `<li>${esc(f)}</li>`).join('\n')}\n</ul>`
    : '';
  const ratingLine =
    app.reviewCount > 0 && app.reviewAverage
      ? `<dt>امتیاز کاربران</dt><dd>${faNumber(app.reviewAverage)} از ۵ (${faNumber(app.reviewCount)} نظر)</dd>`
      : '';
  const sec = securityOf(app);
  const greenLine = sec
    ? `<dt>تیک سبز امنیتی</dt><dd>${sec.greenCheck ? 'دارد — همه مراحل بررسی امنیتی را گذرانده است' : 'ندارد — هنوز همه مراحل بررسی امنیتی را نگذرانده است'} (<a href="/check/${app.slug}">نتیجه بررسی امنیت ${esc(app.nameFa)}</a>)</dd>`
    : `<dt>بررسی امنیت</dt><dd><a href="/check/${app.slug}">آیا ${esc(app.nameFa)} امن است؟ نتیجه بررسی کلاهبرداری</a></dd>`;
  const body = `
${breadcrumbNav([
  { name: 'مینی‌بازار', path: '/' },
  { name: `مینی‌اپ‌های ${app.category}`, path: catPath },
  { name: app.nameFa, path },
])}
<h1>${esc(app.nameFa)} (${esc(app.nameEn)})؛ مینی‌اپ تلگرام</h1>
<p>${esc(app.shortFa)}</p>
<h2>درباره این اپ</h2>
<p>${esc(app.descriptionFa)}</p>
${app.editorNoteFa ? `<h2>یادداشت سردبیر مینی‌بازار</h2>\n<p>${esc(app.editorNoteFa)}</p>` : ''}
${features}
${ratingsSummaryBody('fa', app)}
<h2>مشخصات ${esc(app.nameFa)}</h2>
<dl>
<dt>دسته‌بندی</dt><dd><a href="${catPath}">مینی‌اپ‌های ${esc(app.category)} تلگرام</a></dd>
<dt>پشتیبانی فارسی</dt><dd>${app.supportsPersian ? 'دارد' : 'ندارد'}</dd>
<dt>وضعیت تأیید در مینی‌بازار</dt><dd>${app.verified ? 'تأییدشده' : 'در انتظار تأیید'}</dd>
${greenLine}
${app.monthlyUsers ? `<dt>کاربران ماهانه</dt><dd>${faNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>رأی کاربران مینی‌بازار</dt><dd>${faNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>توسعه‌دهنده</dt><dd><a href="/developer/${developerSlugOf(app)}">${esc(app.developer)}</a></dd>` : ''}
${appSpecRows('fa', app)}
</dl>
${screenshots}
${safeTelegramLink(app.link) ? `<p><a href="${esc(safeTelegramLink(app.link))}" rel="noopener">باز کردن ${esc(app.nameFa)} در تلگرام</a></p>` : ''}
${dataSafetyBody('fa', app)}
<h2>آیا ${esc(app.nameFa)} امن است؟</h2>
<p>${sec ? (sec.greenCheck ? `${esc(app.nameFa)} تیک سبز امنیتی مینی‌بازار را دارد؛ یعنی همه مراحل بررسی امنیتی را گذرانده است.` : `${esc(app.nameFa)} هنوز تیک سبز امنیتی مینی‌بازار را نگرفته است؛ یعنی همه مراحل بررسی امنیتی را نگذرانده است.`) : `وضعیت مراحل بررسی امنیتی ${esc(app.nameFa)} در داده فعلی ثبت نشده است.`} جزئیات کامل، امتیاز ریسک و نکات پیش از پرداخت را در <a href="/check/${app.slug}">نتیجه بررسی امنیت ${esc(app.nameFa)}</a> ببینید. این بررسی ریسک را کم می‌کند اما تضمین امنیت نیست؛ هرگز عبارت بازیابی یا کد ورود را در هیچ اپی وارد نکنید.</p>
<h2>مینی‌اپ‌های مشابه فارسی</h2>
<ul>
${related.map((app) => appListItem(app)).join('\n')}
</ul>
${moreByDeveloperBody('fa', app)}
${faqBody('fa', appFaqs('fa', app), 'پرسش‌های پرتکرار')}
<p><a href="${catPath}">همه مینی‌اپ‌های ${esc(app.category)} تلگرام</a> · <a href="/browse">همه مینی‌اپ‌های فارسی</a> · <a href="/charts">جدول برترین مینی‌اپ‌های تلگرام</a> · <a href="/guides/best-mini-apps">بهترین مینی‌اپ‌های تلگرام</a>${cat?.slug === 'games' ? ' · <a href="/guides/best-telegram-games">بهترین بازی‌های مینی‌اپ تلگرام</a>' : ''} · <a href="/">صفحه اصلی مینی‌بازار</a></p>
<p>پیش از پرداخت یا وصل کردن کیف پول در ${esc(app.nameFa)} یا هر مینی‌اپ دیگری، <a href="/check/${app.slug}">نتیجه بررسی امنیت ${esc(app.nameFa)}</a> را ببینید، نام کاربری ربات را در <a href="/scam-check">بررسی کلاهبرداری مینی‌بازار</a> چک کنید و <a href="/guides/stay-safe">راهنمای تشخیص مینی‌اپ کلاهبرداری</a> را بخوانید.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      hreflangLocales: appHreflang(app),
      robots: appRobots(app, 'fa'),
      title: `${app.nameFa}؛ مینی‌اپ ${app.category} تلگرام | مینی‌بازار`,
      description: truncate(app.shortFa || app.descriptionFa, 160),
      body,
      ogType: 'article',
      ogImage: appOgImage(app),
      jsonLd: [
        appSchema(app),
        faqPageLd('fa', appFaqs('fa', app)),
        breadcrumbs([
          { name: 'مینی‌بازار', path: '/' },
          { name: `مینی‌اپ‌های ${app.category}`, path: catPath },
          { name: app.nameFa, path },
        ]),
      ],
    }),
  );
}

/* ---------------- static pages ---------------- */

const STATIC_PAGES = [
  {
    path: '/compare',
    title: 'مقایسه مینی‌اپ‌های تلگرام | مینی‌بازار',
    description: 'تا سه مینی‌اپ یا ربات تلگرام را در مینی‌بازار کنار هم مقایسه کنید: دسته‌بندی، زبان‌ها، تیک سبز امنیتی و تاریخ بررسی، امتیاز کاربران، اتصال کیف پول و خریدهای درون‌اپی.',
    h1: 'مقایسه مینی‌اپ‌های تلگرام در مینی‌بازار',
    paragraphs: [
      'در صفحه مقایسه مینی‌بازار می‌توانید تا سه مینی‌اپ یا ربات تلگرام را کنار هم بگذارید و دسته‌بندی، زبان‌های پشتیبانی‌شده، وضعیت امنیتی و تاریخ آخرین بررسی، امتیاز و تعداد نظر کاربران، نیاز به اتصال کیف پول و خریدهای درون‌اپی را مقایسه کنید.',
      'انتخاب شما در نشانی صفحه ذخیره می‌شود؛ کافی است لینک را به اشتراک بگذارید تا همان مقایسه باز شود. از صفحه هر اپ هم با دکمه «مقایسه» می‌توانید آن اپ را به جدول اضافه کنید.',
      'بازدید و کلیک «باز کردن در تلگرام» از اندازه‌گیری خود مینی‌بازار است و فقط وقتی نمایش داده می‌شود که داده واقعی ثبت شده باشد. وضعیت امنیتی از بررسی مینی‌بازار می‌آید و تضمین امنیت نیست؛ پیش از پرداخت یا اتصال کیف پول، نتیجه بررسی هر اپ را ببینید.',
    ],
  },
  {
    path: '/submit',
    title: 'ثبت رایگان مینی‌اپ و ربات تلگرام | مینی‌بازار',
    description: 'مینی‌اپ یا ربات فارسی تلگرام ساخته‌اید؟ در مینی‌بازار رایگان ثبتش کنید تا کاربران فارسی‌زبان پیدایش کنند. بدون نیاز به اشتراک‌گذاری توکن ربات.',
    h1: 'ثبت رایگان مینی‌اپ و ربات تلگرام در مینی‌بازار',
    paragraphs: [
      'اگر مینی‌اپ یا ربات تلگرام فارسی ساخته‌اید، مینی‌بازار جای دیده شدن آن است. ثبت در بازار فارسی مینی‌اپ‌های تلگرام رایگان است و نیازی به اشتراک‌گذاری توکن ربات ندارید؛ فقط لینک عمومی اپ، توضیح فارسی و دسته‌بندی را ثبت می‌کنید.',
      'همه ثبت‌ها پیش از انتشار از بررسی امنیتی مینی‌بازار عبور می‌کنند: الگوهای کلاهبرداری و درینر به‌صورت خودکار رد می‌شوند و هر اپ پیش از انتشار تأیید دستی می‌گیرد. پس از تأیید، اپ شما صفحه اختصاصی فارسی با قابلیت‌ها می‌گیرد و اسکرین‌شات و نظر کاربران هرجا فراهم شود نمایش داده می‌شود و در دسته‌بندی خودش نمایش داده می‌شود.',
      'توسعه‌دهندگان می‌توانند بعداً اپ خود را در بخش «اپ‌های من» مدیریت کنند، توضیح و اسکرین‌شات را به‌روز کنند و با استارز تلگرام یا TON جایگاه ویژه بگیرند.',
    ],
  },
  {
    path: '/promote',
    title: 'ارتقای مینی‌اپ با استارز و TON | مینی‌بازار',
    description: 'جایگاه مینی‌اپ یا ربات فارسی خود را در مینی‌بازار با استارز تلگرام یا TON ارتقا دهید: ویترین اصلی، ویژه، بالای دسته و بررسی سریع.',
    h1: 'ارتقای مینی‌اپ در مینی‌بازار با استارز و TON',
    paragraphs: [
      'اپ شما در مینی‌بازار ثبت شده و حالا می‌خواهید بیشتر دیده شود؟ جایگاه‌های ارتقا شامل ویترین اصلی صفحه نخست، بخش ویژه‌ها، بالای دسته‌بندی و بررسی سریع ثبت است. پرداخت با استارز تلگرام (Telegram Stars) یا TON انجام می‌شود و همه‌چیز داخل تلگرام اتفاق می‌افتد.',
      'بررسی سریع فقط اولویت بررسی را جلو می‌اندازد و تضمین تأیید نیست؛ بررسی امنیتی برای همه اپ‌ها یکسان اعمال می‌شود تا اعتماد کاربران بازار حفظ شود.',
    ],
  },
  {
    path: '/scam-check',
    title: 'بررسی کلاهبرداری ربات و مینی‌اپ تلگرام | مینی‌بازار',
    description: 'پیش از پرداخت یا وصل کردن کیف پول، نام کاربری یا لینک ربات و مینی‌اپ تلگرام را در مینی‌بازار بررسی کنید و امتیاز ریسک آن را با جزئیات ببینید؛ ربات جعلی و جعل هویت را بشناسید.',
    h1: 'بررسی کلاهبرداری ربات و مینی‌اپ تلگرام',
    paragraphs: [
      'ربات‌های جعلی با نام‌های شبیه برندهای معروف، قرعه‌کشی‌های ساختگی و مینی‌اپ‌هایی که کیف پول شما را خالی می‌کنند، هر روز بیشتر می‌شوند. ابزار بررسی کلاهبرداری مینی‌بازار نام کاربری ربات یا لینک مینی‌اپ را با فهرست اپ‌های تأییدشده و گزارش‌های کاربران مقایسه می‌کند.',
      'نشانه‌های خطر را بشناسید: درخواست عبارت بازیابی یا کلید خصوصی، وعده سود تضمینی، فشار برای پرداخت سریع و نام کاربریِ شبیه نام‌های معروف با یک حرف اضافه. هیچ مینی‌اپ سالمی عبارت بازیابی کیف پول شما را نمی‌خواهد.',
      'اگر اپی در مینی‌بازار نشان تأیید دارد، یعنی از بررسی امنیتی بازار عبور کرده است؛ با این حال همیشه پیش از پرداخت، نام کاربری دقیق ربات را با صفحه اپ در مینی‌بازار تطبیق دهید.',
      'امتیاز ریسک از ۰ تا ۱۰۰ محاسبه می‌شود: گزارش کلاهبرداریِ بررسی و تأییدشده امتیاز را ۱۰۰ می‌کند؛ سابقه اپ در مینی‌بازار (نشان تأیید، نظر و امتیاز کاربران، قدمت فهرست‌شدن) امتیاز را پایین می‌آورد؛ شباهت نزدیک اما نادقیق نام کاربری به اپ‌های مینی‌بازار یا برندهای شناخته‌شده تلگرام نشانه جعل هویت است و امتیاز را به‌شدت بالا می‌برد. کاربران می‌توانند حساب کلاهبردار را گزارش دهند؛ گزارش‌ها پس از بررسی مدیریت در فهرست هشدارهای تأییدشده منتشر می‌شوند.',
    ],
    bodyExtra: `
<h2>پرسش‌های پرتکرار</h2>
<h3>بررسی کلاهبرداری مینی‌بازار چطور کار می‌کند؟</h3>
<p>نام کاربری ربات یا لینک مینی‌اپ را وارد می‌کنید و ابزار آن را با فهرست اپ‌های مینی‌بازار، گزارش‌های کلاهبرداری تأییدشده و نام‌های برندهای شناخته‌شده مقایسه می‌کند. نتیجه یک امتیاز ریسک از ۰ تا ۱۰۰ با عوامل توضیح‌دهنده است: سابقه اپ در مینی‌بازار و تیک سبز امنیتی امتیاز را پایین می‌آورد و شباهت نزدیک به نام اپ یا برند دیگر (جعل هویت) آن را بالا می‌برد. بررسی خودکار است و تضمین امنیت نیست؛ همیشه پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق را با صفحه اپ در مینی‌بازار تطبیق دهید.</p>
<h3>امتیاز ریسک بالا یعنی حتماً کلاهبرداری است؟</h3>
<p>نه؛ امتیاز بر اساس سابقه مینی‌بازار، گزارش‌های تأییدشده و شباهت نام کاربری محاسبه می‌شود و راهنماست، نه حکم قطعی. فقط سطح «کلاهبرداری تأییدشده» یعنی گزارش بررسی و تأییدشده وجود دارد.</p>
<h3>چرا اپی که می‌شناسم امتیاز متوسط گرفته؟</h3>
<p>اگر اپ در مینی‌بازار فهرست نشده باشد، امتیاز از سطح متوسط شروع می‌شود. ثبت رایگان اپ در مینی‌بازار و گرفتن نشان تأیید، امتیاز را پایین می‌آورد.</p>
<h3>گزارش من چطور منتشر می‌شود؟</h3>
<p>گزارش‌ها خصوصی ثبت می‌شوند و مدیریت آن‌ها را بررسی می‌کند. فقط گزارش تأییدشده به فهرست هشدارها اضافه می‌شود و امتیاز آن نام کاربری را ۱۰۰ می‌کند.</p>
<h3>اگر پولم را از دست دادم چه کار کنم؟</h3>
<p>سریعاً کیف پول را از اپ جدا کن، دارایی باقی‌مانده را به کیف پول تازه منتقل کن و حساب را در تلگرام گزارش و بلاک کن. تراکنش‌های روی شبکه معمولاً برگشت‌پذیر نیستند؛ گزارش تو به بقیه کمک می‌کند.</p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'fa',
        mainEntity: [
          { '@type': 'Question', name: 'بررسی کلاهبرداری مینی‌بازار چطور کار می‌کند؟', acceptedAnswer: { '@type': 'Answer', text: 'نام کاربری ربات یا لینک مینی‌اپ را وارد می‌کنید و ابزار آن را با فهرست اپ‌های مینی‌بازار، گزارش‌های کلاهبرداری تأییدشده و نام‌های برندهای شناخته‌شده مقایسه می‌کند. نتیجه یک امتیاز ریسک از ۰ تا ۱۰۰ با عوامل توضیح‌دهنده است: سابقه اپ در مینی‌بازار و تیک سبز امنیتی امتیاز را پایین می‌آورد و شباهت نزدیک به نام اپ یا برند دیگر (جعل هویت) آن را بالا می‌برد. بررسی خودکار است و تضمین امنیت نیست؛ همیشه پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق را با صفحه اپ در مینی‌بازار تطبیق دهید.' } },
          { '@type': 'Question', name: 'امتیاز ریسک بالا یعنی حتماً کلاهبرداری است؟', acceptedAnswer: { '@type': 'Answer', text: 'نه؛ امتیاز بر اساس سابقه مینی‌بازار، گزارش‌های تأییدشده و شباهت نام کاربری محاسبه می‌شود و راهنماست، نه حکم قطعی. فقط سطح «کلاهبرداری تأییدشده» یعنی گزارش بررسی و تأییدشده وجود دارد.' } },
          { '@type': 'Question', name: 'چرا اپی که می‌شناسم امتیاز متوسط گرفته؟', acceptedAnswer: { '@type': 'Answer', text: 'اگر اپ در مینی‌بازار فهرست نشده باشد، امتیاز از سطح متوسط شروع می‌شود. ثبت رایگان اپ در مینی‌بازار و گرفتن نشان تأیید، امتیاز را پایین می‌آورد.' } },
          { '@type': 'Question', name: 'گزارش من چطور منتشر می‌شود؟', acceptedAnswer: { '@type': 'Answer', text: 'گزارش‌ها خصوصی ثبت می‌شوند و مدیریت آن‌ها را بررسی می‌کند. فقط گزارش تأییدشده به فهرست هشدارها اضافه می‌شود و امتیاز آن نام کاربری را ۱۰۰ می‌کند.' } },
          { '@type': 'Question', name: 'اگر پولم را از دست دادم چه کار کنم؟', acceptedAnswer: { '@type': 'Answer', text: 'سریعاً کیف پول را از اپ جدا کن، دارایی باقی‌مانده را به کیف پول تازه منتقل کن و حساب را در تلگرام گزارش و بلاک کن. تراکنش‌های روی شبکه معمولاً برگشت‌پذیر نیستند؛ گزارش تو به بقیه کمک می‌کند.' } },
        ],
      },
    ],
  },
  {
    path: '/about',
    title: 'مینی‌بازار · ميني بازار چیست؟ بازار مینی‌اپ برای کاربران ایرانی و عربی',
    description: 'مینی‌بازار · ميني بازار بازار مینی‌اپ برای کاربران ایرانی و عربی است؛ کشف آسان اپ‌های فارسی و عربی و بررسی امنیتی پیش از انتشار.',
    h1: 'مینی‌بازار چیست؟',
    paragraphs: [
      'مینی‌بازار یک بازار فارسی برای مینی‌اپ‌ها و ربات‌های تلگرام است. کاربران فارسی‌زبان در آن مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی را بر اساس دسته‌بندی پیدا می‌کنند، امتیاز و نظر کاربران را می‌بینند و با یک کلیک در تلگرام بازشان می‌کنند.',
      'چرا یک بازار فارسی؟ چون جستجوی مینی‌اپ فارسی در فهرست‌های جهانی سخت است و ربات‌های جعلی فراوان‌اند. مینی‌بازار هر ثبت را پیش از انتشار از نظر الگوهای کلاهبرداری بررسی می‌کند، برای هر اپ صفحه فارسی می‌سازد، اسکرین‌شات‌های ارائه‌شده را نمایش می‌دهد و نظرهای کاربران را با نظارت منتشر می‌کند.',
      'ثبت اپ برای توسعه‌دهندگان رایگان است؛ ارتقای جایگاه با استارز تلگرام یا TON انجام می‌شود. خود مینی‌بازار هم یک مینی‌اپ تلگرام است و همه‌چیز داخل تلگرام اتفاق می‌افتد.',
    ],
  },
  {
    path: '/contact',
    title: 'تماس با مینی‌بازار — ایمیل و تلگرام رسمی',
    description: 'تماس مستقیم با گرداننده مینی‌بازار: ایمیل founder@minibazaar.app و ربات رسمی @minibazaar_bot؛ گزارش کلاهبرداری و زمان پاسخ.',
    h1: 'تماس با مینی‌بازار',
    paragraphs: [
      'مینی‌بازار را محمد مدرس (نیما)، توسعه‌دهنده مستقل، اداره می‌کند و راه تماس مستقیم و شفاف همین صفحه است. برای پرسش عمومی، درخواست بازپرداخت، اصلاح اطلاعات اپ یا امور توسعه‌دهندگان به founder@minibazaar.app ایمیل بزنید.',
      'ربات رسمی مینی‌بازار در تلگرام @minibazaar_bot است؛ مینی‌بازار را از همان‌جا باز کنید و پیام‌های مشکوک را برای بررسی کلاهبرداری فوروارد کنید. هر ربات دیگری که خود را مینی‌بازار معرفی کند جعلی است.',
      'اگر رباتی عبارت بازیابی، کلید خصوصی یا پرداخت مشکوک خواست، نام کاربری‌اش را در ابزار بررسی کلاهبرداری مینی‌بازار چک و همان‌جا گزارش دهید؛ گزارش‌ها خصوصی بررسی و فقط پس از تأیید منتشر می‌شوند. پاسخ معمولاً ظرف ۲ تا ۳ روز کاری داده می‌شود و گزارش‌های کلاهبرداری و بازپرداخت در اولویت‌اند.',
    ],
  },
  {
    path: '/privacy',
    title: 'حریم خصوصی مینی‌بازار — داده‌ها، آمار و پرداخت',
    description: 'حریم خصوصی مینی‌بازار: حداقل داده لازم، آمار داخلی بدون ذخیره IP و ردیاب خارجی، فراداده پرداخت و حق حذف داده.',
    h1: 'حریم خصوصی مینی‌بازار',
    paragraphs: [
      'مینی‌بازار فقط حداقل داده لازم برای کار بازار را نگه می‌دارد، داده کاربران را نمی‌فروشد و برای تبلیغات به اشخاص ثالث نمی‌دهد. ورود با ایمیل، گوگل یا تلگرام فقط برای شناسایی شما، همگام‌سازی علاقه‌مندی‌ها و مدیریت اپ‌های خودتان است و رمز عبور نزد مینی‌بازار ذخیره نمی‌شود.',
      'آمار مینی‌بازار داخلی و حریم‌خصوصی‌محور است: فقط بازدید صفحه اپ و کلیک باز کردن در تلگرام شمرده می‌شود، نشانی IP ذخیره نمی‌شود و هیچ ردیاب تبلیغاتی خارجی روی سایت نیست.',
      'برای پرداخت‌های ارتقا با استارز، TON یا کارت فقط فراداده پرداخت ذخیره می‌شود: مبلغ، یادداشت پرداخت و در پرداخت TON هش تراکنش. هیچ اطلاعات کارت بانکی گرفته یا ذخیره نمی‌شود و مینی‌بازار هرگز عبارت بازیابی، کلید خصوصی، رمز عبور یا توکن ربات از هیچ‌کس نمی‌خواهد. برای مشاهده، اصلاح یا حذف داده‌هایتان به founder@minibazaar.app ایمیل بزنید.',
    ],
  },
  {
    path: '/rules',
    title: 'قوانین و حریم خصوصی | مینی‌بازار',
    description: 'قوانین ثبت مینی‌اپ در مینی‌بازار، سیاست حذف اپ‌های مخرب، نظر کاربران، حریم خصوصی و شرایط پرداخت با استارز و TON.',
    h1: 'قوانین و حریم خصوصی مینی‌بازار',
    paragraphs: [
      'مینی‌بازار توسط توسعه‌دهنده مستقل آن اداره می‌شود. ثبت مینی‌اپ یا ربات رایگان است، اما انتشار فقط پس از بررسی امنیتی و تأیید دستی انجام می‌شود؛ اپ‌های دارای الگوی کلاهبرداری، درینر یا جعل هویت رد و حذف می‌شوند.',
      'نظر کاربران پس از بررسی منتشر می‌شود و نظرهای مشکوک نگه داشته می‌شوند. پرداخت‌های ارتقای جایگاه با استارز تلگرام یا TON انجام می‌شود و داده‌های ذخیره‌شده به حداقل لازم برای کار بازار محدود است.',
      'کاربر مسئول بررسی نام کاربری ربات پیش از پرداخت است؛ ابزار بررسی کلاهبرداری مینی‌بازار برای همین ساخته شده است. متن کامل قوانین در همین صفحه در نسخه تعاملی سایت در دسترس است.',
      'سیاست بازپرداخت: محصولات دیجیتالی دانلودی تا ۱۴ روز پس از خرید در صورت کار نکردن طبق توضیحات به‌طور کامل برگردانده می‌شوند؛ اگر ممیزی مینی‌اپ ممکن نباشد مبلغ کامل برگردانده می‌شود؛ ارتقای جایگاهی که هرگز شروع نشده باشد به‌طور کامل برگردانده می‌شود و ارتقای شروع‌شده جز در موارد قانونی قابل بازپرداخت نیست. درخواست بازپرداخت با ایمیل به founder@minibazaar.app انجام می‌شود.',
    ],
  },
  {
    path: '/audit',
    priority: '0.7',
    title: 'ممیزی مینی‌اپ تلگرام — امنیت و کیفیت | مینی‌بازار',
    description: 'ممیزی مستقل امنیت و کیفیت مینی‌اپ تلگرام توسط تیم مینی‌بازار: توکن و بات، initData، پرداخت Stars و TON، ریسک کلاهبرداری، حریم خصوصی و نشانه‌های اعتماد. گزارش ظرف ۳ روز کاری، €49 یا ۲٬۵۰۰ استارز یا ۱۵ TON.',
    h1: 'ممیزی مینی‌اپ تلگرام',
    paragraphs: [
      'ممیزی مستقل امنیت و کیفیت مینی‌اپ تلگرام شما توسط تیم مینی‌بازار. گزارش کتبی با درجه‌بندی شدت و راه‌حل مشخص ظرف ۳ روز کاری تحویل می‌شود؛ ممیزی تمیز، نشان «ممیزی‌شده» را روی صفحه اپ شما در مینی‌بازار می‌نشاند. قیمت ممیزی €49 (یا ۲٬۵۰۰ استارز تلگرام یا ۱۵ TON) و پرداخت یک‌باره است؛ گزارش به فارسی، عربی یا انگلیسی تحویل می‌شود.',
      'در ممیزی شش حوزه بررسی می‌شود: مدیریت بات و توکن (نگهداری توکن، وب‌هوک یا پولینگ و محدوده دسترسی ادمین)، اعتبارسنجی initData در سمت سرور و مقاومت در برابر بازپخش، جریان پرداخت Stars و TON (فاکتور، pre-checkout، ثبت پرداخت موفق و تأیید روی شبکه)، ریسک‌های الگوی کلاهبرداری (درخواست عبارت بازیابی، درینر و جعل هویت)، حریم خصوصی و دسترسی‌ها، و نشانه‌های اعتماد مثل لینک رسمی و شفافیت شرایط.',
      'روند کار ساده است: در فرم سفارش، نام کاربری یا لینک اپ و زبان گزارش را وارد می‌کنید و با استارز تلگرام، TON یا کارت پرداخت می‌کنید؛ تیم مینی‌بازار اپ را بررسی می‌کند؛ گزارش ظرف ۳ روز کاری به ایمیل شما می‌رسد. یک بازبینی مجدد اصلاحات ظرف ۳۰ روز رایگان است و اگر ممیزی ممکن نباشد، مبلغ کامل برگردانده می‌شود.',
    ],
    bodyExtra: `
<h2>پرسش‌های پرتکرار ممیزی مینی‌اپ</h2>
<h3>اگر در ممیزی مشکلی پیدا شود چه اتفاقی می‌افتد؟</h3>
<p>هر مشکل با درجه شدت، شواهد و راه‌حل مشخص در گزارش می‌آید. پیدا شدن مشکل به‌خودی‌خود باعث حذف اپ نمی‌شود؛ فقط الگوهای کلاهبرداری و درینر طبق قوانین بازار برخورد می‌شوند.</p>
<h3>بعد از اصلاح مشکلات، ممیزی دوباره انجام می‌شود؟</h3>
<p>بله، یک بازبینی مجدد اصلاحات ظرف ۳۰ روز پس از تحویل گزارش رایگان است تا نشان «ممیزی‌شده» بر اساس وضعیت اصلاح‌شده صادر شود.</p>
<h3>گزارش به چه زبان‌هایی تحویل می‌شود؟</h3>
<p>فارسی، عربی یا انگلیسی؛ زبان هنگام پرداخت انتخاب می‌شود.</p>
<h3>اگر نتوانید اپ را ممیزی کنید، پول برمی‌گردد؟</h3>
<p>بله، اگر ممیزی به هر دلیل ممکن نباشد مبلغ کامل بدون قید و شرط برگردانده می‌شود.</p>
<h3>نشان «ممیزی‌شده» چطور صادر می‌شود؟</h3>
<p>وقتی هیچ یافته بحرانی یا با شدت بالا باز نمانده باشد. اگر رفتار اپ بعداً تغییر کند یا گزارش معتبر کلاهبرداری ثبت شود، نشان برداشته می‌شود.</p>
<p><a href="/audit/">سفارش ممیزی مینی‌اپ — پرداخت با استارز، TON یا کارت</a> · <a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">پرداخت €49 با کارت</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'ممیزی مینی‌اپ تلگرام',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'مینی‌بازار', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['fa', 'ar', 'en'],
        offers: [
          {
            '@type': 'Offer',
            price: '49',
            priceCurrency: 'EUR',
            url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 2,500 Telegram Stars',
            url: canonUrl('/audit'),
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 15 TON',
            url: canonUrl('/audit'),
            availability: 'https://schema.org/InStock',
          },
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'fa',
        mainEntity: [
          { '@type': 'Question', name: 'اگر در ممیزی مشکلی پیدا شود چه اتفاقی می‌افتد؟', acceptedAnswer: { '@type': 'Answer', text: 'هر مشکل با درجه شدت، شواهد و راه‌حل مشخص در گزارش می‌آید تا بدانید اول چه چیزی را اصلاح کنید. پیدا شدن مشکل به‌خودی‌خود باعث حذف اپ از مینی‌بازار نمی‌شود؛ فقط الگوهای کلاهبرداری و درینر طبق قوانین بازار برخورد می‌شوند.' } },
          { '@type': 'Question', name: 'بعد از اصلاح مشکلات، ممیزی دوباره انجام می‌شود؟', acceptedAnswer: { '@type': 'Answer', text: 'بله. یک بازبینی مجدد برای اصلاحات گزارش‌شده ظرف ۳۰ روز پس از تحویل گزارش، رایگان انجام می‌شود تا نشان «ممیزی‌شده» بر اساس وضعیت اصلاح‌شده صادر شود. ممیزی کامل جدید پس از تغییرات اساسی اپ، سفارش تازه محسوب می‌شود.' } },
          { '@type': 'Question', name: 'گزارش به چه زبان‌هایی تحویل می‌شود؟', acceptedAnswer: { '@type': 'Answer', text: 'گزارش را می‌توانید به فارسی، عربی یا انگلیسی دریافت کنید؛ زبان را هنگام پرداخت انتخاب می‌کنید.' } },
          { '@type': 'Question', name: 'اگر نتوانید اپ من را ممیزی کنید، پولم برمی‌گردد؟', acceptedAnswer: { '@type': 'Answer', text: 'بله. اگر اپ در دسترس نباشد، لینک کار نکند یا ممیزی به هر دلیل ممکن نباشد، مبلغ کامل بدون قید و شرط برگردانده می‌شود.' } },
          { '@type': 'Question', name: 'نشان «ممیزی‌شده» چطور صادر و چطور برداشته می‌شود؟', acceptedAnswer: { '@type': 'Answer', text: 'نشان وقتی صادر می‌شود که هیچ یافته بحرانی یا با شدت بالا باز نمانده باشد. اگر اپ بعداً رفتارش را تغییر دهد، گزارش معتبر کلاهبرداری بگیرد یا یافته بحرانی تازه‌ای پیدا شود، نشان برداشته می‌شود و در صورت اصلاح، با بازبینی دوباره برمی‌گردد.' } },
        ],
      },
    ],
  },
  {
    path: '/pricing',
    priority: '0.7',
    title: 'قیمت‌ها | مینی‌بازار — کیت شروع مینی‌اپ، ممیزی و ارتقای جایگاه',
    description: 'قیمت‌های مینی‌بازار: کیت شروع مینی‌اپ تلگرام Pro با €12، ممیزی مینی‌اپ €49 و پکیج‌های ارتقای جایگاه از €2. ثبت استاندارد اپ رایگان است.',
    h1: 'قیمت‌های مینی‌بازار',
    paragraphs: [
      'هر چیزی که مینی‌بازار می‌فروشد با قیمت شفاف در این صفحه است: کیت شروع مینی‌اپ تلگرام، ممیزی مستقل مینی‌اپ و پکیج‌های ارتقای جایگاه اپ. ثبت استاندارد اپ در مینی‌بازار همیشه رایگان است.',
      'کیت شروع مینی‌اپ تلگرام — Pro با قیمت €12 و پرداخت یک‌باره عرضه می‌شود و بلافاصله پس از پرداخت به‌صورت فایل ZIP قابل دانلود است. این همان کیتی است که سه مینی‌اپ واقعی با آن ساخته و منتشر شدند: مینی‌بازار، بازی کلمه و ابزارهای مدیریت گروه. اسکلت آماده اجرای React و TypeScript و سرور Express، احراز هویت امن initData، پرداخت‌های Telegram Stars و TON، چندزبانگی راست‌چین، اسکنر ضدکلاهبرداری، تست‌های واحد و پلی‌بوک انتشار را شامل می‌شود.',
      'ممیزی مینی‌اپ تلگرام €49 (یا ۲٬۵۰۰ استارز یا ۱۵ TON) است و گزارش کتبی درجه‌بندی‌شده ظرف ۳ روز کاری به فارسی، عربی یا انگلیسی تحویل می‌شود. پکیج‌های ارتقای جایگاه با کارت (یورو)، Telegram Stars یا TON پرداخت می‌شوند: اشتراک ماهانه ویژه €4، نشان تأییدشده €7، اسلات ویترین صفحه اصلی €15 و اسلات بالای دسته‌بندی €9؛ خرید یک‌باره به‌ترتیب €5، €9، €19 و €11؛ و بررسی سریع ثبت €2.',
      'قیمت‌ها به یورو هستند و مالیات بر ارزش افزوده ممکن است بسته به کشور خریدار توسط ارائه‌دهنده پرداخت اضافه شود. همه محصولات دیجیتالی‌اند. شرایط بازپرداخت در بخش «سیاست بازپرداخت» صفحه قوانین آمده است.',
    ],
    bodyExtra: `
<h2>خرید</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">کیت شروع مینی‌اپ تلگرام — Pro — خرید با کارت €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">کیت شروع مینی‌اپ تلگرام — Pro — خرید در Gumroad</a></li>
<li><a href="/audit/">ممیزی مینی‌اپ تلگرام — سفارش با استارز، TON یا کارت (€49)</a></li>
<li><a href="/promote">ارتقای جایگاه اپ — پکیج‌ها و پرداخت</a></li>
<li><a href="/rules#refunds">سیاست بازپرداخت مینی‌بازار</a></li>
</ul>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'OfferCatalog',
        name: 'قیمت‌های مینی‌بازار',
        inLanguage: 'fa',
        itemListElement: [
          { '@type': 'Offer', name: 'کیت شروع مینی‌اپ تلگرام — Pro', price: '12', priceCurrency: 'EUR', url: 'https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'ممیزی مینی‌اپ تلگرام', price: '49', priceCurrency: 'EUR', url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'ممیزی مینی‌اپ تلگرام', description: 'Pay with 2,500 Telegram Stars', url: canonUrl('/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'ممیزی مینی‌اپ تلگرام', description: 'Pay with 15 TON', url: canonUrl('/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'پکیج ارتقای جایگاه اپ', price: '2', priceCurrency: 'EUR', url: 'https://minibazaar.app/promote/', availability: 'https://schema.org/InStock' },
        ],
      },
    ],
  },
];

for (const page of STATIC_PAGES) {
  const body = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: page.h1, path: page.path }])}
<h1>${esc(page.h1)}</h1>
${page.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
${page.bodyExtra || ''}
<h2>دسته‌بندی مینی‌اپ‌های فارسی</h2>
<ul>
${categories.map((cat) => `<li><a href="/category/${cat.slug}">مینی‌اپ‌های ${esc(cat.name)} تلگرام</a></li>`).join('\n')}
</ul>
<h2>راهنمای مینی‌اپ‌های تلگرام</h2>
<ul>
<li><a href="/guides/what-is-telegram-mini-app">مینی اپ تلگرام چیست؟ راهنمای ساده برای شروع امن</a></li>
<li><a href="/persian-mini-apps">مینی‌اپ‌های فارسی تلگرام؛ فهرست کامل و بررسی‌شده</a></li>
<li><a href="/guides/build-mini-app">ساخت مینی‌اپ تلگرام؛ آموزش گام‌به‌گام</a></li>
<li><a href="/guides/stars-payments">پرداخت با استارز تلگرام؛ خرید امن و فروش</a></li>
<li><a href="/guides/stay-safe">تشخیص مینی‌اپ کلاهبرداری تلگرام</a></li>
<li><a href="/guides/best-mini-apps">بهترین مینی‌اپ‌های تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-telegram-games">بهترین بازی‌های مینی‌اپ تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-telegram-finance-apps">بهترین مینی‌اپ‌های مالی تلگرام در ۲۰۲۶</a></li>
<li><a href="/guides/best-ai-telegram-mini-apps">بهترین مینی‌اپ‌های هوش مصنوعی تلگرام در ۲۰۲۶</a></li>
</ul>
<p><a href="/browse">همه مینی‌اپ‌های فارسی تلگرام</a> · <a href="/">صفحه اصلی مینی‌بازار</a></p>`;
  writeShell(
    page.path,
    buildShell({
      path: page.path,
      title: page.title,
      description: page.description,
      body,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.h1,
          url: canonUrl(page.path),
          inLanguage: 'fa',
          isPartOf: { '@type': 'WebSite', name: 'مینی‌بازار', url: SITE },
        },
        breadcrumbs([{ name: 'مینی‌بازار', path: '/' }, { name: page.h1, path: page.path }]),
        ...(page.extraLd || []),
      ],
    }),
  );
}

/* ---------------- guides ----------------
 * SEO guide articles (fa + ar). Structure mirrors
 * client/src/pages/Guides.tsx; all copy comes from the i18n
 * dictionaries parsed above. */

const GUIDE_STRUCTURE = {
  whatis: {
    path: '/guides/what-is-telegram-mini-app',
    faqCount: 6,
    sections: [
      { h: 's1h', paras: ['s1p1', 's1p2'] },
      { h: 's2h', paras: ['s2p1'], list: ['s2l1', 's2l2', 's2l3', 's2l4'], ordered: true },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', list: ['s4l1', 's4l2', 's4l3', 's4l4', 's4l5'], ordered: true },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
      { h: 's6h', paras: ['s6p1'], list: ['s6l1', 's6l2', 's6l3', 's6l4', 's6l5'], after: ['s6p2'] },
    ],
    ctaTo: '/guides/best-mini-apps',
    ctaKey: 'guides.best.short',
    nextLinks: [
      { to: '/guides/best-telegram-games', labelKey: 'guides.games.short' },
      { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  build: {
    path: '/guides/build-mini-app',
    sections: [
      { h: 's1h', paras: ['s1p1'], list: ['s1l1', 's1l2', 's1l3', 's1l4'], after: ['s1p2'] },
      { h: 's2h', paras: ['s2p1'], list: ['s2l1', 's2l2', 's2l3', 's2l4'], ordered: true, after: ['s2p2'] },
      { h: 's3h', paras: ['s3p1', 's3p2', 's3p3'] },
      { h: 's4h', paras: ['s4p1', 's4p2'] },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
      { h: 's6h', paras: ['s6p1', 's6p2'] },
      { h: 's7h', paras: ['s7p1', 's7p2'] },
      { h: 's8h', paras: ['s8p1', 's8p2'] },
    ],
    ctaTo: '/submit',
    ctaKey: 'footer.submitNew',
    nextLinks: [
      { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
      { to: '/audit', labelKey: 'audit.footerLink' },
      { to: '/promote', labelKey: 'footer.promote' },
    ],
  },
  stars: {
    path: '/guides/stars-payments',
    sections: [
      { h: 's1h', paras: ['s1p1', 's1p2'] },
      { h: 's2h', paras: ['s2p1', 's2p2'] },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', paras: ['s4p1', 's4p2'] },
      { h: 's5h', list: ['s5l1', 's5l2', 's5l3'], after: ['s5p1'] },
      { h: 's6h', paras: ['s6p1', 's6p2'] },
    ],
    ctaTo: '/promote',
    ctaKey: 'footer.promote',
    nextLinks: [
      { to: '/guides/build-mini-app', labelKey: 'guides.build.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  safe: {
    path: '/guides/stay-safe',
    sections: [
      { h: 's1h', list: ['s1l1', 's1l2', 's1l3', 's1l4', 's1l5', 's1l6', 's1l7', 's1l8', 's1l9', 's1l10'], ordered: true },
      { h: 's2h', list: ['s2l1', 's2l2', 's2l3', 's2l4', 's2l5'], ordered: true },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', list: ['s4l1', 's4l2', 's4l3', 's4l4', 's4l5'], ordered: true },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
    ],
    ctaTo: '/scam-check',
    ctaKey: 'nav.scamCheck',
    nextLinks: [
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/audit', labelKey: 'audit.footerLink' },
      { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
    ],
  },
  best: {
    path: '/guides/best-mini-apps',
    sections: [],
    ctaTo: '/submit',
    ctaKey: 'footer.submitNew',
    nextLinks: [
      { to: '/guides/best-telegram-games', labelKey: 'guides.games.short' },
      { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  games: {
    path: '/guides/best-telegram-games',
    sections: [],
    ctaTo: '/category/games',
    ctaKey: 'guides.games.ctaButton',
    nextLinks: [
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  adminbots: {
    path: '/guides/telegram-group-admin-bots',
    sections: [],
    ctaTo: '/category/admin-tools',
    ctaKey: 'guides.adminbots.ctaButton',
    nextLinks: [
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  utility: {
    path: '/guides/best-telegram-utility-bots',
    sections: [],
    ctaTo: '/category/tools',
    ctaKey: 'guides.utility.ctaButton',
    nextLinks: [
      { to: '/guides/telegram-group-admin-bots', labelKey: 'guides.adminbots.short' },
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  finance: {
    path: '/guides/best-telegram-finance-apps',
    sections: [],
    ctaTo: '/category/finance',
    ctaKey: 'guides.finance.ctaButton',
    nextLinks: [
      { to: '/guides/best-ai-telegram-mini-apps', labelKey: 'guides.ai.short' },
      { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  ai: {
    path: '/guides/best-ai-telegram-mini-apps',
    sections: [],
    ctaTo: '/category/ai',
    ctaKey: 'guides.ai.ctaButton',
    nextLinks: [
      { to: '/guides/best-telegram-finance-apps', labelKey: 'guides.finance.short' },
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  islamic: {
    path: '/guides/best-islamic-telegram-bots',
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/guides/telegram-translation-bots', labelKey: 'guides.translate.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  download: {
    path: '/guides/telegram-video-downloader-bots',
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  translate: {
    path: '/guides/telegram-translation-bots',
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/guides/best-islamic-telegram-bots', labelKey: 'guides.islamic.short' },
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  earn: {
    path: '/guides/earn-from-telegram-safely',
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/guides/build-mini-app', labelKey: 'guides.build.short' },
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
};

const GUIDE_SLUGS = Object.keys(GUIDE_STRUCTURE);
const GUIDE_FAQ_COUNT = 5;
const guideFaqCount = (slug) => GUIDE_STRUCTURE[slug]?.faqCount || GUIDE_FAQ_COUNT;

function guideFaqLd(locale, slug) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: Array.from({ length: guideFaqCount(slug) }, (_, i) => i + 1).map((n) => ({
      '@type': 'Question',
      name: gt(locale, `guides.${slug}.faq${n}Q`),
      acceptedAnswer: { '@type': 'Answer', text: gt(locale, `guides.${slug}.faq${n}A`) },
    })),
  };
}

function guideArticleLd(locale, slug, path) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: gt(locale, `guides.${slug}.title`),
    description: gt(locale, `guides.${slug}.metaDesc`),
    inLanguage: locale,
    datePublished: ['games', 'whatis', 'adminbots', 'utility', 'finance', 'ai', 'islamic', 'download', 'translate', 'earn'].includes(slug) ? BUILD_DATE : '2026-12-09',
    dateModified: BUILD_DATE,
    author: { '@type': 'Organization', name: locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار', url: SITE },
    publisher: {
      '@type': 'Organization',
      name: locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار',
      url: SITE,
      logo: { '@type': 'ImageObject', url: OG_IMAGE },
    },
    mainEntityOfPage: `${SITE}${path}`,
    image: OG_IMAGE,
  };
}

function guideFaqBody(locale, slug) {
  return `<h2>${esc(gt(locale, 'guides.common.faqTitle'))}</h2>\n${Array.from({ length: guideFaqCount(slug) }, (_, i) => i + 1)
    .map((n) => `<h3>${esc(gt(locale, `guides.${slug}.faq${n}Q`))}</h3>\n<p>${esc(gt(locale, `guides.${slug}.faq${n}A`))}</p>`)
    .join('\n')}`;
}

function guideRelatedBody(locale, currentSlug) {
  const prefix = localePrefix(locale);
  const links = GUIDE_SLUGS.filter((slug) => slug !== currentSlug)
    .map((slug) => `<li><a href="${prefix}${GUIDE_STRUCTURE[slug].path}">${esc(gt(locale, `guides.${slug}.title`))}</a></li>`)
    .join('\n');
  return `<h2>${esc(gt(locale, 'guides.common.relatedTitle'))}</h2>\n<ul>\n${links}\n</ul>`;
}

/* Each guide cross-links to one relevant catalog category plus the
 * scam check, so guide shells feed crawlable paths into the catalog. */
const GUIDE_CATEGORY = { whatis: 'tools', build: 'tools', stars: 'finance', safe: 'games', best: 'games', games: 'games', adminbots: 'admin-tools', utility: 'tools', finance: 'finance', ai: 'ai', islamic: 'education', download: 'tools', translate: 'tools', earn: 'tools' };

function guideCtaBody(locale, def) {
  const prefix = localePrefix(locale);
  const next = def.nextLinks
    .map((link) => `<a href="${prefix}${link.to}">${esc(gt(locale, link.labelKey))}</a>`)
    .join(' · ');
  const cat = categories.find((c) => c.slug === GUIDE_CATEGORY[def.slugKey]) || categories[0];
  const catLabel =
    locale === 'ar'
      ? `تطبيقات ${AR_CATEGORY[cat.slug]?.name || cat.name} المصغّرة`
      : locale === 'en'
        ? `${gt('en', `cat.${cat.slug}.name`)} Mini Apps`
        : `مینی‌اپ‌های ${cat.name} تلگرام`;
  const exploreLabel = locale === 'ar' ? 'استكشف في السوق' : locale === 'en' ? 'Explore in the marketplace' : 'در بازار ببینید';
  return `<h2>${esc(gt(locale, `guides.${def.slugKey}.ctaTitle`))}</h2>\n<p>${esc(gt(locale, `guides.${def.slugKey}.ctaText`))}</p>\n<p><a href="${prefix}${def.ctaTo}">${esc(gt(locale, def.ctaKey))}</a></p>\n<p>${next}</p>\n<p>${exploreLabel}: <a href="${prefix}/category/${cat.slug}">${esc(catLabel)}</a> · <a href="${prefix}/charts">${locale === 'ar' ? 'جداول أفضل التطبيقات المصغّرة' : locale === 'en' ? 'Top Mini Apps charts' : 'جدول برترین مینی‌اپ‌ها'}</a> · <a href="${prefix}/scam-check">${esc(gt(locale, 'nav.scamCheck'))}</a> · <a href="${prefix}/trust">${locale === 'ar' ? 'كيف يفحص ميني بازار التطبيقات؟' : locale === 'en' ? 'How MiniBazaar screens apps' : 'مینی‌بازار چطور اپ‌ها را بررسی می‌کند؟'}</a></p>`;
}

function guideSectionsBody(locale, slug, sections) {
  return sections
    .map((section) => {
      const paras = (section.paras || []).map((p) => `<p>${esc(gt(locale, `guides.${slug}.${p}`))}</p>`).join('\n');
      const after = (section.after || []).map((p) => `<p>${esc(gt(locale, `guides.${slug}.${p}`))}</p>`).join('\n');
      let list = '';
      if (section.list) {
        const tag = section.ordered ? 'ol' : 'ul';
        list = `<${tag}>\n${section.list.map((item) => `<li>${esc(gt(locale, `guides.${slug}.${item}`))}</li>`).join('\n')}\n</${tag}>`;
      }
      return `<h2>${esc(gt(locale, `guides.${slug}.${section.h}`))}</h2>\n${paras}${list ? `\n${list}` : ''}${after ? `\n${after}` : ''}`;
    })
    .join('\n');
}

/* Green-check tier gate for guide lists: green apps always above
 * non-green, ranked score breaks ties within a tier (stable sort
 * preserves the rankedApps order). */
function byGreenTier(a, b) {
  return (securityOf(b)?.greenCheck ? 1 : 0) - (securityOf(a)?.greenCheck ? 1 : 0);
}

/* AI-guide qualification, mirroring the SPA rule: the app is in the
 * AI category or its own listing text genuinely indicates AI. */
const AI_TEXT_PATTERN = /\bAI\b|artificial intelligence|هوش مصنوعی|الذكاء الاصطناعي|\bGPT\b|chatgpt|machine learning|یادگیری ماشین/i;

function indicatesAiApp(app) {
  const text = [
    app.nameFa,
    app.nameEn,
    app.nameAr,
    app.shortFa,
    app.shortAr,
    app.descriptionFa,
    app.descriptionEn,
    app.descriptionAr,
    (app.tags || []).join(' '),
    (app.featuresFa || []).join(' '),
    (app.featuresAr || []).join(' '),
  ]
    .filter(Boolean)
    .join(' ');
  return AI_TEXT_PATTERN.test(text);
}

function rankedApps(locale) {
  const score = (app) => (app.verified ? 1000 : 0) + (app.reviewAverage || 0) * 100 + (app.reviewCount || 0);
  const pool = locale ? appsForLocale(locale) : apps;
  return [...pool].sort(
    (a, b) => (locale ? nativeTier(a, locale) - nativeTier(b, locale) : 0) || score(b) - score(a),
  );
}

function bestListItem(app, locale) {
  const prefix = localePrefix(locale);
  const paid = app.featured ? ` (${esc(gt(locale, 'guides.common.paidLabel'))})` : '';
  const verified = app.verified ? ` — ${esc(gt(locale, 'common.verified'))}` : '';
  return `<li><a href="${prefix}/app/${app.slug}"><strong>${esc(appDisplayName(app, locale))}</strong></a>${verified}${paid} — ${esc(appDisplayShort(app, locale))}</li>`;
}

/* Curated catalog lists for the Islamic / translation guides,
 * mirroring Guides.tsx GUIDE_APP_SLUGS. */
const GUIDE_APP_SLUGS = {
  islamic: [
    'hisnulmuslimbot', 'readquran-bot', 'alfurqanrobot', 'audioquranbot', 'mp3quranbot',
    'quran63bot', 'bismillahbot', 'adhkar-bot', 'tasbeehbot', 'global-prayer-bot',
    'alaa-salah-bot', 'muadzinbot', 'bukharibot', 'whatsurahbot',
  ],
  translate: [
    'world-translate-bot', 'translatebot', 'texifybot', 'learn-lang-bot', 'memo-card-bot',
    'quizzy-chatbot', 'arabicgrammarbot', 'nahwbot', 'learnarabicbot', 'arabicbookbot',
  ],
};

function writeGuideShells(locale) {
  const prefix = localePrefix(locale);
  const brand = locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار';
  const homePath = locale === 'fa' ? '/' : `/${locale}/`;

  /* guides index */
  const indexPath = `${prefix}/guides`;
  const indexBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: gt(locale, 'guides.common.breadcrumbGuides'), path: indexPath }], locale)}
<h1>${esc(gt(locale, 'guides.index.title'))}</h1>
<p>${esc(gt(locale, 'guides.index.subtitle'))}</p>
<ul>
${GUIDE_SLUGS.map((slug) => `<li><a href="${prefix}${GUIDE_STRUCTURE[slug].path}"><strong>${esc(gt(locale, `guides.${slug}.title`))}</strong></a> — ${esc(gt(locale, `guides.${slug}.subtitle`))}</li>`).join('\n')}
</ul>
<p><a href="${prefix}/persian-mini-apps">${esc(gt(locale, 'hub.persian.title'))}</a> · <a href="${prefix}/arabic-mini-apps">${esc(gt(locale, 'hub.arabic.title'))}</a></p>\n<p><a href="${prefix}/browse">${esc(gt(locale, 'footer.discoverAll'))}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
  writeShell(
    indexPath,
    buildShell({
      path: indexPath,
      locale,
      title: gt(locale, 'guides.index.metaTitle'),
      description: gt(locale, 'guides.index.metaDesc'),
      body: indexBody,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: gt(locale, 'guides.index.title'),
          url: canonUrl(indexPath),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: SITE },
        },
        breadcrumbs([
          { name: brand, path: homePath },
          { name: gt(locale, 'guides.common.breadcrumbGuides'), path: indexPath },
        ]),
      ],
    }),
  );

  for (const slug of GUIDE_SLUGS) {
    const def = { ...GUIDE_STRUCTURE[slug], slugKey: slug };
    const path = `${prefix}${def.path}`;
    let middle = '';
    const extraLd = [];
    if (slug === 'best') {
      const ranked = rankedApps(locale);
      const top = ranked.slice(0, 10);
      const byCategory = categories
        .map((cat) => {
          const list = ranked.filter((app) => app.category === cat.name).slice(0, 3);
          if (!list.length) return '';
          const catName = locale === 'ar' ? AR_CATEGORY[cat.slug]?.name || cat.name : locale === 'en' ? gt('en', `cat.${cat.slug}.name`) : cat.name;
          return `<h3><a href="${prefix}/category/${cat.slug}">${esc(catName)}</a></h3>\n<ol>\n${list.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>`;
        })
        .join('\n');
      middle = `
<h2>${esc(gt(locale, 'guides.best.methodTitle'))}</h2>
<p>${esc(gt(locale, 'guides.best.methodP'))}</p>
<h2>${esc(gt(locale, 'guides.common.topOverall'))}</h2>
<ol>
${top.map((app) => bestListItem(app, locale)).join('\n')}
</ol>
<h2>${esc(gt(locale, 'guides.common.byCategory'))}</h2>
${byCategory}
<h2>${esc(gt(locale, 'guides.best.picksTitle'))}</h2>
<p>${esc(gt(locale, 'guides.best.picksP1'))}</p>
<p>${esc(gt(locale, 'guides.best.picksP2'))}</p>
<h2>${esc(gt(locale, 'guides.best.chooseTitle'))}</h2>
<p>${esc(gt(locale, 'guides.best.chooseP'))}</p>`;
      extraLd.push(itemList(gt(locale, 'guides.best.title'), top, path, locale));
    } else if (slug === 'games') {
      const gamesCat = categories.find((cat) => cat.slug === 'games');
      const games = rankedApps(locale).filter((app) => app.category === gamesCat.name);
      const topGames = games.slice(0, 10);
      middle = `
<h2>${esc(gt(locale, 'guides.games.methodTitle'))}</h2>
<p>${esc(gt(locale, 'guides.games.methodP'))}</p>
<h2>${esc(gt(locale, 'guides.games.listTitle'))}</h2>
<ol>
${topGames.map((app) => bestListItem(app, locale)).join('\n')}
</ol>
<p><a href="${prefix}/category/games">${esc(gt(locale, 'guides.games.ctaButton'))}</a></p>
<h2>${esc(gt(locale, 'guides.games.picksTitle'))}</h2>
<p>${esc(gt(locale, 'guides.games.picksP1'))}</p>
<p>${esc(gt(locale, 'guides.games.picksP2'))}</p>
<h2>${esc(gt(locale, 'guides.games.chooseTitle'))}</h2>
<p>${esc(gt(locale, 'guides.games.chooseP'))}</p>`;
      extraLd.push(itemList(gt(locale, 'guides.games.title'), topGames, path, locale));
    } else if (slug === 'finance') {
      const catNames = categories.filter((cat) => cat.slug === 'finance' || cat.slug === 'web3-defi').map((cat) => cat.name);
      const listed = rankedApps(locale).filter((app) => catNames.includes(app.category)).sort(byGreenTier);
      const topListed = listed.slice(0, 10);
      middle = `
<h2>${esc(gt(locale, 'guides.finance.methodTitle'))}</h2>
<p>${esc(gt(locale, 'guides.finance.methodP'))}</p>
<h2>${esc(gt(locale, 'guides.finance.listTitle'))}</h2>
<p>${esc(fill(gt(locale, 'guides.finance.countLine'), { count: locale === 'fa' ? faNumber(listed.length) : arNumber(listed.length) }))}</p>
${listed.length ? `<ol>\n${topListed.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>` : `<p>${esc(gt(locale, 'guides.finance.emptyText'))}</p>`}
<p><a href="${prefix}/category/finance">${esc(gt(locale, 'guides.finance.ctaButton'))}</a></p>
<h2>${esc(gt(locale, 'guides.finance.safetyTitle'))}</h2>
<p>${esc(gt(locale, 'guides.finance.safetyP'))}</p>
<ol>
<li>${esc(gt(locale, 'guides.finance.safetyL1'))}</li>
<li>${esc(gt(locale, 'guides.finance.safetyL2'))}</li>
<li>${esc(gt(locale, 'guides.finance.safetyL3'))}</li>
</ol>
<h2>${esc(gt(locale, 'guides.finance.picksTitle'))}</h2>
<p>${esc(gt(locale, 'guides.finance.picksP1'))}</p>
<p>${esc(gt(locale, 'guides.finance.picksP2'))}</p>
<h2>${esc(gt(locale, 'guides.finance.chooseTitle'))}</h2>
<p>${esc(gt(locale, 'guides.finance.chooseP'))}</p>`;
      if (topListed.length) extraLd.push(itemList(gt(locale, 'guides.finance.title'), topListed, path, locale));
    } else if (slug === 'ai') {
      const aiCat = categories.find((cat) => cat.slug === 'ai');
      const listed = rankedApps()
        .filter((app) => (aiCat && app.category === aiCat.name) || indicatesAiApp(app))
        .sort(byGreenTier);
      const topListed = listed.slice(0, 10);
      middle = `
<h2>${esc(gt(locale, 'guides.ai.methodTitle'))}</h2>
<p>${esc(gt(locale, 'guides.ai.methodP'))}</p>
<h2>${esc(gt(locale, 'guides.ai.listTitle'))}</h2>
<p>${esc(fill(gt(locale, 'guides.ai.countLine'), { count: locale === 'fa' ? faNumber(listed.length) : arNumber(listed.length) }))}</p>
<p>${esc(gt(locale, 'guides.ai.langNote'))}</p>
${listed.length ? `<ol>\n${topListed.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>` : `<p>${esc(gt(locale, 'guides.ai.emptyText'))}</p>`}
<p><a href="${prefix}/category/ai">${esc(gt(locale, 'guides.ai.ctaButton'))}</a></p>
<h2>${esc(gt(locale, 'guides.ai.criteriaTitle'))}</h2>
<p>${esc(gt(locale, 'guides.ai.criteriaP'))}</p>
<p>${esc(gt(locale, 'guides.ai.growingP'))}</p>
<h2>${esc(gt(locale, 'guides.ai.picksTitle'))}</h2>
<p>${esc(gt(locale, 'guides.ai.picksP1'))}</p>
<p>${esc(gt(locale, 'guides.ai.picksP2'))}</p>
<h2>${esc(gt(locale, 'guides.ai.chooseTitle'))}</h2>
<p>${esc(gt(locale, 'guides.ai.chooseP'))}</p>`;
      if (topListed.length) extraLd.push(itemList(gt(locale, 'guides.ai.title'), topListed, path, locale));
    } else if (slug === 'adminbots' || slug === 'utility') {
      const catSlugs = slug === 'adminbots' ? ['admin-tools'] : ['tools', 'assistants'];
      const catNames = categories.filter((cat) => catSlugs.includes(cat.slug)).map((cat) => cat.name);
      const listed = rankedApps(locale).filter((app) => catNames.includes(app.category));
      const topListed = listed.slice(0, 10);
      middle = `
<h2>${esc(gt(locale, `guides.${slug}.methodTitle`))}</h2>
<p>${esc(gt(locale, `guides.${slug}.methodP`))}</p>
<h2>${esc(gt(locale, `guides.${slug}.listTitle`))}</h2>
<ol>
${topListed.map((app) => bestListItem(app, locale)).join('\n')}
</ol>
<p><a href="${prefix}${def.ctaTo}">${esc(gt(locale, `guides.${slug}.ctaButton`))}</a></p>
<h2>${esc(gt(locale, `guides.${slug}.picksTitle`))}</h2>
<p>${esc(gt(locale, `guides.${slug}.picksP1`))}</p>
<p>${esc(gt(locale, `guides.${slug}.picksP2`))}</p>
<h2>${esc(gt(locale, `guides.${slug}.chooseTitle`))}</h2>
<p>${esc(gt(locale, `guides.${slug}.chooseP`))}</p>`;
      extraLd.push(itemList(gt(locale, `guides.${slug}.title`), topListed, path, locale));
    } else if (GUIDE_APP_SLUGS[slug]) {
      const listed = rankedApps(locale)
        .filter((app) => GUIDE_APP_SLUGS[slug].includes(app.slug))
        .sort(byGreenTier);
      middle = `${guideSectionsBody(locale, slug, def.sections)}
<h2>${esc(gt(locale, `guides.${slug}.listTitle`))}</h2>
<ol>
${listed.map((app) => bestListItem(app, locale)).join('\n')}
</ol>
<p><a href="${prefix}/arabic-mini-apps">${esc(gt(locale, 'hub.arabic.title'))}</a></p>`;
      if (listed.length) extraLd.push(itemList(gt(locale, `guides.${slug}.title`), listed, path, locale));
    } else {
      middle = guideSectionsBody(locale, slug, def.sections);
    }
    const body = `
${breadcrumbNav(
  [
    { name: brand, path: homePath },
    { name: gt(locale, 'guides.common.breadcrumbGuides'), path: indexPath },
    { name: gt(locale, `guides.${slug}.short`), path },
  ],
  locale,
)}
<h1>${esc(gt(locale, `guides.${slug}.title`))}</h1>
<p><time datetime="${BUILD_DATE}">${locale === 'ar' ? 'آخر تحديث' : locale === 'en' ? 'Last updated' : 'آخرین به‌روزرسانی'}: ${BUILD_DATE}</time></p>
<p>${esc(gt(locale, `guides.${slug}.subtitle`))}</p>
<p>${esc(gt(locale, `guides.${slug}.intro1`))}</p>
<p>${esc(gt(locale, `guides.${slug}.intro2`))}</p>
${middle}
${guideFaqBody(locale, slug)}
${guideRelatedBody(locale, slug)}
${guideCtaBody(locale, def)}`;
    writeShell(
      path,
      buildShell({
        path,
        locale,
        title: gt(locale, `guides.${slug}.metaTitle`),
        description: gt(locale, `guides.${slug}.metaDesc`),
        body,
        ogType: 'article',
        jsonLd: [
          guideArticleLd(locale, slug, path),
          guideFaqLd(locale, slug),
          ...extraLd,
          breadcrumbs([
            { name: brand, path: homePath },
            { name: gt(locale, 'guides.common.breadcrumbGuides'), path: indexPath },
            { name: gt(locale, `guides.${slug}.short`), path },
          ]),
        ],
      }),
    );
  }
}

writeGuideShells('fa');

/* ---------------- trending + rankings ----------------
 * Static SEO shells for the SPA trending/rankings pages. Copy comes
 * from the i18n dictionaries (trending.* / rankings.* methodology
 * text shared with the SPA, seoPages.* meta). Lists mirror the SPA
 * rules from prerender data only: paid placements never appear;
 * trending needs recorded 7-day activity in the snapshot, and
 * until the data refresh carries it the shell shows the same
 * honest empty state as the SPA instead of inventing a ranking. */

const paidWindowActive = (until) => Boolean(until && Date.parse(until) > Date.now());
const isPaidActive = (app) =>
  (app.featured && paidWindowActive(app.featuredUntil)) || paidWindowActive(app.heroUntil) || paidWindowActive(app.categoryTopUntil);
const activity7dOf = (app) => (app.views7d || 0) + (app.clicks7d || 0);

function rankingListBody(locale, titleKey, textKey, list, emptyKey) {
  const items = list.length
    ? `<ol>\n${list.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>`
    : `<p>${esc(gt(locale, emptyKey))}</p>`;
  return `<h2>${esc(gt(locale, titleKey))}</h2>\n<p>${esc(gt(locale, textKey))}</p>\n${items}`;
}

function writeTrendingRankingsShells(locale) {
  const prefix = localePrefix(locale);
  const brand = locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار';
  const homePath = locale === 'fa' ? '/' : `/${locale}/`;
  const pool = appsForLocale(locale).filter((app) => !isPaidActive(app));
  const exploreLinks = `<p><a href="${prefix}/browse">${esc(gt(locale, 'footer.discoverAll'))}</a> · <a href="${prefix}/charts">${esc(gt(locale, 'nav.charts'))}</a> · <a href="${prefix}/category/games">${esc(gt(locale, 'cat.games.name'))}</a> · <a href="${prefix}/category/finance">${esc(gt(locale, 'cat.finance.name'))}</a> · <a href="${prefix}/category/ai">${esc(gt(locale, 'cat.ai.name'))}</a> · <a href="${prefix}/trust">${esc(gt(locale, 'trust.title'))}</a> · <a href="${prefix}/guides/best-mini-apps">${esc(gt(locale, 'guides.best.short'))}</a> · <a href="${prefix}/scam-check">${esc(gt(locale, 'nav.scamCheck'))}</a></p>`;

  /* ---- /trending ---- */
  const trendingPath = `${prefix}/trending`;
  const trending = pool.filter((app) => activity7dOf(app) > 0).sort((a, b) => activity7dOf(b) - activity7dOf(a)).slice(0, 10);
  const trendingBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: gt(locale, 'nav.trending'), path: trendingPath }], locale)}
<h1>${esc(gt(locale, 'seoPages.trending.title'))}</h1>
<p>${esc(gt(locale, 'trending.subtitle'))}</p>
<p>${esc(gt(locale, 'seoPages.trending.p1'))}</p>
<h2>${esc(gt(locale, 'trending.methodologyTitle'))}</h2>
<p>${esc(gt(locale, 'trending.methodology'))}</p>
<p>${esc(gt(locale, 'trending.paidNote'))}</p>
<p>${esc(gt(locale, 'seoPages.trending.p2'))}</p>
<h2>${esc(gt(locale, 'trending.listTitle'))}</h2>
${trending.length ? `<p>${esc(gt(locale, 'trending.listText'))}</p>\n<ol>\n${trending.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>` : `<p>${esc(gt(locale, 'trending.emptyText'))}</p>`}
<p>${esc(gt(locale, 'seoPages.trending.p3'))}</p>
<p><a href="${prefix}/rankings">${esc(gt(locale, 'nav.rankings'))}</a></p>
${exploreLinks}`;
  writeShell(
    trendingPath,
    buildShell({
      path: trendingPath,
      locale,
      title: gt(locale, 'seoPages.trending.metaTitle'),
      description: gt(locale, 'seoPages.trending.metaDesc'),
      body: trendingBody,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: gt(locale, 'seoPages.trending.title'),
          url: canonUrl(trendingPath),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: SITE },
        },
        ...(trending.length ? [itemList(gt(locale, 'seoPages.trending.title'), trending, trendingPath, locale)] : []),
        breadcrumbs([{ name: brand, path: homePath }, { name: gt(locale, 'nav.trending'), path: trendingPath }]),
      ],
    }),
  );

  /* ---- /rankings ---- */
  const rankingsPath = `${prefix}/rankings`;
  const trustList = rankedApps(locale).filter((app) => !isPaidActive(app)).sort(byGreenTier).slice(0, 10);
  const mostUsed = pool.filter((app) => (app.clickCount || 0) > 0).sort((a, b) => (b.clickCount || 0) - (a.clickCount || 0)).slice(0, 10);
  const topRated = pool
    .filter((app) => app.reviewCount > 0 && app.reviewAverage)
    .sort((a, b) => b.reviewAverage - a.reviewAverage || b.reviewCount - a.reviewCount)
    .slice(0, 10);
  const editors = pool
    .filter((app) => app.editorChoice === true && app.securityStatus !== 'reported')
    .sort(byGreenTier)
    .slice(0, 10);
  const rankingsBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: gt(locale, 'nav.rankings'), path: rankingsPath }], locale)}
<h1>${esc(gt(locale, 'seoPages.rankings.title'))}</h1>
<p>${esc(gt(locale, 'rankings.subtitle'))}</p>
<p>${esc(gt(locale, 'seoPages.rankings.p1'))}</p>
<h2>${esc(gt(locale, 'rankings.methodologyTitle'))}</h2>
<p>${esc(gt(locale, 'rankings.methodology'))}</p>
<p>${esc(gt(locale, 'rankings.paidNote'))}</p>
<p>${esc(gt(locale, 'seoPages.rankings.p2'))}</p>
${rankingListBody(locale, 'rankings.trustTitle', 'rankings.trustText', trustList, 'rankings.emptyTrust')}
${rankingListBody(locale, 'rankings.mostUsedTitle', 'rankings.mostUsedText', mostUsed, 'rankings.emptyMostUsed')}
${rankingListBody(locale, 'rankings.topRatedTitle', 'rankings.topRatedText', topRated, 'rankings.emptyTopRated')}
${rankingListBody(locale, 'rankings.editorsTitle', 'rankings.editorsText', editors, 'rankings.emptyEditors')}
<p>${esc(gt(locale, 'seoPages.rankings.p3'))}</p>
<p><a href="${prefix}/trending">${esc(gt(locale, 'nav.trending'))}</a></p>
${exploreLinks}`;
  writeShell(
    rankingsPath,
    buildShell({
      path: rankingsPath,
      locale,
      title: gt(locale, 'seoPages.rankings.metaTitle'),
      description: gt(locale, 'seoPages.rankings.metaDesc'),
      body: rankingsBody,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: gt(locale, 'seoPages.rankings.title'),
          url: canonUrl(rankingsPath),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: SITE },
        },
        ...(trustList.length ? [itemList(gt(locale, 'rankings.trustTitle'), trustList, rankingsPath, locale)] : []),
        breadcrumbs([{ name: brand, path: homePath }, { name: gt(locale, 'nav.rankings'), path: rankingsPath }]),
      ],
    }),
  );
}

writeTrendingRankingsShells('fa');
writeTrendingRankingsShells('ar');
writeTrendingRankingsShells('en');

/* ---------------- private: /my-apps + /admin (noindex) ---------------- */

writeShell(
  '/my-apps',
  buildShell({
    path: '/my-apps',
    title: 'اپ‌های من | مینی‌بازار',
    description: 'مدیریت مینی‌اپ‌های ثبت‌شده شما در مینی‌بازار.',
    body: `<h1>اپ‌های من</h1>\n<p>این بخش برای مدیریت اپ‌های ثبت‌شده شماست و نیاز به ورود با تلگرام دارد.</p>`,
    robots: 'noindex,nofollow',
  }),
);

for (const adminPath of ['/admin', '/ar/admin', '/en/admin']) {
  writeShell(
    adminPath,
    buildShell({
      path: adminPath,
      title: 'MiniBazaar admin',
      description: 'MiniBazaar administration.',
      body: `<h1>MiniBazaar admin</h1>`,
      robots: 'noindex,nofollow',
      locale: adminPath.startsWith('/ar') ? 'ar' : adminPath.startsWith('/en') ? 'en' : 'fa',
    }),
  );
}

/* ---------------- Arabic (/ar) shells ----------------
 * Same routes under /ar with Arabic chrome/meta/JSON-LD. App listing
 * content (names, descriptions, features) is user-submitted Persian
 * and stays as-is; only the surrounding UI text is Arabic. */

const websiteAr = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'ميني بازار',
  alternateName: ['MiniBazaar', 'مینی‌بازار', 'سوق تطبيقات تيليجرام المصغرة'],
  url: `${SITE}/ar/`,
  inLanguage: 'ar',
  publisher: { '@type': 'Organization', name: 'ميني بازار', url: SITE },
};

const organizationAr = {
  ...organization,
  name: 'ميني بازار',
  description: 'ميني بازار، سوق تطبيقات تيليجرام المصغرة للمستخدمين العرب والإيرانيين؛ اكتشاف التطبيقات العربية والفارسية وفحصها وفتحها داخل تيليغرام.',
};

const faqPageAr = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  inLanguage: 'ar',
  mainEntity: faqAr.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
};

const arTopApps = [...arApps].sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0) || a.slug.localeCompare(b.slug)).slice(0, 8);

const arHomeBody = `
<h1>ميني بازار؛ سوق تطبيقات تيليجرام المصغرة للمستخدمين العرب والإيرانيين</h1>
<p>ميني بازار سوق تطبيقات تيليجرام المصغرة يجمع تطبيقات تيليغرام المصغّرة والبوتات بالعربية والفارسية في مكان واحد: في سوق تطبيقات تلغرام المصغرة هذا يجتاز كل تطبيق مراجعة أمنية قبل النشر ويحصل على صفحة مخصّصة بوصف بالعربية، وتُعرض لقطات الشاشة وآراء المستخدمين الحقيقية حيثما وفّرها المطوّر والمستخدمون. ابدأ من <a href="/ar/browse">قائمة جميع التطبيقات المصغّرة</a>، أو شاهد <a href="/ar/trending">التطبيقات الرائجة</a>، أو إن كنت مطوّرًا فأضف تطبيقك مجانًا من صفحة <a href="/ar/developers">المطوّرين</a>.</p>
<h2>فحص احتيال بوتات وتطبيقات تيليغرام المصغّرة</h2>
<p>أدخل اسم مستخدم أي بوت أو تطبيق مصغّر أو رابط t.me في <a href="/ar/scam-check">أداة فحص الاحتيال في ميني بازار</a> لمشاهدة درجة الخطر وحالة العلامة الخضراء الأمنية وإشارات الانتحال؛ تحقّق قبل الدفع أو ربط محفظتك.</p>
<h2>تصنيفات تطبيقات تيليغرام المصغّرة بالعربية</h2>
<ul>
${categoriesForLocale('ar').map((cat) => `<li><a href="/ar/category/${cat.slug}"><strong>تطبيقات ${esc(AR_CATEGORY[cat.slug]?.name || cat.name)} المصغّرة</strong></a> — ${esc(AR_CATEGORY[cat.slug]?.desc || cat.descriptionFa)} (${arNumber(appsInCategoryForLocale(cat.name, 'ar').length)} تطبيق)</li>`).join('\n')}
</ul>
<h2>أشهر تطبيقات تيليغرام المصغّرة بالعربية</h2>
<ul>
${arTopApps.map((app) => appListItem(app, 'ar')).join('\n')}
</ul>
<p><a href="/ar/browse">شاهد جميع تطبيقات تيليغرام المصغّرة بالعربية</a></p>
<p>ميني بازار · مینی‌بازار سوق تطبيقات تيليجرام المصغرة للمستخدمين العرب والإيرانيين: تطبيقات تيليغرام المصغّرة والبوتات بالعربية والفارسية، والتطبيقات العالمية التي تدعم العربية أو الفارسية، كلّها في متجر تطبيقات تيليجرام المصغرة واحد ثلاثي اللغات. لكل تطبيق مصغّر صفحة مخصّصة بوصف بالعربية والمزايا وحالة الأمان وشارة التوثيق، لتختار بوعي أكبر قبل الفتح أو الدفع.</p>
<p>يوجد حاليًا ${arNumber(arApps.length)} تطبيقًا مصغّرًا وبوتًا بالعربية في ${arNumber(categoriesForLocale('ar').length)} تصنيفًا في ميني بازار. تجتاز جميع التطبيقات مراجعة أمنية قبل النشر كي لا تصل بوتات الاحتيال وبرمجيات السرقة إلى السوق. إن كنت تبحث عن أفضل تطبيقات تيليغرام المصغّرة بالعربية، ابدأ من التصنيفات أو شاهد القائمة الكاملة.</p>
<h2>لماذا ميني بازار؟</h2>
<p>تيليغرام مليء بالتطبيقات المصغّرة والبوتات، لكن العثور على النماذج العربية السليمة بين كمٍّ هائل من البوتات المزيّفة ليس سهلًا. يجمع ميني بازار التطبيقات الناطقة بالعربية في مكان واحد، ويبني لكل منها صفحة بالعربية ويعرض لقطات الشاشة وآراء المستخدمين الحقيقية حيثما وُجدت، وله أداة فحص احتيال لفحص اسم المستخدم المشبوه قبل الدفع. يمكن للمطوّرين أيضًا إضافة تطبيقاتهم المصغّرة أو بوتاتهم مجانًا وترقية مواضعهم بالنجوم أو TON.</p>
<p>${esc(gt('ar', 'home.seoP4'))}</p>
<h2>الأسئلة الشائعة حول تطبيقات تيليغرام المصغّرة بالعربية</h2>
${faqAr.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>دليل تطبيقات تيليغرام المصغّرة</h2>
<ul>
<li><a href="/ar/guides/what-is-telegram-mini-app">ما هي تطبيقات تيليغرام المصغّرة؟ دليل بسيط وآمن للبدء</a></li>
<li><a href="/ar/guides/build-mini-app">إنشاء تطبيق تيليغرام مصغّر؛ دليل خطوة بخطوة</a></li>
<li><a href="/ar/guides/stars-payments">الدفع بنجوم تيليغرام؛ الشراء الآمن والبيع</a></li>
<li><a href="/ar/guides/stay-safe">كشف تطبيقات تيليغرام الاحتيالية</a></li>
<li><a href="/ar/guides/best-mini-apps">أفضل تطبيقات تيليغرام المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-telegram-games">أفضل ألعاب تيليغرام المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-telegram-finance-apps">أفضل تطبيقات تيليغرام المالية المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-ai-telegram-mini-apps">أفضل تطبيقات تيليغرام المصغّرة بالذكاء الاصطناعي 2026</a></li>
<li><a href="/ar/guides">جميع الأدلة</a></li>
</ul>`;

writeShell(
  '/ar',
  buildShell({
    path: '/ar/',
    locale: 'ar',
    title: 'سوق تطبيقات تيليجرام المصغرة — اكتشف وقارن وافتح بأمان | ميني بازار',
    description: `ميني بازار · مینی‌بازار — سوق تطبيقات تيليجرام المصغرة للمستخدمين العرب والإيرانيين. اعثر على ${arNumber(arApps.length)} تطبيقًا مصغّرًا وبوتًا بالعربية، وشاهد نتائج الفحص الأمني وعلامة الأمان الخضراء، وافتحها في تيليغرام بنقرة واحدة.`,
    body: arHomeBody,
    jsonLd: [websiteAr, organizationAr, faqPageAr, itemList('أشهر تطبيقات تيليغرام المصغّرة بالعربية', arTopApps, '/ar/', 'ar')],
  }),
);

const arBrowseBody = `
${breadcrumbNav([{ name: 'ميني بازار', path: '/ar/' }, { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' }], 'ar')}
<h1>جميع تطبيقات تيليغرام المصغّرة بالعربية</h1>
<p>القائمة الكاملة للتطبيقات المصغّرة والبوتات الناطقة بالعربية في تيليغرام في ميني بازار، مرتّبة حسب التصنيف. انقر اسم أي تطبيق لمشاهدة وصفه بالعربية ومزاياه وآراء مستخدميه وفتحه مباشرة في تيليغرام.</p>
${categoriesForLocale('ar')
  .map((cat) => {
    const list = appsInCategoryForLocale(cat.name, 'ar');
    if (!list.length) return '';
    return `<h2><a href="/ar/category/${cat.slug}">تطبيقات تيليغرام المصغّرة في ${esc(AR_CATEGORY[cat.slug]?.name || cat.name)}</a></h2>\n<ul>\n${list.map((app) => appListItem(app, 'ar')).join('\n')}\n</ul>`;
  })
  .join('\n')}
<p><a href="/ar/">عودة إلى الصفحة الرئيسية لميني بازار</a></p>`;

writeShell(
  '/ar/browse',
  buildShell({
    path: '/ar/browse',
    locale: 'ar',
    title: 'جميع تطبيقات تيليغرام المصغّرة بالعربية | ميني بازار',
    description: `القائمة الكاملة لـ ${arNumber(arApps.length)} تطبيقًا مصغّرًا وبوتًا ناطقًا بالعربية في تيليغرام في ميني بازار؛ الألعاب وأدوات الإدارة والتعليم والمالية والمزيد — مع الوصف بالعربية وآراء المستخدمين.`,
    body: arBrowseBody,
    jsonLd: [
      itemList('جميع تطبيقات تيليغرام المصغّرة بالعربية', arApps, '/ar/browse', 'ar'),
      breadcrumbs([{ name: 'ميني بازار', path: '/ar/' }, { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' }]),
    ],
  }),
);

const AR_CATEGORY_INTRO = {
  games: 'ألعاب تيليغرام بالعربية، من تخمين الكلمات اليومي إلى ألعاب المنافسة الجماعية، تعمل دون تثبيت ومباشرة داخل تيليغرام. في هذا التصنيف تشاهد أفضل ألعاب تيليغرام المصغّرة بالعربية مع الوصف وآراء المستخدمين.',
  tools: 'أدوات تيليغرام العملية للمهام اليومية: الترجمة وتحويل الملفات والتذكير وأدوات عربية سريعة متاحة داخل تيليغرام.',
  education: 'تطبيقات تيليغرام التعليمية المصغّرة بالعربية: قراءة القرآن وتعلّم اللغات والاختبارات والمذاكرة اليومية دون مغادرة تيليغرام.',
  'admin-tools': 'تطبيقات تيليغرام المصغّرة لإدارة المجموعات بالعربية: إشراف ومكافحة إزعاج وإحصاءات واستطلاعات لمديري القنوات والمجموعات الناطقة بالعربية.',
  entertainment: 'تطبيقات تيليغرام الترفيهية المصغّرة بالعربية: محتوى خفيف لأوقات الفراغ، كلّها داخل تيليغرام.',
  assistants: 'مساعدو تيليغرام بالعربية لمواقيت الصلاة والتقويم والتذكير والمهام الشخصية اليومية؛ مساعد صغير داخل تيليغرام الخاص بك.',
  music: 'تطبيقات تيليغرام الموسيقية المصغّرة بالعربية للعثور على الموسيقى والاستماع إليها، دون تثبيت تطبيق منفصل.',
  news: 'تطبيقات تيليغرام الإخبارية المصغّرة بالعربية لمتابعة الأخبار والإشعارات السريعة بالعربية.',
  finance: 'تطبيقات تيليغرام المالية المصغّرة بالعربية: أسعار العملات والذهب لحظيًا وبيانات السوق وأدوات مالية بالعربية داخل تيليغرام.',
  ai: 'تطبيقات تيليغرام المصغّرة بالذكاء الاصطناعي: روبوتات محادثة وصانعو اختبارات ومولّدات داخل تيليغرام.',
  'web3-defi': 'تطبيقات ويب3 والتمويل اللامركزي المصغّرة في تيليغرام: محافظ ومبادلات وأدوات على السلسلة.',
};

// All categories get a shell in every locale (empty ones noindex,
// excluded from sitemap) so detail/guide category links never 404
// on direct load — e.g. /ar/category/entertainment had no shell.
for (const cat of categories) {
  const list = appsInCategoryForLocale(cat.name, 'ar');
  const path = `/ar/category/${cat.slug}`;
  const arName = AR_CATEGORY[cat.slug]?.name || cat.name;
  const arDesc = AR_CATEGORY[cat.slug]?.desc || cat.descriptionFa;
  const body = `
${breadcrumbNav([{ name: 'ميني بازار', path: '/ar/' }, { name: `تطبيقات ${arName} المصغّرة`, path }], 'ar')}
<h1>تطبيقات تيليغرام المصغّرة في ${esc(arName)}</h1>
${categoryIntroParas('ar', cat.slug, AR_CATEGORY_INTRO[cat.slug] || arDesc)}
<p>يوجد في هذا التصنيف ${arNumber(list.length)} تطبيقًا مصغّرًا ناطقًا بالعربية في ميني بازار. اجتاز كل تطبيق مراجعة ميني بازار الأمنية قبل النشر وله صفحة مخصّصة بالعربية.</p>
<ul>
${list.map((app) => appListItem(app, 'ar')).join('\n')}
</ul>
<h2>تصنيفات أخرى للتطبيقات المصغّرة بالعربية</h2>
<ul>
${categoriesForLocale('ar').filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/ar/category/${c.slug}">تطبيقات تيليغرام المصغّرة في ${esc(AR_CATEGORY[c.slug]?.name || c.name)}</a></li>`).join('\n')}
</ul>
<p>لاختيار أكثر أمانًا، اقرأ <a href="/ar/guides/best-mini-apps">دليل أفضل تطبيقات تيليغرام المصغّرة</a>${categoryGuideLink('ar', cat.slug)} و<a href="/ar/guides/stay-safe">دليل كشف التطبيقات الاحتيالية</a> وافحص اسم مستخدم البوت في <a href="/ar/scam-check">أداة فحص الاحتيال</a> قبل ربط محفظتك؛ وإن كنت مطوّرًا، يريك <a href="/ar/guides/build-mini-app">دليل إنشاء تطبيق تيليغرام مصغّر</a> طريق الإضافة المجانية.</p>
${categoryFaqBody('ar', cat.slug, `الأسئلة الشائعة حول تطبيقات ${arName} المصغّرة`)}
<p><a href="/ar/browse">جميع تطبيقات تيليغرام المصغّرة بالعربية</a> · <a href="/ar/charts">جداول أفضل تطبيقات تيليغرام المصغّرة</a> · <a href="/ar/trending">${esc(gt('ar', 'nav.trending'))}</a> · <a href="/ar/rankings">${esc(gt('ar', 'nav.rankings'))}</a> · <a href="/ar/trust">كيف يفحص ميني بازار التطبيقات؟</a> · <a href="/ar/">الصفحة الرئيسية لميني بازار</a></p>`;
  const catFaqLdAr = categoryFaqLd('ar', cat.slug);
  writeShell(
    path,
    buildShell({
      path,
      locale: 'ar',
      robots: list.length ? undefined : 'noindex,follow',
      title: `تطبيقات تيليغرام المصغّرة في ${arName} | ميني بازار`,
      description: truncate(`${arDesc} — أفضل تطبيقات ${arName} المصغّرة بالعربية في تيليغرام في ميني بازار، مع الوصف بالعربية والمزايا وآراء المستخدمين.`, 160),
      body,
      jsonLd: [
        itemList(`تطبيقات تيليغرام المصغّرة في ${arName}`, list, path, 'ar'),
        ...(catFaqLdAr ? [catFaqLdAr] : []),
        breadcrumbs([
          { name: 'ميني بازار', path: '/ar/' },
          { name: `تطبيقات ${arName} المصغّرة`, path },
        ]),
      ],
    }),
  );
}

for (const app of apps) {
  const path = `/ar/app/${app.slug}`;
  const cat = categoryByName.get(app.category);
  const catPath = cat ? `/ar/category/${cat.slug}` : '/ar/browse';
  const arCatName = cat ? AR_CATEGORY[cat.slug]?.name || app.category : app.category;
  const related = relatedApps(app, 'ar');
  const arAppName = app.nameAr || app.nameFa;
  const arShort = app.shortAr || app.shortFa;
  const arDesc = app.descriptionAr || app.descriptionFa;
  // Localized features only: no Persian fallback under an Arabic heading.
  const arFeatures = app.featuresAr || [];
  const screenshots = (app.screenshots || [])
    .map((src, i) => `<img src="${esc(src)}" alt="لقطة شاشة ${esc(arAppName)} — تطبيق تيليغرام مصغّر بالعربية ${i + 1}" loading="lazy" />`)
    .join('\n');
  const features = arFeatures.length
    ? `<h2>مزايا ${esc(arAppName)}</h2>\n<ul>\n${arFeatures.map((f) => `<li>${esc(f)}</li>`).join('\n')}\n</ul>`
    : '';
  const ratingLine =
    app.reviewCount > 0 && app.reviewAverage
      ? `<dt>تقييم المستخدمين</dt><dd>${arNumber(app.reviewAverage)} من 5 (${arNumber(app.reviewCount)} رأي)</dd>`
      : '';
  const sec = securityOf(app);
  const greenLine = sec
    ? `<dt>العلامة الخضراء الأمنية</dt><dd>${sec.greenCheck ? 'يحملها — اجتاز جميع مراحل الفحص الأمني' : 'لا يحملها — لم يجتز بعد جميع مراحل الفحص الأمني'} (<a href="/ar/check/${app.slug}">نتيجة فحص أمان ${esc(arAppName)}</a>)</dd>`
    : `<dt>فحص الأمان</dt><dd><a href="/ar/check/${app.slug}">هل ${esc(arAppName)} آمن؟ نتيجة فحص الاحتيال</a></dd>`;
  const body = `
${breadcrumbNav([
  { name: 'ميني بازار', path: '/ar/' },
  { name: `تطبيقات ${arCatName} المصغّرة`, path: catPath },
  { name: arAppName, path },
], 'ar')}
<h1>${esc(arAppName)} (${esc(app.nameEn)})؛ تطبيق تيليغرام مصغّر</h1>
<p>${esc(arShort)}</p>
<h2>حول هذا التطبيق</h2>
<p>${esc(arDesc)}</p>
${app.editorNoteAr ? `<h2>ملاحظة محرّر ميني بازار</h2>\n<p>${esc(app.editorNoteAr)}</p>` : ''}
${features}
${ratingsSummaryBody('ar', app)}
<h2>مواصفات ${esc(arAppName)}</h2>
<dl>
<dt>التصنيف</dt><dd><a href="${catPath}">تطبيقات تيليغرام المصغّرة في ${esc(arCatName)}</a></dd>
<dt>دعم العربية</dt><dd>${appSupports(app, 'ar') ? 'نعم' : 'لا'}</dd>
<dt>حالة التوثيق في ميني بازار</dt><dd>${app.verified ? 'موثّق' : 'بانتظار التوثيق'}</dd>
${greenLine}
${app.monthlyUsers ? `<dt>المستخدمون شهريًا</dt><dd>${arNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>أصوات مستخدمي ميني بازار</dt><dd>${arNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>المطوّر</dt><dd><a href="/ar/developer/${developerSlugOf(app)}">${esc(app.developer)}</a></dd>` : ''}
${appSpecRows('ar', app)}
</dl>
${screenshots}
${safeTelegramLink(app.link) ? `<p><a href="${esc(safeTelegramLink(app.link))}" rel="noopener">فتح ${esc(arAppName)} في تيليغرام</a></p>` : ''}
${dataSafetyBody('ar', app)}
<h2>هل ${esc(arAppName)} آمن؟</h2>
<p>${securityOf(app) ? (securityOf(app).greenCheck ? `حصل ${esc(arAppName)} على الشارة الخضراء الأمنية في ميني بازار؛ أي اجتاز جميع خطوات الفحص الأمني.` : `لم يحصل ${esc(arAppName)} بعد على الشارة الخضراء الأمنية في ميني بازار؛ أي لم يجتز جميع خطوات الفحص الأمني بعد.`) : `حالة خطوات الفحص الأمني لـ ${esc(arAppName)} غير مسجّلة في البيانات الحالية.`} شاهد التفاصيل الكاملة ودرجة الخطر ونصائح ما قبل الدفع في <a href="/ar/check/${app.slug}">نتيجة فحص أمان ${esc(arAppName)}</a>. هذا الفحص يقلّل الخطر لكنه ليس ضمانًا للأمان؛ لا تُدخل أبدًا عبارة استرداد أو رمز دخول في أي تطبيق.</p>
<h2>تطبيقات مصغّرة مشابهة</h2>
<ul>
${related.map((rel) => appListItem(rel, 'ar')).join('\n')}
</ul>
${moreByDeveloperBody('ar', app)}
${faqBody('ar', appFaqs('ar', app), 'أسئلة شائعة')}
<p><a href="${catPath}">جميع تطبيقات تيليغرام المصغّرة في ${esc(arCatName)}</a> · <a href="/ar/browse">جميع التطبيقات المصغّرة بالعربية</a> · <a href="/ar/charts">جداول أفضل تطبيقات تيليغرام المصغّرة</a> · <a href="/ar/guides/best-mini-apps">أفضل تطبيقات تيليغرام المصغّرة</a>${cat?.slug === 'games' ? ' · <a href="/ar/guides/best-telegram-games">أفضل ألعاب تيليغرام المصغّرة</a>' : ''} · <a href="/ar/">الصفحة الرئيسية لميني بازار</a></p>
<p>قبل الدفع أو ربط محفظتك في ${esc(arAppName)} أو أي تطبيق مصغّر آخر، شاهد <a href="/ar/check/${app.slug}">نتيجة فحص أمان ${esc(arAppName)}</a> وافحص اسم مستخدم البوت في <a href="/ar/scam-check">فحص الاحتيال في ميني بازار</a> واقرأ <a href="/ar/guides/stay-safe">دليل كشف تطبيقات تيليغرام الاحتيالية</a>.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'ar',
      hreflangLocales: appHreflang(app),
      robots: appRobots(app, 'ar'),
      title: `${arAppName}؛ تطبيق ${arCatName} المصغّر في تيليغرام | ميني بازار`,
      description: truncate(arShort || arDesc, 160),
      body,
      ogType: 'article',
      ogImage: appOgImage(app),
      jsonLd: [
        appSchema(app, 'ar'),
        faqPageLd('ar', appFaqs('ar', app)),
        breadcrumbs([
          { name: 'ميني بازار', path: '/ar/' },
          { name: `تطبيقات ${arCatName} المصغّرة`, path: catPath },
          { name: arAppName, path },
        ]),
      ],
    }),
  );
}

const STATIC_PAGES_AR = [
  {
    path: '/ar/compare',
    title: 'مقارنة تطبيقات تيليغرام المصغّرة | ميني بازار',
    description: 'قارن حتى ثلاثة تطبيقات مصغّرة أو بوتات تيليغرام جنبًا إلى جنب في ميني بازار: الفئة واللغات وعلامة الأمان الخضراء وتاريخ الفحص وتقييم المستخدمين وربط المحفظة والمشتريات داخل التطبيق.',
    h1: 'مقارنة تطبيقات تيليغرام المصغّرة في ميني بازار',
    paragraphs: [
      'في صفحة المقارنة في ميني بازار يمكنك وضع حتى ثلاثة تطبيقات مصغّرة أو بوتات تيليغرام جنبًا إلى جنب ومقارنة الفئة واللغات المدعومة وحالة الأمان وتاريخ آخر فحص وتقييم المستخدمين وعدد آرائهم والحاجة إلى ربط محفظة والمشتريات داخل التطبيق.',
      'يُحفظ اختيارك في عنوان الصفحة؛ شارك الرابط ليُفتح نفس جدول المقارنة. يمكنك أيضًا إضافة أي تطبيق إلى الجدول من صفحته بزر «قارن».',
      'المشاهدات ونقرات «فتح في تيليغرام» من قياسات ميني بازار نفسه ولا تظهر إلا عند تسجيل بيانات حقيقية. حالة الأمان من فحص ميني بازار وليست ضمانًا للسلامة؛ راجع نتيجة فحص كل تطبيق قبل الدفع أو ربط المحفظة.',
    ],
  },
  {
    path: '/ar/submit',
    title: 'إضافة تطبيق مصغّر وبوت تيليغرام مجانًا | ميني بازار',
    description: 'هل بنيت تطبيقًا مصغّرًا أو بوت تيليغرام بالفارسية؟ أضِفه مجانًا إلى ميني بازار ليجده المستخدمون الناطقون بالفارسية. دون الحاجة إلى مشاركة رمز البوت.',
    h1: 'إضافة تطبيق مصغّر وبوت تيليغرام مجانًا إلى ميني بازار',
    paragraphs: [
      'إن كنت قد بنيت تطبيقًا مصغّرًا أو بوت تيليغرام بالفارسية، فميني بازار مكان ظهوره. الإدراج في سوق تطبيقات تيليغرام المصغّرة بالفارسية مجاني ولا حاجة إلى مشاركة رمز البوت؛ تسجّل فقط رابط التطبيق العام والوصف بالفارسية والتصنيف.',
      'تجتاز جميع الإضافات مراجعة ميني بازار الأمنية قبل النشر: تُرفض أنماط الاحتيال وبرمجيات السرقة آليًا، ويحصل كل تطبيق على اعتماد يدوي قبل النشر. بعد الاعتماد يحصل تطبيقك على صفحة مخصّصة بالمزايا، وتُعرض لقطات الشاشة وآراء المستخدمين حيثما توفّرت ويظهر في تصنيفه.',
      'يمكن للمطوّرين لاحقًا إدارة تطبيقاتهم في قسم «تطبيقاتي»، وتحديث الوصف ولقطات الشاشة، والحصول على مواضع مميّزة بنجوم تيليغرام أو TON.',
    ],
  },
  {
    path: '/ar/promote',
    title: 'ترقية التطبيق المصغّر بالنجوم وTON | ميني بازار',
    description: 'رقِّ موضع تطبيقك المصغّر أو بوتك الفارسي في ميني بازار بنجوم تيليغرام أو TON: الواجهة الرئيسية والمميّز وأعلى التصنيف والمراجعة السريعة.',
    h1: 'ترقية التطبيق المصغّر في ميني بازار بالنجوم وTON',
    paragraphs: [
      'هل أُدرج تطبيقك في ميني بازار وتريد ظهورًا أكبر؟ تشمل مواضع الترقية الواجهة الرئيسية للصفحة الأولى وقسم المميّزة وأعلى التصنيف والمراجعة السريعة للإضافة. يتمّ الدفع بنجوم تيليغرام (Telegram Stars) أو TON، وكل شيء يحدث داخل تيليغرام.',
      'المراجعة السريعة تقدّم أولوية المراجعة فقط ولا تضمن الاعتماد؛ تُطبّق المراجعة الأمنية على جميع التطبيقات بالتساوي للحفاظ على ثقة مستخدمي السوق.',
    ],
  },
  {
    path: '/ar/scam-check',
    title: 'فحص احتيال بوتات تيليغرام وتطبيقاته المصغّرة | ميني بازار',
    description: 'قبل الدفع أو ربط محفظتك، افحص اسم مستخدم بوت تيليغرام أو تطبيقه المصغّر أو رابطه في ميني بازار وشاهد درجة خطره بالتفصيل؛ تعرّف على البوتات المزيّفة وانتحال الهوية.',
    h1: 'فحص احتيال بوتات تيليغرام وتطبيقاته المصغّرة',
    paragraphs: [
      'تزداد كل يوم البوتات المزيّفة بأسماء تشبه العلامات المعروفة والسحوبات الوهمية والتطبيقات المصغّرة التي تفرغ محفظتك. تقارن أداة فحص الاحتيال في ميني بازار اسم مستخدم البوت أو رابط التطبيق المصغّر بقائمة التطبيقات الموثّقة وتقارير المستخدمين.',
      'تعرّف على علامات الخطر: طلب عبارة الاسترداد أو المفتاح الخاص، ووعد الربح المضمون، والضغط للدفع بسرعة، واسم مستخدم يشبه الأسماء المعروفة مع حرف زائد. لا يطلب أي تطبيق مصغّر سليم عبارة استرداد محفظتك.',
      'إن كان للتطبيق شارة توثيق في ميني بازار فهذا يعني أنه اجتاز مراجعة السوق الأمنية؛ مع ذلك طابِق دائمًا اسم مستخدم البوت الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع.',
      'تُحسب درجة الخطر من ٠ إلى ١٠٠: يجعل تقرير الاحتيال المراجَع والمعتمد الدرجة ١٠٠؛ ويخفض سجلّ التطبيق في ميني بازار (شارة التوثيق وآراء المستخدمين وتقييمهم وقدم الإدراج) الدرجة؛ والتشابه القريب غير الدقيق مع أسماء تطبيقات ميني بازار أو العلامات المعروفة في تيليغرام علامة انتحال هوية ويرفع الدرجة بشدّة. يمكن للمستخدمين الإبلاغ عن الحسابات المحتالة؛ وتُنشر التقارير بعد مراجعة الإدارة في قائمة التحذيرات المؤكّدة.',
    ],
    bodyExtra: `
<h2>أسئلة شائعة</h2>
<h3>كيف يعمل فحص الاحتيال في ميني بازار؟</h3>
<p>تُدخل اسم مستخدم البوت أو رابط التطبيق المصغّر، وتقارنه الأداة بقائمة تطبيقات ميني بازار وتقارير الاحتيال المؤكّدة وأسماء العلامات المعروفة. النتيجة درجة خطر من ٠ إلى ١٠٠ مع عوامل مفسّرة: سجلّ التطبيق في ميني بازار والعلامة الخضراء الأمنية يخفضان الدرجة، والتشابه القريب مع اسم تطبيق أو علامة أخرى (انتحال الهوية) يرفعها. الفحص آلي وليس ضمانًا للأمان؛ طابِق دائمًا اسم المستخدم الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع أو ربط محفظتك.</p>
<h3>هل الدرجة المرتفعة تعني احتيالًا مؤكّدًا؟</h3>
<p>لا؛ تُحسب الدرجة من سجلّ ميني بازار والتقارير المؤكّدة وتشابه الاسم، وهي إرشادية لا حكم نهائي. مستوى «احتيال مؤكّد» وحده يعني وجود تقرير رُوجع واعتُمد.</p>
<h3>لماذا حصل تطبيق أعرفه على درجة متوسطة؟</h3>
<p>إن لم يكن التطبيق مدرجًا في ميني بازار تبدأ درجته من المستوى المتوسط. الإدراج المجاني في ميني بازار والحصول على شارة التوثيق يخفضان الدرجة.</p>
<h3>كيف يُنشر تقريري؟</h3>
<p>تُرسل التقارير بشكل خاص وتراجعها الإدارة. يُضاف التقرير المعتمد فقط إلى قائمة التحذيرات ويجعل درجة ذلك الاسم ١٠٠.</p>
<h3>ماذا أفعل إن خسرت مالي؟</h3>
<p>افصل محفظتك عن التطبيق فورًا، وانقل ما تبقّى من أصول إلى محفظة جديدة، وأبلغ عن الحساب في تيليغرام واحظره. معاملات الشبكة لا يمكن عكسها عادةً؛ تقريرك يساعد الآخرين.</p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'ar',
        mainEntity: [
          { '@type': 'Question', name: 'كيف يعمل فحص الاحتيال في ميني بازار؟', acceptedAnswer: { '@type': 'Answer', text: 'تُدخل اسم مستخدم البوت أو رابط التطبيق المصغّر، وتقارنه الأداة بقائمة تطبيقات ميني بازار وتقارير الاحتيال المؤكّدة وأسماء العلامات المعروفة. النتيجة درجة خطر من ٠ إلى ١٠٠ مع عوامل مفسّرة: سجلّ التطبيق في ميني بازار والعلامة الخضراء الأمنية يخفضان الدرجة، والتشابه القريب مع اسم تطبيق أو علامة أخرى (انتحال الهوية) يرفعها. الفحص آلي وليس ضمانًا للأمان؛ طابِق دائمًا اسم المستخدم الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع أو ربط محفظتك.' } },
          { '@type': 'Question', name: 'هل الدرجة المرتفعة تعني احتيالًا مؤكّدًا؟', acceptedAnswer: { '@type': 'Answer', text: 'لا؛ تُحسب الدرجة من سجلّ ميني بازار والتقارير المؤكّدة وتشابه الاسم، وهي إرشادية لا حكم نهائي. مستوى «احتيال مؤكّد» وحده يعني وجود تقرير رُوجع واعتُمد.' } },
          { '@type': 'Question', name: 'لماذا حصل تطبيق أعرفه على درجة متوسطة؟', acceptedAnswer: { '@type': 'Answer', text: 'إن لم يكن التطبيق مدرجًا في ميني بازار تبدأ درجته من المستوى المتوسط. الإدراج المجاني في ميني بازار والحصول على شارة التوثيق يخفضان الدرجة.' } },
          { '@type': 'Question', name: 'كيف يُنشر تقريري؟', acceptedAnswer: { '@type': 'Answer', text: 'تُرسل التقارير بشكل خاص وتراجعها الإدارة. يُضاف التقرير المعتمد فقط إلى قائمة التحذيرات ويجعل درجة ذلك الاسم ١٠٠.' } },
          { '@type': 'Question', name: 'ماذا أفعل إن خسرت مالي؟', acceptedAnswer: { '@type': 'Answer', text: 'افصل محفظتك عن التطبيق فورًا، وانقل ما تبقّى من أصول إلى محفظة جديدة، وأبلغ عن الحساب في تيليغرام واحظره. معاملات الشبكة لا يمكن عكسها عادةً؛ تقريرك يساعد الآخرين.' } },
        ],
      },
    ],
  },
  {
    path: '/ar/about',
    title: 'ما هو ميني بازار؟ سوق تطبيقات تيليغرام المصغّرة بالفارسية',
    description: 'ميني بازار سوق بالفارسية لتطبيقات تيليغرام المصغّرة والبوتات؛ اكتشاف سهل للتطبيقات الناطقة بالفارسية ومراجعة أمنية قبل النشر وآراء حقيقية من المستخدمين.',
    h1: 'ما هو ميني بازار؟',
    paragraphs: [
      'ميني بازار سوق بالفارسية لتطبيقات تيليغرام المصغّرة والبوتات. يجد فيه المستخدمون الناطقون بالفارسية التطبيقات العالمية الداعمة للفارسية حسب التصنيف، ويشاهدون نتائج الفحص الأمني، ويفتحونها في تيليغرام بنقرة واحدة.',
      'لماذا سوق بالفارسية؟ لأن البحث عن تطبيقات مصغّرة بالفارسية في القوائم العالمية صعب والبوتات المزيّفة كثيرة. يفحص ميني بازار كل إضافة من حيث أنماط الاحتيال قبل النشر، ويبني لكل تطبيق صفحة مخصّصة، ويعرض لقطات الشاشة المقدَّمة، وينشر آراء المستخدمين بإشراف.',
      'إضافة التطبيقات للمطوّرين مجانية؛ وتتمّ ترقية المواضع بنجوم تيليغرام أو TON. ميني بازار نفسه تطبيق تيليغرام مصغّر أيضًا، وكل شيء يحدث داخل تيليغرام.',
    ],
  },
  {
    path: '/ar/contact',
    title: 'تواصل مع ميني بازار — البريد وتيليغرام الرسمي',
    description: 'تواصل مباشر مع مشغّل ميني بازار: founder@minibazaar.app والبوت الرسمي @minibazaar_bot؛ الإبلاغ عن الاحتيال وزمن الرد.',
    h1: 'تواصل مع ميني بازار',
    paragraphs: [
      'يدير ميني بازار محمد مدرس (نيما)، مطوّر مستقل، وهذه الصفحة هي طريق التواصل المباشر والشفاف. للأسئلة العامة أو طلبات الاسترداد أو تصحيح بيانات تطبيق أو شؤون المطوّرين راسل founder@minibazaar.app.',
      'بوت ميني بازار الرسمي في تيليغرام هو @minibazaar_bot؛ افتح ميني بازار منه وحوّل الرسائل المشبوهة لفحص الاحتيال. أي بوت آخر يدّعي أنه ميني بازار مزيّف.',
      'إذا طلب بوت عبارة الاسترداد أو المفتاح الخاص أو دفعة مشبوهة، افحص اسم مستخدمه في أداة فحص الاحتيال وأبلغ عنه هناك؛ تُراجع التقارير سرًا ولا تُنشر إلا بعد التأكيد. نرد عادة خلال ٢ إلى ٣ أيام عمل، وتقارير الاحتيال والاسترداد لها الأولوية.',
    ],
  },
  {
    path: '/ar/privacy',
    title: 'خصوصية ميني بازار — البيانات والإحصاءات والدفع',
    description: 'خصوصية ميني بازار: الحد الأدنى من البيانات، إحصاءات داخلية دون تخزين IP أو متعقّب خارجي، بيانات الدفع وحق حذف البيانات.',
    h1: 'خصوصية ميني بازار',
    paragraphs: [
      'يحتفظ ميني بازار بالحد الأدنى من البيانات اللازمة لتشغيل السوق فقط، ولا يبيع بيانات المستخدمين ولا يشاركها مع أطراف ثالثة للإعلان. تسجيل الدخول بالبريد أو غوغل أو تيليغرام للتعرف عليك ومزامنة المفضلة وإدارة تطبيقاتك فقط، ولا تُخزَّن كلمة مرورك لدى ميني بازار.',
      'إحصاءات ميني بازار داخلية وتحترم الخصوصية: تُحسب فقط مشاهدات صفحات التطبيقات ونقرات الفتح في تيليغرام، ولا يُخزَّن عنوان IP، ولا يوجد متعقّب إعلاني خارجي على الموقع.',
      'لمدفوعات الترقية بالنجوم أو TON أو البطاقة تُخزَّن بيانات الدفع الوصفية فقط: المبلغ ومذكرة الدفع وفي TON تجزئة المعاملة. لا تُجمع بيانات بطاقة بنكية، ولا يطلب ميني بازار عبارة استرداد أو مفتاحًا خاصًا أو كلمة مرور أو رمز بوت. لعرض بياناتك أو تصحيحها أو حذفها راسل founder@minibazaar.app.',
    ],
  },
  {
    path: '/ar/rules',
    title: 'القواعد والخصوصية | ميني بازار',
    description: 'قواعد إضافة التطبيقات المصغّرة إلى ميني بازار وسياسة إزالة التطبيقات الضارّة وآراء المستخدمين والخصوصية وشروط الدفع بالنجوم وTON.',
    h1: 'قواعد ميني بازار وخصوصيته',
    paragraphs: [
      'يدير ميني بازار مطوّره المستقل. إضافة تطبيق مصغّر أو بوت مجانية، لكن النشر يتمّ بعد المراجعة الأمنية والاعتماد اليدوي فقط؛ تُرفض التطبيقات ذات أنماط الاحتيال أو برمجيات السرقة أو انتحال الهوية وتُزال.',
      'تُنشر آراء المستخدمين بعد المراجعة وتُحجز الآراء المشبوهة. تتمّ مدفوعات ترقية المواضع بنجوم تيليغرام أو TON، وتقتصر البيانات المحفوظة على الحدّ الأدنى اللازم لعمل السوق.',
      'المستخدم مسؤول عن فحص اسم مستخدم البوت قبل الدفع؛ صُنعت أداة فحص الاحتيال في ميني بازار لهذا الغرض. النصّ الكامل للقواعد متاح في هذه الصفحة في النسخة التفاعلية من الموقع.',
      'سياسة الاسترداد: المنتجات الرقمية القابلة للتنزيل تُسترد بالكامل خلال ١٤ يومًا من الشراء إن لم تعمل كما هو موصوف؛ وإن تعذّر تدقيق التطبيق المصغّر يُسترد المبلغ كاملًا؛ وترقية الموضع التي لم تبدأ أبدًا تُسترد بالكامل، أما التي بدأت فغير قابلة للاسترداد إلا حيث يفرض القانون. طلبات الاسترداد بالبريد إلى founder@minibazaar.app.',
    ],
  },
  {
    path: '/ar/audit',
    priority: '0.7',
    title: 'تدقيق التطبيقات المصغّرة في تيليغرام — الأمان والجودة | ميني بازار',
    description: 'تدقيق مستقل لأمان وجودة تطبيقك المصغّر على تيليغرام من فريق ميني بازار: التوكن والبوت وinitData ودفعات Stars وTON ومخاطر الاحتيال والخصوصية وإشارات الثقة. تقرير خلال ٣ أيام عمل، €49 أو 2,500 نجمة أو 15 TON.',
    h1: 'تدقيق التطبيقات المصغّرة في تيليغرام',
    paragraphs: [
      'تدقيق مستقل لأمان وجودة تطبيقك المصغّر على تيليغرام من فريق ميني بازار. تقرير مكتوب مصنّف حسب الخطورة مع إصلاحات عملية خلال ٣ أيام عمل؛ والتدقيق النظيف يمنح تطبيقك علامة «مدقّق» على صفحته في ميني بازار. سعر التدقيق €49 (أو 2,500 نجمة تيليغرام أو 15 TON) دفعة واحدة؛ ويُسلَّم التقرير بالعربية أو الفارسية أو الإنجليزية.',
      'يفحص التدقيق ستة مجالات: إدارة البوت والتوكن (حفظ التوكن والويب هوك أو الاستطلاع ونطاق صلاحيات المشرفين)، والتحقق من initData من جهة الخادم ومقاومة إعادة التشغيل، وتدفقات الدفع عبر Stars وTON (الفواتير وما قبل الدفع وتسجيل الدفع الناجح والتحقق على الشبكة)، ومخاطر أنماط الاحتيال (طلب عبارة الاسترداد والسرقة وانتحال الهوية)، والخصوصية والصلاحيات، وإشارات الثقة كالرابط الرسمي ووضوح الشروط.',
      'العملية بسيطة: تُدخل اسم مستخدم التطبيق أو رابطه ولغة التقرير في نموذج الطلب، وتدفع بنجوم تيليغرام أو TON أو البطاقة؛ يفحص فريق ميني بازار التطبيق؛ ويصل التقرير إلى بريدك خلال ٣ أيام عمل. إعادة فحص واحدة للإصلاحات خلال ٣٠ يومًا مجانية، وإن تعذّر التدقيق يُستردّ المبلغ كاملًا.',
    ],
    bodyExtra: `
<h2>الأسئلة الشائعة حول تدقيق التطبيق المصغّر</h2>
<h3>ماذا يحدث إن وُجدت مشكلات في التدقيق؟</h3>
<p>تأتي كل مشكلة في التقرير بدرجة خطورتها وأدلتها وإصلاح محدّد. وجود المشكلات بحدّ ذاته لا يزيل التطبيق من ميني بازار؛ تُعالج أنماط الاحتيال والسرقة فقط وفق قواعد السوق.</p>
<h3>هل يُعاد التدقيق بعد الإصلاحات؟</h3>
<p>نعم، إعادة فحص واحدة للإصلاحات خلال ٣٠ يومًا من تسليم التقرير مجانية لتصدر علامة «مدقّق» بناءً على الحالة المُصلحة.</p>
<h3>بأي لغات يُسلَّم التقرير؟</h3>
<p>بالعربية أو الفارسية أو الإنجليزية؛ تختار اللغة عند الدفع.</p>
<h3>إن تعذّر عليكم تدقيق تطبيقي، هل يعود مالي؟</h3>
<p>نعم، إن تعذّر التدقيق لأي سبب يُستردّ المبلغ كاملًا دون قيد أو شرط.</p>
<h3>كيف تصدر علامة «مدقّق»؟</h3>
<p>عندما لا يبقى أي اكتشاف حرج أو عالي الخطورة مفتوحًا. وإن تغيّر سلوك التطبيق لاحقًا أو سُجّل تقرير احتيال موثوق، تُزال العلامة.</p>
<p><a href="/ar/audit/">اطلب تدقيق التطبيق المصغّر — الدفع بالنجوم أو TON أو البطاقة</a> · <a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">ادفع €49 بالبطاقة</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'تدقيق التطبيقات المصغّرة في تيليغرام',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'ميني بازار', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['ar', 'fa', 'en'],
        offers: [
          {
            '@type': 'Offer',
            price: '49',
            priceCurrency: 'EUR',
            url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 2,500 Telegram Stars',
            url: canonUrl('/ar/audit'),
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 15 TON',
            url: canonUrl('/ar/audit'),
            availability: 'https://schema.org/InStock',
          },
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'ar',
        mainEntity: [
          { '@type': 'Question', name: 'ماذا يحدث إن وُجدت مشكلات في التدقيق؟', acceptedAnswer: { '@type': 'Answer', text: 'تأتي كل مشكلة في التقرير بدرجة خطورتها وأدلتها وإصلاح محدّد لتعرف ما الذي تصلحه أولًا. وجود المشكلات بحدّ ذاته لا يزيل التطبيق من ميني بازار؛ تُعالج أنماط الاحتيال والسرقة فقط وفق قواعد السوق.' } },
          { '@type': 'Question', name: 'هل يُعاد التدقيق بعد الإصلاحات؟', acceptedAnswer: { '@type': 'Answer', text: 'نعم. تُجرى إعادة فحص واحدة للإصلاحات المُبلّغ عنها مجانًا خلال ٣٠ يومًا من تسليم التقرير، لتصدر علامة «مدقّق» بناءً على الحالة المُصلحة. أما التدقيق الكامل الجديد بعد تغييرات جوهرية في التطبيق فيُعدّ طلبًا جديدًا.' } },
          { '@type': 'Question', name: 'بأي لغات يُسلَّم التقرير؟', acceptedAnswer: { '@type': 'Answer', text: 'يمكنك استلام التقرير بالعربية أو الفارسية أو الإنجليزية؛ تختار اللغة عند الدفع.' } },
          { '@type': 'Question', name: 'إن تعذّر عليكم تدقيق تطبيقي، هل يعود مالي؟', acceptedAnswer: { '@type': 'Answer', text: 'نعم. إن كان التطبيق غير متاح أو الرابط لا يعمل أو تعذّر التدقيق لأي سبب، يُستردّ المبلغ كاملًا دون قيد أو شرط.' } },
          { '@type': 'Question', name: 'كيف تصدر علامة «مدقّق» وكيف تُزال؟', acceptedAnswer: { '@type': 'Answer', text: 'تصدر العلامة عندما لا يبقى أي اكتشاف حرج أو عالي الخطورة مفتوحًا. وإن غيّر التطبيق سلوكه لاحقًا أو تلقّى تقرير احتيال موثوقًا أو ظهر اكتشاف حرج جديد، تُزال العلامة وتعود بعد إعادة الفحص إن أُصلح الأمر.' } },
        ],
      },
    ],
  },
  {
    path: '/ar/pricing',
    priority: '0.7',
    title: 'الأسعار | ميني بازار — حقيبة البدء والتدقيق وترقية المواضع',
    description: 'أسعار ميني بازار: حقيبة بدء تطبيقات تيليغرام المصغّرة Pro بسعر €12، تدقيق التطبيق المصغّر €49، وباقات ترقية المواضع من €2. إدراج التطبيق القياسي مجاني.',
    h1: 'أسعار ميني بازار',
    paragraphs: [
      'كل ما يبيعه ميني بازار بأسعار واضحة في هذه الصفحة: حقيبة بدء تطبيقات تيليغرام المصغّرة، التدقيق المستقل للتطبيق المصغّر، وباقات ترقية مواضع التطبيقات. إدراج التطبيق القياسي في ميني بازار مجاني دائمًا.',
      'حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro بسعر €12 دفعة واحدة، وقابلة للتنزيل كملف ZIP فور الدفع. هي الحقيبة نفسها التي بُنيت بها ثلاثة تطبيقات مصغّرة حقيقية منشورة: ميني بازار ولعبة «كلمة» وأدوات إدارة المجموعات. تشمل هيكل React وTypeScript وخادم Express جاهزًا للتشغيل، مصادقة initData الآمنة، مدفوعات Telegram Stars وTON، تعدد لغات RTL، ماسح ضد الاحتيال، اختبارات وحدات ودليل نشر.',
      'تدقيق التطبيق المصغّر على تيليغرام بسعر €49 (أو 2,500 نجمة أو 15 TON)، ويُسلَّم التقرير المكتوب المصنّف خلال ٣ أيام عمل بالعربية أو الفارسية أو الإنجليزية. باقات ترقية المواضع تُدفع بالبطاقة (يورو) أو نجوم تيليغرام أو TON: الاشتراك الشهري للمميّز €4، شارة التوثيق €7، موضع واجهة الصفحة الرئيسية €15، موضع أعلى الفئة €9؛ والشراء لمرة واحدة €5 و€9 و€19 و€11 على الترتيب؛ والمراجعة السريعة للإضافة €2.',
      'الأسعار باليورو، وقد يضيف مزوّد الدفع ضريبة القيمة المضافة حسب بلد المشتري. كل المنتجات رقمية. شروط الاسترداد موضحة في قسم «سياسة الاسترداد» في صفحة القواعد.',
    ],
    bodyExtra: `
<h2>الشراء</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro — الشراء بالبطاقة €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro — الشراء على Gumroad</a></li>
<li><a href="/ar/audit/">تدقيق التطبيق المصغّر على تيليغرام — الطلب بالنجوم أو TON أو البطاقة (€49)</a></li>
<li><a href="/ar/promote">ترقية موضع التطبيق — الباقات والدفع</a></li>
<li><a href="/ar/rules#refunds">سياسة الاسترداد في ميني بازار</a></li>
</ul>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'OfferCatalog',
        name: 'أسعار ميني بازار',
        inLanguage: 'ar',
        itemListElement: [
          { '@type': 'Offer', name: 'حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro', price: '12', priceCurrency: 'EUR', url: 'https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'تدقيق التطبيق المصغّر على تيليغرام', price: '49', priceCurrency: 'EUR', url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'تدقيق التطبيق المصغّر على تيليغرام', description: 'Pay with 2,500 Telegram Stars', url: canonUrl('/ar/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'تدقيق التطبيق المصغّر على تيليغرام', description: 'Pay with 15 TON', url: canonUrl('/ar/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'باقة ترقية موضع التطبيق', price: '2', priceCurrency: 'EUR', url: 'https://minibazaar.app/ar/promote', availability: 'https://schema.org/InStock' },
        ],
      },
    ],
  },
];

for (const page of STATIC_PAGES_AR) {
  const body = `
${breadcrumbNav([{ name: 'ميني بازار', path: '/ar/' }, { name: page.h1, path: page.path }], 'ar')}
<h1>${esc(page.h1)}</h1>
${page.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
${page.bodyExtra || ''}
<h2>تصنيفات التطبيقات المصغّرة بالفارسية</h2>
<ul>
${categories.map((cat) => `<li><a href="/ar/category/${cat.slug}">تطبيقات تيليغرام المصغّرة في ${esc(AR_CATEGORY[cat.slug]?.name || cat.name)}</a></li>`).join('\n')}
</ul>
<h2>دليل تطبيقات تيليغرام المصغّرة</h2>
<ul>
<li><a href="/ar/guides/what-is-telegram-mini-app">ما هي تطبيقات تيليغرام المصغّرة؟ دليل بسيط وآمن للبدء</a></li>
<li><a href="/ar/guides/build-mini-app">إنشاء تطبيق تيليغرام مصغّر؛ دليل خطوة بخطوة</a></li>
<li><a href="/ar/guides/stars-payments">الدفع بنجوم تيليغرام؛ الشراء الآمن والبيع</a></li>
<li><a href="/ar/guides/stay-safe">كشف تطبيقات تيليغرام الاحتيالية</a></li>
<li><a href="/ar/guides/best-mini-apps">أفضل تطبيقات تيليغرام المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-telegram-games">أفضل ألعاب تيليغرام المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-telegram-finance-apps">أفضل تطبيقات تيليغرام المالية المصغّرة 2026</a></li>
<li><a href="/ar/guides/best-ai-telegram-mini-apps">أفضل تطبيقات تيليغرام المصغّرة بالذكاء الاصطناعي 2026</a></li>
</ul>
<p><a href="/ar/browse">جميع تطبيقات تيليغرام المصغّرة بالفارسية</a> · <a href="/ar/">الصفحة الرئيسية لميني بازار</a></p>`;
  writeShell(
    page.path,
    buildShell({
      path: page.path,
      locale: 'ar',
      title: page.title,
      description: page.description,
      body,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.h1,
          url: canonUrl(page.path),
          inLanguage: 'ar',
          isPartOf: { '@type': 'WebSite', name: 'ميني بازار', url: `${SITE}/ar/` },
        },
        breadcrumbs([{ name: 'ميني بازار', path: '/ar/' }, { name: page.h1, path: page.path }]),
        ...(page.extraLd || []),
      ],
    }),
  );
}

writeGuideShells('ar');

writeShell(
  '/ar/my-apps',
  buildShell({
    path: '/ar/my-apps',
    locale: 'ar',
    title: 'تطبيقاتي | ميني بازار',
    description: 'إدارة تطبيقاتك المصغّرة المُضافة إلى ميني بازار.',
    body: `<h1>تطبيقاتي</h1>\n<p>هذا القسم لإدارة تطبيقاتك المُضافة ويتطلّب الدخول بتيليغرام.</p>`,
    robots: 'noindex,nofollow',
  }),
);


/* ---------------- English (/en) shells ----------------
 * Same routes under /en with English chrome/meta/JSON-LD for
 * developers and international discovery. Catalog content stays as
 * served (Persian names/descriptions, English name/description where
 * the catalog provides them). */

const websiteEn = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'MiniBazaar',
  alternateName: ['مینی‌بازار', 'ميني بازار', 'Telegram Mini App Marketplace', 'Telegram marketplace'],
  url: `${SITE}/en/`,
  inLanguage: 'en',
  publisher: { '@type': 'Organization', name: 'MiniBazaar', url: SITE },
};

const organizationEn = {
  ...organization,
  name: 'MiniBazaar',
  alternateName: ['مینی‌بازار', 'ميني بازار', 'Telegram Mini App Marketplace'],
  description: 'MiniBazaar is a Telegram mini app marketplace with security screening and a free scam check; discover, compare and open Telegram Mini Apps and bots safely, including Persian and Arabic apps.',
};

const faqPageEn = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  inLanguage: 'en',
  mainEntity: faqEn.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
};

const enTopApps = [...enApps].sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0) || a.slug.localeCompare(b.slug)).slice(0, 8);

const enHomeBody = `
<h1>MiniBazaar — the Telegram Mini App Marketplace</h1>
<p>MiniBazaar is a Telegram mini app marketplace where every Telegram Mini App and bot is security-screened before publication and gets its own page with a step-by-step safety result and green-check status. Unlike a plain Telegram marketplace listing, this telegram mini apps marketplace shows you the security green-check status before you open or pay. Start with <a href="/en/browse">all Telegram Mini Apps</a>, see what is <a href="/en/trending">trending now</a>, or list your own app free on the <a href="/en/developers">developers page</a>.</p>
<h2>Telegram bot &amp; Mini App scam check</h2>
<p>Enter any bot or Mini App username or t.me link in the <a href="/en/scam-check">MiniBazaar scam-check tool</a> to see its risk score, security green-check status and impersonation signals — check it before you pay or connect a wallet.</p>
<h2>Telegram Mini App categories</h2>
<ul>
${categoriesForLocale('en').map((cat) => `<li><a href="/en/category/${cat.slug}"><strong>${esc(gt('en', `cat.${cat.slug}.name`))} Mini Apps</strong></a> — ${esc(gt('en', `cat.${cat.slug}.desc`))} (${arNumber(appsInCategoryForLocale(cat.name, 'en').length)} apps)</li>`).join('\n')}
</ul>
<h2>Most popular Mini Apps</h2>
<ul>
${enTopApps.map((app) => appListItem(app, 'en')).join('\n')}
</ul>
<p><a href="/en/browse">See all Telegram Mini Apps</a></p>
<p>MiniBazaar is a Telegram mini app marketplace for Telegram Mini Apps and bots: popular global Mini Apps, Persian and Arabic Mini Apps, all in one multilingual catalog. Every Mini App has its own page with a description, features and a security green-check status, so you can choose with confidence before opening or paying.</p>
<p>There are currently ${arNumber(enApps.length)} English-supporting Mini Apps and bots in ${arNumber(categoriesForLocale('en').length)} categories on MiniBazaar. Every app passes a security review before publication, so scam bots and drainers never reach the marketplace. If you are looking for the best Telegram Mini Apps with English support, start with the categories or see the full list.</p>
<h2>Why MiniBazaar?</h2>
<p>Telegram is full of Mini Apps and bots, but finding the good ones among a sea of fake bots is not easy. MiniBazaar screens every app before publication, builds a page with a step-by-step safety result for each, and offers a free scam-check tool so you can verify a suspicious username before paying. Developers can list their Mini App or bot for free and promote its placement with Stars or TON.</p>
<p>${esc(gt('en', 'home.seoP4'))}</p>
<h2>Frequently asked questions about Telegram Mini Apps</h2>
${faqEn.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>Telegram Mini App guides</h2>
<ul>
<li><a href="/en/guides/what-is-telegram-mini-app">What is a Telegram Mini App? A simple, safe starter guide</a></li>
<li><a href="/en/persian-mini-apps">Persian Telegram Mini Apps — the complete screened list</a></li>
<li><a href="/en/guides/build-mini-app">Build a Telegram Mini App — step-by-step guide</a></li>
<li><a href="/en/guides/stars-payments">Paying with Telegram Stars — safe buying and selling</a></li>
<li><a href="/en/guides/stay-safe">Spotting Telegram Mini App scams</a></li>
<li><a href="/en/guides/best-mini-apps">Best Telegram Mini Apps in 2026</a></li>
<li><a href="/en/guides/best-telegram-games">Best Telegram Mini App Games in 2026</a></li>
<li><a href="/en/guides/best-telegram-finance-apps">Best Telegram Finance Mini Apps in 2026</a></li>
<li><a href="/en/guides/best-ai-telegram-mini-apps">Best AI Telegram Mini Apps in 2026</a></li>
<li><a href="/en/guides">All guides</a></li>
</ul>`;

writeShell(
  '/en',
  buildShell({
    path: '/en/',
    locale: 'en',
    title: 'Telegram Mini App Marketplace — Discover Mini Apps | MiniBazaar',
    description: `MiniBazaar is a Telegram mini app marketplace: ${arNumber(enApps.length)} security-screened Telegram Mini Apps and bots with a green-check status and a free scam check — including Persian and Arabic apps. Open any app in Telegram with one tap.`,
    body: enHomeBody,
    jsonLd: [websiteEn, organizationEn, faqPageEn, itemList('Most popular Telegram Mini Apps', enTopApps, '/en/', 'en')],
  }),
);

const enBrowseBody = `
${breadcrumbNav([{ name: 'MiniBazaar', path: '/en/' }, { name: 'All Mini Apps', path: '/en/browse' }], 'en')}
<h1>All Telegram Mini Apps</h1>
<p>The full list of English-supporting Telegram Mini Apps and bots on MiniBazaar, organized by category. Tap any app name to see its description, features and user reviews, and open it directly in Telegram.</p>
${categoriesForLocale('en')
  .map((cat) => {
    const list = appsInCategoryForLocale(cat.name, 'en');
    if (!list.length) return '';
    return `<h2><a href="/en/category/${cat.slug}">${esc(gt('en', `cat.${cat.slug}.name`))} Telegram Mini Apps</a></h2>\n<ul>\n${list.map((app) => appListItem(app, 'en')).join('\n')}\n</ul>`;
  })
  .join('\n')}
<p><a href="/en/">Back to the MiniBazaar home page</a></p>`;

writeShell(
  '/en/browse',
  buildShell({
    path: '/en/browse',
    locale: 'en',
    title: 'All Telegram Mini Apps | MiniBazaar',
    description: `The full list of ${arNumber(enApps.length)} English-supporting Telegram Mini Apps and bots on MiniBazaar — games, admin tools, education, finance and more, with descriptions and security screening.`,
    body: enBrowseBody,
    jsonLd: [
      itemList('All Telegram Mini Apps', enApps, '/en/browse', 'en'),
      breadcrumbs([{ name: 'MiniBazaar', path: '/en/' }, { name: 'All Mini Apps', path: '/en/browse' }]),
    ],
  }),
);

const EN_CATEGORY_INTRO = {
  games: 'Persian Telegram games, from daily word guessing to competitive group games, run with no installation, right inside Telegram. In this category you will find the best Persian Telegram Mini App games with descriptions and user reviews.',
  tools: 'Practical Telegram tools for everyday tasks: file conversion, reminders, link creation and fast Persian utilities available inside Telegram.',
  education: 'Persian Telegram education Mini Apps for language learning, study and study planning — light daily learning without leaving Telegram.',
  'admin-tools': 'Persian Telegram group-management Mini Apps: transparent giveaways, polls and quizzes, event registration, anti-spam and group statistics for Persian-speaking channel and group admins.',
  entertainment: 'Persian Telegram entertainment Mini Apps: fortunes, jokes, poetry and light content for downtime, all inside Telegram.',
  assistants: 'Persian Telegram assistants for weather, calendars, reminders and daily personal tasks — a small assistant inside your Telegram.',
  music: 'Persian Telegram music Mini Apps for finding and listening to music, with no separate app to install.',
  news: 'Persian Telegram news Mini Apps for following news and fast updates in Persian.',
  finance: 'Persian Telegram finance Mini Apps: live currency and gold prices, market data and Persian financial tools inside Telegram.',
  ai: 'AI Telegram Mini Apps: chatbots, AI quiz makers and generators inside Telegram.',
  'web3-defi': 'Web3 and DeFi Telegram Mini Apps: wallets, swaps and on-chain tools.',
};

// All categories get a shell in every locale (empty ones noindex,
// excluded from sitemap) so detail/guide category links never 404
// on direct load — e.g. /ar/category/entertainment had no shell.
for (const cat of categories) {
  const list = appsInCategoryForLocale(cat.name, 'en');
  const path = `/en/category/${cat.slug}`;
  const enName = gt('en', `cat.${cat.slug}.name`);
  const enDesc = gt('en', `cat.${cat.slug}.desc`);
  const body = `
${breadcrumbNav([{ name: 'MiniBazaar', path: '/en/' }, { name: `${enName} Mini Apps`, path }], 'en')}
<h1>${esc(enName)} Telegram Mini Apps</h1>
${categoryIntroParas('en', cat.slug, EN_CATEGORY_INTRO[cat.slug] || enDesc)}
<p>This category has ${arNumber(list.length)} English-supporting Mini Apps on MiniBazaar. Every app passed MiniBazaar’s security review before publication and has its own page.</p>
<ul>
${list.map((app) => appListItem(app, 'en')).join('\n')}
</ul>
<h2>Other Mini App categories</h2>
<ul>
${categoriesForLocale('en').filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/en/category/${c.slug}">${esc(gt('en', `cat.${c.slug}.name`))} Telegram Mini Apps</a></li>`).join('\n')}
</ul>
<p>For a safer choice, read the <a href="/en/guides/best-mini-apps">best Telegram Mini Apps guide</a>${categoryGuideLink('en', cat.slug)} and the <a href="/en/guides/stay-safe">Mini App scam-spotting guide</a>, and check the bot’s username with the <a href="/en/scam-check">scam-check tool</a> before connecting a wallet; if you are a developer, the <a href="/en/guides/build-mini-app">Telegram Mini App building guide</a> shows the path to a free listing.</p>
${categoryFaqBody('en', cat.slug, `Frequently asked questions about ${enName} Mini Apps`)}
<p><a href="/en/browse">All Telegram Mini Apps</a> · <a href="/en/charts">Top Telegram Mini Apps charts</a> · <a href="/en/trending">${esc(gt('en', 'nav.trending'))}</a> · <a href="/en/rankings">${esc(gt('en', 'nav.rankings'))}</a> · <a href="/en/trust">How MiniBazaar screens apps</a> · <a href="/en/">MiniBazaar home page</a></p>`;
  const catFaqLdEn = categoryFaqLd('en', cat.slug);
  writeShell(
    path,
    buildShell({
      path,
      locale: 'en',
      robots: list.length ? undefined : 'noindex,follow',
      title: `${enName} Telegram Mini Apps | MiniBazaar`,
      description: truncate(`${enDesc} — the best ${enName} Telegram Mini Apps on MiniBazaar, with descriptions, features and security screening.`, 160),
      body,
      jsonLd: [
        itemList(`${enName} Telegram Mini Apps`, list, path, 'en'),
        ...(catFaqLdEn ? [catFaqLdEn] : []),
        breadcrumbs([
          { name: 'MiniBazaar', path: '/en/' },
          { name: `${enName} Mini Apps`, path },
        ]),
      ],
    }),
  );
}

for (const app of apps) {
  const path = `/en/app/${app.slug}`;
  const cat = categoryByName.get(app.category);
  const catPath = cat ? `/en/category/${cat.slug}` : '/en/browse';
  const enCatName = cat ? gt('en', `cat.${cat.slug}.name`) : app.category;
  const enName = app.nameEn || app.nameFa;
  const related = relatedApps(app, 'en');
  const screenshots = (app.screenshots || [])
    .map((src, i) => `<img src="${esc(src)}" alt="${esc(enName)} screenshot — Telegram Mini App ${i + 1}" loading="lazy" decoding="async" />`)
    .join('\n');
  // featuresEn is empty catalog-wide today; never render the Persian
  // list under an English heading — say so honestly instead.
  const features = app.featuresEn?.length
    ? `<h2>${esc(enName)} features</h2>\n<ul>\n${app.featuresEn.map((f) => `<li>${esc(f)}</li>`).join('\n')}\n</ul>`
    : app.featuresFa?.length
      ? `<h2>${esc(enName)} features</h2>\n<p>The feature list is not available in English yet; see the description above.</p>`
      : '';
  const ratingLine =
    app.reviewCount > 0 && app.reviewAverage
      ? `<dt>User rating</dt><dd>${arNumber(app.reviewAverage)} out of 5 (${arNumber(app.reviewCount)} reviews)</dd>`
      : '';
  const sec = securityOf(app);
  const greenLine = sec
    ? `<dt>Security green check</dt><dd>${sec.greenCheck ? 'Earned — passed every security step' : 'Not earned — has not passed every security step yet'} (<a href="/en/check/${app.slug}">${esc(enName)} safety-check result</a>)</dd>`
    : `<dt>Safety check</dt><dd><a href="/en/check/${app.slug}">Is ${esc(enName)} safe? Scam-check result</a></dd>`;
  const body = `
${breadcrumbNav([
  { name: 'MiniBazaar', path: '/en/' },
  { name: `${enCatName} Mini Apps`, path: catPath },
  { name: enName, path },
], 'en')}
<h1>${esc(enName)} (${esc(app.nameFa)}) — Telegram Mini App</h1>
<p>${esc(app.descriptionEn ? app.descriptionEn.split(/(?<=[.!?])\s/)[0] : app.shortFa)}</p>
<h2>About this app</h2>
<p>${esc(app.descriptionEn || app.descriptionFa)}</p>
${app.editorNoteEn ? `<h2>MiniBazaar editor's note</h2>\n<p>${esc(app.editorNoteEn)}</p>` : ''}
${features}
${ratingsSummaryBody('en', app)}
<h2>${esc(enName)} details</h2>
<dl>
<dt>Category</dt><dd><a href="${catPath}">${esc(enCatName)} Telegram Mini Apps</a></dd>
<dt>Persian support</dt><dd>${app.supportsPersian ? 'Yes' : 'No'}</dd>
<dt>MiniBazaar verification</dt><dd>${app.verified ? 'Verified' : 'Pending verification'}</dd>
${greenLine}
${app.monthlyUsers ? `<dt>Monthly users</dt><dd>${arNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>MiniBazaar user votes</dt><dd>${arNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>Developer</dt><dd><a href="/en/developer/${developerSlugOf(app)}">${esc(app.developer)}</a></dd>` : ''}
${appSpecRows('en', app)}
</dl>
${screenshots}
${safeTelegramLink(app.link) ? `<p><a href="${esc(safeTelegramLink(app.link))}" rel="noopener">Open ${esc(enName)} in Telegram</a></p>` : ''}
${dataSafetyBody('en', app)}
<h2>Is ${esc(enName)} legit? Safety check</h2>
<p>${sec ? (sec.greenCheck ? `${esc(enName)} earned MiniBazaar’s security green check — it passed every security step.` : `${esc(enName)} has not earned MiniBazaar’s security green check yet — it has not passed every security step.`) : `The security-step status of ${esc(enName)} is not recorded in the current catalog data.`} See the full step-by-step result, risk score and pre-payment notes in the <a href="/en/check/${app.slug}">${esc(enName)} safety-check result</a>. A passed check lowers risk but is not a guarantee: never enter a seed phrase or login code in any app.</p>
<h2>Similar Telegram Mini Apps</h2>
<ul>
${related.map((rel) => appListItem(rel, 'en')).join('\n')}
</ul>
${moreByDeveloperBody('en', app)}
${faqBody('en', appFaqs('en', app), 'Frequently asked questions')}
<p><a href="${catPath}">All ${esc(enCatName)} Telegram Mini Apps</a> · <a href="/en/browse">All Telegram Mini Apps</a> · <a href="/en/charts">Top Telegram Mini Apps charts</a> · <a href="/en/guides/best-mini-apps">Best Telegram Mini Apps</a>${cat?.slug === 'games' ? ' · <a href="/en/guides/best-telegram-games">Best Telegram Mini App Games</a>' : ''} · <a href="/en/">MiniBazaar home page</a></p>
<p>Before paying or connecting a wallet in ${esc(enName)} or any other Mini App, see the <a href="/en/check/${app.slug}">${esc(enName)} safety-check result</a>, check the bot’s username in the <a href="/en/scam-check">MiniBazaar scam check</a> and read the <a href="/en/guides/stay-safe">Mini App scam-spotting guide</a>.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'en',
      hreflangLocales: appHreflang(app),
      robots: appRobots(app, 'en'),
      title: enCatName.trim().toLowerCase() === enName.trim().toLowerCase() ? `${enName} — Telegram Mini App | MiniBazaar` : `${enName} — ${enCatName} Telegram Mini App | MiniBazaar`,
      description: truncate(app.descriptionEn || app.shortFa || app.descriptionFa, 160),
      body,
      ogType: 'article',
      ogImage: appOgImage(app),
      jsonLd: [
        appSchema(app, 'en'),
        faqPageLd('en', appFaqs('en', app)),
        breadcrumbs([
          { name: 'MiniBazaar', path: '/en/' },
          { name: `${enCatName} Mini Apps`, path: catPath },
          { name: enName, path },
        ]),
      ],
    }),
  );
}

const STATIC_PAGES_EN = [
  {
    path: '/en/compare',
    title: 'Compare Telegram Mini Apps | MiniBazaar',
    description: 'Compare up to three Telegram Mini Apps or bots side by side on MiniBazaar: category, languages, security green check and last-checked date, user ratings, wallet connection and in-app purchases.',
    h1: 'Compare Telegram Mini Apps on MiniBazaar',
    paragraphs: [
      'On the MiniBazaar compare page you can put up to three Telegram Mini Apps or bots side by side and compare their category, supported languages, security status and last-checked date, user rating and review count, wallet-connection needs, and in-app purchases.',
      'Your selection is stored in the page URL; share the link and the same comparison opens. You can also add any app to the table from its own page with the Compare button.',
      'Views and “Open in Telegram” clicks are measured by MiniBazaar itself and appear only once real data exists. Security status comes from MiniBazaar screening and is not a guarantee of safety; check each app’s screening result before paying or connecting a wallet.',
    ],
  },
  {
    path: '/en/submit',
    title: 'List Your Telegram Mini App & Bot for Free | MiniBazaar',
    description: 'Built a Persian Telegram Mini App or bot? List it free on MiniBazaar so Persian-speaking users can find it. No bot-token sharing required.',
    h1: 'List your Telegram Mini App & bot for free on MiniBazaar',
    paragraphs: [
      'If you have built a Persian Telegram Mini App or bot, MiniBazaar is where it gets seen. Listing in the Persian Telegram Mini App marketplace is free and you never share your bot token; you only submit the app’s public link, a Persian description and its category.',
      'Every submission passes MiniBazaar’s security review before publication: scam and drainer patterns are rejected automatically, and every app gets manual approval before it goes live. Once approved, your app receives a dedicated page with its features, and screenshots and user reviews are shown where the developer and users have provided them, and appears in its category.',
      'Developers can later manage their app under “My apps”, update its description and screenshots, and buy featured placement with Telegram Stars or TON.',
    ],
  },
  {
    path: '/en/promote',
    title: 'Promote Your Mini App with Stars & TON | MiniBazaar',
    description: 'Promote your Persian Mini App or bot on MiniBazaar with Telegram Stars or TON: homepage showcase, featured, category-top and fast-track review.',
    h1: 'Promote your Mini App on MiniBazaar with Stars & TON',
    paragraphs: [
      'Your app is listed on MiniBazaar and you want more visibility? Promotion slots include the main homepage showcase, the Featured section, the top of its category, and fast-track submission review. Payment is made with Telegram Stars or TON, and everything happens inside Telegram.',
      'Fast-track review only moves review priority forward and never guarantees approval; the security review applies equally to every app so marketplace trust is preserved.',
    ],
  },
  {
    path: '/en/scam-check',
    title: 'Telegram Bot & Mini App Scam Check | MiniBazaar',
    description: 'Before paying or connecting a wallet, check a Telegram bot or Mini App username or link on MiniBazaar and see its detailed risk score; spot fake bots and impersonation.',
    h1: 'Telegram bot & Mini App scam check',
    paragraphs: [
      'Fake bots with names mimicking famous brands, rigged giveaways, and Mini Apps that drain your wallet grow more common every day. The MiniBazaar scam-check tool compares a bot username or Mini App link against the verified-apps list and user reports.',
      'Know the danger signs: requests for a recovery phrase or private key, guaranteed-profit promises, pressure to pay quickly, and usernames that mimic famous names with one extra letter. No legitimate Mini App ever asks for your wallet recovery phrase.',
      'If an app carries the verified badge on MiniBazaar, it has passed the marketplace security review; even so, always match the bot’s exact username against its MiniBazaar app page before paying.',
      'The risk score runs from 0 to 100: an admin-reviewed, approved scam report sets it to 100; the app’s MiniBazaar record (verified badge, user reviews and rating, listing age) lowers it; a close-but-not-exact match with MiniBazaar app usernames or well-known Telegram brands signals impersonation and raises it sharply. Users can report scam accounts; reports are published on the confirmed-warnings list only after admin review.',
    ],
    bodyExtra: `
<h2>Frequently asked questions</h2>
<h3>How does the MiniBazaar scam check work?</h3>
<p>You enter a bot username or Mini App link, and the tool compares it against the MiniBazaar catalog, confirmed scam reports, and well-known brand usernames. The result is a risk score from 0 to 100 with explainable factors: the app’s MiniBazaar record and security green check lower the score, while a close-but-not-exact match with another app or brand (impersonation) raises it. The check is automated and is not a safety guarantee; always match the exact username against the app’s MiniBazaar page before paying or connecting a wallet.</p>
<h3>Does a high risk score mean it is definitely a scam?</h3>
<p>No; the score is calculated from the MiniBazaar record, confirmed reports and name similarity, and it is guidance, not a verdict. Only the “Confirmed scam” level means a reviewed and approved report exists.</p>
<h3>Why did an app I know get a medium score?</h3>
<p>If the app is not listed on MiniBazaar, its score starts at medium. Listing the app for free on MiniBazaar and earning the verified badge lowers the score.</p>
<h3>How does my report get published?</h3>
<p>Reports are submitted privately and reviewed by the admin. Only an approved report is added to the warnings list, and it sets that username’s score to 100.</p>
<h3>What if I already lost money?</h3>
<p>Disconnect your wallet from the app immediately, move remaining assets to a fresh wallet, and report and block the account in Telegram. On-chain transactions usually cannot be reversed; your report helps protect others.</p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'en',
        mainEntity: [
          { '@type': 'Question', name: 'How does the MiniBazaar scam check work?', acceptedAnswer: { '@type': 'Answer', text: 'You enter a bot username or Mini App link, and the tool compares it against the MiniBazaar catalog, confirmed scam reports, and well-known brand usernames. The result is a risk score from 0 to 100 with explainable factors: the app’s MiniBazaar record and security green check lower the score, while a close-but-not-exact match with another app or brand (impersonation) raises it. The check is automated and is not a safety guarantee; always match the exact username against the app’s MiniBazaar page before paying or connecting a wallet.' } },
          { '@type': 'Question', name: 'Does a high risk score mean it is definitely a scam?', acceptedAnswer: { '@type': 'Answer', text: 'No; the score is calculated from the MiniBazaar record, confirmed reports and name similarity, and it is guidance, not a verdict. Only the “Confirmed scam” level means a reviewed and approved report exists.' } },
          { '@type': 'Question', name: 'Why did an app I know get a medium score?', acceptedAnswer: { '@type': 'Answer', text: 'If the app is not listed on MiniBazaar, its score starts at medium. Listing the app for free on MiniBazaar and earning the verified badge lowers the score.' } },
          { '@type': 'Question', name: 'How does my report get published?', acceptedAnswer: { '@type': 'Answer', text: 'Reports are submitted privately and reviewed by the admin. Only an approved report is added to the warnings list, and it sets that username’s score to 100.' } },
          { '@type': 'Question', name: 'What if I already lost money?', acceptedAnswer: { '@type': 'Answer', text: 'Disconnect your wallet from the app immediately, move remaining assets to a fresh wallet, and report and block the account in Telegram. On-chain transactions usually cannot be reversed; your report helps protect others.' } },
        ],
      },
    ],
  },
  {
    path: '/en/about',
    title: 'What is MiniBazaar? The Persian Telegram Mini App Marketplace',
    description: 'MiniBazaar is a Persian marketplace for Telegram Mini Apps and bots; easy discovery of Persian-speaking apps and security review before publication.',
    h1: 'What is MiniBazaar?',
    paragraphs: [
      'MiniBazaar is a Persian marketplace for Telegram Mini Apps and bots. Persian-speaking users find global apps with Persian support by category, see user ratings and reviews, and open them in Telegram with one tap.',
      'Why a Persian marketplace? Because searching for Persian Mini Apps in global directories is hard and fake bots are everywhere. MiniBazaar screens every submission for scam patterns before publication, builds a dedicated page for each app, shows screenshots where provided, and publishes user reviews with moderation.',
      'Listing is free for developers; placement promotion is paid with Telegram Stars or TON. MiniBazaar itself is also a Telegram Mini App, and everything happens inside Telegram.',
    ],
  },
  {
    path: '/en/contact',
    title: 'Contact MiniBazaar — official email and Telegram',
    description: 'Direct contact with the MiniBazaar operator: founder@minibazaar.app and the official @minibazaar_bot; scam reports and response time.',
    h1: 'Contact MiniBazaar',
    paragraphs: [
      'MiniBazaar is operated by Mohammad Modares (nima), an independent developer, and this page is the direct, transparent contact route. For general questions, refund requests, listing corrections or developer matters, email founder@minibazaar.app.',
      'The official MiniBazaar bot on Telegram is @minibazaar_bot; open MiniBazaar from there and forward suspicious messages for a scam check. Any other bot claiming to be MiniBazaar is fake.',
      'If a bot asks for your recovery phrase, private key or a suspicious payment, check its username in the MiniBazaar scam-check tool and report it there; reports are reviewed privately and published only after confirmation. Replies usually arrive within 2–3 business days, with scam reports and refunds first.',
    ],
  },
  {
    path: '/en/privacy',
    title: 'MiniBazaar privacy — data, analytics and payments',
    description: 'MiniBazaar privacy: minimum data only, first-party analytics with no stored IP or external tracker, payment metadata and data deletion rights.',
    h1: 'MiniBazaar privacy',
    paragraphs: [
      'MiniBazaar keeps only the minimum data needed to run the marketplace, never sells user data and never shares it with third parties for advertising. Sign-in with email, Google or Telegram is used only to identify you, sync favorites and manage your own apps; your password is never stored by MiniBazaar.',
      'MiniBazaar analytics are first-party and privacy-respecting: only app-page views and Open in Telegram clicks are counted, no IP address is stored, and there is no external advertising tracker on the site.',
      'For promotion payments with Stars, TON or card, only payment metadata is stored: amount, payment memo and, for TON, the transaction hash. No bank card details are collected, and MiniBazaar never asks for a recovery phrase, private key, password or bot token. To view, correct or delete your data, email founder@minibazaar.app.',
    ],
  },
  {
    path: '/en/rules',
    title: 'Rules & Privacy | MiniBazaar',
    description: 'MiniBazaar Mini App listing rules, malicious-app removal policy, user reviews, privacy, and Stars & TON payment terms.',
    h1: 'MiniBazaar rules & privacy',
    paragraphs: [
      'MiniBazaar is run by its independent developer. Listing a Mini App or bot is free, but publication happens only after security review and manual approval; apps with scam, drainer or impersonation patterns are rejected and removed.',
      'User reviews are published after moderation and suspicious reviews are held back. Placement-promotion payments are made with Telegram Stars or TON, and stored data is limited to the minimum the marketplace needs to operate.',
      'Users are responsible for checking a bot’s username before paying; the MiniBazaar scam-check tool was built for exactly that. The full rules text is available on this page in the interactive version of the site.',
      'Refund policy: downloadable digital products are refunded in full within 14 days of purchase if the files do not work as described; if a Mini App audit proves impossible, the full amount is refunded; a promotion that never started is refunded in full, while a started promotion is not refundable except where required by law. Refund requests go to founder@minibazaar.app.',
    ],
  },
  {
    path: '/en/audit',
    priority: '0.7',
    title: 'Telegram Mini App Audit — Security & Quality | MiniBazaar',
    description: 'An independent security and quality audit of your Telegram Mini App by the MiniBazaar team: token & bot, initData, Stars & TON payments, scam risks, privacy and trust signals. Report within 3 business days, €49 or 2,500 Stars or 15 TON.',
    h1: 'Telegram Mini App Audit',
    paragraphs: [
      'An independent security and quality audit of your Telegram Mini App by the MiniBazaar team. A written report with severity ratings and concrete fixes is delivered within 3 business days; a clean audit earns the “Audited” badge on your MiniBazaar app page. The audit costs €49 (or 2,500 Telegram Stars or 15 TON) as a one-off payment; the report is delivered in Persian, Arabic or English.',
      'The audit covers six areas: bot and token management (token storage, webhook or polling, admin-access scope), server-side initData validation and replay resistance, Stars and TON payment flows (invoices, pre-checkout, successful-payment handling and on-chain verification), scam-pattern risks (recovery-phrase requests, drainers and impersonation), privacy and permissions, and trust signals such as the official link and transparent terms.',
      'The process is simple: enter your app username or link and report language in the order form, then pay with Telegram Stars, TON, or card; the MiniBazaar team reviews the app; the report reaches your email within 3 business days. One re-check of fixes within 30 days is free, and if the audit is impossible, you receive a full refund.',
    ],
    bodyExtra: `
<h2>Mini App audit FAQ</h2>
<h3>What happens if the audit finds problems?</h3>
<p>Every problem comes with a severity rating, evidence and a concrete fix. Finding problems does not by itself remove the app from MiniBazaar; only scam and drainer patterns are acted on under marketplace rules.</p>
<h3>Is there a re-audit after fixes?</h3>
<p>Yes, one re-check of the reported fixes within 30 days of report delivery is free, so the “Audited” badge can be issued based on the fixed state.</p>
<h3>In which languages is the report delivered?</h3>
<p>Persian, Arabic or English; you choose the language at checkout.</p>
<h3>If you cannot audit my app, do I get a refund?</h3>
<p>Yes, if the audit is impossible for any reason, the full amount is refunded unconditionally.</p>
<h3>How is the “Audited” badge issued?</h3>
<p>When no critical or high-severity findings remain open. If the app’s behavior changes later or a credible scam report is filed, the badge is removed.</p>
<p><a href="/en/audit/">Order your Mini App audit — pay with Stars, TON or card</a> · <a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">Pay €49 by card</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'Telegram Mini App Audit',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'MiniBazaar', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['en', 'fa', 'ar'],
        offers: [
          {
            '@type': 'Offer',
            price: '49',
            priceCurrency: 'EUR',
            url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 2,500 Telegram Stars',
            url: canonUrl('/en/audit'),
            availability: 'https://schema.org/InStock',
          },
          {
            '@type': 'Offer',
            description: 'Pay with 15 TON',
            url: canonUrl('/en/audit'),
            availability: 'https://schema.org/InStock',
          },
        ],
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        inLanguage: 'en',
        mainEntity: [
          { '@type': 'Question', name: 'What happens if the audit finds problems?', acceptedAnswer: { '@type': 'Answer', text: 'Every problem comes with a severity rating, evidence and a concrete fix, so you know what to address first. Finding problems does not by itself remove your app from MiniBazaar; only scam and drainer patterns are acted on under marketplace rules.' } },
          { '@type': 'Question', name: 'Is there a re-audit after I fix the issues?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. One re-check of the reported fixes is free within 30 days of report delivery, so the “Audited” badge can be issued based on the fixed state. A full new audit after major app changes counts as a new order.' } },
          { '@type': 'Question', name: 'In which languages is the report delivered?', acceptedAnswer: { '@type': 'Answer', text: 'You can receive the report in Persian, Arabic or English; you choose the language at checkout.' } },
          { '@type': 'Question', name: 'If you cannot audit my app, do I get a refund?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. If the app is unavailable, the link does not work, or the audit is impossible for any reason, the full amount is refunded unconditionally.' } },
          { '@type': 'Question', name: 'How is the “Audited” badge issued and removed?', acceptedAnswer: { '@type': 'Answer', text: 'The badge is issued when no critical or high-severity findings remain open. If the app later changes its behavior, receives a credible scam report, or a new critical finding appears, the badge is removed — and it returns after a re-check once fixed.' } },
        ],
      },
    ],
  },
  {
    path: '/en/pricing',
    priority: '0.7',
    title: 'Pricing | MiniBazaar — Mini App Starter Kit, Audit & Promotion',
    description: 'MiniBazaar pricing: Telegram Mini App Starter Kit — Pro €12, Mini App Audit €49, and app promotion packages from €2. Standard app listing is free.',
    h1: 'MiniBazaar pricing',
    paragraphs: [
      'Everything MiniBazaar sells, with transparent prices on one page: the Telegram Mini App Starter Kit, the independent Mini App audit, and app promotion packages. Standard app listing on MiniBazaar is always free.',
      'The Telegram Mini App Starter Kit — Pro costs €12 as a one-time payment and downloads immediately after payment as a ZIP file. It is the kit behind three shipped Mini Apps with real Stars & TON payments: MiniBazaar, the Kalameh word game, and Admin Tools. It includes a runnable React + TypeScript client and Express server, secure initData HMAC auth, Telegram Stars and TON payments, RTL i18n, an anti-scam scanner, unit tests and a deployment playbook.',
      'The Telegram Mini App Audit costs €49 (or 2,500 Telegram Stars or 15 TON), with a severity-rated written report delivered within 3 business days in Persian, Arabic or English. Promotion packages are paid by card (EUR), Telegram Stars or TON: monthly Featured €4, Verified badge €7, Homepage hero slot €15 and Category-top slot €9; one-off €5, €9, €19 and €11 respectively; and fast-track listing review €2.',
      'Prices are in euros (EUR); VAT may be added by the payment provider depending on the buyer’s country. All products are digital. Refund terms are in the Refund policy section of the Rules page.',
    ],
    bodyExtra: `
<h2>Buy</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">Telegram Mini App Starter Kit — Pro — buy by card €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">Telegram Mini App Starter Kit — Pro — buy on Gumroad</a></li>
<li><a href="/en/audit/">Telegram Mini App Audit — order with Stars, TON or card (€49)</a></li>
<li><a href="/en/promote">Promote your app — packages and payment</a></li>
<li><a href="/en/rules#refunds">MiniBazaar refund policy</a></li>
</ul>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'OfferCatalog',
        name: 'MiniBazaar pricing',
        inLanguage: 'en',
        itemListElement: [
          { '@type': 'Offer', name: 'Telegram Mini App Starter Kit — Pro', price: '12', priceCurrency: 'EUR', url: 'https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'Telegram Mini App Audit', price: '49', priceCurrency: 'EUR', url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01', availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'Telegram Mini App Audit', description: 'Pay with 2,500 Telegram Stars', url: canonUrl('/en/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'Telegram Mini App Audit', description: 'Pay with 15 TON', url: canonUrl('/en/audit'), availability: 'https://schema.org/InStock' },
          { '@type': 'Offer', name: 'App promotion package', price: '2', priceCurrency: 'EUR', url: 'https://minibazaar.app/en/promote', availability: 'https://schema.org/InStock' },
        ],
      },
    ],
  },
];

for (const page of STATIC_PAGES_EN) {
  const body = `
${breadcrumbNav([{ name: 'MiniBazaar', path: '/en/' }, { name: page.h1, path: page.path }], 'en')}
<h1>${esc(page.h1)}</h1>
${page.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
${page.bodyExtra || ''}
<h2>Telegram Mini App categories</h2>
<ul>
${categories.map((cat) => `<li><a href="/en/category/${cat.slug}">${esc(gt('en', `cat.${cat.slug}.name`))} Telegram Mini Apps</a></li>`).join('\n')}
</ul>
<h2>Telegram Mini App guides</h2>
<ul>
<li><a href="/en/guides/what-is-telegram-mini-app">What is a Telegram Mini App? A simple, safe starter guide</a></li>
<li><a href="/en/persian-mini-apps">Persian Telegram Mini Apps — the complete screened list</a></li>
<li><a href="/en/guides/build-mini-app">Build a Telegram Mini App — step-by-step guide</a></li>
<li><a href="/en/guides/stars-payments">Paying with Telegram Stars — safe buying and selling</a></li>
<li><a href="/en/guides/stay-safe">Spotting Telegram Mini App scams</a></li>
<li><a href="/en/guides/best-mini-apps">Best Telegram Mini Apps in 2026</a></li>
<li><a href="/en/guides/best-telegram-games">Best Telegram Mini App Games in 2026</a></li>
<li><a href="/en/guides/best-telegram-finance-apps">Best Telegram Finance Mini Apps in 2026</a></li>
<li><a href="/en/guides/best-ai-telegram-mini-apps">Best AI Telegram Mini Apps in 2026</a></li>
</ul>
<p><a href="/en/browse">All Telegram Mini Apps</a> · <a href="/en/">MiniBazaar home page</a></p>`;
  writeShell(
    page.path,
    buildShell({
      path: page.path,
      locale: 'en',
      title: page.title,
      description: page.description,
      body,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.h1,
          url: canonUrl(page.path),
          inLanguage: 'en',
          isPartOf: { '@type': 'WebSite', name: 'MiniBazaar', url: `${SITE}/en/` },
        },
        breadcrumbs([{ name: 'MiniBazaar', path: '/en/' }, { name: page.h1, path: page.path }]),
        ...(page.extraLd || []),
      ],
    }),
  );
}

writeGuideShells('en');

/* ---------------- language hubs ----------------
 * /persian-mini-apps (indexed fa + en) and /arabic-mini-apps
 * (indexed ar + en, built 13 Dec 2026): every catalog app with
 * that language support, grouped by category. The non-indexed
 * locale shell exists for direct links but is noindex. */
function writeLanguageHubShell(locale, hub) {
  const hk = (suffix) => `hub.${hub}.${suffix}`;
  const hubLang = hub === 'arabic' ? 'ar' : 'fa';
  const indexedLocales = hub === 'arabic' ? ['ar', 'en'] : ['fa', 'en'];
  const prefix = localePrefix(locale);
  const brand = locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار';
  const homePath = locale === 'fa' ? '/' : `/${locale}/`;
  const path = `${prefix}/${hub}-mini-apps`;
  const persianApps = rankedApps(hubLang);
  const top = persianApps.slice(0, 10);
  const countLabel = locale === 'fa' ? faNumber(persianApps.length) : String(persianApps.length);
  const countLine = gt(locale, hk('countLine')).replace('{count}', countLabel);
  const byCategory = categories
    .map((cat) => {
      const list = persianApps.filter((app) => app.category === cat.name);
      if (!list.length) return '';
      const catName = locale === 'ar' ? AR_CATEGORY[cat.slug]?.name || cat.name : locale === 'en' ? gt('en', `cat.${cat.slug}.name`) : cat.name;
      return `<h3><a href="${prefix}/category/${cat.slug}">${esc(catName)}</a> (${list.length})</h3>\n<ol>\n${list.map((app) => bestListItem(app, locale)).join('\n')}\n</ol>`;
    })
    .filter(Boolean)
    .join('\n');
  const faqLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: [1, 2, 3, 4, 5].map((n) => ({
      '@type': 'Question',
      name: gt(locale, hk(`faq${n}Q`)),
      acceptedAnswer: { '@type': 'Answer', text: gt(locale, hk(`faq${n}A`)) },
    })),
  };
  const faqBody = `<h2>${esc(gt(locale, 'guides.common.faqTitle'))}</h2>\n${[1, 2, 3, 4, 5]
    .map((n) => `<h3>${esc(gt(locale, hk(`faq${n}Q`)))}</h3>\n<p>${esc(gt(locale, hk(`faq${n}A`)))}</p>`)
    .join('\n')}`;
  const relatedBody = `<h2>${esc(gt(locale, 'guides.common.relatedTitle'))}</h2>\n<ul>\n<li><a href="${prefix}/${hub === 'arabic' ? 'persian' : 'arabic'}-mini-apps">${esc(gt(locale, hub === 'arabic' ? 'hub.persian.title' : 'hub.arabic.title'))}</a></li>\n${GUIDE_SLUGS.map(
    (slug) => `<li><a href="${prefix}${GUIDE_STRUCTURE[slug].path}">${esc(gt(locale, `guides.${slug}.title`))}</a></li>`,
  ).join('\n')}\n</ul>`;
  const body = `
${breadcrumbNav(
  [
    { name: brand, path: homePath },
    { name: gt(locale, hk('short')), path },
  ],
  locale,
)}
<h1>${esc(gt(locale, hk('title')))}</h1>
<p>${esc(gt(locale, hk('subtitle')))}</p>
<p>${esc(gt(locale, hk('intro1')))}</p>
<p>${esc(gt(locale, hk('intro2')))}</p>
<p>${esc(countLine)}</p>
<h2>${esc(gt(locale, hk('methodTitle')))}</h2>
<p>${esc(gt(locale, hk('methodP')))}</p>
<h2>${esc(gt(locale, hk('topTitle')))}</h2>
<ol>
${top.map((app) => bestListItem(app, locale)).join('\n')}
</ol>
<h2>${esc(gt(locale, hk('byCategoryTitle')))}</h2>
${byCategory}
<h2>${esc(gt(locale, hk('chooseTitle')))}</h2>
<p>${esc(gt(locale, hk('chooseP')))}</p>
${faqBody}
${relatedBody}
<h2>${esc(gt(locale, hk('ctaTitle')))}</h2>
<p>${esc(gt(locale, hk('ctaText')))}</p>
<p><a href="${prefix}/submit">${esc(gt(locale, 'footer.submitNew'))}</a> · <a href="${prefix}/guides/best-mini-apps">${esc(gt(locale, 'guides.best.short'))}</a> · <a href="${prefix}/guides/best-telegram-games">${esc(gt(locale, 'guides.games.short'))}</a> · <a href="${prefix}/scam-check">${esc(gt(locale, 'nav.scamCheck'))}</a> · <a href="${prefix}/category/games">${locale === 'ar' ? 'تطبيقات الألعاب المصغّرة' : locale === 'en' ? 'Games Mini Apps' : 'مینی‌اپ‌های بازی تلگرام'}</a> · <a href="${prefix}/charts">${locale === 'ar' ? 'جداول أفضل التطبيقات المصغّرة' : locale === 'en' ? 'Top Mini Apps charts' : 'جدول برترین مینی‌اپ‌ها'}</a> · <a href="${prefix}/trust">${locale === 'ar' ? 'كيف يفحص ميني بازار التطبيقات؟' : locale === 'en' ? 'How MiniBazaar screens apps' : 'مینی‌بازار چطور اپ‌ها را بررسی می‌کند؟'}</a></p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale,
      title: gt(locale, hk('metaTitle')),
      description: gt(locale, hk('metaDesc')),
      body,
      hreflangLocales: indexedLocales,
      robots: indexedLocales.includes(locale) ? undefined : 'noindex,follow',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: gt(locale, hk('title')),
          description: gt(locale, hk('metaDesc')),
          url: canonUrl(path),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: SITE },
        },
        itemList(gt(locale, hk('topTitle')), top, path, locale),
        faqLd,
        breadcrumbs([
          { name: brand, path: homePath },
          { name: gt(locale, hk('short')), path },
        ]),
      ],
    }),
  );
}

for (const hub of ['persian', 'arabic']) {
  writeLanguageHubShell('fa', hub);
  writeLanguageHubShell('ar', hub);
  writeLanguageHubShell('en', hub);
}


writeShell(
  '/en/my-apps',
  buildShell({
    path: '/en/my-apps',
    locale: 'en',
    title: 'My apps | MiniBazaar',
    description: 'Manage your Mini Apps listed on MiniBazaar.',
    body: `<h1>My apps</h1>\n<p>This section manages your listed apps and requires Telegram sign-in.</p>`,
    robots: 'noindex,nofollow',
  }),
);

/* ---------------- private: /audit/thanks (noindex) ---------------- */

writeShell(
  '/audit/thanks',
  buildShell({
    path: '/audit/thanks',
    title: 'سفارش ممیزی ثبت شد | مینی‌بازار',
    description: 'سفارش ممیزی مینی‌اپ شما در مینی‌بازار ثبت شد؛ گزارش ظرف ۳ روز کاری ارسال می‌شود.',
    body: `<h1>سفارش ممیزی شما ثبت شد</h1>\n<p>پرداخت شما دریافت شد و سفارش ممیزی در صف بررسی قرار گرفت. گزارش کتبی ظرف ۳ روز کاری به ایمیل شما ارسال می‌شود. سؤالی دارید؟ به <a href="mailto:founder@minibazaar.app">founder@minibazaar.app</a> ایمیل بزنید.</p>`,
    robots: 'noindex,nofollow',
  }),
);

writeShell(
  '/ar/audit/thanks',
  buildShell({
    path: '/ar/audit/thanks',
    locale: 'ar',
    title: 'تم تسجيل طلب التدقيق | ميني بازار',
    description: 'تم تسجيل طلب تدقيق تطبيقك المصغّر في ميني بازار؛ يُرسَل التقرير خلال ٣ أيام عمل.',
    body: `<h1>تم تسجيل طلب التدقيق</h1>\n<p>استلمنا دفعتك ووُضع طلب التدقيق في قائمة الفحص. يُرسَل التقرير المكتوب إلى بريدك خلال ٣ أيام عمل. عندك سؤال؟ راسل <a href="mailto:founder@minibazaar.app">founder@minibazaar.app</a>.</p>`,
    robots: 'noindex,nofollow',
  }),
);

writeShell(
  '/en/audit/thanks',
  buildShell({
    path: '/en/audit/thanks',
    locale: 'en',
    title: 'Audit order received | MiniBazaar',
    description: 'Your MiniBazaar Mini App audit order is in; the report will be sent within 3 business days.',
    body: `<h1>Your audit order is in</h1>\n<p>Your payment was received and your audit order is in the review queue. The written report will be emailed to you within 3 business days. Questions? Email <a href="mailto:founder@minibazaar.app">founder@minibazaar.app</a>.</p>`,
    robots: 'noindex,nofollow',
  }),
);

/* ---------------- charts, check, trust, developers ----------------
 * New public routes (fa/ar/en): /charts (ranked catalog),
 * /check/<slug> (static scam-check verdict per catalog app),
 * /trust (screening transparency + counters), /developers and
 * /developer/<slug> (developer profiles). All copy below is
 * script-owned; verdicts compose from prerender data (green-check
 * steps, scam-check score) and never claim blanket safety. */

const FA_TRANSLIT = {
  'ا': 'a', 'آ': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch',
  'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's',
  'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'gh', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'و': 'v',
  'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'i', 'ؤ': 'o', 'ء': '', '‌': '-',
};

/* Identical fallback to refresh-prerender-data.mjs (which writes
 * developerSlug explicitly; this covers stale snapshots). */
function slugifyDeveloper(name) {
  const transliterated = [...String(name || '')]
    .map((ch) => FA_TRANSLIT[ch] ?? ch)
    .join('')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (transliterated) return transliterated;
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return `developer-${hash.toString(36)}`;
}

function developerSlugOf(app) {
  return app.developerSlug || (app.developer ? slugifyDeveloper(app.developer) : '');
}

const developers = (() => {
  const bySlug = new Map();
  for (const dev of data.developers || []) {
    if (dev?.slug) bySlug.set(dev.slug, { ...dev, appSlugs: [...(dev.appSlugs || [])] });
  }
  for (const app of apps) {
    const slug = developerSlugOf(app);
    if (!slug) continue;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, {
        slug,
        name: app.developer,
        nameEn: '',
        bio: '',
        telegram: app.developerTelegram || '',
        website: app.developerWebsite || '',
        type: '',
        appSlugs: [],
      });
    }
    const dev = bySlug.get(slug);
    if (!dev.appSlugs.includes(app.slug)) dev.appSlugs.push(app.slug);
  }
  return [...bySlug.values()]
    .filter((dev) => dev.appSlugs.length)
    .sort((a, b) => b.appSlugs.length - a.appSlugs.length);
})();

const appBySlug = new Map(apps.map((app) => [app.slug, app]));

const COPY = {
  fa: {
    charts: 'جدول برترین مینی‌اپ‌ها',
    chartsTitle: 'جدول برترین مینی‌اپ‌های تلگرام | مینی‌بازار',
    chartsH1: 'جدول برترین مینی‌اپ‌های تلگرام',
    chartsDesc: (n) => `رتبه‌بندی زنده ${n} مینی‌اپ فارسی تلگرام در مینی‌بازار: برترین‌های کلی، بهترین‌های هر دسته و اپ‌های دارای تیک سبز امنیتی.`,
    chartsIntro: 'جدول برترین‌های مینی‌بازار رتبه‌بندی مینی‌اپ‌های فارسی تلگرام را نشان می‌دهد. رتبه هر اپ از وضعیت تأیید در مینی‌بازار، امتیاز نظر کاربران و رأی جامعه مینی‌بازار محاسبه می‌شود. رتبه بالا نشانه محبوبیت و سابقه بهتر است، اما تضمین امنیت نیست؛ پیش از پرداخت یا وصل کردن کیف پول، نتیجه بررسی امنیت هر اپ را ببینید.',
    topOverall: '۱۰ مینی‌اپ برتر تلگرام',
    byCategory: 'بهترین‌های هر دسته‌بندی',
    greenList: 'اپ‌های دارای تیک سبز امنیتی',
    verifiedList: 'اپ‌های تأییدشده مینی‌بازار',
    mostUsers: 'پُرکاربرترین مینی‌اپ‌ها (کاربران ماهانه)',
    methodology: 'روش رتبه‌بندی',
    methodologyP: 'امتیاز رتبه‌بندی از سه عامل ساخته می‌شود: نشان تأیید مینی‌بازار، میانگین امتیاز نظرهای تأییدشده کاربران و تعداد رأی‌های جامعه. جدول با هر به‌روزرسانی داده کاتالوگ دوباره محاسبه می‌شود. جایگاه‌های ارتقای پولی (ویترین و بالای دسته) جدا از این رتبه‌بندی‌اند و ترتیب جدول را تغییر نمی‌دهند.',
    faqHeading: 'پرسش‌های پرتکرار',
    trust: 'اعتماد و امنیت',
    trustTitle: 'اعتماد و امنیت در مینی‌بازار؛ چطور اپ‌ها بررسی می‌شوند؟ | مینی‌بازار',
    trustH1: 'اعتماد و امنیت در مینی‌بازار',
    trustDesc: 'مینی‌بازار چطور مینی‌اپ‌های تلگرام را پیش از انتشار بررسی می‌کند؟ مراحل تیک سبز امنیتی، رد خودکار کلاهبرداری و درینر، گزارش کاربران و آمار زنده بررسی‌ها.',
    developers: 'توسعه‌دهندگان',
    developersTitle: 'ثبت رایگان مینی‌اپ در مینی‌بازار | توسعه‌دهندگان',
    developersH1: 'انتشار اپ در مینی‌بازار برای توسعه‌دهندگان',
    developersDesc: 'مینی‌اپ یا ربات تلگرامت را رایگان در مینی‌بازار منتشر کن: مراحل انتشار، بررسی امنیتی و تیک سبز، و پکیج‌های رایگان، حرفه‌ای و کسب‌وکار با قیمت‌های فعلی استارز و TON و ممیزی امنیتی ۴۹ یورویی.',
    devApps: (name) => `مینی‌اپ‌های ${name}`,
    devIntro: (name, n) => `${name} ${n} مینی‌اپ و ربات تلگرام در مینی‌بازار منتشر کرده است. همه اپ‌های زیر پیش از انتشار از بررسی امنیتی مینی‌بازار عبور کرده‌اند؛ برای هر اپ می‌توانید نتیجه بررسی امنیت و تیک سبز آن را جداگانه ببینید.`,
    scamCheck: 'بررسی کلاهبرداری',
    checkTitle: (name) => `آیا ${name} امن است؟ بررسی کلاهبرداری و امتیاز ریسک | مینی‌بازار`,
    checkH1: (name) => `آیا ${name} امن است؟`,
    checkDesc: (name, verdict) => `بررسی امنیت ${name} در مینی‌بازار: ${verdict} نتیجه مراحل تیک سبز امنیتی، امتیاز ریسک و نکات پیش از پرداخت یا وصل کردن کیف پول.`,
    verdictHeading: 'نتیجه بررسی امنیت',
    stepsHeading: 'مراحل بررسی امنیتی (تیک سبز)',
    passed: 'گذرانده',
    failed: 'نگذرانده',
    runLiveCheck: 'اجرای بررسی زنده و تعاملی',
    viewApp: (name) => `صفحه ${name} در مینی‌بازار`,
    disclaimer: 'این نتیجه بر اساس بررسی‌های خودکار مینی‌بازار و داده‌های کاتالوگ در زمان ساخت صفحه است و تضمین امنیت نیست. همیشه پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق ربات را با صفحه اپ در مینی‌بازار تطبیق دهید و هرگز عبارت بازیابی یا کلید خصوصی کیف پول را در هیچ اپی وارد نکنید.',
    catalogStatus: 'وضعیت در کاتالوگ مینی‌بازار',
    listed: 'فهرست‌شده',
    verifiedBadge: 'نشان تأیید مینی‌بازار',
    yes: 'دارد',
    no: 'ندارد',
    greenCheck: 'تیک سبز امنیتی',
    greenEarned: 'دارد — همه مراحل بررسی امنیتی را گذرانده است',
    greenNotEarned: 'ندارد — هنوز همه مراحل بررسی امنیتی را نگذرانده است',
    greenUnknown: 'وضعیت مراحل در داده فعلی ثبت نشده است؛ نتیجه زنده را با بررسی تعاملی ببینید',
    riskScore: 'امتیاز ریسک بررسی کلاهبرداری',
    username: 'نام کاربری تلگرام',
    category: 'دسته‌بندی',
    developer: 'توسعه‌دهنده',
    similarChecks: 'بررسی امنیت مینی‌اپ‌های مشابه',
    snapshotNote: 'آمار این بخش سراسری است (همه زبان‌ها) و از داده کاتالوگ در زمان ساخت صفحه محاسبه شده است؛ شمارنده‌های ثبت و بررسی کلاهبرداری از ۱۰ دسامبر ۲۰۲۶ شمرده می‌شوند.',
    appsListed: 'مینی‌اپ فهرست‌شده',
    greenCount: 'اپ دارای تیک سبز امنیتی',
    verifiedCount: 'اپ تأییدشده',
    categoriesCount: 'دسته‌بندی',
    screened: 'ثبت بررسی‌شده پیش از انتشار',
    rejected: 'ثبت ردشده به‌دلیل الگوی کلاهبرداری',
    checksRun: 'بررسی کلاهبرداری انجام‌شده',
    reportsConfirmed: 'گزارش کلاهبرداری تأییدشده',
    totalUsers: 'مجموع کاربران ماهانه اپ‌ها',
    globalApps: 'اپ جهانی دارای پشتیبانی فارسی یا عربی',
    wishlistTitle: 'علاقه‌مندی‌های من | مینی‌بازار',
    searchTitle: 'جستجوی مینی‌اپ | مینی‌بازار',
  },
  ar: {
    charts: 'جداول الأفضل',
    chartsTitle: 'جداول أفضل تطبيقات تيليغرام المصغّرة | ميني بازار',
    chartsH1: 'جداول أفضل تطبيقات تيليغرام المصغّرة',
    chartsDesc: (n) => `ترتيب حيّ لـ ${n} تطبيقًا مصغّرًا بالفارسية في تيليغرام في ميني بازار: الأفضل عمومًا وأفضل كل تصنيف والتطبيقات الحاصلة على العلامة الخضراء الأمنية.`,
    chartsIntro: 'تعرض جداول ميني بازار ترتيب تطبيقات تيليغرام المصغّرة بالفارسية. تُحسب مرتبة كل تطبيق من حالة توثيقه في ميني بازار وتقييم آراء المستخدمين وأصوات مجتمع ميني بازار. المرتبة العالية علامة شعبية وسجلّ أفضل، لكنها ليست ضمانًا للأمان؛ شاهد نتيجة فحص أمان كل تطبيق قبل الدفع أو ربط محفظتك.',
    topOverall: 'أفضل ١٠ تطبيقات مصغّرة في تيليغرام',
    byCategory: 'الأفضل في كل تصنيف',
    greenList: 'التطبيقات الحاصلة على العلامة الخضراء الأمنية',
    verifiedList: 'تطبيقات ميني بازار الموثّقة',
    mostUsers: 'التطبيقات الأكثر مستخدمين (شهريًا)',
    methodology: 'منهجية الترتيب',
    methodologyP: 'تتكوّن درجة الترتيب من ثلاثة عوامل: شارة توثيق ميني بازار، ومتوسط تقييم آراء المستخدمين المعتمدة، وعدد أصوات المجتمع. يُعاد حساب الجدول مع كل تحديث لبيانات الكتالوج. مواضع الترقية المدفوعة (الواجهة وأعلى التصنيف) منفصلة عن هذا الترتيب ولا تغيّر ترتيب الجدول.',
    faqHeading: 'أسئلة شائعة',
    trust: 'الثقة والأمان',
    trustTitle: 'الثقة والأمان في ميني بازار؛ كيف تُفحص التطبيقات؟ | ميني بازار',
    trustH1: 'الثقة والأمان في ميني بازار',
    trustDesc: 'كيف يفحص ميني بازار تطبيقات تيليغرام المصغّرة قبل النشر؟ مراحل العلامة الخضراء الأمنية والرفض الآلي للاحتيال وبرمجيات السرقة وتقارير المستخدمين وإحصاءات الفحص الحيّة.',
    developers: 'المطوّرون',
    developersTitle: 'نشر تطبيق مصغّر في ميني بازار؛ إدراج مجاني وباقات المطوّرين | ميني بازار',
    developersH1: 'نشر تطبيقك في ميني بازار للمطوّرين',
    developersDesc: 'انشر تطبيقك المصغّر أو بوت تيليغرام مجانًا في ميني بازار: خطوات النشر والفحص الأمني والعلامة الخضراء وباقات مجاني واحترافي وأعمال بأسعار النجوم وTON الحالية وتدقيق أمني بـ49 يورو.',
    devApps: (name) => `تطبيقات ${name} المصغّرة`,
    devIntro: (name, n) => `نشر ${name} ${n} تطبيقًا مصغّرًا وبوتًا في تيليغرام على ميني بازار. اجتازت جميع التطبيقات التالية مراجعة ميني بازار الأمنية قبل النشر؛ ويمكنك مشاهدة نتيجة فحص أمان كل تطبيق وعلامته الخضراء على حدة.`,
    scamCheck: 'فحص الاحتيال',
    checkTitle: (name) => `هل ${name} آمن؟ فحص الاحتيال ودرجة الخطر | ميني بازار`,
    checkH1: (name) => `هل ${name} آمن؟`,
    checkDesc: (name, verdict) => `فحص أمان ${name} في ميني بازار: ${verdict} نتيجة مراحل العلامة الخضراء الأمنية ودرجة الخطر ونصائح قبل الدفع أو ربط المحفظة.`,
    verdictHeading: 'نتيجة فحص الأمان',
    stepsHeading: 'مراحل الفحص الأمني (العلامة الخضراء)',
    passed: 'اجتاز',
    failed: 'لم يجتز',
    runLiveCheck: 'تشغيل الفحص الحيّ والتفاعلي',
    viewApp: (name) => `صفحة ${name} في ميني بازار`,
    disclaimer: 'تستند هذه النتيجة إلى فحوص ميني بازار الآلية وبيانات الكتالوج وقت بناء الصفحة، وليست ضمانًا للأمان. طابِق دائمًا اسم مستخدم البوت الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع أو ربط محفظتك، ولا تُدخل عبارة استرداد محفظتك أو مفتاحها الخاص في أي تطبيق أبدًا.',
    catalogStatus: 'الحالة في كتالوج ميني بازار',
    listed: 'مدرج',
    verifiedBadge: 'شارة توثيق ميني بازار',
    yes: 'نعم',
    no: 'لا',
    greenCheck: 'العلامة الخضراء الأمنية',
    greenEarned: 'يحملها — اجتاز جميع مراحل الفحص الأمني',
    greenNotEarned: 'لا يحملها — لم يجتز بعد جميع مراحل الفحص الأمني',
    greenUnknown: 'حالة المراحل غير مسجّلة في البيانات الحالية؛ شاهد النتيجة الحيّة بالفحص التفاعلي',
    riskScore: 'درجة خطر فحص الاحتيال',
    username: 'اسم مستخدم تيليغرام',
    category: 'التصنيف',
    developer: 'المطوّر',
    similarChecks: 'فحص أمان تطبيقات مصغّرة مشابهة',
    snapshotNote: 'إحصاءات هذا القسم شاملة (كل اللغات) ومحسوبة من بيانات الكتالوج وقت بناء الصفحة؛ وتُحتسب عدّادات الإضافات وفحوص الاحتيال منذ 10 ديسمبر 2026.',
    appsListed: 'تطبيقًا مصغّرًا مدرجًا',
    greenCount: 'تطبيقًا يحمل العلامة الخضراء الأمنية',
    verifiedCount: 'تطبيقًا موثّقًا',
    categoriesCount: 'تصنيفًا',
    screened: 'إضافة فُحصت قبل النشر',
    rejected: 'إضافة رُفضت لنمط احتيال',
    checksRun: 'فحص احتيال أُجري',
    reportsConfirmed: 'تقرير احتيال مؤكّد',
    totalUsers: 'إجمالي المستخدمين شهريًا',
    globalApps: 'تطبيقًا عالميًا يدعم الفارسية أو العربية',
    wishlistTitle: 'قائمتي | ميني بازار',
    searchTitle: 'بحث التطبيقات المصغّرة | ميني بازار',
  },
  en: {
    charts: 'Charts',
    chartsTitle: 'Top Telegram Mini Apps Charts | MiniBazaar',
    chartsH1: 'Top Telegram Mini Apps charts',
    chartsDesc: (n) => `Live rankings of ${n} Persian Telegram Mini Apps on MiniBazaar: the overall top 10, the best in every category, and apps holding the security green check.`,
    chartsIntro: 'The MiniBazaar charts rank Persian Telegram Mini Apps. Each app’s position is computed from its MiniBazaar verification status, user review ratings, and MiniBazaar community votes. A high chart position signals popularity and a stronger record, but it is not a safety guarantee; check each app’s safety-check result before paying or connecting a wallet.',
    topOverall: 'Top 10 Telegram Mini Apps',
    byCategory: 'Best in each category',
    greenList: 'Apps holding the security green check',
    verifiedList: 'MiniBazaar-verified apps',
    mostUsers: 'Most monthly users',
    methodology: 'Ranking methodology',
    methodologyP: 'The ranking score combines three factors: the MiniBazaar verified badge, the average of approved user review ratings, and the number of community votes. The chart is recomputed with every catalog data refresh. Paid promotion slots (homepage showcase and category-top) are separate from this ranking and do not change chart order.',
    faqHeading: 'Frequently asked questions',
    trust: 'Trust & safety',
    trustTitle: 'Trust & Safety on MiniBazaar — How Apps Are Screened | MiniBazaar',
    trustH1: 'Trust & safety on MiniBazaar',
    trustDesc: 'How MiniBazaar screens Telegram Mini Apps before listing: the security green-check steps, automatic scam and drainer rejection, user reports, and live screening statistics.',
    developers: 'Developers',
    developersTitle: 'Publish a Telegram Mini App on MiniBazaar — Free Listing & Developer Packages | MiniBazaar',
    developersH1: 'Publish your app on MiniBazaar — for developers',
    developersDesc: 'Publish your Telegram Mini App or bot on MiniBazaar for free: how publishing works, security screening and the green check, and Free, Pro and Business packages at current Stars and TON prices plus the €49 security audit.',
    devApps: (name) => `Mini Apps by ${name}`,
    devIntro: (name, n) => `${name} has published ${n} Telegram Mini Apps and bots on MiniBazaar. Every app below passed MiniBazaar’s security review before listing; you can open each app’s individual safety-check result and green-check status.`,
    scamCheck: 'Scam check',
    checkTitle: (name) => `Is ${name} safe? Scam check & risk score | MiniBazaar`,
    checkH1: (name) => `Is ${name} safe?`,
    checkDesc: (name, verdict) => `${name} safety check on MiniBazaar: ${verdict} Security green-check steps, risk score, and what to verify before paying or connecting a wallet.`,
    verdictHeading: 'Safety-check result',
    stepsHeading: 'Security check steps (green check)',
    passed: 'Passed',
    failed: 'Not passed',
    runLiveCheck: 'Run the live interactive check',
    viewApp: (name) => `${name} on MiniBazaar`,
    disclaimer: 'This result is based on MiniBazaar’s automated checks and catalog data at page build time and is not a safety guarantee. Always match the bot’s exact username against its MiniBazaar app page before paying or connecting a wallet, and never enter your wallet recovery phrase or private key in any app.',
    catalogStatus: 'MiniBazaar catalog status',
    listed: 'Listed',
    verifiedBadge: 'MiniBazaar verified badge',
    yes: 'Yes',
    no: 'No',
    greenCheck: 'Security green check',
    greenEarned: 'Earned — passed every security step',
    greenNotEarned: 'Not earned — has not passed every security step yet',
    greenUnknown: 'Step results are not in the current data snapshot; run the interactive check for the live verdict',
    riskScore: 'Scam-check risk score',
    username: 'Telegram username',
    category: 'Category',
    developer: 'Developer',
    similarChecks: 'Safety checks for similar Mini Apps',
    snapshotNote: 'These counters are global (all languages), computed from catalog data at page build time; intake and scam-check counters count since 10 Dec 2026.',
    appsListed: 'Mini Apps listed',
    greenCount: 'apps holding the security green check',
    verifiedCount: 'verified apps',
    categoriesCount: 'categories',
    screened: 'submissions screened before listing',
    rejected: 'submissions rejected for scam patterns',
    checksRun: 'scam checks run',
    reportsConfirmed: 'confirmed scam reports',
    totalUsers: 'combined monthly users',
    globalApps: 'global apps with Persian or Arabic support',
    wishlistTitle: 'My wishlist | MiniBazaar',
    searchTitle: 'Search Mini Apps | MiniBazaar',
  },
};

function chartsFaqs(locale) {
  const c = COPY[locale];
  if (locale === 'fa') {
    return [
      { q: 'رتبه‌بندی جدول برترین‌ها چطور محاسبه می‌شود؟', a: 'رتبه هر اپ از نشان تأیید مینی‌بازار، میانگین امتیاز نظرهای تأییدشده کاربران و تعداد رأی‌های جامعه مینی‌بازار ساخته می‌شود و با هر به‌روزرسانی داده کاتالوگ دوباره محاسبه می‌شود.' },
      { q: 'اپ اول جدول یعنی حتماً امن است؟', a: 'نه. رتبه بالا نشانه محبوبیت و سابقه بهتر در مینی‌بازار است، نه تضمین امنیت. پیش از پرداخت یا وصل کردن کیف پول، نتیجه بررسی امنیت همان اپ و تیک سبز امنیتی‌اش را ببینید و نام کاربری ربات را دقیق تطبیق دهید.' },
      { q: 'تیک سبز امنیتی در جدول چه معنایی دارد؟', a: 'اپی تیک سبز امنیتی می‌گیرد که همه مراحل بررسی امنیتی مینی‌بازار را بگذراند: لینک رسمی تلگرام، متن معرفی بدون نشانه کلاهبرداری، تأیید وجود ربات با API تلگرام، نبود گزارش کلاهبرداری تأییدشده، نبود جعل هویت و اسکرین‌شات‌های قابل بررسی.' },
      { q: 'چطور اپ من وارد جدول برترین‌ها می‌شود؟', a: 'اپ را رایگان در مینی‌بازار ثبت کنید؛ پس از بررسی امنیتی و انتشار، اپ شما در رتبه‌بندی قرار می‌گیرد و با نظر و رأی کاربران و گرفتن نشان تأیید و تیک سبز، رتبه‌اش بهتر می‌شود.' },
    ];
  }
  if (locale === 'ar') {
    return [
      { q: 'كيف يُحسب ترتيب جداول الأفضل؟', a: 'تتكوّن مرتبة كل تطبيق من شارة توثيق ميني بازار ومتوسط تقييم آراء المستخدمين المعتمدة وعدد أصوات مجتمع ميني بازار، ويُعاد حسابها مع كل تحديث لبيانات الكتالوج.' },
      { q: 'هل التطبيق الأول في الجدول آمن حتمًا؟', a: 'لا. المرتبة العالية علامة شعبية وسجلّ أفضل في ميني بازار، لا ضمان أمان. قبل الدفع أو ربط محفظتك، شاهد نتيجة فحص أمان التطبيق نفسه وعلامته الخضراء الأمنية وطابِق اسم مستخدم البوت بدقّة.' },
      { q: 'ماذا تعني العلامة الخضراء الأمنية في الجدول؟', a: 'يحصل التطبيق على العلامة الخضراء الأمنية عندما يجتاز جميع مراحل فحص ميني بازار الأمني: رابط تيليغرام الرسمي، ونص تعريف خالٍ من مؤشرات الاحتيال، وتأكيد وجود البوت عبر واجهة تيليغرام، وغياب تقارير الاحتيال المؤكّدة، وغياب انتحال الهوية، ولقطات شاشة قابلة للفحص.' },
      { q: 'كيف يدخل تطبيقي جداول الأفضل؟', a: 'أضِف تطبيقك مجانًا إلى ميني بازار؛ وبعد المراجعة الأمنية والنشر يدخل الترتيب، وتتحسّن مرتبته مع آراء المستخدمين وأصواتهم والحصول على شارة التوثيق والعلامة الخضراء.' },
    ];
  }
  return [
    { q: 'How is the chart ranking calculated?', a: 'Each app’s position combines its MiniBazaar verified badge, the average of its approved user review ratings, and its number of MiniBazaar community votes. The chart is recomputed with every catalog data refresh.' },
    { q: 'Does the #1 app on the chart mean it is definitely safe?', a: 'No. A high chart position signals popularity and a stronger MiniBazaar record, not a safety guarantee. Before paying or connecting a wallet, open that app’s safety-check result and green-check status and match the bot’s exact username.' },
    { q: 'What does the security green check mean on the charts?', a: 'An app earns the security green check only when it passes every MiniBazaar security step: an official Telegram link for exactly that username, listing text free of scam signals, bot existence confirmed via the Telegram Bot API, no confirmed scam reports, no impersonation, and auditable screenshots.' },
    { q: 'How can my app appear in the charts?', a: 'List your app on MiniBazaar for free; after the security review and publication it enters the ranking, and its position improves with user reviews and votes and by earning the verified badge and the green check.' },
  ];
}

function trustFaqs(locale) {
  if (locale === 'fa') {
    return [
      { q: 'مینی‌بازار چطور اپ‌ها را پیش از انتشار بررسی می‌کند؟', a: 'هر ثبت پیش از انتشار از بررسی امنیتی عبور می‌کند: متن معرفی از نظر الگوهای کلاهبرداری و درینر اسکن می‌شود، لینک و نام کاربری با قواعد رسمی تلگرام تطبیق داده می‌شود، وجود ربات با API رسمی تلگرام تأیید می‌شود و در پایان تأیید دستی انجام می‌شود. ثبت‌هایی با الگوی سخت کلاهبرداری به‌صورت خودکار رد می‌شوند.' },
      { q: 'تیک سبز امنیتی چیست و چطور صادر می‌شود؟', a: 'تیک سبز امنیتی نشان می‌دهد اپ هر شش مرحله بررسی امنیتی را گذرانده است: لینک رسمی تلگرام برای دقیقاً همان نام کاربری، متن معرفی بدون نشانه کلاهبرداری، تأیید وجود ربات با API تلگرام، نبود گزارش کلاهبرداری تأییدشده، جعل هویت نکردن اپ یا برند دیگر و لینک‌های امن و قابل بررسی برای اسکرین‌شات‌های ثبت‌شده (اگر اسکرین‌شاتی ثبت شده باشد). وضعیت تیک سبز از داده زنده محاسبه می‌شود؛ یک گزارش تأییدشده آن را فوراً برمی‌دارد.' },
      { q: 'چه چیزی باعث رد یا حذف یک اپ می‌شود؟', a: 'درخواست عبارت بازیابی یا کلید خصوصی، الگوهای درینر، وعده سود تضمینی، جعل هویت اپ یا برند دیگر و گزارش کلاهبرداری تأییدشده باعث رد ثبت یا حذف اپ منتشرشده می‌شود.' },
      { q: 'آیا بررسی مینی‌بازار امنیت اپ را تضمین می‌کند؟', a: 'نه. بررسی‌ها خودکار و مبتنی بر داده‌های موجودند و ریسک را کم می‌کنند، اما هیچ بررسی‌ای نمی‌تواند امنیت آینده یک اپ را تضمین کند. همیشه پیش از پرداخت یا وصل کردن کیف پول نام کاربری دقیق ربات را با صفحه اپ تطبیق دهید و هرگز عبارت بازیابی کیف پول را وارد نکنید.' },
      { q: 'چطور یک کلاهبرداری را گزارش دهم؟', a: 'در صفحه بررسی کلاهبرداری مینی‌بازار، نام کاربری حساب مشکوک را جستجو و گزارش ثبت کنید. گزارش‌ها خصوصی بررسی می‌شوند و فقط گزارش تأییدشده به فهرست هشدارها اضافه می‌شود و امتیاز ریسک آن نام کاربری را ۱۰۰ می‌کند.' },
    ];
  }
  if (locale === 'ar') {
    return [
      { q: 'كيف يفحص ميني بازار التطبيقات قبل النشر؟', a: 'تجتاز كل إضافة مراجعة أمنية قبل النشر: يُفحص نص التعريف بحثًا عن أنماط الاحتيال وبرمجيات السرقة، ويُطابَق الرابط واسم المستخدم مع قواعد تيليغرام الرسمية، ويُؤكَّد وجود البوت عبر واجهة تيليغرام الرسمية، ثم يأتي الاعتماد اليدوي. تُرفض الإضافات ذات أنماط الاحتيال الصريحة آليًا.' },
      { q: 'ما العلامة الخضراء الأمنية وكيف تصدر؟', a: 'تعني العلامة الخضراء الأمنية أن التطبيق اجتاز مراحل الفحص الأمني الستّ كلّها: رابط تيليغرام رسمي لاسم المستخدم هذا بالضبط، ونص تعريف خالٍ من مؤشرات الاحتيال، وتأكيد وجود البوت عبر واجهة تيليغرام، وغياب تقارير الاحتيال المؤكّدة، وعدم انتحال تطبيق أو علامة أخرى، ورابط آمنة قابلة للفحص للقطات الشاشة المسجّلة إن وُجدت. تُحسب حالة العلامة من البيانات الحيّة؛ وتقرير مؤكّد واحد يزيلها فورًا.' },
      { q: 'ما الذي يسبّب رفض تطبيق أو إزالته؟', a: 'طلب عبارة الاسترداد أو المفتاح الخاص، وأنماط السرقة، ووعد الربح المضمون، وانتحال تطبيق أو علامة أخرى، وتقرير احتيال مؤكّد — كلّها تسبّب رفض الإضافة أو إزالة التطبيق المنشور.' },
      { q: 'هل يضمن فحص ميني بازار أمان التطبيق؟', a: 'لا. الفحوص آلية وتستند إلى البيانات المتاحة وتقلّل الخطر، لكن لا فحص يستطيع ضمان أمان تطبيق في المستقبل. طابِق دائمًا اسم مستخدم البوت الدقيق مع صفحة التطبيق قبل الدفع أو ربط محفظتك، ولا تُدخل عبارة استرداد محفظتك أبدًا.' },
      { q: 'كيف أبلّغ عن احتيال؟', a: 'في صفحة فحص الاحتيال في ميني بازار، ابحث عن اسم مستخدم الحساب المشبوه وسجّل تقريرًا. تُراجع التقارير بشكل خاص، ويُضاف التقرير المعتمد فقط إلى قائمة التحذيرات ويجعل درجة خطر ذلك الاسم ١٠٠.' },
    ];
  }
  return [
    { q: 'How does MiniBazaar screen apps before listing?', a: 'Every submission passes a security review before publication: the listing text is scanned for scam and drainer patterns, the link and username are validated against official Telegram rules, the bot’s existence is confirmed via the official Telegram Bot API, and a manual approval follows. Submissions with hard scam patterns are rejected automatically.' },
    { q: 'What is the security green check and how is it earned?', a: 'The security green check means an app passed all six security steps: an official Telegram link for exactly that username, listing text free of scam signals, bot existence confirmed via the Telegram Bot API, no confirmed scam reports, no impersonation of another app or brand, and safe, auditable screenshots. Green-check status is computed from live data; one confirmed scam report removes it immediately.' },
    { q: 'What gets an app rejected or removed?', a: 'Recovery-phrase or private-key requests, drainer patterns, guaranteed-profit promises, impersonation of another app or brand, and a confirmed scam report all cause a submission to be rejected or a listed app to be removed.' },
    { q: 'Does MiniBazaar screening guarantee an app is safe?', a: 'No. The checks are automated and based on available data; they reduce risk, but no screening can guarantee an app’s future behavior. Always match the bot’s exact username against its app page before paying or connecting a wallet, and never enter your wallet recovery phrase.' },
    { q: 'How do I report a scam?', a: 'On the MiniBazaar scam-check page, look up the suspicious username and file a report. Reports are reviewed privately; only an approved report joins the warnings list, and it sets that username’s risk score to 100.' },
  ];
}

/** Check-page FAQ composed from the app’s real check data. */
function checkFaqs(locale, app) {
  const name = appDisplayName(app, locale);
  const sec = securityOf(app);
  const passedSteps = sec ? sec.steps.filter((step) => step.passed) : [];
  const failedSteps = sec ? sec.steps.filter((step) => !step.passed) : [];
  const stepNames = (steps) => steps.map((step) => gt(locale, `security.step.${step.key}`)).join('؛ ');
  const score = app.scamCheck?.score;
  const levelKey = app.scamCheck?.level === 'confirmed-scam' ? 'confirmed' : app.scamCheck?.level;
  const levelLabel = levelKey ? gt(locale, `scam.level.${levelKey}`) : '';
  if (locale === 'fa') {
    const verdict = sec
      ? `${name} (@${app.username}) در مینی‌بازار فهرست شده و ${faNumber(passedSteps.length)} از ${faNumber(sec.steps.length)} بررسی امنیتی خودکار را گذرانده است: ${stepNames(passedSteps)}.${failedSteps.length ? ` مراحلی که نگذرانده است: ${stepNames(failedSteps)}.` : ''}${score != null ? ` امتیاز ریسک بررسی کلاهبرداری آن ${faNumber(score)} از ۱۰۰ است (${levelLabel}).` : ''} بررسی‌های خودکار ریسک را کم می‌کنند اما تضمین امنیت نیستند؛ همیشه پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق ربات را با صفحه اپ در مینی‌بازار تطبیق دهید.`
      : `${name} (@${app.username}) در مینی‌بازار فهرست شده است و نشان تأیید مینی‌بازار را ${app.verified ? 'دارد' : 'ندارد'}. نتیجه مراحل تیک سبز امنیتی از داده زنده محاسبه می‌شود؛ برای دیدن نتیجه فعلی، بررسی تعاملی را اجرا کنید. بررسی‌های خودکار ریسک را کم می‌کنند اما تضمین امنیت نیستند؛ همیشه پیش از پرداخت یا وصل کردن کیف پول، نام کاربری دقیق ربات را با صفحه اپ در مینی‌بازار تطبیق دهید.`;
    return [
      { q: `آیا ${name} امن است؟`, a: verdict },
      { q: 'تیک سبز امنیتی یعنی چه؟', a: `اپی تیک سبز امنیتی می‌گیرد که هر شش مرحله بررسی امنیتی مینی‌بازار را بگذراند: ${SECURITY_STEP_KEYS.map((key) => gt('fa', `security.step.${key}`)).join('؛ ')}. ${sec ? (sec.greenCheck ? `${name} در حال حاضر تیک سبز امنیتی دارد.` : `${name} در حال حاضر تیک سبز امنیتی ندارد، چون همه مراحل را نگذرانده است.`) : ''} تیک سبز بر اساس بررسی‌های خودکار است و تضمین امنیت نیست.` },
      { q: 'بررسی کلاهبرداری مینی‌بازار چطور کار می‌کند؟', a: 'ابزار بررسی کلاهبرداری نام کاربری ربات یا لینک مینی‌اپ را با فهرست اپ‌های مینی‌بازار، گزارش‌های کلاهبرداری تأییدشده و نام‌های برندهای شناخته‌شده مقایسه می‌کند و امتیاز ریسک ۰ تا ۱۰۰ با عوامل توضیح‌دهنده می‌دهد. سابقه اپ در مینی‌بازار و تیک سبز امتیاز را پایین می‌آورد و شباهت نزدیک به نام اپ یا برند دیگر آن را بالا می‌برد.' },
      { q: `پیش از پرداخت در ${name} چه چیزی را بررسی کنم؟`, a: `نام کاربری دقیق ربات باید @${app.username} باشد؛ اپ را فقط از لینک رسمی صفحه ${name} در مینی‌بازار باز کنید، به نام‌های شبیه با یک حرف اضافه اعتماد نکنید و اگر اپ عبارت بازیابی یا کلید خصوصی خواست، فوراً خارج شوید.` },
      { q: `اگر ${name} عبارت بازیابی کیف پول خواست چه کار کنم؟`, a: 'فوراً اپ را ببندید؛ هیچ مینی‌اپ سالمی عبارت بازیابی یا کلید خصوصی نمی‌خواهد. حساب را در تلگرام گزارش و بلاک کنید و در صفحه بررسی کلاهبرداری مینی‌بازار هم گزارش ثبت کنید تا بقیه کاربران هشدار بگیرند.' },
    ];
  }
  if (locale === 'ar') {
    const verdict = sec
      ? `${name} (@${app.username}) مدرج في ميني بازار واجتاز ${arNumber(passedSteps.length)} من ${arNumber(sec.steps.length)} فحوص أمنية آلية: ${stepNames(passedSteps)}.${failedSteps.length ? ` المراحل التي لم يجتزها: ${stepNames(failedSteps)}.` : ''}${score != null ? ` درجة خطر فحص الاحتيال له ${arNumber(score)} من ١٠٠ (${levelLabel}).` : ''} الفحوص الآلية تقلّل الخطر لكنها ليست ضمانًا للأمان؛ طابِق دائمًا اسم مستخدم البوت الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع أو ربط محفظتك.`
      : `${name} (@${app.username}) مدرج في ميني بازار و${app.verified ? 'يحمل' : 'لا يحمل'} شارة توثيق ميني بازار. تُحسب نتيجة مراحل العلامة الخضراء الأمنية من البيانات الحيّة؛ شغّل الفحص التفاعلي لمشاهدة النتيجة الحالية. الفحوص الآلية تقلّل الخطر لكنها ليست ضمانًا للأمان؛ طابِق دائمًا اسم مستخدم البوت الدقيق مع صفحة التطبيق في ميني بازار قبل الدفع أو ربط محفظتك.`;
    return [
      { q: `هل ${name} آمن؟`, a: verdict },
      { q: 'ماذا تعني العلامة الخضراء الأمنية؟', a: `يحصل التطبيق على العلامة الخضراء الأمنية عندما يجتاز مراحل فحص ميني بازار الأمني الستّ كلّها: ${SECURITY_STEP_KEYS.map((key) => gt('ar', `security.step.${key}`)).join('؛ ')}. ${sec ? (sec.greenCheck ? `${name} يحمل حاليًا العلامة الخضراء الأمنية.` : `${name} لا يحمل حاليًا العلامة الخضراء الأمنية لأنه لم يجتز جميع المراحل.`) : ''} العلامة الخضراء مبنية على فحوص آلية وليست ضمانًا للأمان.` },
      { q: 'كيف يعمل فحص الاحتيال في ميني بازار؟', a: 'تقارن أداة فحص الاحتيال اسم مستخدم البوت أو رابط التطبيق المصغّر بقائمة تطبيقات ميني بازار وتقارير الاحتيال المؤكّدة وأسماء العلامات المعروفة، وتعطي درجة خطر من ٠ إلى ١٠٠ مع عوامل مفسّرة. سجلّ التطبيق في ميني بازار والعلامة الخضراء يخفضان الدرجة، والتشابه القريب مع اسم تطبيق أو علامة أخرى يرفعها.' },
      { q: `ما الذي أتحقّق منه قبل الدفع في ${name}؟`, a: `يجب أن يكون اسم مستخدم البوت الدقيق @${app.username}؛ افتح التطبيق فقط من الرابط الرسمي في صفحة ${name} في ميني بازار، ولا تثق بالأسماء المشابهة مع حرف زائد، وإن طلب التطبيق عبارة الاسترداد أو المفتاح الخاص فاخرج فورًا.` },
      { q: `ماذا أفعل إن طلب ${name} عبارة استرداد محفظتي؟`, a: 'أغلق التطبيق فورًا؛ لا يطلب أي تطبيق مصغّر سليم عبارة الاسترداد أو المفتاح الخاص. أبلغ عن الحساب في تيليغرام واحظره، وسجّل تقريرًا أيضًا في صفحة فحص الاحتيال في ميني بازار ليُحذَّر بقية المستخدمين.' },
    ];
  }
  const verdict = sec
    ? `${name} (@${app.username}) is listed on MiniBazaar and passed ${passedSteps.length} of ${sec.steps.length} automated security checks: ${stepNames(passedSteps).replaceAll('؛ ', '; ')}.${failedSteps.length ? ` Checks it has not passed: ${stepNames(failedSteps).replaceAll('؛ ', '; ')}.` : ''}${score != null ? ` Its scam-check risk score is ${score} out of 100 (${levelLabel}).` : ''} Automated checks reduce risk but never guarantee safety; always match the bot’s exact username against its MiniBazaar app page before paying or connecting a wallet.`
    : `${name} (@${app.username}) is listed on MiniBazaar and ${app.verified ? 'holds' : 'does not hold'} the MiniBazaar verified badge. Its green-check step results are computed from live data; run the interactive check for the current verdict. Automated checks reduce risk but never guarantee safety; always match the bot’s exact username against its MiniBazaar app page before paying or connecting a wallet.`;
  return [
    { q: `Is ${name} safe?`, a: verdict },
    { q: 'What does the security green check mean?', a: `An app earns the security green check only when it passes all six MiniBazaar security steps: ${SECURITY_STEP_KEYS.map((key) => gt('en', `security.step.${key}`)).join('; ')}. ${sec ? (sec.greenCheck ? `${name} currently holds the security green check.` : `${name} does not currently hold the security green check, because it has not passed every step.`) : ''} The green check is based on automated checks and is not a safety guarantee.` },
    { q: 'How does the MiniBazaar scam check work?', a: 'The scam-check tool compares a bot username or Mini App link against the MiniBazaar catalog, confirmed scam reports, and well-known brand usernames, and returns a risk score from 0 to 100 with explainable factors. The app’s MiniBazaar record and green check lower the score, while a close-but-not-exact match with another app or brand raises it.' },
    { q: `What should I verify before paying in ${name}?`, a: `The bot’s exact username must be @${app.username}; open the app only from the official link on the ${name} MiniBazaar page, do not trust look-alike names with one extra letter, and leave immediately if the app asks for a recovery phrase or private key.` },
    { q: `What if ${name} asks for my wallet recovery phrase?`, a: 'Close the app immediately; no legitimate Mini App ever asks for a recovery phrase or private key. Report and block the account in Telegram, and file a report on the MiniBazaar scam-check page so other users are warned.' },
  ];
}

function rankedListItems(list, locale) {
  return list.map((app) => appListItem(app, locale)).join('\n');
}

for (const locale of ['fa', 'ar', 'en']) {
  const c = COPY[locale];
  const prefix = localePrefix(locale);
  const num = NUM[locale];
  const brand = BRAND[locale];
  const homePath = HOME_PATH[locale];
  const localeApps = appsForLocale(locale);
  const ranked = rankedApps(locale);
  const top10 = ranked.slice(0, 10);
  const greenApps = localeApps.filter((app) => securityOf(app)?.greenCheck);
  const verifiedApps = localeApps.filter((app) => app.verified);
  const trustList = greenApps.length ? greenApps : verifiedApps;
  const mostUsers = [...localeApps].sort((a, b) => (b.monthlyUsers || 0) - (a.monthlyUsers || 0)).slice(0, 5);
  const chartsFaq = chartsFaqs(locale);

  /* ---- /charts ---- */
  const chartsPath = `${prefix}/charts`;
  const chartsBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: c.charts, path: chartsPath }], locale)}
<h1>${esc(c.chartsH1)}</h1>
<p>${esc(c.chartsIntro)}</p>
<h2>${esc(c.topOverall)}</h2>
<ol>
${rankedListItems(top10, locale)}
</ol>
<h2>${esc(c.byCategory)}</h2>
${categoriesForLocale(locale)
  .map((cat) => {
    const list = ranked.filter((app) => app.category === cat.name).slice(0, 5);
    if (!list.length) return '';
    return `<h3><a href="${prefix}/category/${cat.slug}">${esc(categoryDisplayName(cat, locale))}</a></h3>\n<ol>\n${rankedListItems(list, locale)}\n</ol>`;
  })
  .join('\n')}
<h2>${esc(greenApps.length ? c.greenList : c.verifiedList)}</h2>
<ul>
${rankedListItems(trustList, locale)}
</ul>
<h2>${esc(c.mostUsers)}</h2>
<ol>
${mostUsers.map((app) => `<li><a href="${prefix}/app/${app.slug}"><strong>${esc(appDisplayName(app, locale))}</strong></a> — ${num(app.monthlyUsers)}</li>`).join('\n')}
</ol>
<h2>${esc(c.methodology)}</h2>
<p>${esc(c.methodologyP)}</p>
${faqBody(locale, chartsFaq, c.faqHeading)}
<p><a href="${prefix}/browse">${locale === 'ar' ? 'جميع التطبيقات المصغّرة' : locale === 'en' ? 'All Mini Apps' : 'همه مینی‌اپ‌ها'}</a> · <a href="${prefix}/scam-check">${esc(c.scamCheck)}</a> · <a href="${prefix}/trust">${esc(c.trust)}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
  writeShell(
    chartsPath,
    buildShell({
      path: chartsPath,
      locale,
      title: c.chartsTitle,
      description: c.chartsDesc(num(localeApps.length)),
      body: chartsBody,
      jsonLd: [
        itemList(c.topOverall, top10, chartsPath, locale),
        faqPageLd(locale, chartsFaq),
        breadcrumbs([{ name: brand, path: homePath }, { name: c.charts, path: chartsPath }]),
      ],
    }),
  );

  /* ---- /check/<slug> per catalog app ---- */
  for (const app of apps) {
    const name = appDisplayName(app, locale);
    const cat = categoryByName.get(app.category);
    const catPath = cat ? `${prefix}/category/${cat.slug}` : `${prefix}/browse`;
    const path = `${prefix}/check/${app.slug}`;
    const sec = securityOf(app);
    const passedCount = sec ? sec.steps.filter((step) => step.passed).length : 0;
    const score = app.scamCheck?.score;
    const levelKey = app.scamCheck?.level === 'confirmed-scam' ? 'confirmed' : app.scamCheck?.level;
    const levelLabel = levelKey ? gt(locale, `scam.level.${levelKey}`) : '';
    const verdictShort = sec
      ? locale === 'fa'
        ? `${faNumber(passedCount)} از ${faNumber(sec.steps.length)} بررسی امنیتی خودکار را گذرانده است${sec.greenCheck ? ' و تیک سبز امنیتی دارد' : ' و تیک سبز امنیتی ندارد'}.`
        : locale === 'ar'
          ? `اجتاز ${arNumber(passedCount)} من ${arNumber(sec.steps.length)} فحوص أمنية آلية${sec.greenCheck ? ' ويحمل العلامة الخضراء الأمنية' : ' ولا يحمل العلامة الخضراء الأمنية'}.`
          : `Passed ${passedCount} of ${sec.steps.length} automated security checks${sec.greenCheck ? ' and holds the security green check' : ' and does not hold the security green check'}.`
      : locale === 'fa'
        ? 'در کاتالوگ مینی‌بازار فهرست شده است؛ نتیجه زنده مراحل امنیتی را با بررسی تعاملی ببینید.'
        : locale === 'ar'
          ? 'مدرج في كتالوج ميني بازار؛ شاهد نتيجة مراحل الأمان الحيّة بالفحص التفاعلي.'
          : 'Listed in the MiniBazaar catalog; run the interactive check for the live security-step verdict.';
    const stepsBody = sec
      ? `<h2>${esc(c.stepsHeading)}</h2>\n<ul>\n${sec.steps.map((step) => `<li>${step.passed ? '✓' : '✗'} ${esc(gt(locale, `security.step.${step.key}`))} — ${step.passed ? esc(c.passed) : esc(c.failed)}</li>`).join('\n')}\n</ul>`
      : `<h2>${esc(c.stepsHeading)}</h2>\n<ul>\n${SECURITY_STEP_KEYS.map((key) => `<li>${esc(gt(locale, `security.step.${key}`))}</li>`).join('\n')}\n</ul>\n<p>${esc(c.greenUnknown)}.</p>`;
    const similar = relatedApps(app).slice(0, 3);
    const faqs = checkFaqs(locale, app);
    const body = `
${breadcrumbNav([
  { name: brand, path: homePath },
  { name: c.scamCheck, path: `${prefix}/scam-check` },
  { name, path },
], locale)}
<h1>${esc(c.checkH1(name))}</h1>
<p>${esc(verdictShort)}</p>
<h2>${esc(c.verdictHeading)}</h2>
<dl>
<dt>${esc(c.catalogStatus)}</dt><dd>${esc(c.listed)} — <a href="${prefix}/app/${app.slug}">${esc(c.viewApp(name))}</a></dd>
<dt>${esc(c.username)}</dt><dd>@${esc(app.username)}</dd>
<dt>${esc(c.verifiedBadge)}</dt><dd>${app.verified ? esc(c.yes) : esc(c.no)}</dd>
<dt>${esc(c.greenCheck)}</dt><dd>${sec ? (sec.greenCheck ? esc(c.greenEarned) : esc(c.greenNotEarned)) : esc(c.greenUnknown)}</dd>
${score != null ? `<dt>${esc(c.riskScore)}</dt><dd>${num(score)} / 100 (${esc(levelLabel)})</dd>` : ''}
<dt>${esc(c.category)}</dt><dd><a href="${catPath}">${esc(categoryDisplayName(cat, locale))}</a></dd>
${app.developer ? `<dt>${esc(c.developer)}</dt><dd><a href="${prefix}/developer/${developerSlugOf(app)}">${esc(app.developer)}</a></dd>` : ''}
${app.reviewCount > 0 && app.reviewAverage ? `<dt>${locale === 'ar' ? 'تقييم المستخدمين' : locale === 'en' ? 'User rating' : 'امتیاز کاربران'}</dt><dd>${num(app.reviewAverage)} / 5 (${num(app.reviewCount)})</dd>` : ''}
</dl>
${stepsBody}
<p>${esc(app.shortFa)}</p>
<p><a href="${prefix}/app/${app.slug}">${esc(c.viewApp(name))}</a> · <a href="${prefix}/scam-check">${esc(c.runLiveCheck)}</a> · <a href="${catPath}">${esc(categoryDisplayName(cat, locale))}</a></p>
<p>${esc(c.disclaimer)}</p>
${faqBody(locale, faqs, c.faqHeading)}
<h2>${esc(c.similarChecks)}</h2>
<ul>
${similar.map((rel) => `<li><a href="${prefix}/check/${rel.slug}">${esc(c.checkH1(appDisplayName(rel, locale)))}</a> — <a href="${prefix}/app/${rel.slug}">${esc(appDisplayName(rel, locale))}</a></li>`).join('\n')}
</ul>
<p><a href="${prefix}/trust">${esc(c.trust)}</a> · <a href="${prefix}/charts">${esc(c.charts)}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
    writeShell(
      path,
      buildShell({
        path,
        locale,
        hreflangLocales: appHreflang(app),
        robots: appRobots(app, locale),
        title: c.checkTitle(name),
        description: truncate(c.checkDesc(name, verdictShort), 160),
        body,
        ogType: 'article',
        ogImage: appOgImage(app),
        jsonLd: [
          appSchema(app, locale),
          faqPageLd(locale, faqs),
          breadcrumbs([
            { name: brand, path: homePath },
            { name: c.scamCheck, path: `${prefix}/scam-check` },
            { name, path },
          ]),
        ],
      }),
    );
  }

  /* ---- /trust ---- */
  const trustPath = `${prefix}/trust`;
  const stats = data.trustStats || {};
  const statValue = (...keys) => {
    for (const key of keys) {
      if (typeof stats[key] === 'number') return stats[key];
    }
    return null;
  };
  const screened = statValue('appsScreened', 'screened', 'submissionsScreened', 'totalSubmissions');
  const rejected = statValue('scamsRejected', 'rejected', 'submissionsRejected', 'rejectedSubmissions');
  const checksRun = statValue('checksRun', 'scamChecks', 'scamChecksRun', 'totalChecks');
  const reportsConfirmed = statValue('reportsConfirmed', 'confirmedReports', 'scamReportsConfirmed');
  const globalApps = statValue('globalApps');
  /* Trust denominators are global (all languages), matching the
   * global apps-listed count and the SPA Trust page: per-locale
   * green/verified counts beside a global listed count understated
   * coverage (fa 49/ar 39/en 92 vs 139 global). */
  const globalGreen = statValue('greenCheckCount') ??
    apps.filter((app) => securityOf(app)?.greenCheck).length;
  const globalVerified = statValue('identityVerifiedCount') ??
    apps.filter((app) => app.verified).length;
  const trustCounters = [
    [c.appsListed, apps.length],
    [c.categoriesCount, categories.length],
    ...(globalGreen ? [[c.greenCount, globalGreen]] : []),
    [c.verifiedCount, globalVerified],
    ...(globalApps != null ? [[c.globalApps, globalApps]] : []),
    ...(screened != null ? [[c.screened, screened]] : []),
    ...(rejected != null ? [[c.rejected, rejected]] : []),
    ...(checksRun != null ? [[c.checksRun, checksRun]] : []),
    ...(reportsConfirmed != null ? [[c.reportsConfirmed, reportsConfirmed]] : []),
  ];
  const trustFaq = trustFaqs(locale);
  const trustBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: c.trust, path: trustPath }], locale)}
<h1>${esc(c.trustH1)}</h1>
<p>${locale === 'fa' ? 'مینی‌بازار بازار مینی‌اپ برای کاربران ایرانی و عربی است و اعتماد، محصول اصلی آن است: هر مینی‌اپ و ربات پیش از انتشار از بررسی امنیتی عبور می‌کند، ثبت‌های دارای الگوی کلاهبرداری و درینر به‌صورت خودکار رد می‌شوند و تیک سبز امنیتی از داده زنده محاسبه می‌شود تا یک گزارش تأییدشده آن را فوراً بردارد. این صفحه روش بررسی، مراحل تیک سبز و آمار بازار را شفاف نشان می‌دهد.' : locale === 'ar' ? 'ميني بازار سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين، والثقة هي منتجه الأساسي: يجتاز كل تطبيق مصغّر وبوت مراجعة أمنية قبل النشر، وتُرفض الإضافات ذات أنماط الاحتيال وبرمجيات السرقة آليًا، وتُحسب العلامة الخضراء الأمنية من البيانات الحيّة بحيث يزيلها تقرير مؤكّد واحد فورًا. تعرض هذه الصفحة منهجية الفحص ومراحل العلامة الخضراء وإحصاءات السوق بشفافية.' : 'MiniBazaar is the Mini App marketplace for Persian and Arabic users, and trust is its core product: every Mini App and bot passes a security review before listing, submissions with scam and drainer patterns are rejected automatically, and the security green check is computed from live data so one confirmed report removes it immediately. This page explains the screening method, the green-check steps, and the marketplace’s numbers.'}</p>
<h2>${locale === 'fa' ? 'آمار اعتماد مینی‌بازار' : locale === 'ar' ? 'إحصاءات ثقة ميني بازار' : 'MiniBazaar trust numbers'}</h2>
<dl>
${trustCounters.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${num(value)}</dd>`).join('\n')}
</dl>
<p>${esc(c.snapshotNote)}</p>
<h2>${esc(c.stepsHeading)}</h2>
<ol>
${SECURITY_STEP_KEYS.map((key) => `<li>${esc(gt(locale, `security.step.${key}`))}</li>`).join('\n')}
</ol>
<p>${locale === 'fa' ? 'اپی که هر شش مرحله را بگذراند تیک سبز امنیتی می‌گیرد. نتیجه هر اپ را می‌توانید در صفحه بررسی امنیت همان اپ ببینید و هر نام کاربری مشکوکی را با ابزار بررسی کلاهبرداری چک کنید.' : locale === 'ar' ? 'يحصل التطبيق الذي يجتاز المراحل الستّ كلّها على العلامة الخضراء الأمنية. يمكنك مشاهدة نتيجة كل تطبيق في صفحة فحص أمانه، وفحص أي اسم مستخدم مشبوه بأداة فحص الاحتيال.' : 'An app that passes all six steps earns the security green check. You can see every app’s result on its own safety-check page and verify any suspicious username with the scam-check tool.'}</p>
<p><a href="${prefix}/scam-check">${esc(c.runLiveCheck)}</a> · <a href="${prefix}/charts">${esc(c.charts)}</a> · <a href="${prefix}/guides/stay-safe">${esc(gt(locale, 'guides.safe.short'))}</a></p>
<h2>${esc(gt(locale, 'trust.packageTitle'))}</h2>
<p>${esc(gt(locale, 'trust.packageText'))}</p>
<h3>${esc(gt(locale, 'trust.operatorTitle'))}</h3><p>${esc(gt(locale, 'trust.operatorText'))}</p>
<h3>${esc(gt(locale, 'trust.microsoftTitle'))}</h3><p>${esc(gt(locale, 'trust.microsoftText'))} <a href="https://apps.microsoft.com/detail/9N6Z2S5SLPS6">${esc(gt(locale, 'trust.microsoftLink'))}</a></p>
<h3>${esc(gt(locale, 'trust.stripeTitle'))}</h3><p>${esc(gt(locale, 'trust.stripeText'))}</p>
<h3>${esc(gt(locale, 'trust.engineeringTitle'))}</h3><p>${esc(gt(locale, 'trust.engineeringText'))} <a href="https://scorecard.dev/viewer/?uri=github.com/minibazaar/persian-miniapp-marketplace">OpenSSF Scorecard</a> · <a href="https://github.com/minibazaar/persian-miniapp-marketplace/actions">${esc(gt(locale, 'trust.githubLink'))}</a></p>
<h3>${esc(gt(locale, 'trust.auditTitle'))}</h3><p>${esc(gt(locale, 'trust.auditText'))}</p>
<h3>${esc(gt(locale, 'trust.reportTitle'))}</h3><p>${esc(gt(locale, 'trust.reportText'))} <a href="/.well-known/security.txt">${esc(gt(locale, 'trust.securityTxtLink'))}</a></p>
<h2>${esc(gt(locale, 'trust.valuesTitle'))}</h2>
<p>${esc(gt(locale, 'trust.valuesText'))}</p>
<ul>${[1,2,3,4].map((n) => `<li><strong>${esc(gt(locale, `trust.value${n}Title`))}</strong> — ${esc(gt(locale, `trust.value${n}Text`))}</li>`).join('\n')}</ul>
<h2>${esc(gt(locale, 'trust.statusesTitle'))}</h2>
<p>${esc(gt(locale, 'trust.statusesText'))}</p>
<dl>${['identity','security','unverified','warning'].map((k) => `<dt>${esc(gt(locale, `trust.status.${k}`))}</dt><dd>${esc(gt(locale, `trust.status.${k}Def`))}</dd>`).join('\n')}</dl>
<h2>${esc(gt(locale, 'trust.layersTitle'))}</h2>
<ol>${[1,2,3,4,5,6].map((n) => `<li>${esc(gt(locale, `trust.layer${n}`))}</li>`).join('\n')}</ol>
<h2>${esc(gt(locale, 'trust.ruleTitle'))}</h2>
<p>${esc(gt(locale, 'trust.ruleText'))}</p>
<h2>${esc(gt(locale, 'trust.verdictsTitle'))}</h2>
<dl>${['unknown','low','risk','confirmed'].map((k) => `<dt>${esc(gt(locale, `trust.verdict.${k}`))}</dt><dd>${esc(gt(locale, `trust.verdict.${k}Def`))}</dd>`).join('\n')}</dl>
<h2>${esc(gt(locale, 'trust.evidenceTitle'))}</h2>
<p>${esc(gt(locale, 'trust.evidenceText'))}</p>
<h2>${esc(gt(locale, 'trust.appealTitle'))}</h2>
<p>${esc(gt(locale, 'trust.appealText'))}</p>
${faqBody(locale, trustFaq, c.faqHeading)}
<p><a href="${prefix}/browse">${locale === 'ar' ? 'جميع التطبيقات المصغّرة' : locale === 'en' ? 'All Mini Apps' : 'همه مینی‌اپ‌ها'}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
  writeShell(
    trustPath,
    buildShell({
      path: trustPath,
      locale,
      title: c.trustTitle,
      description: c.trustDesc,
      body: trustBody,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: c.trustH1,
          url: canonUrl(trustPath),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: `${SITE}${homePath}` },
          about: { '@type': 'Organization', name: brand, url: SITE },
        },
        faqPageLd(locale, trustFaq),
        breadcrumbs([{ name: brand, path: homePath }, { name: c.trust, path: trustPath }]),
      ],
    }),
  );

  /* ---- /finder ---- */
  const finderPath = `${prefix}/finder`;
  const finderBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: gt(locale, 'finder.title'), path: finderPath }], locale)}
<h1>${esc(gt(locale, 'finder.title'))}</h1>
<p>${esc(gt(locale, 'finder.subtitle'))}</p>
<p><a href="${prefix}/trust">${esc(gt(locale, 'trust.title'))}</a> · <a href="${prefix}/browse">${esc(gt(locale, 'footer.discoverAll'))}</a></p>`;
  writeShell(
    finderPath,
    buildShell({
      path: finderPath,
      locale,
      title: `${gt(locale, 'finder.title')} | ${brand}`,
      description: gt(locale, 'finder.subtitle').slice(0, 155),
      body: finderBody,
      jsonLd: [
        { '@context': 'https://schema.org', '@type': 'WebPage', name: gt(locale, 'finder.title'), url: canonUrl(finderPath), inLanguage: locale, isPartOf: { '@type': 'WebSite', name: brand, url: `${SITE}${homePath}` } },
        breadcrumbs([{ name: brand, path: homePath }, { name: gt(locale, 'finder.title'), path: finderPath }]),
      ],
    }),
  );

  /* ---- /developers + /developer/<slug> ---- */
  const developersPath = `${prefix}/developers`;
  const devFaq = [
    { q: gt(locale, 'developers.freeTitle'), a: gt(locale, 'developers.freeText') },
    { q: gt(locale, 'developers.secNotTitle'), a: gt(locale, 'developers.secNotText') },
    { q: gt(locale, 'developers.howTitle'), a: `${gt(locale, 'developers.how1Title')}: ${gt(locale, 'developers.how1Text')} ${gt(locale, 'developers.how2Title')}: ${gt(locale, 'developers.how2Text')} ${gt(locale, 'developers.how3Title')}: ${gt(locale, 'developers.how3Text')} ${gt(locale, 'developers.how4Title')}: ${gt(locale, 'developers.how4Text')}` },
  ];
  const devTierLine = (nameKey, priceKey, featureKeys) =>
    `<li><strong>${esc(gt(locale, nameKey))}</strong> — ${esc(gt(locale, priceKey))}: ${featureKeys.map((key) => esc(gt(locale, key))).join('؛ ')}</li>`;
  const developersBody = `
${breadcrumbNav([{ name: brand, path: homePath }, { name: c.developers, path: developersPath }], locale)}
<h1>${esc(c.developersH1)}</h1>
<p>${esc(gt(locale, 'developers.heroText'))}</p>
<p><a href="${prefix}/submit">${esc(gt(locale, 'developers.ctaSubmit'))}</a> · <a href="${prefix}/my-apps">${esc(gt(locale, 'developers.ctaPanel'))}</a></p>
<h2>${esc(gt(locale, 'developers.howTitle'))}</h2>
<p>${esc(gt(locale, 'developers.howText'))}</p>
<ol>
<li><strong>${esc(gt(locale, 'developers.how1Title'))}</strong> — ${esc(gt(locale, 'developers.how1Text'))}</li>
<li><strong>${esc(gt(locale, 'developers.how2Title'))}</strong> — ${esc(gt(locale, 'developers.how2Text'))}</li>
<li><strong>${esc(gt(locale, 'developers.how3Title'))}</strong> — ${esc(gt(locale, 'developers.how3Text'))}</li>
<li><strong>${esc(gt(locale, 'developers.how4Title'))}</strong> — ${esc(gt(locale, 'developers.how4Text'))}</li>
</ol>
<h2>${esc(gt(locale, 'developers.freeTitle'))}</h2>
<p>${esc(gt(locale, 'developers.freeText'))}</p>
<h2>${esc(gt(locale, 'developers.secTitle'))}</h2>
<p>${esc(gt(locale, 'developers.secText'))}</p>
<h3>${esc(gt(locale, 'developers.secVerifiesTitle'))}</h3>
<ul>
${['link_valid', 'scan_clean', 'bot_verified', 'no_reports', 'no_impersonation', 'screenshots_valid'].map((key) => `<li><strong>${esc(gt(locale, `trust.step.${key}.title`))}</strong> — ${esc(gt(locale, `security.step.${key}`))}</li>`).join('\n')}
</ul>
<h3>${esc(gt(locale, 'developers.secNotTitle'))}</h3>
<p>${esc(gt(locale, 'developers.secNotText'))}</p>
<p><a href="${prefix}/trust">${esc(gt(locale, 'developers.secLink'))}</a></p>
<h2>${esc(gt(locale, 'developers.analyticsTitle'))}</h2>
<p>${esc(gt(locale, 'developers.analyticsText'))} ${esc(gt(locale, 'developers.analyticsSoon'))}.</p>
<h2>${esc(gt(locale, 'developers.pkgTitle'))}</h2>
<p>${esc(gt(locale, 'developers.pkgText'))}</p>
<ul>
${devTierLine('developers.tierFreeName', 'developers.tierFreePrice', ['developers.tierFreeF1', 'developers.tierFreeF2', 'developers.tierFreeF3', 'developers.tierFreeF4'])}
${devTierLine('developers.tierProName', 'developers.tierProPrice', ['developers.tierProF1', 'developers.tierProF2', 'developers.tierProF3'])}
${devTierLine('developers.tierBizName', 'developers.tierBizPrice', ['developers.tierBizF1', 'developers.tierBizF2', 'developers.tierBizF3', 'developers.tierBizF4'])}
</ul>
<p>${esc(gt(locale, 'developers.pkgNote'))}</p>
<p><a href="${prefix}/promote">${esc(gt(locale, 'developers.tierProCta'))}</a> · <a href="${prefix}/audit">${esc(gt(locale, 'developers.tierBizCta'))}</a> · <a href="${prefix}/pricing">${esc(gt(locale, 'footer.pricing'))}</a></p>
<h2>${esc(gt(locale, 'developers.dirTitle'))}</h2>
<p>${esc(gt(locale, 'developers.subtitle').replace('{count}', num(developers.length)))}</p>
<ul>
${developers.map((dev) => `<li><a href="${prefix}/developer/${dev.slug}"><strong>${esc(locale === 'en' ? dev.nameEn || dev.name : dev.name)}</strong></a> — ${num(dev.appSlugs.length)} ${locale === 'ar' ? 'تطبيقًا مصغّرًا' : locale === 'en' ? 'Mini Apps' : 'مینی‌اپ'}</li>`).join('\n')}
</ul>
${faqBody(locale, devFaq, c.faqHeading)}
<p><a href="${prefix}/submit">${esc(gt(locale, 'footer.submitNew'))}</a> · <a href="${prefix}/charts">${esc(c.charts)}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
  writeShell(
    developersPath,
    buildShell({
      path: developersPath,
      locale,
      title: c.developersTitle,
      description: c.developersDesc,
      body: developersBody,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: c.developersH1,
          url: canonUrl(developersPath),
          inLanguage: locale,
          numberOfItems: developers.length,
          itemListElement: developers.map((dev, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: locale === 'en' ? dev.nameEn || dev.name : dev.name,
            url: canonUrl(`${prefix}/developer/${dev.slug}`),
          })),
        },
        faqPageLd(locale, devFaq),
        breadcrumbs([{ name: brand, path: homePath }, { name: c.developers, path: developersPath }]),
      ],
    }),
  );

  for (const dev of developers) {
    const devApps = dev.appSlugs.map((slug) => appBySlug.get(slug)).filter(Boolean);
    /* SEO: a developer profile is only an indexable equivalent in
     * locales where the developer actually has supported apps. */
    const devLocales = ['fa', 'ar', 'en'].filter((loc) => devApps.some((app) => appSupports(app, loc)));
    const devLocaleApps = devApps.filter((app) => appSupports(app, locale));
    const devName = locale === 'en' ? dev.nameEn || dev.name : dev.name;
    const path = `${prefix}/developer/${dev.slug}`;
    const telegramUrl = dev.telegram
      ? dev.telegram.startsWith('http')
        ? dev.telegram
        : `https://t.me/${dev.telegram.replace(/^@/, '')}`
      : '';
    const sameAs = [...(telegramUrl ? [telegramUrl] : []), ...(dev.website ? [dev.website] : [])];
    const devCategories = [...new Set(devApps.map((app) => app.category))]
      .map((name) => categoryByName.get(name))
      .filter(Boolean);
    const body = `
${breadcrumbNav([
  { name: brand, path: homePath },
  { name: c.developers, path: developersPath },
  { name: devName, path },
], locale)}
<h1>${esc(devName)}</h1>
<p>${esc(c.devIntro(devName, num(devApps.length)))}</p>
${dev.bio ? `<p>${esc(dev.bio)}</p>` : ''}
<h2>${esc(c.devApps(devName))}</h2>
<ul>
${(devLocaleApps.length ? devLocaleApps : devApps).map((app) => appListItem(app, locale)).join('\n')}
</ul>
${telegramUrl ? `<p><a href="${esc(telegramUrl)}" rel="noopener">${locale === 'ar' ? 'تيليغرام المطوّر' : locale === 'en' ? 'Developer on Telegram' : 'تلگرام توسعه‌دهنده'}</a></p>` : ''}
${devCategories.length ? `<h2>${esc(c.category)}</h2>\n<ul>\n${devCategories.map((cat) => `<li><a href="${prefix}/category/${cat.slug}">${esc(categoryDisplayName(cat, locale))}</a></li>`).join('\n')}\n</ul>` : ''}
<p><a href="${developersPath}">${esc(c.developers)}</a> · <a href="${prefix}/charts">${esc(c.charts)}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
    writeShell(
      path,
      buildShell({
        path,
        locale,
        hreflangLocales: devLocales,
        robots: devLocaleApps.length ? undefined : 'noindex,follow',
        title:
          locale === 'fa'
            ? `${devName}؛ توسعه‌دهنده مینی‌اپ تلگرام | مینی‌بازار`
            : locale === 'ar'
              ? `${devName}؛ مطوّر تطبيقات تيليغرام المصغّرة | ميني بازار`
              : `${devName} — Telegram Mini App Developer | MiniBazaar`,
        description: truncate(c.devIntro(devName, num(devApps.length)), 160),
        body,
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': dev.type === 'person' ? 'Person' : 'Organization',
            name: devName,
            url: canonUrl(path),
            ...(dev.bio ? { description: dev.bio } : {}),
            ...(sameAs.length ? { sameAs } : {}),
          },
          itemList(c.devApps(devName), devApps, path, locale),
          breadcrumbs([
            { name: brand, path: homePath },
            { name: c.developers, path: developersPath },
            { name: devName, path },
          ]),
        ],
      }),
    );
  }

  /* ---- private/thin: /wishlist, /search, bare /check (noindex) ---- */
  writeShell(
    `${prefix}/wishlist`,
    buildShell({
      path: `${prefix}/wishlist`,
      locale,
      title: c.wishlistTitle,
      description: c.wishlistTitle,
      body: `<h1>${esc(c.wishlistTitle)}</h1>\n<p><a href="${prefix}/browse">${locale === 'ar' ? 'جميع التطبيقات المصغّرة' : locale === 'en' ? 'All Mini Apps' : 'همه مینی‌اپ‌ها'}</a></p>`,
      robots: 'noindex,nofollow',
    }),
  );
  writeShell(
    `${prefix}/search`,
    buildShell({
      path: `${prefix}/search`,
      locale,
      title: c.searchTitle,
      description: c.searchTitle,
      // Direct search deep links (/search?q=…) paint this shell
      // first: a bare heading read as a blank main. The loading
      // line is honest (results are query-specific and render on
      // boot from the embedded catalog snapshot).
      body: `<h1>${esc(c.searchTitle)}</h1>\n<p aria-busy="true">${locale === 'ar' ? 'جارٍ التحميل…' : locale === 'en' ? 'Loading…' : 'در حال بارگذاری…'}</p>\n<p><a href="${prefix}/browse">${locale === 'ar' ? 'جميع التطبيقات المصغّرة' : locale === 'en' ? 'All Mini Apps' : 'همه مینی‌اپ‌ها'}</a> · <a href="${prefix}/charts">${esc(c.charts)}</a></p>`,
      robots: 'noindex,follow',
    }),
  );
  writeShell(
    `${prefix}/check`,
    buildShell({
      path: `${prefix}/check`,
      locale,
      title: c.checkTitle(locale === 'ar' ? 'بوت تيليغرام' : locale === 'en' ? 'a Telegram bot' : 'ربات تلگرام'),
      description: c.trustDesc,
      body: `<h1>${esc(c.scamCheck)}</h1>\n<p><a href="${prefix}/scam-check">${esc(c.runLiveCheck)}</a></p>`,
      robots: 'noindex,follow',
    }),
  );
}

/* ---------------- honest reviews (/reviews) ----------------
 * Editorial reviews page: shells + sitemap entries for all three
 * locales (it previously had neither, so crawlers got the SPA
 * fallback shell with home meta). Review copy is parsed from
 * src/lib/honest-reviews.ts — the same source the React page
 * renders — so static and hydrated text never drift. */
function parseHonestReviews() {
  const source = readFileSync(join(CLIENT_DIR, 'src/lib/honest-reviews.ts'), 'utf8');
  const reviews = [];
  const blockPattern =
    /slug: '([^']+)',\s*reviewedAt: '([^']+)',\s*fa: \{([\s\S]*?)\n    \},\n    en: \{([\s\S]*?)\n    \},\n    ar: \{([\s\S]*?)\n    \},/g;
  const textOf = (block) => {
    const verdict = block.match(/verdict:\s*\n?\s*'((?:[^'\\]|\\.)*)'/);
    const list = (name) => {
      const m = block.match(new RegExp(`${name}: \\[([\\s\\S]*?)\\]`));
      if (!m) return [];
      return [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((x) =>
        x[1].replaceAll("\\'", "'").replaceAll('\\u2019', '’'),
      );
    };
    return {
      verdict: verdict ? verdict[1].replaceAll("\\'", "'").replaceAll('\\u2019', '’') : '',
      pros: list('pros'),
      cons: list('cons'),
    };
  };
  let match;
  while ((match = blockPattern.exec(source)) !== null) {
    reviews.push({
      slug: match[1],
      reviewedAt: match[2],
      fa: textOf(match[3]),
      en: textOf(match[4]),
      ar: textOf(match[5]),
    });
  }
  return reviews;
}

const HONEST_REVIEWS = parseHonestReviews();
for (const locale of ['fa', 'ar', 'en']) {
  const prefix = localePrefix(locale);
  const path = `${prefix}/reviews`;
  const brand = locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار';
  const homePath = locale === 'fa' ? '/' : `/${locale}/`;
  const articles = HONEST_REVIEWS.map((review) => {
    const app = apps.find((candidate) => candidate.slug === review.slug);
    const name = app ? appDisplayName(app, locale) : review.slug;
    const text = review[locale];
    const pros = text.pros.map((pro) => `<li>${esc(pro)}</li>`).join('');
    const cons = text.cons.map((con) => `<li>${esc(con)}</li>`).join('');
    return `<article id="${esc(review.slug)}"><h2><a href="${prefix}/app/${review.slug}">${esc(name)}</a></h2><p>${esc(gt(locale, 'reviews.reviewedOn').replace('{date}', review.reviewedAt))}</p><p>${esc(text.verdict)}</p><h3>${esc(gt(locale, 'reviews.pros'))}</h3><ul>${pros}</ul><h3>${esc(gt(locale, 'reviews.cons'))}</h3><ul>${cons}</ul><p><a href="${prefix}/app/${review.slug}">${esc(gt(locale, 'reviews.viewApp'))}</a></p></article>`;
  }).join('\n');
  const body = `
${breadcrumbNav(
  [
    { name: brand, path: homePath },
    { name: gt(locale, 'reviews.title'), path },
  ],
  locale,
)}
<h1>${esc(gt(locale, 'reviews.title'))}</h1>
<p>${esc(gt(locale, 'reviews.intro'))}</p>
<p>${esc(gt(locale, 'reviews.editorialNote'))}</p>
${articles}
<h2>${esc(gt(locale, 'reviews.methodTitle'))}</h2>
<p>${esc(gt(locale, 'reviews.methodText'))}</p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale,
      title: `${gt(locale, 'reviews.title')} | ${brand}`,
      description: gt(locale, 'reviews.intro'),
      body,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: gt(locale, 'reviews.title'),
          description: gt(locale, 'reviews.intro'),
          url: canonUrl(path),
          inLanguage: locale,
          isPartOf: { '@type': 'WebSite', name: brand, url: `${SITE}${homePath}` },
        },
        breadcrumbs([
          { name: brand, path: homePath },
          { name: gt(locale, 'reviews.title'), path },
        ]),
      ],
    }),
  );
}

/* ---------------- sitemap + robots + IndexNow key ---------------- */

/* AI Tools silo removed 13 Dec 2026 (separate site later; archived in ~/workspace/projects/ai-tools-site-seed). */

function sitemapUrl({ path, lastmod, changefreq, priority, images = [] }) {
  const imageTags = images
    .map((src) => `\n    <image:image><image:loc>${SITE}${esc(src)}</image:loc></image:image>`)
    .join('');
  const faPath = path === '/ar/' || path === '/en/' ? '/' : path.startsWith('/ar/') || path.startsWith('/en/') ? path.slice(3) : path;
  const faUrl = canonUrl(faPath);
  const arUrl = canonUrl(faPath === '/' ? '/ar' : `/ar${faPath}`);
  const enUrl = canonUrl(faPath === '/' ? '/en' : `/en${faPath}`);
  /* App/check entries: alternates only for locales the app supports
   * (mirrors the head hreflang + noindex rule for fallback copies). */
  const appSlugMatch = faPath.match(/^\/(?:app|check)\/(.+)$/);
  const sitemapApp = appSlugMatch ? appBySlug.get(appSlugMatch[1]) : null;
  const devSlugMatch = faPath.match(/^\/developer\/(.+)$/);
  const sitemapDev = devSlugMatch ? developers.find((dev) => dev.slug === devSlugMatch[1]) : null;
  const altLocales = sitemapApp
    ? appHreflang(sitemapApp)
    : sitemapDev
      ? ['fa', 'ar', 'en'].filter((loc) => sitemapDev.appSlugs.some((slug) => appBySlug.get(slug) && appSupports(appBySlug.get(slug), loc)))
      : faPath === '/persian-mini-apps'
        ? ['fa', 'en']
        : faPath === '/arabic-mini-apps'
          ? ['ar', 'en']
          : faPath.startsWith('/category/')
            ? /* Only locales with apps in the category have a shell;
               * an ar alternate for entertainment/music/news was a
               * soft-404 (audit 13 Dec 2026). */
              ['fa', 'ar', 'en'].filter((loc) =>
                categories.some(
                  (cat) =>
                    cat.slug === faPath.slice('/category/'.length) &&
                    appsInCategoryForLocale(cat.name, loc).length > 0,
                ),
              )
            : ['fa', 'ar', 'en'];
  const altUrls = { fa: faUrl, ar: arUrl, en: enUrl };
  const alternates =
    altLocales.map((loc) => `\n    <xhtml:link rel="alternate" hreflang="${loc}" href="${altUrls[loc]}"/>`).join('') +
    `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${altUrls[altLocales.includes('fa') ? 'fa' : altLocales[0]]}"/>`;
  return `  <url>\n    <loc>${canonUrl(path)}</loc>${alternates}\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>${imageTags}\n  </url>`;
}

const sitemapEntries = [
  { path: '/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  { path: '/charts', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/trending', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/rankings', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/trust', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/reviews', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/finder', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/developers', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  ...developers.filter((dev) => dev.appSlugs.some((slug) => appBySlug.get(slug) && appSupports(appBySlug.get(slug), 'fa'))).map((dev) => ({
    path: `/developer/${dev.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...faApps.map((app) => ({
    path: `/check/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...categoriesForLocale('fa').map((cat) => ({
    path: `/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...faApps.map((app) => ({
    path: `/app/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.7',
    images: app.screenshots || [],
  })),
  ...STATIC_PAGES.map((page) => ({
    path: page.path,
    lastmod: BUILD_DATE,
    changefreq: 'monthly',
    priority: page.priority || '0.5',
  })),
  { path: '/guides', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.8' },
  ...GUIDE_SLUGS.map((slug) => ({
    path: GUIDE_STRUCTURE[slug].path,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  { path: '/persian-mini-apps', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.9' },
  { path: '/ar/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/ar/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  { path: '/ar/charts', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/ar/trending', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/ar/rankings', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/ar/trust', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/ar/reviews', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/ar/finder', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/ar/developers', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.6' },
  ...developers.filter((dev) => dev.appSlugs.some((slug) => appBySlug.get(slug) && appSupports(appBySlug.get(slug), 'ar'))).map((dev) => ({
    path: `/ar/developer/${dev.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...arApps.map((app) => ({
    path: `/ar/check/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...categoriesForLocale('ar').map((cat) => ({
    path: `/ar/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...arApps.map((app) => ({
    path: `/ar/app/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.7',
    images: app.screenshots || [],
  })),
  ...STATIC_PAGES_AR.map((page) => ({
    path: page.path,
    lastmod: BUILD_DATE,
    changefreq: 'monthly',
    priority: page.priority || '0.5',
  })),
  { path: '/ar/arabic-mini-apps', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.9' },
  { path: '/ar/guides', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.8' },
  ...GUIDE_SLUGS.map((slug) => ({
    path: `/ar${GUIDE_STRUCTURE[slug].path}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  { path: '/en/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/en/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  { path: '/en/charts', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/en/trending', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/en/rankings', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.8' },
  { path: '/en/trust', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/en/reviews', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/en/finder', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.7' },
  { path: '/en/developers', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.6' },
  ...developers.filter((dev) => dev.appSlugs.some((slug) => appBySlug.get(slug) && appSupports(appBySlug.get(slug), 'en'))).map((dev) => ({
    path: `/en/developer/${dev.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...enApps.map((app) => ({
    path: `/en/check/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.6',
  })),
  ...categoriesForLocale('en').map((cat) => ({
    path: `/en/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...enApps.map((app) => ({
    path: `/en/app/${app.slug}`,
    lastmod: (app.updatedAt || BUILD_DATE).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.7',
    images: app.screenshots || [],
  })),
  ...STATIC_PAGES_EN.map((page) => ({
    path: page.path,
    lastmod: BUILD_DATE,
    changefreq: 'monthly',
    priority: page.priority || '0.5',
  })),
  { path: '/en/guides', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.8' },
  ...GUIDE_SLUGS.map((slug) => ({
    path: `/en${GUIDE_STRUCTURE[slug].path}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  { path: '/en/persian-mini-apps', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.9' },
  { path: '/en/arabic-mini-apps', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.9' },
];

/* Private/account routes never enter the sitemap, even if a future
 * entry list accidentally includes them. */
const PRIVATE_PATH = /^\/(ar\/|en\/)?(account|settings|signin|my-apps|wishlist|search|admin)(\/|$)|^\/(ar\/|en\/)?audit\/thanks(\/|$)/;
const publicSitemapEntries = sitemapEntries.filter((entry) => !PRIVATE_PATH.test(entry.path));

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${publicSitemapEntries.map(sitemapUrl).join('\n')}
</urlset>
`;
writeFileSync(join(DIST_DIR, 'sitemap.xml'), sitemap);

/* robots.txt single source: client/public/robots.txt (copied by
 * Vite, then rewritten here verbatim so the disallows survive any
 * build path). The inline fallback mirrors it if the file is ever
 * missing. Account routes (/account, /settings, /signin in every
 * locale) are disallowed and have no prerender shells or sitemap
 * entries; the SPA shell served for them carries a client-side
 * noindex (Footer effect) plus the account pages' own noindex. */
const robotsFallback = `User-agent: *
Allow: /
Allow: /check/
Allow: /ar/check/
Allow: /en/check/
Disallow: /account
Disallow: /ar/account
Disallow: /en/account
Disallow: /settings
Disallow: /ar/settings
Disallow: /en/settings
Disallow: /signin
Disallow: /ar/signin
Disallow: /en/signin
Disallow: /my-apps
Disallow: /ar/my-apps
Disallow: /en/my-apps
Disallow: /wishlist
Disallow: /ar/wishlist
Disallow: /en/wishlist
Disallow: /search
Disallow: /ar/search
Disallow: /en/search
Disallow: /audit/thanks
Disallow: /ar/audit/thanks
Disallow: /en/audit/thanks
Disallow: /admin
Disallow: /ar/admin
Disallow: /en/admin

Sitemap: ${SITE}/sitemap.xml
`;
let robots = robotsFallback;
try {
  const publicRobots = readFileSync(join(CLIENT_DIR, 'public', 'robots.txt'), 'utf8');
  if (publicRobots.includes('Disallow: /account')) robots = publicRobots.endsWith('\n') ? publicRobots : `${publicRobots}\n`;
} catch {
  /* keep fallback */
}
writeFileSync(join(DIST_DIR, 'robots.txt'), robots);

writeFileSync(join(DIST_DIR, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);

/* ---------------- true 404 pages ----------------
 * Cloudflare Pages serves /404.html with a 404 status for any path
 * that matches neither a static asset nor a _redirects rule (the
 * old catch-all SPA rewrite made every unknown URL a 200 soft-404
 * homepage shell). Root 404 is trilingual; /ar/404.html and
 * /en/404.html cover unknown paths under those prefixes. All are
 * noindex and carry no canonical/hreflang. The SPA shell still
 * boots inside (React renders its NotFound page), but the HTTP
 * status and the static body are a real 404 for crawlers/no-JS. */
const NOT_FOUND_COPY = {
  fa: {
    title: 'صفحه پیدا نشد | مینی‌بازار',
    h1: 'این صفحه پیدا نشد (۴۰۴)',
    text: 'نشانی واردشده وجود ندارد یا جابه‌جا شده است. از یکی از مسیرهای زیر ادامه دهید:',
    links: [
      ['/', 'صفحه اصلی مینی‌بازار'],
      ['/finder/', 'پیدا کردن مینی‌اپ بر اساس نیاز'],
      ['/scam-check/', 'بررسی کلاهبرداری ربات و مینی‌اپ'],
      ['/browse/', 'همه مینی‌اپ‌ها'],
    ],
  },
  ar: {
    title: 'الصفحة غير موجودة | ميني بازار',
    h1: 'هذه الصفحة غير موجودة (404)',
    text: 'العنوان الذي أدخلته غير موجود أو نُقل. تابع من أحد المسارات التالية:',
    links: [
      ['/ar/', 'الصفحة الرئيسية لميني بازار'],
      ['/ar/finder/', 'البحث عن تطبيق مصغّر حسب الحاجة'],
      ['/ar/scam-check/', 'فحص احتيال البوتات والتطبيقات المصغّرة'],
      ['/ar/browse/', 'جميع التطبيقات المصغّرة'],
    ],
  },
  en: {
    title: 'Page not found | MiniBazaar',
    h1: 'This page was not found (404)',
    text: 'The address you entered does not exist or has moved. Continue from one of these paths:',
    links: [
      ['/en/', 'MiniBazaar home'],
      ['/en/finder/', 'Find a Mini App by need'],
      ['/en/scam-check/', 'Scam check for bots and Mini Apps'],
      ['/en/browse/', 'All Mini Apps'],
    ],
  },
};
function notFoundHtml(locale, trilingual = false) {
  const copy = NOT_FOUND_COPY[locale];
  const section = (loc) => {
    const c = NOT_FOUND_COPY[loc];
    // Exactly one <h1> per document: the trilingual root 404 keeps
    // the fa heading as h1 and demotes the ar/en sections to h2.
    const heading = !trilingual || loc === locale ? 'h1' : 'h2';
    return `<section lang="${loc}" dir="${loc === 'en' ? 'ltr' : 'rtl'}"><${heading}>${esc(c.h1)}</${heading}><p>${esc(c.text)}</p><ul>${c.links
      .map(([href, label]) => `<li><a href="${href}">${esc(label)}</a></li>`)
      .join('')}</ul></section>`;
  };
  const body = trilingual ? ['fa', 'ar', 'en'].map(section).join('\n') : section(locale);
  let html = buildShell({
    path: '/404',
    locale,
    title: copy.title,
    description: copy.text,
    body,
    robots: 'noindex,follow',
  });
  /* A 404 must not claim a canonical or hreflang equivalents. */
  html = html
    .replace(/<link rel="canonical"[^>]*\/>\s*/, '')
    .replace(/<link rel="alternate" hreflang="[^"]*"[^>]*\/>\s*/g, '')
    .replace(/<meta property="og:url"[^>]*\/>\s*/, '');
  return html;
}
writeFileSync(join(DIST_DIR, '404.html'), notFoundHtml('fa', true));
for (const locale of ['ar', 'en']) {
  mkdirSync(join(DIST_DIR, locale), { recursive: true });
  writeFileSync(join(DIST_DIR, locale, '404.html'), notFoundHtml(locale));
}

console.log(
  `prerender: fa+ar+en shells (home+browse+charts+trust+developers+${categories.length} categories+${apps.length} apps+${apps.length} checks+${developers.length} developer profiles+${STATIC_PAGES.length} static+my-apps each), sitemap ${publicSitemapEntries.length} URLs, robots.txt, IndexNow key file`,
);
