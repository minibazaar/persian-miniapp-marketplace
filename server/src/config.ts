/**
 * Server configuration, read from environment variables only.
 *
 * Monetization is intentionally demo-safe by default:
 * - Without BOT_TOKEN, Stars invoices are demo references (no real charge).
 * - Without TON_WALLET_ADDRESS, TON intents use a clearly marked demo
 *   placeholder address (no real funds should be sent).
 */
export interface Config {
  port: number;
  /** Browser origins allowed to call the API. Empty = allow any origin. */
  corsOrigins: string[];
  /** Telegram bot token used only to create real Stars invoice links. */
  botToken: string;
  /** TON wallet address that receives real TON payments when configured. */
  tonWalletAddress: string;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: envInt('PORT', 3000),
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    botToken: (env.BOT_TOKEN ?? env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    tonWalletAddress: (env.TON_WALLET_ADDRESS ?? '').trim(),
  };
}
