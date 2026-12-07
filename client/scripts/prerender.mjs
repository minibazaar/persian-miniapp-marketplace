/**
 * Post-build SEO prerender.
 *
 * MiniBazaar is a client-side SPA, so crawlers and link unfurlers would
 * otherwise see one generic shell for every app page. This script runs
 * after `vite build` and writes a static HTML shell per seed app at
 * dist/app/<slug>/index.html with that app's <title>, meta description,
 * Open Graph tags and canonical URL injected, plus dist/sitemap.xml and
 * dist/robots.txt. Netlify serves existing static files before the SPA
 * redirect (the redirect in netlify.toml has no force), so the shells
 * win for crawlers while the SPA still boots normally for users.
 *
 * Data source: client/prerender-data.json — a committed snapshot of the
 * server seed (server/src/seed.ts). When seed apps change, regenerate
 * the snapshot (see README) and rebuild; newly submitted apps get a
 * shell on the next build after the snapshot is refreshed.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = join(HERE, '..');
const DIST_DIR = join(CLIENT_DIR, 'dist');
const SITE = 'https://minibazaar.netlify.app';
const OG_IMAGE = `${SITE}/screenshots/minibazaar-640x360.png`;

const data = JSON.parse(readFileSync(join(CLIENT_DIR, 'prerender-data.json'), 'utf8'));
const shell = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function truncate(value, max) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Replaces the content of an existing meta/title tag or appends it. */
function setTag(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, replacement) : html.replace('</head>', `    ${replacement}\n  </head>`);
}

function appShell(app) {
  const url = `${SITE}/app/${app.slug}`;
  const title = `${app.nameFa} (${app.nameEn}) | مینی‌بازار`;
  const description = truncate(app.shortFa || app.descriptionFa, 160);
  let html = shell;
  html = setTag(html, /<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = setTag(
    html,
    /<meta\s+name="description"[\s\S]*?\/>/,
    `<meta name="description" content="${escapeHtml(description)}" />`,
  );
  html = setTag(html, /<meta property="og:title"[^>]*\/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  html = setTag(
    html,
    /<meta property="og:description"[^>]*\/>/,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
  );
  html = setTag(html, /<meta property="og:url"[^>]*\/>/, `<meta property="og:url" content="${url}" />`);
  html = setTag(html, /<meta property="og:image"[^>]*\/>/, `<meta property="og:image" content="${OG_IMAGE}" />`);
  html = setTag(html, /<link rel="canonical"[^>]*\/>/, `<link rel="canonical" href="${url}" />`);
  return html;
}

for (const app of data.apps) {
  const dir = join(DIST_DIR, 'app', app.slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), appShell(app));
}

const staticPaths = ['/', '/browse', '/submit', '/my-apps', '/promote', '/scam-check', '/about', '/rules'];
const categoryPaths = data.categories.map((name) => `/category/${encodeURIComponent(name)}`);
const appPaths = data.apps.map((app) => `/app/${app.slug}`);
const urls = [...staticPaths, ...categoryPaths, ...appPaths];

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((path) => `  <url><loc>${SITE}${path}</loc></url>`).join('\n')}
</urlset>
`;
writeFileSync(join(DIST_DIR, 'sitemap.xml'), sitemap);

const robots = `User-agent: *
Allow: /

Sitemap: ${SITE}/sitemap.xml
`;
writeFileSync(join(DIST_DIR, 'robots.txt'), robots);

console.log(`prerender: ${data.apps.length} app shells, sitemap with ${urls.length} URLs, robots.txt`);
