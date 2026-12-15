import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { setTelegramWebhook } from './payments.js';
import { verifyBotExists } from './security.js';
import { captureError, initSentry } from './sentry.js';
import { createStore } from './store.js';
import { createSemanticSearch } from './semantic-search.js';
import { createMongoReplication } from './mongo-replication.js';
import { createMongoPrimary } from './mongo-primary.js';

const config = loadConfig();
initSentry(config.sentryDsn);

// Last-resort reporting: log + Sentry, never swallow silently.
process.on('unhandledRejection', (reason: unknown) => {
  console.error('[minibazaar] unhandled rejection:', reason);
  captureError(reason, { source: 'unhandledRejection' });
});
process.on('uncaughtException', (error: Error) => {
  console.error('[minibazaar] uncaught exception:', error);
  captureError(error, { source: 'uncaughtException' });
});
const store = await createStore({
  mode: config.dbMode,
  databaseUrl: config.databaseUrl,
  mongodbUri: config.mongodbUri,
  mongodbDatabase: config.mongodbDatabase,
  // Booting with DB_MODE=mongo is the cutover: mark the primary live
  // so a later replica import cannot silently overwrite it.
  mongoMarkLive: config.dbMode === 'mongo',
  // Fresh PostgreSQL boots self-seed from data/live-snapshot.json;
  // a non-empty catalog is never overwritten.
  bootSeedSnapshot: config.dbMode === 'pg' && !config.maintenanceMode,
});
if (store.bootSeedReport) {
  console.log(
    `[minibazaar] pg boot seed from live snapshot: ${JSON.stringify(store.bootSeedReport)}`,
  );
} else if (store.bootSeedError) {
  console.error(
    `[minibazaar] pg boot seed failed (${store.bootSeedError}); fell back to seed catalog`,
  );
}
const semanticSearch = createSemanticSearch(config);
const mongoReplication = createMongoReplication(config, store.replicationDb());
const mongoPrimary = createMongoPrimary(config, store.replicationDb());
const app = createApp(config, store, { semanticSearch, mongoReplication, mongoPrimary });

const server = app.listen(config.port, () => {
  console.log(`[minibazaar] server listening on http://localhost:${config.port}`);
  console.log(
    config.dbMode === 'pg'
      ? '[minibazaar] PostgreSQL database (DB_MODE=pg)'
      : config.dbMode === 'mongo'
        ? `[minibazaar] MongoDB primary database (DB_MODE=mongo, db=${config.mongodbDatabase})`
        : '[minibazaar] SQLite database: server/data/minibazaar.db',
  );

  if (config.maintenanceMode) {
    console.log(
      '[minibazaar] MAINTENANCE_MODE enabled: API frozen except health/admin; startup write sweeps skipped',
    );
  }

  // Green-check upkeep: re-verify every listed bot against the Bot API
  // so the bot_verified step reflects live reality after each deploy.
  // Sequential with a small delay to stay well inside Bot API limits;
  // 'unknown' (outage) leaves the stored flag untouched. Skipped in
  // maintenance mode because each result appends a security_scans row
  // and would break exact cutover parity.
  // Pre-warm the catalog/security snapshot so the first visitor
  // after a deploy does not pay the full Mongo catalog fetch.
  if (!config.maintenanceMode) {
    void store.warmCatalogCache().catch((error: unknown) => {
      console.error(
        '[minibazaar] catalog warm-up failed:',
        error instanceof Error ? error.message : error,
      );
    });
  }

  if (config.botToken && !config.maintenanceMode) {
    void (async () => {
      let verified = 0;
      const tally: Record<string, number> = {};
      for (const username of await store.listAppUsernames()) {
        const result = await verifyBotExists(config, username);
        tally[result] = (tally[result] ?? 0) + 1;
        if (result === 'bot') {
          await store.setBotVerified(username, true);
          verified += 1;
        } else if (result === 'not-found' || result === 'not-bot') {
          await store.setBotVerified(username, false);
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      console.log(
        `[minibazaar] bot re-verification sweep done: ${verified} bots confirmed (${JSON.stringify(tally)})`,
      );
    })().catch((error: unknown) => {
      console.error(
        '[minibazaar] bot re-verification sweep failed:',
        error instanceof Error ? error.message : error,
      );
    });
  }

  if (config.botToken && config.publicUrl && !config.maintenanceMode) {
    setTelegramWebhook(config)
      .then(() => console.log('[minibazaar] Telegram webhook registered for Stars settlement'))
      .catch((error: unknown) => {
        console.error(
          '[minibazaar] Telegram webhook registration failed:',
          error instanceof Error ? error.message : error,
        );
      });
  }
});

function shutdown(signal: string): void {
  console.log(`[minibazaar] ${signal} received; shutting down`);
  server.close(() => {
    void Promise.allSettled([store.close(), semanticSearch.close(), mongoReplication.close(), mongoPrimary.close()])
      .then(() => undefined)
      .catch(() => {})
      .finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
