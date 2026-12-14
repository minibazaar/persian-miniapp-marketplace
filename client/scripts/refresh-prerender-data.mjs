/**
 * Refreshes client/prerender-data.json from the live MiniBazaar API.
 *
 * The prerender script builds SEO shells from this committed snapshot so
 * builds stay reproducible offline. Run this when seed/live apps change:
 *   node scripts/refresh-prerender-data.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = join(HERE, '..');
const API = process.env.MINIBAZAAR_API || 'https://minibazaar-server.onrender.com';

async function getJson(path) {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

/* Best-effort GET for endpoints that may not be deployed yet
 * (developers, trust stats). Returns null instead of failing. */
async function getJsonOptional(path) {
  try {
    return await getJson(path);
  } catch (error) {
    console.warn(`${path}: ${error.message} (continuing without it)`);
    return null;
  }
}

/* Developer slug derivation — the single source of truth for
 * /developer/<slug> URLs. The API's own slug wins when present
 * (app.developerSlug / developers endpoint); otherwise the slug is
 * derived from the developer display name: Latin names slugify
 * directly, Persian/Arabic names transliterate letter by letter.
 * prerender.mjs carries the identical fallback for stale snapshots. */
const FA_TRANSLIT = {
  'ا': 'a', 'آ': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch',
  'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's',
  'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'gh', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'و': 'v',
  'ه': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ئ': 'i', 'ؤ': 'o', 'ء': '', '‌': '-',
};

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

const [appsRes, categoriesRes] = await Promise.all([getJson('/api/apps?full=1'), getJson('/api/categories')]);

/* Per-app scam-check verdict (risk score/level) for the static
 * /check/<slug> shells. Best-effort: a failed or rate-limited call
 * stores null and the prerender falls back to the green-check steps. */
async function fetchScamCheck(username) {
  if (!username) return null;
  try {
    const res = await fetch(`${API}/api/scam-check?username=${encodeURIComponent(username)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const result = await res.json();
    return {
      score: typeof result.score === 'number' ? result.score : null,
      level: result.level || null,
      status: result.status || null,
      reportCount: result.reportCount || 0,
      checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.warn(`scam-check ${username}: ${error.message} (storing null)`);
    return null;
  }
}

const apps = [];
for (const app of appsRes.apps) {
  apps.push({
    slug: app.slug,
    nameFa: app.nameFa,
    nameAr: app.nameAr || '',
    shortAr: app.shortAr || '',
    descriptionAr: app.descriptionAr || '',
    editorNoteFa: app.editorNoteFa || '',
    editorNoteEn: app.editorNoteEn || '',
    editorNoteAr: app.editorNoteAr || '',
    featuresAr: app.featuresAr || [],
    nameEn: app.nameEn,
    shortFa: app.shortFa,
    descriptionFa: app.descriptionFa,
    descriptionEn: app.descriptionEn || '',
    featuresFa: app.featuresFa || [],
    category: app.category,
    iconEmoji: app.iconEmoji,
    iconColor: app.iconColor || '',
    /* No icon/cover image URL exists in the catalog today (icon is
     * emoji+color); captured defensively if the API adds one. */
    iconUrl: app.iconUrl || app.coverUrl || '',
    link: app.link,
    username: app.username,
    developer: app.developer || '',
    developerSlug: app.developerSlug || app.developer?.slug || (app.developer ? slugifyDeveloper(app.developer) : ''),
    developerTelegram: app.developerTelegram || app.developer?.telegram || '',
    developerWebsite: app.developerWebsite || app.developer?.website || '',
    verified: Boolean(app.verified),
    verifiedUntil: app.verifiedUntil || null,
    isMiniApp: Boolean(app.isMiniApp),
    supportsPersian: Boolean(app.supportsPersian),
    languages: app.languages || [],
    monthlyUsers: app.monthlyUsers || 0,
    upvotes: app.upvotes || 0,
    /* Curated display rating; NOT a review average — prerender only
     * emits aggregateRating from reviewCount/reviewAverage. */
    rating: app.rating ?? null,
    reviewCount: app.reviewCount || 0,
    reviewAverage: app.reviewAverage ?? null,
    screenshots: app.screenshots || [],
    featured: Boolean(app.featured),
    featuredUntil: app.featuredUntil || null,
    heroUntil: app.heroUntil || null,
    categoryTopUntil: app.categoryTopUntil || null,
    origin: app.origin || null,
    /* App price, if the catalog ever carries one (premium apps);
     * absent today, so prerender emits the free Offer. */
    price: app.price ?? app.premiumPrice ?? null,
    priceCurrency: app.priceCurrency || null,
    /* Declared in-app pricing amounts (Stars/TON), when the API
     * carries them; absent today — the declared payment methods in
     * dataSafety still drive the "in-app purchases" disclosure. */
    pricing: {
      stars: app.pricing?.stars ?? app.priceStars ?? null,
      ton: app.pricing?.ton ?? app.priceTon ?? null,
    },
    /* Data-safety declarations (server-computed; mirrors the SPA's
     * resolveDataSafety inputs). Signals stay boolean|'unknown' —
     * never coerced, so prerender can render "Not verified". */
    dataSafety: app.dataSafety
      ? {
          walletConnect: app.dataSafety.walletConnect ?? 'unknown',
          seedPhraseAsk: app.dataSafety.seedPhraseAsk ?? 'unknown',
          payments: app.dataSafety.payments
            ? {
                stars: Boolean(app.dataSafety.payments.stars),
                ton: Boolean(app.dataSafety.payments.ton),
                card: Boolean(app.dataSafety.payments.card),
              }
            : null,
          externalLinks: app.dataSafety.externalLinks ?? 'unknown',
          dataCollected: Array.isArray(app.dataSafety.dataCollected) ? app.dataSafety.dataCollected : null,
        }
      : null,
    developerVerified: Boolean(app.developerVerified),
    /* Green-check security badge (computed on read by the API). */
    security: app.security
      ? {
          greenCheck: Boolean(app.security.greenCheck),
          steps: (app.security.steps || []).map((step) => ({
            key: step.key,
            passed: Boolean(step.passed),
          })),
        }
      : null,
    scamCheck: await fetchScamCheck(app.username),
    createdAt: app.createdAt || null,
    updatedAt: app.updatedAt || app.createdAt || null,
  });
}

const categories = (categoriesRes.categories || categoriesRes).map((cat) => ({
  name: cat.name,
  slug: cat.slug,
  icon: cat.icon,
  descriptionFa: cat.descriptionFa,
}));

/* Developers: prefer the API's developer directory when deployed
 * (GET /api/developers), else derive the roster from app payloads. */
const developersRes = await getJsonOptional('/api/developers');
const apiDevelopers = developersRes?.developers || (Array.isArray(developersRes) ? developersRes : []);
const developerBySlug = new Map();
for (const dev of apiDevelopers) {
  const slug = dev.slug || (dev.name ? slugifyDeveloper(dev.name) : '');
  if (!slug) continue;
  developerBySlug.set(slug, {
    slug,
    name: dev.name || '',
    nameEn: dev.nameEn || '',
    bio: dev.bio || dev.description || '',
    telegram: dev.telegram || dev.telegramUsername || '',
    website: dev.website || dev.url || '',
    type: dev.type || '',
    appSlugs: [],
  });
}
for (const app of apps) {
  if (!app.developerSlug) continue;
  if (!developerBySlug.has(app.developerSlug)) {
    developerBySlug.set(app.developerSlug, {
      slug: app.developerSlug,
      name: app.developer,
      nameEn: '',
      bio: '',
      telegram: app.developerTelegram || '',
      website: app.developerWebsite || '',
      type: '',
      appSlugs: [],
    });
  }
  developerBySlug.get(app.developerSlug).appSlugs.push(app.slug);
}
const developers = [...developerBySlug.values()].sort((a, b) => b.appSlugs.length - a.appSlugs.length);

/* Trust stats for the static /trust shell counters. Endpoint name
 * is being added server-side; try the expected names in order. */
let trustStats = null;
for (const path of ['/api/trust-stats', '/api/scam-stats', '/api/stats']) {
  const stats = await getJsonOptional(path);
  if (stats) {
    trustStats = { ...stats, source: path, fetchedAt: new Date().toISOString() };
    break;
  }
}

writeFileSync(
  join(CLIENT_DIR, 'prerender-data.json'),
  `${JSON.stringify({ apps, categories, developers, trustStats, refreshedAt: new Date().toISOString() }, null, 2)}\n`,
);
console.log(
  `prerender-data: ${apps.length} apps, ${categories.length} categories, ${developers.length} developers (${apiDevelopers.length ? 'API directory' : 'derived from apps'}), trust stats ${trustStats ? `from ${trustStats.source}` : 'unavailable'} — ${API}`,
);
