import { loadConfig } from './config.js';
import { createDb, type Db } from './db.js';
import { createMongoPrimary } from './mongo-primary.js';

/**
 * MongoDB primary cutover CLI (docs/MONGO_PRIMARY.md):
 *
 *   npm run mongo:primary --workspace=server -- status
 *   npm run mongo:primary --workspace=server -- import [--initial|--refresh]
 *   npm run mongo:primary --workspace=server -- import --refresh --force --confirm=overwrite-live-mongo-primary
 *   npm run mongo:primary --workspace=server -- parity
 *   npm run mongo:primary --workspace=server -- reverse-sync --confirm=reverse-sync-mongo-to-pg
 *
 * Reads MONGODB_URI / MONGODB_DATABASE / DATABASE_URL / DB_MODE from
 * the environment. The SQL side is PostgreSQL (DATABASE_URL) whenever
 * configured, including when DB_MODE=mongo (parity/reverse-sync).
 * Output is counts/checksums only, never row data or secrets.
 * This CLI never changes DB_MODE or deploys anything.
 */
const config = loadConfig();
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string): boolean => rest.includes(`--${name}`);
const option = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  const found = rest.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
};

let sqlDb: Db | null = null;
if (config.databaseUrl) {
  sqlDb = createDb({ mode: 'pg', databaseUrl: config.databaseUrl });
} else if (config.dbMode === 'sqlite') {
  sqlDb = createDb({ mode: 'sqlite', sqlitePath: 'data/minibazaar.db' });
}

const primary = createMongoPrimary(config, sqlDb);
try {
  if (!primary.enabled) {
    console.error('MongoDB primary tooling disabled: set MONGODB_URI.');
    process.exitCode = 1;
  } else if (command === 'status') {
    console.log(JSON.stringify({ ok: true, dbMode: config.dbMode, ...(await primary.status()) }));
  } else if (command === 'import') {
    const result = await primary.importFromReplica({
      mode: flag('initial') ? 'initial' : flag('refresh') ? 'refresh' : undefined,
      force: flag('force'),
      confirm: option('confirm'),
      maintenanceConfirmed: config.maintenanceMode,
    });
    console.log(JSON.stringify({ ok: true, ...result }));
  } else if (command === 'parity') {
    const result = await primary.parity();
    console.log(JSON.stringify({ ok: result.match, ...result }));
    if (!result.match) process.exitCode = 2;
  } else if (command === 'reverse-sync') {
    const result = await primary.reverseSync({ confirm: option('confirm'), maintenanceConfirmed: config.maintenanceMode });
    console.log(JSON.stringify({ ok: result.parity.match, ...result }));
    if (!result.parity.match) process.exitCode = 2;
  } else {
    console.error(
      'Usage: mongo:primary -- <status|import [--initial|--refresh] [--force --confirm=...]|parity|reverse-sync --confirm=...>',
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'mongo_primary_failed');
  process.exitCode = 1;
} finally {
  await primary.close();
  await sqlDb?.close();
}
