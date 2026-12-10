/**
 * Captures the live MiniBazaar catalog into server/data/live-snapshot.json
 * for the PostgreSQL seed. Public API data only — no secrets.
 *
 * Usage: npx tsx scripts/snapshot-live.ts [baseUrl]
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = (process.argv[2] ?? 'https://minibazaar-server.onrender.com').replace(/\/+$/, '');
const here = dirname(fileURLToPath(import.meta.url));
const outPath = join(here, '..', 'data', 'live-snapshot.json');

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(`${path} -> HTTP ${response.status}`);
  return response.json();
}

const appsPayload = (await getJson('/api/apps')) as { apps?: unknown[] } | unknown[];
const apps = (Array.isArray(appsPayload) ? appsPayload : (appsPayload.apps ?? [])) as Array<{
  slug: string;
}>;

const reviews: Record<string, unknown[]> = {};
for (const app of apps) {
  const payload = (await getJson(`/api/apps/${app.slug}/reviews`)) as {
    reviews?: unknown[];
  };
  if (payload.reviews && payload.reviews.length > 0) {
    reviews[app.slug] = payload.reviews;
  }
}

const warningsPayload = (await getJson('/api/scam-warnings')) as
  | { warnings?: unknown[] }
  | unknown[];

const snapshot = {
  capturedAt: new Date().toISOString(),
  source: base,
  apps,
  reviews,
  trustStats: await getJson('/api/trust-stats'),
  stats: await getJson('/api/stats'),
  scamWarnings: Array.isArray(warningsPayload) ? warningsPayload : (warningsPayload.warnings ?? []),
};

writeFileSync(outPath, JSON.stringify(snapshot, null, 1));
console.log(
  `snapshot: ${apps.length} apps, ${Object.keys(reviews).length} apps with reviews -> ${outPath}`,
);
