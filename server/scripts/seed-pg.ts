/**
 * Seeds Enzonic PostgreSQL from server/data/live-snapshot.json.
 *
 * Usage:
 *   DATABASE_URL='postgres://...' npx tsx scripts/seed-pg.ts
 *
 * Creates the store in pg mode first (applies schema + SEED_APPS on an
 * empty DB), then syncs live state from the snapshot. Idempotent —
 * safe to re-run. Never prints the connection string.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';
import { seedPgFromSnapshot, type LiveSnapshot } from '../src/seed-pg.js';
import { createStore } from '../src/store.js';

const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
if (!databaseUrl) {
  console.error('DATABASE_URL is required (Enzonic pooler connection string).');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const snapshot = JSON.parse(
  readFileSync(join(here, '..', 'data', 'live-snapshot.json'), 'utf8'),
) as LiveSnapshot;
console.log(`snapshot captured ${snapshot.capturedAt} from ${snapshot.source}`);

const store = await createStore({ mode: 'pg', databaseUrl });
const db = createDb({ mode: 'pg', databaseUrl });
try {
  const report = await seedPgFromSnapshot(db, snapshot);
  console.log('seed report:', report);
  const stats = await store.scamStats();
  console.log(
    `verify: appsListed=${stats.appsListed} greenCheckCount=${stats.greenCheckCount} ` +
      `appsScreened=${stats.appsScreened} scamsRejected=${stats.scamsRejected}`,
  );
  const apps = await store.listApps();
  console.log(`catalog: ${apps.length} apps, ${apps.filter((a) => a.security.greenCheck).length} green`);
} finally {
  await db.close();
  await store.close();
}
