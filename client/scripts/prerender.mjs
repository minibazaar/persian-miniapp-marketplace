/**
 * Post-build SEO prerender.
 *
 * MiniBazaar is a client-side SPA, so crawlers would otherwise see one
 * generic, empty shell for every route. This script runs after
 * `vite build` and writes a static HTML shell per public route
 * (home, browse, every category, every app, and the static pages)
 * with:
 *   - route-specific <title>, meta description, canonical, hreflang,
 *     robots, Open Graph (fa_IR) and Twitter tags,
 *   - JSON-LD structured data (WebSite/Organization/FAQPage on home,
 *     SoftwareApplication per app, ItemList per category/browse,
 *     BreadcrumbList everywhere),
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

const apps = data.apps;
const categories = data.categories;
const categoryByName = new Map(categories.map((cat) => [cat.name, cat]));
const appsInCategory = (name) => apps.filter((app) => app.category === name);

/* ---------------- helpers ---------------- */

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function truncate(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function faNumber(n) {
  return Number(n || 0).toLocaleString('fa-IR');
}

function setTag(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, replacement) : html.replace('</head>', `    ${replacement}\n  </head>`);
}

function jsonLdScript(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;
}

function breadcrumbs(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: `${SITE}${item.path}`,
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

const STATIC_STYLE = `<style>
.seo-static{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;max-width:880px;margin:0 auto;padding:24px 16px 48px;line-height:1.9;color:#0f172a}
.seo-static h1{font-size:1.7rem;line-height:1.5}.seo-static h2{font-size:1.25rem;margin-top:1.6em}
.seo-static a{color:#0f766e}.seo-static ul{padding-inline-start:1.2em}
.seo-static img{max-width:100%;height:auto;border-radius:12px}
.seo-static dt{font-weight:700}.seo-static dd{margin:0 0 .4em}
</style>`;

function buildShell({ path, title, description, body, jsonLd = [], robots = 'index,follow', ogType = 'website', ogImage = OG_IMAGE, locale = 'fa' }) {
  const url = `${SITE}${path === '/' ? '/' : path}`;
  const faPath = path === '/ar/' || path === '/en/' ? '/' : path.startsWith('/ar/') || path.startsWith('/en/') ? path.slice(3) : path;
  const faUrl = `${SITE}${faPath === '/' ? '/' : faPath}`;
  const arUrl = `${SITE}${faPath === '/' ? '/ar/' : `/ar${faPath}`}`;
  const enUrl = `${SITE}${faPath === '/' ? '/en/' : `/en${faPath}`}`;
  let html = shell;
  html = html.replace(/<html lang="[^"]*"/, `<html lang="${locale}"`);
  html = html.replace(/<html lang="[^"]*" dir="[^"]*"/, `<html lang="${locale}" dir="${locale === 'en' ? 'ltr' : 'rtl'}"`);
  html = setTag(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = setTag(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(description)}" />`);
  html = setTag(html, /<meta\s+name="robots"[^>]*\/>/, `<meta name="robots" content="${robots}" />`);
  html = setTag(html, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${url}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="fa"[^>]*\/>/, `<link rel="alternate" hreflang="fa" href="${faUrl}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="ar"[^>]*\/>/, `<link rel="alternate" hreflang="ar" href="${arUrl}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="en"[^>]*\/>/, `<link rel="alternate" hreflang="en" href="${enUrl}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="x-default"[^>]*\/>/, `<link rel="alternate" hreflang="x-default" href="${faUrl}" />`);
  html = setTag(html, /<meta property="og:type"[^>]*\/>/, `<meta property="og:type" content="${ogType}" />`);
  html = setTag(html, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${esc(title)}" />`);
  html = setTag(html, /<meta property="og:description"[^>]*\/>/, `<meta property="og:description" content="${esc(description)}" />`);
  html = setTag(html, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${url}" />`);
  html = setTag(html, /<meta property="og:image"[^>]*\/>/, `<meta property="og:image" content="${ogImage}" />`);
  html = setTag(html, /<meta property="og:locale"[^>]*\/>/, `<meta property="og:locale" content="${locale === 'ar' ? 'ar_AR' : locale === 'en' ? 'en_US' : 'fa_IR'}" />`);
  html = setTag(html, /<meta property="og:site_name"[^>]*\/>/, `<meta property="og:site_name" content="${locale === 'ar' ? 'ميني بازار' : locale === 'en' ? 'MiniBazaar' : 'مینی‌بازار'}" />`);
  html = setTag(html, /<meta name="twitter:site"[^>]*\/>/, '<meta name="twitter:site" content="@minibazaarapp" />');
  html = setTag(html, /<meta name="twitter:title"[^>]*\/>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  html = setTag(html, /<meta name="twitter:description"[^>]*\/>/, `<meta name="twitter:description" content="${esc(description)}" />`);
  html = setTag(html, /<meta name="twitter:image"[^>]*\/>/, `<meta name="twitter:image" content="${ogImage}" />`);
  if (jsonLd.length) {
    html = html.replace('</head>', `    ${jsonLd.map(jsonLdScript).join('\n    ')}\n  </head>`);
  }
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${STATIC_STYLE}<main class="seo-static">${body}</main></div>`,
  );
  return html;
}

function writeShell(path, html) {
  const dir = path === '/' ? DIST_DIR : join(DIST_DIR, ...path.split('/').filter(Boolean));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}

function appListItem(app, locale = 'fa') {
  const prefix = localePrefix(locale);
  const name = locale === 'en' ? app.nameEn || app.nameFa : app.nameFa;
  return `<li><a href="${prefix}/app/${app.slug}"><strong>${esc(name)}</strong></a> — ${esc(app.shortFa)}</li>`;
}

/* ---------------- shared schema ---------------- */

const organization = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'مینی‌بازار',
  alternateName: 'MiniBazaar',
  url: SITE,
  logo: OG_IMAGE,
  description: 'بازار مینی‌اپ برای کاربران ایرانی و عربی؛ کشف، بررسی و باز کردن مینی‌اپ‌های فارسی و عربی داخل تلگرام.',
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
  alternateName: 'MiniBazaar',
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
    url: `${SITE}${path}`,
    inLanguage: locale,
    numberOfItems: listApps.length,
    itemListElement: listApps.map((app, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: locale === 'en' ? app.nameEn || app.nameFa : app.nameFa,
      url: `${SITE}${prefix}/app/${app.slug}`,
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
};

function appSchema(app, locale = 'fa') {
  const prefix = localePrefix(locale);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: locale === 'en' ? app.nameEn || app.nameFa : app.nameFa,
    alternateName: locale === 'en' ? app.nameFa : app.nameEn,
    description: truncate(locale === 'en' ? app.descriptionEn || app.descriptionFa || app.shortFa : app.descriptionFa || app.shortFa, 300),
    url: `${SITE}${prefix}/app/${app.slug}`,
    applicationCategory: CATEGORY_SCHEMA[app.category] || 'UtilitiesApplication',
    operatingSystem: 'Telegram',
    inLanguage: app.languages?.length ? app.languages : 'fa',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
    isAccessibleForFree: true,
  };
  if (app.link) schema.installUrl = app.link;
  if (app.screenshots?.length) schema.image = app.screenshots.map((src) => `${SITE}${src}`);
  if (app.developer) schema.author = { '@type': 'Organization', name: app.developer };
  if (app.reviewCount > 0 && app.reviewAverage) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: app.reviewAverage,
      reviewCount: app.reviewCount,
    };
  }
  return schema;
}

/* ---------------- home ---------------- */

const topApps = [...apps].sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0)).slice(0, 8);

const homeBody = `
<h1>مینی‌بازار · ميني بازار؛ بازار مینی‌اپ برای کاربران ایرانی و عربی</h1>
<p>مینی‌بازار · ميني بازار بازار مینی‌اپ برای کاربران ایرانی و عربی است: مینی‌اپ‌ها و ربات‌های فارسی و عربی تلگرام، اپ‌های ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی یا عربی، همه در یک بازار دو‌زبانه. هر مینی‌اپ صفحه اختصاصی با توضیح فارسی، قابلیت‌ها، امتیاز و نظر کاربران و نشان تأیید دارد تا پیش از باز کردن یا پرداخت، انتخاب آگاهانه‌تری داشته باشید.</p>
<p>در حال حاضر ${faNumber(apps.length)} مینی‌اپ و ربات در ${faNumber(categories.length)} دسته‌بندی در مینی‌بازار ثبت شده است. همه اپ‌ها پیش از انتشار از بررسی امنیتی عبور می‌کنند تا ربات‌های کلاهبردار و درینرها به بازار نرسند. اگر دنبال بهترین مینی‌اپ‌های تلگرام به زبان فارسی هستید، از دسته‌بندی‌ها شروع کنید یا فهرست کامل را ببینید.</p>
<h2>دسته‌بندی مینی‌اپ‌های فارسی تلگرام</h2>
<ul>
${categories.map((cat) => `<li><a href="/category/${cat.slug}"><strong>مینی‌اپ‌های ${esc(cat.name)}</strong></a> — ${esc(cat.descriptionFa)} (${faNumber(appsInCategory(cat.name).length)} اپ)</li>`).join('\n')}
</ul>
<h2>محبوب‌ترین مینی‌اپ‌های فارسی</h2>
<ul>
${topApps.map(appListItem).join('\n')}
</ul>
<p><a href="/browse">مشاهده همه مینی‌اپ‌های فارسی تلگرام</a></p>
<h2>چرا مینی‌بازار؟</h2>
<p>تلگرام پر از مینی‌اپ و ربات است، اما پیدا کردن نمونه‌های فارسیِ سالم میان انبوه ربات‌های جعلی آسان نیست. مینی‌بازار اپ‌های فارسی‌زبان را یکجا جمع می‌کند، برای هر کدام صفحه فارسی با اسکرین‌شات و نظر واقعی کاربران می‌سازد و ابزار بررسی کلاهبرداری دارد تا نام کاربری مشکوک را پیش از پرداخت چک کنید. توسعه‌دهندگان هم می‌توانند مینی‌اپ یا رباتشان را رایگان ثبت کنند و با استارز یا TON جایگاهشان را ارتقا دهند.</p>
<p>${esc(gt('fa', 'home.seoP4'))}</p>
<h2>پرسش‌های پرتکرار درباره مینی‌اپ‌های فارسی تلگرام</h2>
${faq.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>راهنمای مینی‌اپ‌های تلگرام</h2>
<ul>
<li><a href="/guides/build-mini-app">ساخت مینی‌اپ تلگرام؛ آموزش گام‌به‌گام</a></li>
<li><a href="/guides/stars-payments">پرداخت با استارز تلگرام؛ خرید امن و فروش</a></li>
<li><a href="/guides/stay-safe">تشخیص مینی‌اپ کلاهبرداری تلگرام</a></li>
<li><a href="/guides/best-mini-apps">بهترین مینی‌اپ‌های تلگرام؛ انتخاب‌های فارسی و عربی</a></li>
<li><a href="/guides">همه راهنماها</a></li>
</ul>
<h2>دسترسی سریع</h2>
<ul>
<li><a href="/browse">همه مینی‌اپ‌ها</a></li>
<li><a href="/scam-check">بررسی کلاهبرداری ربات و مینی‌اپ</a></li>
<li><a href="/submit">ثبت رایگان مینی‌اپ در مینی‌بازار</a></li>
<li><a href="/promote">ارتقای اپ با استارز و TON</a></li>
<li><a href="/about">مینی‌بازار چیست؟</a></li>
<li><a href="/audit">ممیزی مینی‌اپ — امنیت و کیفیت (€49)</a></li>
<li><a href="/pricing">قیمت‌ها — کیت شروع، ممیزی و ارتقای جایگاه</a></li>
<li><a href="/rules">قوانین و حریم خصوصی</a></li>
</ul>`;

writeShell(
  '/',
  buildShell({
    path: '/',
    title: 'مینی‌بازار · ميني بازار | بازار مینی‌اپ برای کاربران ایرانی و عربی',
    description: 'مینی‌بازار · ميني بازار — بازار مینی‌اپ برای کاربران ایرانی و عربی. مینی‌اپ‌ها و ربات‌های تلگرام را پیدا کنید، امتیاز و نظر کاربران را ببینید و با یک کلیک در تلگرام باز کنید.',
    body: homeBody,
    jsonLd: [website, organization, faqPage, itemList('محبوب‌ترین مینی‌اپ‌های فارسی تلگرام', topApps, '/')],
  }),
);

/* ---------------- browse ---------------- */

const browseBody = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: 'همه مینی‌اپ‌ها', path: '/browse' }])}
<h1>همه مینی‌اپ‌های فارسی تلگرام</h1>
<p>فهرست کامل مینی‌اپ‌ها و ربات‌های فارسی‌زبان تلگرام در مینی‌بازار، مرتب‌شده بر اساس دسته‌بندی. روی نام هر اپ کلیک کنید تا توضیح فارسی، قابلیت‌ها و نظر کاربرانش را ببینید و مستقیم در تلگرام بازش کنید.</p>
${categories
  .map((cat) => {
    const list = appsInCategory(cat.name);
    if (!list.length) return '';
    return `<h2><a href="/category/${cat.slug}">مینی‌اپ‌های ${esc(cat.name)} تلگرام</a></h2>\n<ul>\n${list.map(appListItem).join('\n')}\n</ul>`;
  })
  .join('\n')}
<p><a href="/">بازگشت به صفحه اصلی مینی‌بازار</a></p>`;

writeShell(
  '/browse',
  buildShell({
    path: '/browse',
    title: 'همه مینی‌اپ‌های فارسی تلگرام | مینی‌بازار',
    description: `فهرست کامل ${faNumber(apps.length)} مینی‌اپ و ربات فارسی‌زبان تلگرام در مینی‌بازار؛ بازی، ابزار مدیریت، آموزش، مالی و بیشتر — با توضیح فارسی و نظر کاربران.`,
    body: browseBody,
    jsonLd: [
      itemList('همه مینی‌اپ‌های فارسی تلگرام', apps, '/browse'),
      breadcrumbs([{ name: 'مینی‌بازار', path: '/' }, { name: 'همه مینی‌اپ‌ها', path: '/browse' }]),
    ],
  }),
);

/* ---------------- categories ---------------- */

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
};

for (const cat of categories) {
  const list = appsInCategory(cat.name);
  const path = `/category/${cat.slug}`;
  const body = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: 'همه مینی‌اپ‌ها', path: '/browse' }, { name: `مینی‌اپ‌های ${cat.name}`, path }])}
<h1>مینی‌اپ‌های ${esc(cat.name)} تلگرام</h1>
<p>${esc(CATEGORY_INTRO[cat.slug] || cat.descriptionFa)}</p>
<p>در این دسته ${faNumber(list.length)} مینی‌اپ فارسی‌زبان در مینی‌بازار ثبت شده است. هر اپ پیش از انتشار از بررسی امنیتی مینی‌بازار عبور کرده و صفحه اختصاصی فارسی دارد.</p>
<ul>
${list.map(appListItem).join('\n')}
</ul>
<h2>دسته‌های دیگر مینی‌اپ فارسی</h2>
<ul>
${categories.filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/category/${c.slug}">مینی‌اپ‌های ${esc(c.name)} تلگرام</a></li>`).join('\n')}
</ul>
<p>برای انتخاب مطمئن‌تر، <a href="/guides/best-mini-apps">راهنمای بهترین مینی‌اپ‌های تلگرام</a> و <a href="/guides/stay-safe">راهنمای تشخیص مینی‌اپ کلاهبرداری</a> را بخوانید و پیش از اتصال کیف پول نام کاربری ربات را با <a href="/scam-check">ابزار بررسی کلاهبرداری</a> چک کنید؛ اگر توسعه‌دهنده هستید، <a href="/guides/build-mini-app">آموزش ساخت مینی‌اپ تلگرام</a> مسیر ثبت رایگان اپ شما را نشان می‌دهد.</p>
<h2>پرسش‌های پرتکرار درباره مینی‌اپ‌های ${esc(cat.name)}</h2>
<h3>بهترین مینی‌اپ‌های ${esc(cat.name)} تلگرام کدام‌اند؟</h3>
<p>در همین صفحه پرامتیازترین مینی‌اپ‌های ${esc(cat.name)} فارسی تلگرام را می‌بینید؛ رتبه‌بندی بر اساس تأیید مینی‌بازار، امتیاز نظر کاربران و رأی جامعه است. فهرست کامل بهترین‌ها در راهنمای بهترین مینی‌اپ‌های تلگرام مینی‌بازار آمده است.</p>
<h3>چطور مینی‌اپ ${esc(cat.name)} امن را تشخیص دهم؟</h3>
<p>نشان تأیید مینی‌بازار، نظر کاربران و تطبیق نام کاربری ربات با لینک رسمی سه نشانه اصلی‌اند. اگر اپی عبارت بازیابی کیف پول خواست، فوراً خارج شوید؛ راهنمای تشخیص مینی‌اپ کلاهبرداری چک‌لیست کامل را دارد و ابزار بررسی کلاهبرداری نام کاربری را رایگان چک می‌کند.</p>
<p><a href="/browse">همه مینی‌اپ‌های فارسی تلگرام</a> · <a href="/">صفحه اصلی مینی‌بازار</a></p>`;
  writeShell(
    path,
    buildShell({
      path,
      title: `مینی‌اپ‌های ${cat.name} تلگرام | مینی‌بازار`,
      description: truncate(`${cat.descriptionFa} — بهترین مینی‌اپ‌های ${cat.name} فارسی تلگرام در مینی‌بازار، با توضیح فارسی، قابلیت‌ها و نظر کاربران.`, 160),
      body,
      jsonLd: [
        itemList(`مینی‌اپ‌های ${cat.name} تلگرام`, list, path),
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          inLanguage: 'fa',
          mainEntity: [
            {
              '@type': 'Question',
              name: `بهترین مینی‌اپ‌های ${cat.name} تلگرام کدام‌اند؟`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: `در همین صفحه پرامتیازترین مینی‌اپ‌های ${cat.name} فارسی تلگرام را می‌بینید؛ رتبه‌بندی بر اساس تأیید مینی‌بازار، امتیاز نظر کاربران و رأی جامعه است. فهرست کامل بهترین‌ها در راهنمای بهترین مینی‌اپ‌های تلگرام مینی‌بازار آمده است.`,
              },
            },
            {
              '@type': 'Question',
              name: `چطور مینی‌اپ ${cat.name} امن را تشخیص دهم؟`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'نشان تأیید مینی‌بازار، نظر کاربران و تطبیق نام کاربری ربات با لینک رسمی سه نشانه اصلی‌اند. اگر اپی عبارت بازیابی کیف پول خواست، فوراً خارج شوید؛ راهنمای تشخیص مینی‌اپ کلاهبرداری چک‌لیست کامل را دارد و ابزار بررسی کلاهبرداری نام کاربری را رایگان چک می‌کند.',
              },
            },
          ],
        },
        breadcrumbs([
          { name: 'مینی‌بازار', path: '/' },
          { name: 'همه مینی‌اپ‌ها', path: '/browse' },
          { name: `مینی‌اپ‌های ${cat.name}`, path },
        ]),
      ],
    }),
  );
}

/* ---------------- apps ---------------- */

function relatedApps(app) {
  const same = apps.filter((a) => a.slug !== app.slug && a.category === app.category);
  const rest = apps.filter((a) => a.slug !== app.slug && a.category !== app.category);
  return [...same, ...rest].slice(0, 4);
}

for (const app of apps) {
  const path = `/app/${app.slug}`;
  const cat = categoryByName.get(app.category);
  const catPath = cat ? `/category/${cat.slug}` : '/browse';
  const related = relatedApps(app);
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
  const body = `
${breadcrumbNav([
  { name: 'مینی‌بازار', path: '/' },
  { name: 'همه مینی‌اپ‌ها', path: '/browse' },
  { name: `مینی‌اپ‌های ${app.category}`, path: catPath },
  { name: app.nameFa, path },
])}
<h1>${esc(app.nameFa)} (${esc(app.nameEn)})؛ مینی‌اپ تلگرام</h1>
<p>${esc(app.shortFa)}</p>
<p>${esc(app.descriptionFa)}</p>
${features}
<h2>مشخصات ${esc(app.nameFa)}</h2>
<dl>
<dt>دسته‌بندی</dt><dd><a href="${catPath}">مینی‌اپ‌های ${esc(app.category)} تلگرام</a></dd>
<dt>پشتیبانی فارسی</dt><dd>${app.supportsPersian ? 'دارد' : 'ندارد'}</dd>
<dt>وضعیت تأیید در مینی‌بازار</dt><dd>${app.verified ? 'تأییدشده' : 'در انتظار تأیید'}</dd>
${app.monthlyUsers ? `<dt>کاربران ماهانه</dt><dd>${faNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>رأی کاربران مینی‌بازار</dt><dd>${faNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>توسعه‌دهنده</dt><dd>${esc(app.developer)}</dd>` : ''}
</dl>
${screenshots}
${app.link ? `<p><a href="${esc(app.link)}" rel="noopener">باز کردن ${esc(app.nameFa)} در تلگرام</a></p>` : ''}
<h2>مینی‌اپ‌های مشابه فارسی</h2>
<ul>
${related.map(appListItem).join('\n')}
</ul>
<p><a href="${catPath}">همه مینی‌اپ‌های ${esc(app.category)} تلگرام</a> · <a href="/browse">همه مینی‌اپ‌های فارسی</a> · <a href="/">صفحه اصلی مینی‌بازار</a></p>
<p>پیش از پرداخت یا وصل کردن کیف پول در هر مینی‌اپی، نام کاربری ربات را در <a href="/scam-check">بررسی کلاهبرداری مینی‌بازار</a> چک کنید و <a href="/guides/stay-safe">راهنمای تشخیص مینی‌اپ کلاهبرداری</a> را بخوانید.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      title: `${app.nameFa}؛ مینی‌اپ ${app.category} تلگرام | مینی‌بازار`,
      description: truncate(app.shortFa || app.descriptionFa, 160),
      body,
      ogType: 'article',
      ogImage: app.screenshots?.length ? `${SITE}${app.screenshots[0]}` : OG_IMAGE,
      jsonLd: [
        appSchema(app),
        breadcrumbs([
          { name: 'مینی‌بازار', path: '/' },
          { name: 'همه مینی‌اپ‌ها', path: '/browse' },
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
    path: '/submit',
    title: 'ثبت رایگان مینی‌اپ و ربات تلگرام | مینی‌بازار',
    description: 'مینی‌اپ یا ربات فارسی تلگرام ساخته‌اید؟ در مینی‌بازار رایگان ثبتش کنید تا کاربران فارسی‌زبان پیدایش کنند. بدون نیاز به اشتراک‌گذاری توکن ربات.',
    h1: 'ثبت رایگان مینی‌اپ و ربات تلگرام در مینی‌بازار',
    paragraphs: [
      'اگر مینی‌اپ یا ربات تلگرام فارسی ساخته‌اید، مینی‌بازار جای دیده شدن آن است. ثبت در بازار فارسی مینی‌اپ‌های تلگرام رایگان است و نیازی به اشتراک‌گذاری توکن ربات ندارید؛ فقط لینک عمومی اپ، توضیح فارسی و دسته‌بندی را ثبت می‌کنید.',
      'همه ثبت‌ها پیش از انتشار از بررسی امنیتی مینی‌بازار عبور می‌کنند: الگوهای کلاهبرداری و درینر به‌صورت خودکار رد می‌شوند و هر اپ پیش از انتشار تأیید دستی می‌گیرد. پس از تأیید، اپ شما صفحه اختصاصی فارسی با اسکرین‌شات، قابلیت‌ها و نظر کاربران می‌گیرد و در دسته‌بندی خودش نمایش داده می‌شود.',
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
    description: 'مینی‌بازار · ميني بازار بازار مینی‌اپ برای کاربران ایرانی و عربی است؛ کشف آسان اپ‌های فارسی و عربی، بررسی امنیتی پیش از انتشار و نظر واقعی کاربران.',
    h1: 'مینی‌بازار چیست؟',
    paragraphs: [
      'مینی‌بازار یک بازار فارسی برای مینی‌اپ‌ها و ربات‌های تلگرام است. کاربران فارسی‌زبان در آن اپ‌های ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی را بر اساس دسته‌بندی پیدا می‌کنند، امتیاز و نظر کاربران را می‌بینند و با یک کلیک در تلگرام بازشان می‌کنند.',
      'چرا یک بازار فارسی؟ چون جستجوی مینی‌اپ فارسی در فهرست‌های جهانی سخت است و ربات‌های جعلی فراوان‌اند. مینی‌بازار هر ثبت را پیش از انتشار از نظر الگوهای کلاهبرداری بررسی می‌کند، برای هر اپ صفحه فارسی با اسکرین‌شات می‌سازد و نظرهای کاربران را با نظارت منتشر می‌کند.',
      'ثبت اپ برای توسعه‌دهندگان رایگان است؛ ارتقای جایگاه با استارز تلگرام یا TON انجام می‌شود. خود مینی‌بازار هم یک مینی‌اپ تلگرام است و همه‌چیز داخل تلگرام اتفاق می‌افتد.',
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
    description: 'ممیزی مستقل امنیت و کیفیت مینی‌اپ تلگرام توسط تیم مینی‌بازار: توکن و بات، initData، پرداخت Stars و TON، ریسک کلاهبرداری، حریم خصوصی و نشانه‌های اعتماد. گزارش ظرف ۳ روز کاری، €49.',
    h1: 'ممیزی مینی‌اپ تلگرام',
    paragraphs: [
      'ممیزی مستقل امنیت و کیفیت مینی‌اپ تلگرام شما توسط تیم مینی‌بازار. گزارش کتبی با درجه‌بندی شدت و راه‌حل مشخص ظرف ۳ روز کاری تحویل می‌شود؛ ممیزی تمیز، نشان «ممیزی‌شده» را روی صفحه اپ شما در مینی‌بازار می‌نشاند. قیمت ممیزی €49 و پرداخت یک‌باره است؛ گزارش به فارسی، عربی یا انگلیسی تحویل می‌شود.',
      'در ممیزی شش حوزه بررسی می‌شود: مدیریت بات و توکن (نگهداری توکن، وب‌هوک یا پولینگ و محدوده دسترسی ادمین)، اعتبارسنجی initData در سمت سرور و مقاومت در برابر بازپخش، جریان پرداخت Stars و TON (فاکتور، pre-checkout، ثبت پرداخت موفق و تأیید روی شبکه)، ریسک‌های الگوی کلاهبرداری (درخواست عبارت بازیابی، درینر و جعل هویت)، حریم خصوصی و دسترسی‌ها، و نشانه‌های اعتماد مثل لینک رسمی و شفافیت شرایط.',
      'روند کار ساده است: با کارت پرداخت می‌کنید و لینک اپ و زبان گزارش را وارد می‌کنید؛ تیم مینی‌بازار اپ را بررسی می‌کند؛ گزارش ظرف ۳ روز کاری به ایمیل شما می‌رسد. یک بازبینی مجدد اصلاحات ظرف ۳۰ روز رایگان است و اگر ممیزی ممکن نباشد، مبلغ کامل برگردانده می‌شود.',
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
<p><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">شروع ممیزی مینی‌اپ — پرداخت €49</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'ممیزی مینی‌اپ تلگرام',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'مینی‌بازار', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['fa', 'ar', 'en'],
        offers: {
          '@type': 'Offer',
          price: '49',
          priceCurrency: 'EUR',
          url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
          availability: 'https://schema.org/InStock',
        },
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
      'ممیزی مینی‌اپ تلگرام €49 است و گزارش کتبی درجه‌بندی‌شده ظرف ۳ روز کاری به فارسی، عربی یا انگلیسی تحویل می‌شود. پکیج‌های ارتقای جایگاه با کارت (یورو)، Telegram Stars یا TON پرداخت می‌شوند: اشتراک ماهانه ویژه €4، نشان تأییدشده €7، اسلات ویترین صفحه اصلی €15 و اسلات بالای دسته‌بندی €9؛ خرید یک‌باره به‌ترتیب €5، €9، €19 و €11؛ و بررسی سریع ثبت €2.',
      'قیمت‌ها به یورو هستند و مالیات بر ارزش افزوده ممکن است بسته به کشور خریدار توسط ارائه‌دهنده پرداخت اضافه شود. همه محصولات دیجیتالی‌اند. شرایط بازپرداخت در بخش «سیاست بازپرداخت» صفحه قوانین آمده است.',
    ],
    bodyExtra: `
<h2>خرید</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">کیت شروع مینی‌اپ تلگرام — Pro — خرید با کارت €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">کیت شروع مینی‌اپ تلگرام — Pro — خرید در Gumroad</a></li>
<li><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">ممیزی مینی‌اپ تلگرام — پرداخت €49</a></li>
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
          { '@type': 'Offer', name: 'پکیج ارتقای جایگاه اپ', price: '2', priceCurrency: 'EUR', url: 'https://minibazaar.app/promote', availability: 'https://schema.org/InStock' },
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
<li><a href="/guides/build-mini-app">ساخت مینی‌اپ تلگرام؛ آموزش گام‌به‌گام</a></li>
<li><a href="/guides/stars-payments">پرداخت با استارز تلگرام؛ خرید امن و فروش</a></li>
<li><a href="/guides/stay-safe">تشخیص مینی‌اپ کلاهبرداری تلگرام</a></li>
<li><a href="/guides/best-mini-apps">بهترین مینی‌اپ‌های تلگرام؛ انتخاب‌های فارسی و عربی</a></li>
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
          url: `${SITE}${page.path}`,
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
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/browse', labelKey: 'footer.discoverAll' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
};

const GUIDE_SLUGS = Object.keys(GUIDE_STRUCTURE);
const GUIDE_FAQ_COUNT = 5;

function guideFaqLd(locale, slug) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: Array.from({ length: GUIDE_FAQ_COUNT }, (_, i) => i + 1).map((n) => ({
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
    datePublished: '2026-12-09',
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
  return `<h2>${esc(gt(locale, 'guides.common.faqTitle'))}</h2>\n${Array.from({ length: GUIDE_FAQ_COUNT }, (_, i) => i + 1)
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

function guideCtaBody(locale, def) {
  const prefix = localePrefix(locale);
  const next = def.nextLinks
    .map((link) => `<a href="${prefix}${link.to}">${esc(gt(locale, link.labelKey))}</a>`)
    .join(' · ');
  return `<h2>${esc(gt(locale, `guides.${def.slugKey}.ctaTitle`))}</h2>\n<p>${esc(gt(locale, `guides.${def.slugKey}.ctaText`))}</p>\n<p><a href="${prefix}${def.ctaTo}">${esc(gt(locale, def.ctaKey))}</a></p>\n<p>${next}</p>`;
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

function rankedApps() {
  const score = (app) => (app.verified ? 1000 : 0) + (app.reviewAverage || 0) * 100 + (app.upvotes || 0);
  return [...apps].sort((a, b) => score(b) - score(a));
}

function bestListItem(app, locale) {
  const prefix = localePrefix(locale);
  const paid = app.featured ? ` (${esc(gt(locale, 'guides.common.paidLabel'))})` : '';
  const verified = app.verified ? ` — ${esc(gt(locale, 'common.verified'))}` : '';
  return `<li><a href="${prefix}/app/${app.slug}"><strong>${esc(app.nameFa)}</strong></a>${verified}${paid} — ${esc(app.shortFa)}</li>`;
}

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
<p><a href="${prefix}/browse">${esc(gt(locale, 'footer.discoverAll'))}</a> · <a href="${homePath}">${esc(brand)}</a></p>`;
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
          url: `${SITE}${indexPath}`,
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
    if (locale === 'en') {
      /* English guide shells: English chrome + note linking to the
       * fa/ar editions; article bodies are not translated yet. The
       * best-apps guide still carries its live ranked lists. */
      let enMiddle = `<h2>${esc(gt('en', 'guides.common.enNoteTitle'))}</h2>\n<p>${esc(gt('en', slug === 'best' ? 'guides.common.enNoteBestText' : 'guides.common.enNoteText'))}</p>\n<p><a href="${def.path}">${esc(gt('en', 'guides.common.readInFa'))}</a> · <a href="/ar${def.path}">${esc(gt('en', 'guides.common.readInAr'))}</a></p>`;
      if (slug === 'best') {
        const ranked = rankedApps();
        const top = ranked.slice(0, 10);
        const byCategory = categories
          .map((cat) => {
            const list = ranked.filter((app) => app.category === cat.name).slice(0, 3);
            if (!list.length) return '';
            return `<h3><a href="/en/category/${cat.slug}">${esc(gt('en', `cat.${cat.slug}.name`))}</a></h3>\n<ol>\n${list.map((app) => bestListItem(app, 'en')).join('\n')}\n</ol>`;
          })
          .join('\n');
        enMiddle += `\n<h2>${esc(gt('en', 'guides.common.topOverall'))}</h2>\n<ol>\n${top.map((app) => bestListItem(app, 'en')).join('\n')}\n</ol>\n<h2>${esc(gt('en', 'guides.common.byCategory'))}</h2>\n${byCategory}`;
        extraLd.push(itemList(gt('en', 'guides.best.title'), top, path, 'en'));
      }
      const enBody = `
${breadcrumbNav(
  [
    { name: brand, path: homePath },
    { name: gt('en', 'guides.common.breadcrumbGuides'), path: indexPath },
    { name: gt('en', `guides.${slug}.short`), path },
  ],
  'en',
)}
<h1>${esc(gt('en', `guides.${slug}.title`))}</h1>
<p>${esc(gt('en', `guides.${slug}.subtitle`))}</p>
${enMiddle}
${guideRelatedBody('en', slug)}
${guideCtaBody('en', def)}`;
      writeShell(
        path,
        buildShell({
          path,
          locale: 'en',
          title: gt('en', `guides.${slug}.metaTitle`),
          description: gt('en', `guides.${slug}.metaDesc`),
          body: enBody,
          jsonLd: [
            {
              '@context': 'https://schema.org',
              '@type': 'WebPage',
              name: gt('en', `guides.${slug}.title`),
              url: `${SITE}${path}`,
              inLanguage: 'en',
              isPartOf: { '@type': 'WebSite', name: 'MiniBazaar', url: `${SITE}/en/` },
            },
            ...extraLd,
            breadcrumbs([
              { name: brand, path: homePath },
              { name: gt('en', 'guides.common.breadcrumbGuides'), path: indexPath },
              { name: gt('en', `guides.${slug}.short`), path },
            ]),
          ],
        }),
      );
      continue;
    }
    if (slug === 'best') {
      const ranked = rankedApps();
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
  alternateName: 'MiniBazaar',
  url: `${SITE}/ar/`,
  inLanguage: 'ar',
  publisher: { '@type': 'Organization', name: 'ميني بازار', url: SITE },
};

const organizationAr = {
  ...organization,
  name: 'ميني بازار',
  description: 'سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين؛ اكتشاف التطبيقات العربية والفارسية وفحصها وفتحها داخل تيليغرام.',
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

const arHomeBody = `
<h1>ميني بازار · مینی‌بازار؛ سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين</h1>
<p>ميني بازار · مینی‌بازار سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين: تطبيقات تيليغرام المصغّرة والبوتات بالعربية والفارسية، والتطبيقات المصنوعة في إيران والتطبيقات العالمية التي تدعم العربية أو الفارسية، كلّها في سوق واحد ثنائي اللغة. لكل تطبيق مصغّر صفحة مخصّصة بوصف بالفارسية والمزايا والتقييمات وآراء المستخدمين وشارة التوثيق، لتختار بوعي أكبر قبل الفتح أو الدفع.</p>
<p>يوجد حاليًا ${arNumber(apps.length)} تطبيقًا مصغّرًا وبوتًا في ${arNumber(categories.length)} تصنيفًا في ميني بازار. تجتاز جميع التطبيقات مراجعة أمنية قبل النشر كي لا تصل بوتات الاحتيال وبرمجيات السرقة إلى السوق. إن كنت تبحث عن أفضل تطبيقات تيليغرام المصغّرة بالفارسية، ابدأ من التصنيفات أو شاهد القائمة الكاملة.</p>
<h2>تصنيفات تطبيقات تيليغرام المصغّرة بالفارسية</h2>
<ul>
${categories.map((cat) => `<li><a href="/ar/category/${cat.slug}"><strong>تطبيقات ${esc(AR_CATEGORY[cat.slug]?.name || cat.name)} المصغّرة</strong></a> — ${esc(AR_CATEGORY[cat.slug]?.desc || cat.descriptionFa)} (${arNumber(appsInCategory(cat.name).length)} تطبيق)</li>`).join('\n')}
</ul>
<h2>أشهر تطبيقات تيليغرام المصغّرة بالفارسية</h2>
<ul>
${topApps.map((app) => appListItem(app, 'ar')).join('\n')}
</ul>
<p><a href="/ar/browse">شاهد جميع تطبيقات تيليغرام المصغّرة بالفارسية</a></p>
<h2>لماذا ميني بازار؟</h2>
<p>تيليغرام مليء بالتطبيقات المصغّرة والبوتات، لكن العثور على النماذج الفارسية السليمة بين كمٍّ هائل من البوتات المزيّفة ليس سهلًا. يجمع ميني بازار التطبيقات الناطقة بالفارسية في مكان واحد، ويبني لكل منها صفحة بالفارسية بلقطات شاشة وآراء حقيقية من المستخدمين، وله أداة فحص احتيال لفحص اسم المستخدم المشبوه قبل الدفع. يمكن للمطوّرين أيضًا إضافة تطبيقاتهم المصغّرة أو بوتاتهم مجانًا وترقية مواضعهم بالنجوم أو TON.</p>
<p>${esc(gt('ar', 'home.seoP4'))}</p>
<h2>الأسئلة الشائعة حول تطبيقات تيليغرام المصغّرة بالفارسية</h2>
${faqAr.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>دليل تطبيقات تيليغرام المصغّرة</h2>
<ul>
<li><a href="/ar/guides/build-mini-app">إنشاء تطبيق تيليغرام مصغّر؛ دليل خطوة بخطوة</a></li>
<li><a href="/ar/guides/stars-payments">الدفع بنجوم تيليغرام؛ الشراء الآمن والبيع</a></li>
<li><a href="/ar/guides/stay-safe">كشف تطبيقات تيليغرام الاحتيالية</a></li>
<li><a href="/ar/guides/best-mini-apps">أفضل تطبيقات تيليغرام المصغّرة؛ مختارات عربية وفارسية</a></li>
<li><a href="/ar/guides">جميع الأدلة</a></li>
</ul>
<h2>وصول سريع</h2>
<ul>
<li><a href="/ar/browse">جميع التطبيقات المصغّرة</a></li>
<li><a href="/ar/scam-check">فحص احتيال البوتات والتطبيقات المصغّرة</a></li>
<li><a href="/ar/submit">إضافة تطبيق مصغّر مجانًا إلى ميني بازار</a></li>
<li><a href="/ar/promote">ترقية التطبيق بالنجوم وTON</a></li>
<li><a href="/ar/about">ما هو ميني بازار؟</a></li>
<li><a href="/ar/audit">تدقيق التطبيق المصغّر — الأمان والجودة (€49)</a></li>
<li><a href="/ar/pricing">الأسعار — حقيبة البدء والتدقيق والترقية</a></li>
<li><a href="/ar/rules">القواعد والخصوصية</a></li>
</ul>`;

writeShell(
  '/ar',
  buildShell({
    path: '/ar/',
    locale: 'ar',
    title: 'ميني بازار · مینی‌بازار | سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين',
    description: 'ميني بازار · مینی‌بازار — سوق التطبيقات المصغّرة للمستخدمين العرب والإيرانيين. اعثر على تطبيقات تيليغرام المصغّرة والبوتات، وشاهد تقييمات المستخدمين وآراءهم، وافتحها في تيليغرام بنقرة واحدة.',
    body: arHomeBody,
    jsonLd: [websiteAr, organizationAr, faqPageAr, itemList('أشهر تطبيقات تيليغرام المصغّرة بالفارسية', topApps, '/ar/', 'ar')],
  }),
);

const arBrowseBody = `
${breadcrumbNav([{ name: 'ميني بازار', path: '/ar/' }, { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' }], 'ar')}
<h1>جميع تطبيقات تيليغرام المصغّرة بالفارسية</h1>
<p>القائمة الكاملة للتطبيقات المصغّرة والبوتات الناطقة بالفارسية في تيليغرام في ميني بازار، مرتّبة حسب التصنيف. انقر اسم أي تطبيق لمشاهدة وصفه بالفارسية ومزاياه وآراء مستخدميه وفتحه مباشرة في تيليغرام.</p>
${categories
  .map((cat) => {
    const list = appsInCategory(cat.name);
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
    title: 'جميع تطبيقات تيليغرام المصغّرة بالفارسية | ميني بازار',
    description: `القائمة الكاملة لـ ${arNumber(apps.length)} تطبيقًا مصغّرًا وبوتًا ناطقًا بالفارسية في تيليغرام في ميني بازار؛ الألعاب وأدوات الإدارة والتعليم والمالية والمزيد — مع الوصف بالفارسية وآراء المستخدمين.`,
    body: arBrowseBody,
    jsonLd: [
      itemList('جميع تطبيقات تيليغرام المصغّرة بالفارسية', apps, '/ar/browse', 'ar'),
      breadcrumbs([{ name: 'ميني بازار', path: '/ar/' }, { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' }]),
    ],
  }),
);

const AR_CATEGORY_INTRO = {
  games: 'ألعاب تيليغرام بالفارسية، من تخمين الكلمات اليومي إلى ألعاب المنافسة الجماعية، تعمل دون تثبيت ومباشرة داخل تيليغرام. في هذا التصنيف تشاهد أفضل ألعاب تيليغرام المصغّرة بالفارسية مع الوصف وآراء المستخدمين.',
  tools: 'أدوات تيليغرام العملية للمهام اليومية: تحويل الملفات والتذكير وإنشاء الروابط وأدوات فارسية سريعة متاحة داخل تيليغرام.',
  education: 'تطبيقات تيليغرام التعليمية المصغّرة بالفارسية لتعلّم اللغات والمذاكرة والتخطيط الدراسي؛ تعلّم خفيف يومي دون مغادرة تيليغرام.',
  'admin-tools': 'تطبيقات تيليغرام المصغّرة لإدارة المجموعات بالفارسية: سحوبات شفافة واستطلاعات واختبارات وتسجيل فعاليات ومكافحة إزعاج وإحصاءات مجموعات لمديري القنوات والمجموعات الناطقة بالفارسية.',
  entertainment: 'تطبيقات تيليغرام الترفيهية المصغّرة بالفارسية: أبراج ونكات وشعر ومحتوى خفيف لأوقات الفراغ، كلّها داخل تيليغرام.',
  assistants: 'مساعدو تيليغرام بالفارسية للطقس والتقويم والتذكير والمهام الشخصية اليومية؛ مساعد صغير داخل تيليغرام الخاص بك.',
  music: 'تطبيقات تيليغرام الموسيقية المصغّرة بالفارسية للعثور على الموسيقى والاستماع إليها، دون تثبيت تطبيق منفصل.',
  news: 'تطبيقات تيليغرام الإخبارية المصغّرة بالفارسية لمتابعة الأخبار والإشعارات السريعة بالفارسية.',
  finance: 'تطبيقات تيليغرام المالية المصغّرة بالفارسية: أسعار العملات والذهب لحظيًا وبيانات السوق وأدوات مالية بالفارسية داخل تيليغرام.',
};

for (const cat of categories) {
  const list = appsInCategory(cat.name);
  const path = `/ar/category/${cat.slug}`;
  const arName = AR_CATEGORY[cat.slug]?.name || cat.name;
  const arDesc = AR_CATEGORY[cat.slug]?.desc || cat.descriptionFa;
  const body = `
${breadcrumbNav([{ name: 'ميني بازار', path: '/ar/' }, { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' }, { name: `تطبيقات ${arName} المصغّرة`, path }], 'ar')}
<h1>تطبيقات تيليغرام المصغّرة في ${esc(arName)}</h1>
<p>${esc(AR_CATEGORY_INTRO[cat.slug] || arDesc)}</p>
<p>يوجد في هذا التصنيف ${arNumber(list.length)} تطبيقًا مصغّرًا ناطقًا بالفارسية في ميني بازار. اجتاز كل تطبيق مراجعة ميني بازار الأمنية قبل النشر وله صفحة مخصّصة بالفارسية.</p>
<ul>
${list.map((app) => appListItem(app, 'ar')).join('\n')}
</ul>
<h2>تصنيفات أخرى للتطبيقات المصغّرة بالفارسية</h2>
<ul>
${categories.filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/ar/category/${c.slug}">تطبيقات تيليغرام المصغّرة في ${esc(AR_CATEGORY[c.slug]?.name || c.name)}</a></li>`).join('\n')}
</ul>
<p>لاختيار أكثر أمانًا، اقرأ <a href="/ar/guides/best-mini-apps">دليل أفضل تطبيقات تيليغرام المصغّرة</a> و<a href="/ar/guides/stay-safe">دليل كشف التطبيقات الاحتيالية</a> وافحص اسم مستخدم البوت في <a href="/ar/scam-check">أداة فحص الاحتيال</a> قبل ربط محفظتك؛ وإن كنت مطوّرًا، يريك <a href="/ar/guides/build-mini-app">دليل إنشاء تطبيق تيليغرام مصغّر</a> طريق الإضافة المجانية.</p>
<h2>الأسئلة الشائعة حول تطبيقات ${esc(arName)} المصغّرة</h2>
<h3>ما أفضل تطبيقات تيليغرام المصغّرة في ${esc(arName)}؟</h3>
<p>تشاهد في هذه الصفحة أعلى تطبيقات ${esc(arName)} المصغّرة بالفارسية تقييمًا في تيليغرام؛ يعتمد الترتيب على توثيق ميني بازار وتقييم آراء المستخدمين وأصوات المجتمع. تجد القائمة الكاملة للأفضل في دليل أفضل تطبيقات تيليغرام المصغّرة في ميني بازار.</p>
<h3>كيف أميّز تطبيق ${esc(arName)} مصغّرًا آمنًا؟</h3>
<p>شارة توثيق ميني بازار وآراء المستخدمين ومطابقة اسم مستخدم البوت مع الرابط الرسمي هي العلامات الثلاث الرئيسية. إن طلب تطبيق عبارة استرداد محفظتك فاخرج فورًا؛ يضمّ دليل كشف التطبيقات الاحتيالية القائمة الكاملة وتفحص أداة فحص الاحتيال اسم المستخدم مجانًا.</p>
<p><a href="/ar/browse">جميع تطبيقات تيليغرام المصغّرة بالفارسية</a> · <a href="/ar/">الصفحة الرئيسية لميني بازار</a></p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'ar',
      title: `تطبيقات تيليغرام المصغّرة في ${arName} | ميني بازار`,
      description: truncate(`${arDesc} — أفضل تطبيقات ${arName} المصغّرة بالفارسية في تيليغرام في ميني بازار، مع الوصف بالفارسية والمزايا وآراء المستخدمين.`, 160),
      body,
      jsonLd: [
        itemList(`تطبيقات تيليغرام المصغّرة في ${arName}`, list, path, 'ar'),
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          inLanguage: 'ar',
          mainEntity: [
            {
              '@type': 'Question',
              name: `ما أفضل تطبيقات تيليغرام المصغّرة في ${arName}؟`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: `تشاهد في هذه الصفحة أعلى تطبيقات ${arName} المصغّرة بالفارسية تقييمًا في تيليغرام؛ يعتمد الترتيب على توثيق ميني بازار وتقييم آراء المستخدمين وأصوات المجتمع. تجد القائمة الكاملة للأفضل في دليل أفضل تطبيقات تيليغرام المصغّرة في ميني بازار.`,
              },
            },
            {
              '@type': 'Question',
              name: `كيف أميّز تطبيق ${arName} مصغّرًا آمنًا؟`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'شارة توثيق ميني بازار وآراء المستخدمين ومطابقة اسم مستخدم البوت مع الرابط الرسمي هي العلامات الثلاث الرئيسية. إن طلب تطبيق عبارة استرداد محفظتك فاخرج فورًا؛ يضمّ دليل كشف التطبيقات الاحتيالية القائمة الكاملة وتفحص أداة فحص الاحتيال اسم المستخدم مجانًا.',
              },
            },
          ],
        },
        breadcrumbs([
          { name: 'ميني بازار', path: '/ar/' },
          { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' },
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
  const related = relatedApps(app);
  const screenshots = (app.screenshots || [])
    .map((src, i) => `<img src="${esc(src)}" alt="لقطة شاشة ${esc(app.nameFa)} — تطبيق تيليغرام مصغّر بالفارسية ${i + 1}" loading="lazy" />`)
    .join('\n');
  const features = app.featuresFa?.length
    ? `<h2>مزايا ${esc(app.nameFa)}</h2>\n<ul>\n${app.featuresFa.map((f) => `<li>${esc(f)}</li>`).join('\n')}\n</ul>`
    : '';
  const ratingLine =
    app.reviewCount > 0 && app.reviewAverage
      ? `<dt>تقييم المستخدمين</dt><dd>${arNumber(app.reviewAverage)} من 5 (${arNumber(app.reviewCount)} رأي)</dd>`
      : '';
  const body = `
${breadcrumbNav([
  { name: 'ميني بازار', path: '/ar/' },
  { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' },
  { name: `تطبيقات ${arCatName} المصغّرة`, path: catPath },
  { name: app.nameFa, path },
], 'ar')}
<h1>${esc(app.nameFa)} (${esc(app.nameEn)})؛ تطبيق تيليغرام مصغّر</h1>
<p>${esc(app.shortFa)}</p>
<p>${esc(app.descriptionFa)}</p>
${features}
<h2>مواصفات ${esc(app.nameFa)}</h2>
<dl>
<dt>التصنيف</dt><dd><a href="${catPath}">تطبيقات تيليغرام المصغّرة في ${esc(arCatName)}</a></dd>
<dt>دعم الفارسية</dt><dd>${app.supportsPersian ? 'نعم' : 'لا'}</dd>
<dt>حالة التوثيق في ميني بازار</dt><dd>${app.verified ? 'موثّق' : 'بانتظار التوثيق'}</dd>
${app.monthlyUsers ? `<dt>المستخدمون شهريًا</dt><dd>${arNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>أصوات مستخدمي ميني بازار</dt><dd>${arNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>المطوّر</dt><dd>${esc(app.developer)}</dd>` : ''}
</dl>
${screenshots}
${app.link ? `<p><a href="${esc(app.link)}" rel="noopener">فتح ${esc(app.nameFa)} في تيليغرام</a></p>` : ''}
<h2>تطبيقات مصغّرة مشابهة بالفارسية</h2>
<ul>
${related.map((rel) => appListItem(rel, 'ar')).join('\n')}
</ul>
<p><a href="${catPath}">جميع تطبيقات تيليغرام المصغّرة في ${esc(arCatName)}</a> · <a href="/ar/browse">جميع التطبيقات المصغّرة بالفارسية</a> · <a href="/ar/">الصفحة الرئيسية لميني بازار</a></p>
<p>قبل الدفع أو ربط محفظتك في أي تطبيق مصغّر، افحص اسم مستخدم البوت في <a href="/ar/scam-check">فحص الاحتيال في ميني بازار</a> واقرأ <a href="/ar/guides/stay-safe">دليل كشف تطبيقات تيليغرام الاحتيالية</a>.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'ar',
      title: `${app.nameFa}؛ تطبيق ${arCatName} المصغّر في تيليغرام | ميني بازار`,
      description: truncate(app.shortFa || app.descriptionFa, 160),
      body,
      ogType: 'article',
      ogImage: app.screenshots?.length ? `${SITE}${app.screenshots[0]}` : OG_IMAGE,
      jsonLd: [
        appSchema(app, 'ar'),
        breadcrumbs([
          { name: 'ميني بازار', path: '/ar/' },
          { name: 'جميع التطبيقات المصغّرة', path: '/ar/browse' },
          { name: `تطبيقات ${arCatName} المصغّرة`, path: catPath },
          { name: app.nameFa, path },
        ]),
      ],
    }),
  );
}

const STATIC_PAGES_AR = [
  {
    path: '/ar/submit',
    title: 'إضافة تطبيق مصغّر وبوت تيليغرام مجانًا | ميني بازار',
    description: 'هل بنيت تطبيقًا مصغّرًا أو بوت تيليغرام بالفارسية؟ أضِفه مجانًا إلى ميني بازار ليجده المستخدمون الناطقون بالفارسية. دون الحاجة إلى مشاركة رمز البوت.',
    h1: 'إضافة تطبيق مصغّر وبوت تيليغرام مجانًا إلى ميني بازار',
    paragraphs: [
      'إن كنت قد بنيت تطبيقًا مصغّرًا أو بوت تيليغرام بالفارسية، فميني بازار مكان ظهوره. الإدراج في سوق تطبيقات تيليغرام المصغّرة بالفارسية مجاني ولا حاجة إلى مشاركة رمز البوت؛ تسجّل فقط رابط التطبيق العام والوصف بالفارسية والتصنيف.',
      'تجتاز جميع الإضافات مراجعة ميني بازار الأمنية قبل النشر: تُرفض أنماط الاحتيال وبرمجيات السرقة آليًا، ويحصل كل تطبيق على اعتماد يدوي قبل النشر. بعد الاعتماد يحصل تطبيقك على صفحة مخصّصة بالفارسية بلقطات شاشة والمزايا وآراء المستخدمين ويظهر في تصنيفه.',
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
      'ميني بازار سوق بالفارسية لتطبيقات تيليغرام المصغّرة والبوتات. يجد فيه المستخدمون الناطقون بالفارسية التطبيقات المصنوعة في إيران والتطبيقات العالمية الداعمة للفارسية حسب التصنيف، ويشاهدون تقييمات المستخدمين وآراءهم، ويفتحونها في تيليغرام بنقرة واحدة.',
      'لماذا سوق بالفارسية؟ لأن البحث عن تطبيقات مصغّرة بالفارسية في القوائم العالمية صعب والبوتات المزيّفة كثيرة. يفحص ميني بازار كل إضافة من حيث أنماط الاحتيال قبل النشر، ويبني لكل تطبيق صفحة بالفارسية بلقطات شاشة، وينشر آراء المستخدمين بإشراف.',
      'إضافة التطبيقات للمطوّرين مجانية؛ وتتمّ ترقية المواضع بنجوم تيليغرام أو TON. ميني بازار نفسه تطبيق تيليغرام مصغّر أيضًا، وكل شيء يحدث داخل تيليغرام.',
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
    description: 'تدقيق مستقل لأمان وجودة تطبيقك المصغّر على تيليغرام من فريق ميني بازار: التوكن والبوت وinitData ودفعات Stars وTON ومخاطر الاحتيال والخصوصية وإشارات الثقة. تقرير خلال ٣ أيام عمل، €49.',
    h1: 'تدقيق التطبيقات المصغّرة في تيليغرام',
    paragraphs: [
      'تدقيق مستقل لأمان وجودة تطبيقك المصغّر على تيليغرام من فريق ميني بازار. تقرير مكتوب مصنّف حسب الخطورة مع إصلاحات عملية خلال ٣ أيام عمل؛ والتدقيق النظيف يمنح تطبيقك علامة «مدقّق» على صفحته في ميني بازار. سعر التدقيق €49 دفعة واحدة؛ ويُسلَّم التقرير بالعربية أو الفارسية أو الإنجليزية.',
      'يفحص التدقيق ستة مجالات: إدارة البوت والتوكن (حفظ التوكن والويب هوك أو الاستطلاع ونطاق صلاحيات المشرفين)، والتحقق من initData من جهة الخادم ومقاومة إعادة التشغيل، وتدفقات الدفع عبر Stars وTON (الفواتير وما قبل الدفع وتسجيل الدفع الناجح والتحقق على الشبكة)، ومخاطر أنماط الاحتيال (طلب عبارة الاسترداد والسرقة وانتحال الهوية)، والخصوصية والصلاحيات، وإشارات الثقة كالرابط الرسمي ووضوح الشروط.',
      'العملية بسيطة: تدفع بالبطاقة وتُدخل رابط التطبيق ولغة التقرير؛ يفحص فريق ميني بازار التطبيق؛ ويصل التقرير إلى بريدك خلال ٣ أيام عمل. إعادة فحص واحدة للإصلاحات خلال ٣٠ يومًا مجانية، وإن تعذّر التدقيق يُستردّ المبلغ كاملًا.',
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
<p><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">ابدأ تدقيق التطبيق المصغّر — ادفع €49</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'تدقيق التطبيقات المصغّرة في تيليغرام',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'ميني بازار', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['ar', 'fa', 'en'],
        offers: {
          '@type': 'Offer',
          price: '49',
          priceCurrency: 'EUR',
          url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
          availability: 'https://schema.org/InStock',
        },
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
      'تدقيق التطبيق المصغّر على تيليغرام بسعر €49، ويُسلَّم التقرير المكتوب المصنّف خلال ٣ أيام عمل بالعربية أو الفارسية أو الإنجليزية. باقات ترقية المواضع تُدفع بالبطاقة (يورو) أو نجوم تيليغرام أو TON: الاشتراك الشهري للمميّز €4، شارة التوثيق €7، موضع واجهة الصفحة الرئيسية €15، موضع أعلى الفئة €9؛ والشراء لمرة واحدة €5 و€9 و€19 و€11 على الترتيب؛ والمراجعة السريعة للإضافة €2.',
      'الأسعار باليورو، وقد يضيف مزوّد الدفع ضريبة القيمة المضافة حسب بلد المشتري. كل المنتجات رقمية. شروط الاسترداد موضحة في قسم «سياسة الاسترداد» في صفحة القواعد.',
    ],
    bodyExtra: `
<h2>الشراء</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro — الشراء بالبطاقة €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">حقيبة بدء تطبيقات تيليغرام المصغّرة — Pro — الشراء على Gumroad</a></li>
<li><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">تدقيق التطبيق المصغّر على تيليغرام — دفع €49</a></li>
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
<li><a href="/ar/guides/build-mini-app">إنشاء تطبيق تيليغرام مصغّر؛ دليل خطوة بخطوة</a></li>
<li><a href="/ar/guides/stars-payments">الدفع بنجوم تيليغرام؛ الشراء الآمن والبيع</a></li>
<li><a href="/ar/guides/stay-safe">كشف تطبيقات تيليغرام الاحتيالية</a></li>
<li><a href="/ar/guides/best-mini-apps">أفضل تطبيقات تيليغرام المصغّرة؛ مختارات عربية وفارسية</a></li>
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
          url: `${SITE}${page.path}`,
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
  alternateName: 'مینی‌بازار · ميني بازار',
  url: `${SITE}/en/`,
  inLanguage: 'en',
  publisher: { '@type': 'Organization', name: 'MiniBazaar', url: SITE },
};

const organizationEn = {
  ...organization,
  name: 'MiniBazaar',
  alternateName: 'مینی‌بازار · ميني بازار',
  description: 'The Mini App marketplace for Persian and Arabic users; discover, review and open Persian and Arabic Telegram Mini Apps.',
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

const enHomeBody = `
<h1>MiniBazaar — the Mini App marketplace for Persian &amp; Arabic users</h1>
<p>MiniBazaar is the Mini App marketplace for Persian and Arabic users: Persian and Arabic Telegram Mini Apps and bots, apps made in Iran, and global Mini Apps with Persian or Arabic support, all in one multilingual marketplace. Every Mini App has its own page with a Persian description, features, user ratings and reviews, and a verified badge, so you can choose with confidence before opening or paying.</p>
<p>There are currently ${arNumber(apps.length)} Mini Apps and bots in ${arNumber(categories.length)} categories on MiniBazaar. Every app passes a security review before publication, so scam bots and drainers never reach the marketplace. If you are looking for the best Persian Telegram Mini Apps, start with the categories or see the full list.</p>
<h2>Persian Telegram Mini App categories</h2>
<ul>
${categories.map((cat) => `<li><a href="/en/category/${cat.slug}"><strong>${esc(gt('en', `cat.${cat.slug}.name`))} Mini Apps</strong></a> — ${esc(gt('en', `cat.${cat.slug}.desc`))} (${arNumber(appsInCategory(cat.name).length)} apps)</li>`).join('\n')}
</ul>
<h2>Most popular Persian Mini Apps</h2>
<ul>
${topApps.map((app) => appListItem(app, 'en')).join('\n')}
</ul>
<p><a href="/en/browse">See all Persian Telegram Mini Apps</a></p>
<h2>Why MiniBazaar?</h2>
<p>Telegram is full of Mini Apps and bots, but finding the good Persian ones among a sea of fake bots is not easy. MiniBazaar collects Persian-speaking apps in one place, builds a Persian page with screenshots and real user reviews for each, and offers a scam-check tool so you can verify a suspicious username before paying. Developers can list their Mini App or bot for free and promote its placement with Stars or TON.</p>
<p>${esc(gt('en', 'home.seoP4'))}</p>
<h2>Frequently asked questions about Persian Telegram Mini Apps</h2>
${faqEn.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>Telegram Mini App guides</h2>
<ul>
<li><a href="/en/guides/build-mini-app">Build a Telegram Mini App — step-by-step guide</a></li>
<li><a href="/en/guides/stars-payments">Paying with Telegram Stars — safe buying and selling</a></li>
<li><a href="/en/guides/stay-safe">Spotting Telegram Mini App scams</a></li>
<li><a href="/en/guides/best-mini-apps">Best Telegram Mini Apps — Persian &amp; Arabic picks</a></li>
<li><a href="/en/guides">All guides</a></li>
</ul>
<h2>Quick access</h2>
<ul>
<li><a href="/en/browse">All Mini Apps</a></li>
<li><a href="/en/scam-check">Bot &amp; Mini App scam check</a></li>
<li><a href="/en/submit">List your Mini App for free</a></li>
<li><a href="/en/promote">Promote with Stars &amp; TON</a></li>
<li><a href="/en/about">What is MiniBazaar?</a></li>
<li><a href="/en/audit">Mini App audit — security &amp; quality (€49)</a></li>
<li><a href="/en/pricing">Pricing — starter kit, audit &amp; promotion</a></li>
<li><a href="/en/rules">Rules &amp; privacy</a></li>
</ul>`;

writeShell(
  '/en',
  buildShell({
    path: '/en/',
    locale: 'en',
    title: 'MiniBazaar | The Mini App marketplace for Persian & Arabic users',
    description: 'MiniBazaar — the Mini App marketplace for Persian and Arabic users. Find Telegram Mini Apps and bots, see user ratings and reviews, and open them in Telegram with one tap.',
    body: enHomeBody,
    jsonLd: [websiteEn, organizationEn, faqPageEn, itemList('Most popular Persian Telegram Mini Apps', topApps, '/en/', 'en')],
  }),
);

const enBrowseBody = `
${breadcrumbNav([{ name: 'MiniBazaar', path: '/en/' }, { name: 'All Mini Apps', path: '/en/browse' }], 'en')}
<h1>All Persian Telegram Mini Apps</h1>
<p>The full list of Persian-speaking Telegram Mini Apps and bots on MiniBazaar, organized by category. Tap any app name to see its Persian description, features and user reviews, and open it directly in Telegram.</p>
${categories
  .map((cat) => {
    const list = appsInCategory(cat.name);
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
    title: 'All Persian Telegram Mini Apps | MiniBazaar',
    description: `The full list of ${arNumber(apps.length)} Persian-speaking Telegram Mini Apps and bots on MiniBazaar — games, admin tools, education, finance and more, with Persian descriptions and user reviews.`,
    body: enBrowseBody,
    jsonLd: [
      itemList('All Persian Telegram Mini Apps', apps, '/en/browse', 'en'),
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
};

for (const cat of categories) {
  const list = appsInCategory(cat.name);
  const path = `/en/category/${cat.slug}`;
  const enName = gt('en', `cat.${cat.slug}.name`);
  const enDesc = gt('en', `cat.${cat.slug}.desc`);
  const body = `
${breadcrumbNav([{ name: 'MiniBazaar', path: '/en/' }, { name: 'All Mini Apps', path: '/en/browse' }, { name: `${enName} Mini Apps`, path }], 'en')}
<h1>${esc(enName)} Telegram Mini Apps</h1>
<p>${esc(EN_CATEGORY_INTRO[cat.slug] || enDesc)}</p>
<p>This category has ${arNumber(list.length)} Persian-speaking Mini Apps on MiniBazaar. Every app passed MiniBazaar’s security review before publication and has its own Persian page.</p>
<ul>
${list.map((app) => appListItem(app, 'en')).join('\n')}
</ul>
<h2>Other Persian Mini App categories</h2>
<ul>
${categories.filter((c) => c.slug !== cat.slug).map((c) => `<li><a href="/en/category/${c.slug}">${esc(gt('en', `cat.${c.slug}.name`))} Telegram Mini Apps</a></li>`).join('\n')}
</ul>
<p>For a safer choice, read the <a href="/en/guides/best-mini-apps">best Telegram Mini Apps guide</a> and the <a href="/en/guides/stay-safe">Mini App scam-spotting guide</a>, and check the bot’s username with the <a href="/en/scam-check">scam-check tool</a> before connecting a wallet; if you are a developer, the <a href="/en/guides/build-mini-app">Telegram Mini App building guide</a> shows the path to a free listing.</p>
<h2>Frequently asked questions about ${esc(enName)} Mini Apps</h2>
<h3>What are the best ${esc(enName)} Telegram Mini Apps?</h3>
<p>On this page you will find the top-rated Persian ${esc(enName)} Telegram Mini Apps; ranking is based on MiniBazaar verification, user review ratings and community votes. The full best-of list is in MiniBazaar’s best Telegram Mini Apps guide.</p>
<h3>How do I recognize a safe ${esc(enName)} Mini App?</h3>
<p>The MiniBazaar verified badge, user reviews, and matching the bot’s username against the official link are the three main signs. If an app asks for your wallet recovery phrase, leave immediately; the scam-spotting guide has the full checklist and the scam-check tool verifies usernames for free.</p>
<p><a href="/en/browse">All Persian Telegram Mini Apps</a> · <a href="/en/">MiniBazaar home page</a></p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'en',
      title: `${enName} Telegram Mini Apps | MiniBazaar`,
      description: truncate(`${enDesc} — the best Persian ${enName} Telegram Mini Apps on MiniBazaar, with Persian descriptions, features and user reviews.`, 160),
      body,
      jsonLd: [
        itemList(`${enName} Telegram Mini Apps`, list, path, 'en'),
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          inLanguage: 'en',
          mainEntity: [
            {
              '@type': 'Question',
              name: `What are the best ${enName} Telegram Mini Apps?`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: `On this page you will find the top-rated Persian ${enName} Telegram Mini Apps; ranking is based on MiniBazaar verification, user review ratings and community votes. The full best-of list is in MiniBazaar’s best Telegram Mini Apps guide.`,
              },
            },
            {
              '@type': 'Question',
              name: `How do I recognize a safe ${enName} Mini App?`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'The MiniBazaar verified badge, user reviews, and matching the bot’s username against the official link are the three main signs. If an app asks for your wallet recovery phrase, leave immediately; the scam-spotting guide has the full checklist and the scam-check tool verifies usernames for free.',
              },
            },
          ],
        },
        breadcrumbs([
          { name: 'MiniBazaar', path: '/en/' },
          { name: 'All Mini Apps', path: '/en/browse' },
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
  const related = relatedApps(app);
  const screenshots = (app.screenshots || [])
    .map((src, i) => `<img src="${esc(src)}" alt="${esc(enName)} screenshot — Persian Telegram Mini App ${i + 1}" loading="lazy" />`)
    .join('\n');
  const features = app.featuresFa?.length
    ? `<h2>${esc(enName)} features</h2>\n<ul>\n${app.featuresFa.map((f) => `<li>${esc(f)}</li>`).join('\n')}\n</ul>`
    : '';
  const ratingLine =
    app.reviewCount > 0 && app.reviewAverage
      ? `<dt>User rating</dt><dd>${arNumber(app.reviewAverage)} out of 5 (${arNumber(app.reviewCount)} reviews)</dd>`
      : '';
  const body = `
${breadcrumbNav([
  { name: 'MiniBazaar', path: '/en/' },
  { name: 'All Mini Apps', path: '/en/browse' },
  { name: `${enCatName} Mini Apps`, path: catPath },
  { name: enName, path },
], 'en')}
<h1>${esc(enName)} (${esc(app.nameFa)}) — Telegram Mini App</h1>
<p>${esc(app.shortFa)}</p>
<p>${esc(app.descriptionEn || app.descriptionFa)}</p>
${features}
<h2>${esc(enName)} details</h2>
<dl>
<dt>Category</dt><dd><a href="${catPath}">${esc(enCatName)} Telegram Mini Apps</a></dd>
<dt>Persian support</dt><dd>${app.supportsPersian ? 'Yes' : 'No'}</dd>
<dt>MiniBazaar verification</dt><dd>${app.verified ? 'Verified' : 'Pending verification'}</dd>
${app.monthlyUsers ? `<dt>Monthly users</dt><dd>${arNumber(app.monthlyUsers)}</dd>` : ''}
${app.upvotes ? `<dt>MiniBazaar user votes</dt><dd>${arNumber(app.upvotes)}</dd>` : ''}
${ratingLine}
${app.developer ? `<dt>Developer</dt><dd>${esc(app.developer)}</dd>` : ''}
</dl>
${screenshots}
${app.link ? `<p><a href="${esc(app.link)}" rel="noopener">Open ${esc(enName)} in Telegram</a></p>` : ''}
<h2>Similar Persian Mini Apps</h2>
<ul>
${related.map((rel) => appListItem(rel, 'en')).join('\n')}
</ul>
<p><a href="${catPath}">All ${esc(enCatName)} Telegram Mini Apps</a> · <a href="/en/browse">All Persian Mini Apps</a> · <a href="/en/">MiniBazaar home page</a></p>
<p>Before paying or connecting a wallet in any Mini App, check the bot’s username in the <a href="/en/scam-check">MiniBazaar scam check</a> and read the <a href="/en/guides/stay-safe">Mini App scam-spotting guide</a>.</p>`;
  writeShell(
    path,
    buildShell({
      path,
      locale: 'en',
      title: `${enName} — ${enCatName} Telegram Mini App | MiniBazaar`,
      description: truncate(app.descriptionEn || app.shortFa || app.descriptionFa, 160),
      body,
      ogType: 'article',
      ogImage: app.screenshots?.length ? `${SITE}${app.screenshots[0]}` : OG_IMAGE,
      jsonLd: [
        appSchema(app, 'en'),
        breadcrumbs([
          { name: 'MiniBazaar', path: '/en/' },
          { name: 'All Mini Apps', path: '/en/browse' },
          { name: `${enCatName} Mini Apps`, path: catPath },
          { name: enName, path },
        ]),
      ],
    }),
  );
}

const STATIC_PAGES_EN = [
  {
    path: '/en/submit',
    title: 'List Your Telegram Mini App & Bot for Free | MiniBazaar',
    description: 'Built a Persian Telegram Mini App or bot? List it free on MiniBazaar so Persian-speaking users can find it. No bot-token sharing required.',
    h1: 'List your Telegram Mini App & bot for free on MiniBazaar',
    paragraphs: [
      'If you have built a Persian Telegram Mini App or bot, MiniBazaar is where it gets seen. Listing in the Persian Telegram Mini App marketplace is free and you never share your bot token; you only submit the app’s public link, a Persian description and its category.',
      'Every submission passes MiniBazaar’s security review before publication: scam and drainer patterns are rejected automatically, and every app gets manual approval before it goes live. Once approved, your app receives a dedicated Persian page with screenshots, features and user reviews, and appears in its category.',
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
    description: 'MiniBazaar is a Persian marketplace for Telegram Mini Apps and bots; easy discovery of Persian-speaking apps, security review before publication, and real user reviews.',
    h1: 'What is MiniBazaar?',
    paragraphs: [
      'MiniBazaar is a Persian marketplace for Telegram Mini Apps and bots. Persian-speaking users find Iran-made apps and global apps with Persian support by category, see user ratings and reviews, and open them in Telegram with one tap.',
      'Why a Persian marketplace? Because searching for Persian Mini Apps in global directories is hard and fake bots are everywhere. MiniBazaar screens every submission for scam patterns before publication, builds a Persian page with screenshots for each app, and publishes user reviews with moderation.',
      'Listing is free for developers; placement promotion is paid with Telegram Stars or TON. MiniBazaar itself is also a Telegram Mini App, and everything happens inside Telegram.',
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
    description: 'An independent security and quality audit of your Telegram Mini App by the MiniBazaar team: token & bot, initData, Stars & TON payments, scam risks, privacy and trust signals. Report within 3 business days, €49.',
    h1: 'Telegram Mini App Audit',
    paragraphs: [
      'An independent security and quality audit of your Telegram Mini App by the MiniBazaar team. A written report with severity ratings and concrete fixes is delivered within 3 business days; a clean audit earns the “Audited” badge on your MiniBazaar app page. The audit costs €49 as a one-off payment; the report is delivered in Persian, Arabic or English.',
      'The audit covers six areas: bot and token management (token storage, webhook or polling, admin-access scope), server-side initData validation and replay resistance, Stars and TON payment flows (invoices, pre-checkout, successful-payment handling and on-chain verification), scam-pattern risks (recovery-phrase requests, drainers and impersonation), privacy and permissions, and trust signals such as the official link and transparent terms.',
      'The process is simple: pay by card and enter your app link and report language; the MiniBazaar team reviews the app; the report reaches your email within 3 business days. One re-check of fixes within 30 days is free, and if the audit is impossible, you receive a full refund.',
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
<p><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">Start your Mini App audit — pay €49</a></p>`,
    extraLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: 'Telegram Mini App Audit',
        serviceType: 'Telegram Mini App security and quality audit',
        provider: { '@type': 'Organization', name: 'MiniBazaar', url: SITE },
        areaServed: 'Worldwide',
        availableLanguage: ['en', 'fa', 'ar'],
        offers: {
          '@type': 'Offer',
          price: '49',
          priceCurrency: 'EUR',
          url: 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01',
          availability: 'https://schema.org/InStock',
        },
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
      'The Telegram Mini App Audit costs €49, with a severity-rated written report delivered within 3 business days in Persian, Arabic or English. Promotion packages are paid by card (EUR), Telegram Stars or TON: monthly Featured €4, Verified badge €7, Homepage hero slot €15 and Category-top slot €9; one-off €5, €9, €19 and €11 respectively; and fast-track listing review €2.',
      'Prices are in euros (EUR); VAT may be added by the payment provider depending on the buyer’s country. All products are digital. Refund terms are in the Refund policy section of the Rules page.',
    ],
    bodyExtra: `
<h2>Buy</h2>
<ul>
<li><a href="https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00">Telegram Mini App Starter Kit — Pro — buy by card €12</a></li>
<li><a href="https://luckyflop.gumroad.com/l/qoxnb">Telegram Mini App Starter Kit — Pro — buy on Gumroad</a></li>
<li><a href="https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01">Telegram Mini App Audit — pay €49</a></li>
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
<h2>Persian Mini App categories</h2>
<ul>
${categories.map((cat) => `<li><a href="/en/category/${cat.slug}">${esc(gt('en', `cat.${cat.slug}.name`))} Telegram Mini Apps</a></li>`).join('\n')}
</ul>
<h2>Telegram Mini App guides</h2>
<ul>
<li><a href="/en/guides/build-mini-app">Build a Telegram Mini App — step-by-step guide</a></li>
<li><a href="/en/guides/stars-payments">Paying with Telegram Stars — safe buying and selling</a></li>
<li><a href="/en/guides/stay-safe">Spotting Telegram Mini App scams</a></li>
<li><a href="/en/guides/best-mini-apps">Best Telegram Mini Apps — Persian &amp; Arabic picks</a></li>
</ul>
<p><a href="/en/browse">All Persian Telegram Mini Apps</a> · <a href="/en/">MiniBazaar home page</a></p>`;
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
          url: `${SITE}${page.path}`,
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

/* ---------------- sitemap + robots + IndexNow key ---------------- */

function sitemapUrl({ path, lastmod, changefreq, priority, images = [] }) {
  const imageTags = images
    .map((src) => `\n    <image:image><image:loc>${SITE}${esc(src)}</image:loc></image:image>`)
    .join('');
  const faPath = path === '/ar/' || path === '/en/' ? '/' : path.startsWith('/ar/') || path.startsWith('/en/') ? path.slice(3) : path;
  const faUrl = `${SITE}${faPath === '/' ? '/' : faPath}`;
  const arUrl = `${SITE}${faPath === '/' ? '/ar/' : `/ar${faPath}`}`;
  const enUrl = `${SITE}${faPath === '/' ? '/en/' : `/en${faPath}`}`;
  const alternates =
    `\n    <xhtml:link rel="alternate" hreflang="fa" href="${faUrl}"/>` +
    `\n    <xhtml:link rel="alternate" hreflang="ar" href="${arUrl}"/>` +
    `\n    <xhtml:link rel="alternate" hreflang="en" href="${enUrl}"/>` +
    `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${faUrl}"/>`;
  return `  <url>\n    <loc>${SITE}${path}</loc>${alternates}\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>${imageTags}\n  </url>`;
}

const sitemapEntries = [
  { path: '/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  ...categories.map((cat) => ({
    path: `/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...apps.map((app) => ({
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
  { path: '/ar/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/ar/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  ...categories.map((cat) => ({
    path: `/ar/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...apps.map((app) => ({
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
  { path: '/ar/guides', lastmod: BUILD_DATE, changefreq: 'weekly', priority: '0.8' },
  ...GUIDE_SLUGS.map((slug) => ({
    path: `/ar${GUIDE_STRUCTURE[slug].path}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  { path: '/en/', lastmod: BUILD_DATE, changefreq: 'daily', priority: '1.0' },
  { path: '/en/browse', lastmod: BUILD_DATE, changefreq: 'daily', priority: '0.9' },
  ...categories.map((cat) => ({
    path: `/en/category/${cat.slug}`,
    lastmod: BUILD_DATE,
    changefreq: 'weekly',
    priority: '0.8',
  })),
  ...apps.map((app) => ({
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
];

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries.map(sitemapUrl).join('\n')}
</urlset>
`;
writeFileSync(join(DIST_DIR, 'sitemap.xml'), sitemap);

const robots = `User-agent: *
Allow: /
Disallow: /my-apps
Disallow: /ar/my-apps
Disallow: /en/my-apps
Disallow: /audit/thanks
Disallow: /ar/audit/thanks
Disallow: /en/audit/thanks
Disallow: /admin
Disallow: /ar/admin
Disallow: /en/admin

Sitemap: ${SITE}/sitemap.xml
`;
writeFileSync(join(DIST_DIR, 'robots.txt'), robots);

writeFileSync(join(DIST_DIR, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);

console.log(
  `prerender: fa+ar+en shells (home+browse+${categories.length} categories+${apps.length} apps+${STATIC_PAGES.length} static+my-apps each), sitemap ${sitemapEntries.length} URLs, robots.txt, IndexNow key file`,
);
