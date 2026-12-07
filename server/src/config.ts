import { createHash } from 'node:crypto';

/**
 * Server configuration, read from environment variables only.
 *
 * Monetization is intentionally demo-safe by default:
 * - Without BOT_TOKEN, Stars invoices are demo references (no real charge).
 * - Without TON_WALLET_ADDRESS, TON intents use a clearly marked demo
 *   placeholder address (no real funds should be sent).
 * - With BOT_TOKEN and PUBLIC_URL, the server registers a Telegram webhook
 *   for real Stars settlement (pre-checkout + successful payment updates).
 */
export interface Config {
  port: number;
  /** Browser origins allowed to call the API. Empty = allow any origin. */
  corsOrigins: string[];
  /** Telegram bot token used only to create real Stars invoice links. */
  botToken: string;
  /** TON wallet address that receives real TON payments when configured. */
  tonWalletAddress: string;
  /** Public HTTPS base URL of this server (no trailing slash). Empty = unset. */
  publicUrl: string;
  /**
   * Secret token Telegram sends back in the
   * X-Telegram-Bot-Api-Secret-Token webhook header. Derived from the bot
   * token when WEBHOOK_SECRET is not set explicitly. Never log this value.
   */
  webhookSecret: string;
  /** Admin API token (ADMIN_TOKEN). Empty = admin endpoints disabled (503). */
  adminToken: string;
  /** Google Safe Browsing API key. Empty = URL safety checks are skipped. */
  googleSafeBrowsingKey: string;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const botToken = (env.BOT_TOKEN ?? env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const explicitSecret = (env.WEBHOOK_SECRET ?? '').trim();
  // Stable fallback secret so webhook verification works out of the box in
  // real mode. Derived from the bot token; never logged anywhere.
  const webhookSecret =
    explicitSecret ||
    (botToken ? createHash('sha256').update(botToken).digest('hex').slice(0, 32) : '');

  return {
    port: envInt('PORT', 3000),
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    botToken,
    tonWalletAddress: (env.TON_WALLET_ADDRESS ?? '').trim(),
    publicUrl: (env.PUBLIC_URL ?? '').trim().replace(/\/+$/, ''),
    webhookSecret,
    adminToken: (env.ADMIN_TOKEN ?? '').trim(),
    googleSafeBrowsingKey: (env.GOOGLE_SAFE_BROWSING_KEY ?? '').trim(),
  };
}
