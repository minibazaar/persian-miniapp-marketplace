#!/usr/bin/env node
/**
 * Registers locally captured screenshots in the MiniBazaar catalog.
 *
 * Scans client/public/screenshots/ for `<slug>-<n>.png|jpg` files,
 * matches each slug to its catalog app, and PATCHes the app's
 * `screenshots` field through the admin curation API with paths
 * like `/screenshots/<slug>-1.png` (served statically by the
 * client build). Idempotent: apps whose registered screenshots
 * already match the files on disk are skipped.
 *
 * Usage:
 *   node scripts/register-screenshots.mjs [--dry-run]
 *
 * Env:
 *   MINIBAZAAR_API_URL   API base (default https://minibazaar-server.onrender.com)
 *   MINIBAZAAR_ADMIN_TOKEN  admin token (default: ./.admin-token file)
 *
 * The admin token is read from the environment or the .admin-token
 * file and is never printed.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const screenshotsDir = join(repoRoot, 'client', 'public', 'screenshots');
const apiBase = (process.env.MINIBAZAAR_API_URL ?? 'https://minibazaar-server.onrender.com').replace(/\/$/, '');
const dryRun = process.argv.includes('--dry-run');

function adminToken() {
  if (process.env.MINIBAZAAR_ADMIN_TOKEN) return process.env.MINIBAZAAR_ADMIN_TOKEN.trim();
  const tokenPath = join(repoRoot, '.admin-token');
  if (existsSync(tokenPath)) return readFileSync(tokenPath, 'utf8').trim();
  return '';
}

function collectScreenshots() {
  const bySlug = new Map();
  for (const file of readdirSync(screenshotsDir).sort()) {
    const match = /^([a-z0-9][a-z0-9-]*)-(\d+)\.(png|jpe?g|webp)$/i.exec(file);
    if (!match) continue;
    const slug = match[1].toLowerCase();
    const index = Number(match[2]);
    if (!bySlug.has(slug)) bySlug.set(slug, []);
    bySlug.get(slug).push({ index, path: `/screenshots/${file}` });
  }
  for (const entries of bySlug.values()) {
    entries.sort((a, b) => a.index - b.index);
  }
  return bySlug;
}

async function main() {
  const token = adminToken();
  if (!token && !dryRun) {
    console.error('No admin token: set MINIBAZAAR_ADMIN_TOKEN or create ./.admin-token');
    process.exit(1);
  }

  const bySlug = collectScreenshots();
  if (bySlug.size === 0) {
    console.log('No <slug>-<n>.png files found in client/public/screenshots/');
    return;
  }

  const listResponse = await fetch(`${apiBase}/api/apps?full=1&limit=500`);
  if (!listResponse.ok) {
    console.error(`Catalog fetch failed: HTTP ${listResponse.status}`);
    process.exit(1);
  }
  const catalog = await listResponse.json();
  const apps = new Map((catalog.apps ?? catalog).map((app) => [app.slug, app]));

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const [slug, entries] of bySlug) {
    const paths = entries.map((entry) => entry.path);
    const app = apps.get(slug);
    if (!app) {
      console.log(`SKIP ${slug}: no catalog app with this slug (${paths.length} file(s) ignored)`);
      skipped += 1;
      continue;
    }
    const current = app.screenshots ?? [];
    if (JSON.stringify(current) === JSON.stringify(paths)) {
      console.log(`OK   ${slug}: already registered (${paths.length} screenshot(s))`);
      skipped += 1;
      continue;
    }
    if (dryRun) {
      console.log(`DRY  ${slug}: would register ${paths.join(', ')} (current: ${current.join(', ') || 'none'})`);
      updated += 1;
      continue;
    }
    const response = await fetch(`${apiBase}/api/admin/apps/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ screenshots: paths }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      console.log(`FAIL ${slug}: HTTP ${response.status} ${body.slice(0, 200)}`);
      failed += 1;
      continue;
    }
    console.log(`DONE ${slug}: registered ${paths.length} screenshot(s)`);
    updated += 1;
  }

  console.log(`\nSummary: ${updated} updated, ${skipped} skipped, ${failed} failed${dryRun ? ' (dry run)' : ''}`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
