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
const SITE = 'https://minibazaar.netlify.app';
const OG_IMAGE = `${SITE}/screenshots/minibazaar-640x360.png`;
const INDEXNOW_KEY = 'b7e2c9a41f6d48e3a5c0d9f27b813e6a';
const BUILD_DATE = new Date().toISOString().slice(0, 10);

const data = JSON.parse(readFileSync(join(CLIENT_DIR, 'prerender-data.json'), 'utf8'));
const faq = JSON.parse(readFileSync(join(CLIENT_DIR, 'src/lib/seo-faq.json'), 'utf8')).faqs;
const shell = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');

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

function breadcrumbNav(items) {
  const links = items
    .map((item, i) =>
      i === items.length - 1
        ? `<span aria-current="page">${esc(item.name)}</span>`
        : `<a href="${item.path}">${esc(item.name)}</a>`,
    )
    .join(' › ');
  return `<nav aria-label="مسیر صفحه">${links}</nav>`;
}

const STATIC_STYLE = `<style>
.seo-static{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;max-width:880px;margin:0 auto;padding:24px 16px 48px;line-height:1.9;color:#0f172a}
.seo-static h1{font-size:1.7rem;line-height:1.5}.seo-static h2{font-size:1.25rem;margin-top:1.6em}
.seo-static a{color:#0f766e}.seo-static ul{padding-inline-start:1.2em}
.seo-static img{max-width:100%;height:auto;border-radius:12px}
.seo-static dt{font-weight:700}.seo-static dd{margin:0 0 .4em}
</style>`;

function buildShell({ path, title, description, body, jsonLd = [], robots = 'index,follow', ogType = 'website', ogImage = OG_IMAGE }) {
  const url = `${SITE}${path === '/' ? '/' : path}`;
  let html = shell;
  html = setTag(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = setTag(html, /<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${esc(description)}" />`);
  html = setTag(html, /<meta\s+name="robots"[^>]*\/>/, `<meta name="robots" content="${robots}" />`);
  html = setTag(html, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${url}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="fa"[^>]*\/>/, `<link rel="alternate" hreflang="fa" href="${url}" />`);
  html = setTag(html, /<link rel="alternate" hreflang="x-default"[^>]*\/>/, `<link rel="alternate" hreflang="x-default" href="${url}" />`);
  html = setTag(html, /<meta property="og:type"[^>]*\/>/, `<meta property="og:type" content="${ogType}" />`);
  html = setTag(html, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${esc(title)}" />`);
  html = setTag(html, /<meta property="og:description"[^>]*\/>/, `<meta property="og:description" content="${esc(description)}" />`);
  html = setTag(html, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${url}" />`);
  html = setTag(html, /<meta property="og:image"[^>]*\/>/, `<meta property="og:image" content="${ogImage}" />`);
  html = setTag(html, /<meta property="og:locale"[^>]*\/>/, `<meta property="og:locale" content="fa_IR" />`);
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

function appListItem(app) {
  return `<li><a href="/app/${app.slug}"><strong>${esc(app.nameFa)}</strong></a> — ${esc(app.shortFa)}</li>`;
}

/* ---------------- shared schema ---------------- */

const organization = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'مینی‌بازار',
  alternateName: 'MiniBazaar',
  url: SITE,
  logo: OG_IMAGE,
  description: 'بازار فارسی مینی‌اپ‌ها و ربات‌های تلگرام؛ کشف، بررسی و باز کردن مینی‌اپ‌های فارسی‌زبان داخل تلگرام.',
  sameAs: [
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

function itemList(name, listApps, path) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url: `${SITE}${path}`,
    inLanguage: 'fa',
    numberOfItems: listApps.length,
    itemListElement: listApps.map((app, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: app.nameFa,
      url: `${SITE}/app/${app.slug}`,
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

function appSchema(app) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: app.nameFa,
    alternateName: app.nameEn,
    description: truncate(app.descriptionFa || app.shortFa, 300),
    url: `${SITE}/app/${app.slug}`,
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
<h1>مینی‌بازار؛ بازار مینی‌اپ‌های فارسی تلگرام</h1>
<p>مینی‌بازار جایی است برای پیدا کردن مینی‌اپ‌ها و ربات‌های فارسی تلگرام: اپ‌های ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی، همه در یک بازار فارسی. هر مینی‌اپ صفحه اختصاصی با توضیح فارسی، قابلیت‌ها، امتیاز و نظر کاربران و نشان تأیید دارد تا پیش از باز کردن یا پرداخت، انتخاب آگاهانه‌تری داشته باشید.</p>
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
<h2>پرسش‌های پرتکرار درباره مینی‌اپ‌های فارسی تلگرام</h2>
${faq.map((item) => `<h3>${esc(item.q)}</h3>\n<p>${esc(item.a)}</p>`).join('\n')}
<h2>دسترسی سریع</h2>
<ul>
<li><a href="/browse">همه مینی‌اپ‌ها</a></li>
<li><a href="/scam-check">بررسی کلاهبرداری ربات و مینی‌اپ</a></li>
<li><a href="/submit">ثبت رایگان مینی‌اپ در مینی‌بازار</a></li>
<li><a href="/promote">ارتقای اپ با استارز و TON</a></li>
<li><a href="/about">مینی‌بازار چیست؟</a></li>
<li><a href="/rules">قوانین و حریم خصوصی</a></li>
</ul>`;

writeShell(
  '/',
  buildShell({
    path: '/',
    title: 'مینی‌بازار | بازار مینی‌اپ‌های فارسی تلگرام',
    description: 'مینی‌بازار — بازار فارسی مینی‌اپ‌ها و ربات‌های تلگرام. بهترین مینی‌اپ‌های فارسی تلگرام را پیدا کنید، امتیاز و نظر کاربران را ببینید و با یک کلیک در تلگرام باز کنید.',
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
<p>پیش از پرداخت یا وصل کردن کیف پول در هر مینی‌اپی، نام کاربری ربات را در <a href="/scam-check">بررسی کلاهبرداری مینی‌بازار</a> چک کنید.</p>`;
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
    description: 'پیش از پرداخت یا وصل کردن کیف پول، نام کاربری ربات یا مینی‌اپ تلگرام را در مینی‌بازار بررسی کنید تا ربات‌های جعلی و قرعه‌کشی‌های ساختگی را بشناسید.',
    h1: 'بررسی کلاهبرداری ربات و مینی‌اپ تلگرام',
    paragraphs: [
      'ربات‌های جعلی با نام‌های شبیه برندهای معروف، قرعه‌کشی‌های ساختگی و مینی‌اپ‌هایی که کیف پول شما را خالی می‌کنند، هر روز بیشتر می‌شوند. ابزار بررسی کلاهبرداری مینی‌بازار نام کاربری ربات یا لینک مینی‌اپ را با فهرست اپ‌های تأییدشده و گزارش‌های کاربران مقایسه می‌کند.',
      'نشانه‌های خطر را بشناسید: درخواست عبارت بازیابی یا کلید خصوصی، وعده سود تضمینی، فشار برای پرداخت سریع و نام کاربریِ شبیه نام‌های معروف با یک حرف اضافه. هیچ مینی‌اپ سالمی عبارت بازیابی کیف پول شما را نمی‌خواهد.',
      'اگر اپی در مینی‌بازار نشان تأیید دارد، یعنی از بررسی امنیتی بازار عبور کرده است؛ با این حال همیشه پیش از پرداخت، نام کاربری دقیق ربات را با صفحه اپ در مینی‌بازار تطبیق دهید.',
    ],
  },
  {
    path: '/about',
    title: 'مینی‌بازار چیست؟ بازار فارسی مینی‌اپ‌های تلگرام',
    description: 'مینی‌بازار بازار فارسی مینی‌اپ‌ها و ربات‌های تلگرام است؛ کشف آسان اپ‌های فارسی‌زبان، بررسی امنیتی پیش از انتشار و نظر واقعی کاربران.',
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
    ],
  },
];

for (const page of STATIC_PAGES) {
  const body = `
${breadcrumbNav([{ name: 'مینی‌بازار', path: '/' }, { name: page.h1, path: page.path }])}
<h1>${esc(page.h1)}</h1>
${page.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n')}
<h2>دسته‌بندی مینی‌اپ‌های فارسی</h2>
<ul>
${categories.map((cat) => `<li><a href="/category/${cat.slug}">مینی‌اپ‌های ${esc(cat.name)} تلگرام</a></li>`).join('\n')}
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
      ],
    }),
  );
}

/* ---------------- private: /my-apps (noindex) ---------------- */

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

/* ---------------- sitemap + robots + IndexNow key ---------------- */

function sitemapUrl({ path, lastmod, changefreq, priority, images = [] }) {
  const imageTags = images
    .map((src) => `\n    <image:image><image:loc>${SITE}${esc(src)}</image:loc></image:image>`)
    .join('');
  return `  <url>\n    <loc>${SITE}${path}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>${imageTags}\n  </url>`;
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
    priority: '0.5',
  })),
];

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${sitemapEntries.map(sitemapUrl).join('\n')}
</urlset>
`;
writeFileSync(join(DIST_DIR, 'sitemap.xml'), sitemap);

const robots = `User-agent: *
Allow: /
Disallow: /my-apps

Sitemap: ${SITE}/sitemap.xml
`;
writeFileSync(join(DIST_DIR, 'robots.txt'), robots);

writeFileSync(join(DIST_DIR, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);

console.log(
  `prerender: home+browse+${categories.length} categories+${apps.length} apps+${STATIC_PAGES.length} static+my-apps shells, sitemap ${sitemapEntries.length} URLs, robots.txt, IndexNow key file`,
);
