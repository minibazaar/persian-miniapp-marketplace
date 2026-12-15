import { loadConfig } from './config.js';
import { createMongoReplication } from './mongo-replication.js';
import { createStore } from './store.js';

/**
 * One-off/maintenance replica run:
 *   npm run replicate:mongo --workspace=server
 * Copies every primary-database table (SQLite/PostgreSQL per DB_MODE)
 * into MongoDB `replica_<table>` collections and verifies counts +
 * checksums. Requires MONGODB_URI. The SQL database stays
 * authoritative; this never switches reads or writes. Output is
 * counts/checksums only, never row data.
 */
const config = loadConfig();
if (config.dbMode === 'mongo') {
  console.error(
    'DB_MODE=mongo: SQL->Mongo replication is disabled (Mongo is primary). ' +
      'Use reverse-sync for rollback: npm run mongo:primary -- reverse-sync --confirm=reverse-sync-mongo-to-pg',
  );
  process.exit(1);
}
const store = await createStore({
  mode: config.dbMode,
  databaseUrl: config.databaseUrl,
  // Never boot-seed from the CLI: replication must copy what is
  // actually in the primary database, not seed a fresh one.
  bootSeedSnapshot: false,
});
const replication = createMongoReplication(config, store.replicationDb());
if (!replication.enabled) {
  console.error('MongoDB replication disabled: set MONGODB_URI.');
  process.exitCode = 1;
  await store.close();
} else {
  try {
    const result = await replication.run((progress) => {
      console.error(JSON.stringify({ progress }));
    });
    console.log(JSON.stringify({ ok: true, ...result }));
  } finally {
    await replication.close();
    await store.close();
  }
}
