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

const [appsRes, categoriesRes] = await Promise.all([getJson('/api/apps'), getJson('/api/categories')]);

const apps = appsRes.apps.map((app) => ({
  slug: app.slug,
  nameFa: app.nameFa,
  nameEn: app.nameEn,
  shortFa: app.shortFa,
  descriptionFa: app.descriptionFa,
  descriptionEn: app.descriptionEn || '',
  featuresFa: app.featuresFa || [],
  category: app.category,
  iconEmoji: app.iconEmoji,
  link: app.link,
  username: app.username,
  developer: app.developer || '',
  verified: Boolean(app.verified),
  isMiniApp: Boolean(app.isMiniApp),
  supportsPersian: Boolean(app.supportsPersian),
  languages: app.languages || [],
  monthlyUsers: app.monthlyUsers || 0,
  upvotes: app.upvotes || 0,
  reviewCount: app.reviewCount || 0,
  reviewAverage: app.reviewAverage ?? null,
  screenshots: app.screenshots || [],
  featured: Boolean(app.featured),
  updatedAt: app.updatedAt || app.createdAt || null,
}));

const categories = (categoriesRes.categories || categoriesRes).map((cat) => ({
  name: cat.name,
  slug: cat.slug,
  icon: cat.icon,
  descriptionFa: cat.descriptionFa,
}));

writeFileSync(
  join(CLIENT_DIR, 'prerender-data.json'),
  `${JSON.stringify({ apps, categories, refreshedAt: new Date().toISOString() }, null, 2)}\n`,
);
console.log(`prerender-data: ${apps.length} apps, ${categories.length} categories from ${API}`);
