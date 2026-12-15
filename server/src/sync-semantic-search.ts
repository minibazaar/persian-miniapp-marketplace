import { loadConfig } from './config.js';
import { createSemanticSearch } from './semantic-search.js';
import { createStore } from './store.js';

/**
 * One-off/maintenance sync: npm run sync:semantic --workspace=server
 * Reads the primary catalog (SQLite/PostgreSQL/MongoDB per DB_MODE) and
 * upserts Voyage embeddings into MongoDB Atlas. Requires
 * VOYAGE_API_KEY + MONGODB_URI in the environment.
 */
const config = loadConfig();
const semantic = createSemanticSearch(config);
if (!semantic.enabled) {
  console.error('Semantic search disabled: set VOYAGE_API_KEY and MONGODB_URI.');
  process.exitCode = 1;
} else {
  const store = await createStore({
    mode: config.dbMode,
    databaseUrl: config.databaseUrl,
    mongodbUri: config.mongodbUri,
    mongodbDatabase: config.mongodbDatabase,
    // Reading the catalog for embedding sync must not mark the
    // primary live; only the server entrypoint boot does that.
    mongoMarkLive: false,
    bootSeedSnapshot: config.dbMode === 'pg',
  });
  try {
    const result = await semantic.sync(await store.listApps({}), (progress) => {
      console.error(JSON.stringify({ progress }));
    });
    console.log(JSON.stringify({ ok: true, ...result }));
  } finally {
    await store.close();
    await semantic.close();
  }
}
