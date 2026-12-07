import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { setTelegramWebhook } from './payments.js';
import { createStore } from './store.js';

const config = loadConfig();
const store = createStore();
const app = createApp(config, store);

const server = app.listen(config.port, () => {
  console.log(`[minibazaar] server listening on http://localhost:${config.port}`);
  console.log('[minibazaar] SQLite database: server/data/minibazaar.db');

  if (config.botToken && config.publicUrl) {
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
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
