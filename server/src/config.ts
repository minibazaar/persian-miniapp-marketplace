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
 * - Without STRIPE_SECRET_KEY, card payments are disabled entirely:
 *   the Stripe endpoints return 503 and the client hides the card option.
 *   STRIPE_WEBHOOK_SECRET is additionally required for webhook settlement.
 * - Without PAYPAL_CLIENT_ID + PAYPAL_CLIENT_SECRET, PayPal checkout is
 *   disabled entirely: the PayPal endpoints return 503 and the client
 *   hides the PayPal option. PAYPAL_WEBHOOK_ID is additionally required
 *   for webhook settlement; PAYPAL_ENV selects sandbox (default) or live.
 */
export interface Config {
  port: number;
  /**
   * Browser origins allowed to call the API (CORS allowlist). Always
   * includes DEFAULT_CORS_ORIGINS; CORS_ORIGINS adds extra origins.
   * Never empty and never "any origin" — CORS fails closed.
   */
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
  /** Stripe secret key (STRIPE_SECRET_KEY). Empty = card payments disabled. */
  stripeSecretKey: string;
  /**
   * Stripe webhook signing secret (STRIPE_WEBHOOK_SECRET) for
   * /api/payments/stripe-webhook. Empty = webhook settlement disabled.
   */
  stripeWebhookSecret: string;
  /**
   * Optional Stripe Price IDs for the audit tiers and Developer Pro.
   * When set, checkout uses the dashboard Price; when empty, the
   * standard audit keeps its inline price_data checkout, while the
   * advanced audit and Developer Pro card checkouts report
   * "checkout unavailable" (Stars/TON rails still work).
   */
  stripePriceAuditStandard: string;
  stripePriceAuditAdvanced: string;
  stripePriceDevPro: string;
  /**
   * PayPal REST app client ID (PAYPAL_CLIENT_ID). Public-safe: it is
   * sent to browsers for the JS SDK. Empty = PayPal disabled.
   */
  paypalClientId: string;
  /**
   * PayPal REST app secret (PAYPAL_CLIENT_SECRET). Server-side only;
   * never sent to clients, never logged. Empty = PayPal disabled.
   */
  paypalClientSecret: string;
  /**
   * PayPal webhook ID (PAYPAL_WEBHOOK_ID) for
   * /api/payments/paypal/webhook signature verification. Empty =
   * webhook settlement disabled (capture-on-return still works).
   */
  paypalWebhookId: string;
  /** PayPal environment (PAYPAL_ENV): 'sandbox' (default) or 'live'. */
  paypalEnv: 'sandbox' | 'live';
  /**
   * Public website base URL (no trailing slash) used for Stripe Checkout
   * success/cancel redirects. Defaults to the production site.
   */
  siteUrl: string;
  /**
   * Webacy (DD.xyz) API key (WEBACY_API_KEY) for scam-check risk
   * enrichment. Empty = provider not registered; scam-check runs
   * on heuristics alone. Server-side only; never sent to clients.
   */
  webacyApiKey: string;
  /** Webacy API base URL (WEBACY_API_BASE_URL). Defaults to production. */
  webacyApiBaseUrl: string;
  /**
   * Database backend (DB_MODE). 'sqlite' (default) keeps the
   * historical ephemeral file; 'pg' uses DATABASE_URL (Enzonic
   * PostgreSQL pooler); 'mongo' makes MongoDB Atlas the primary
   * read/write database (MONGODB_URI required, fails closed when
   * missing). An unrecognized non-empty DB_MODE throws at startup —
   * a typo during cutover must never silently become SQLite.
   * Rollback from mongo is reverse-sync + DB_MODE=pg
   * (docs/MONGO_PRIMARY.md).
   */
  dbMode: 'sqlite' | 'pg' | 'mongo';
  /** PostgreSQL connection string (DATABASE_URL). Empty in sqlite mode. */
  databaseUrl: string;
  /**
   * Semantic-search sidecar + MongoDB replica/primary. Semantic
   * search needs VOYAGE_API_KEY + MONGODB_URI; missing either leaves
   * lexical search unchanged. With DB_MODE=mongo the same
   * MONGODB_URI/MONGODB_DATABASE also serve the primary collections.
   */
  voyageApiKey: string;
  voyageModel: string;
  voyageDimensions: number;
  voyageApiBaseUrl: string;
  mongodbUri: string;
  mongodbDatabase: string;
  mongodbCollection: string;
  /** Replica collection prefix (MONGODB_REPLICA_PREFIX). Default replica_. */
  mongodbReplicaPrefix: string;
  /** Rows per replica read/write batch (MONGODB_REPLICA_BATCH_SIZE). */
  mongodbReplicaBatchSize: number;
  semanticMinScore: number;
  /** Voyage free/no-payment limits are 3 RPM + 10K TPM; sync pacing defaults stay below both. */
  semanticSyncBatchSize: number;
  semanticSyncMaxBatchChars: number;
  semanticSyncDelayMs: number;
  semanticSyncMaxRetries: number;
  semanticSyncRetryBaseDelayMs: number;
  semanticQueryCooldownMs: number;
  /** Google OAuth Web client ID (GOOGLE_CLIENT_ID). Public; empty = Google sign-in disabled. */
  googleClientId: string;
  /** Apple Services ID (APPLE_CLIENT_ID). Empty = Sign in with Apple disabled. */
  appleClientId: string;
  /** Resend API key (RESEND_API_KEY) for email magic links. Empty = magic links disabled. */
  resendApiKey: string;
  /** From address for magic-link mail (EMAIL_FROM). */
  emailFrom: string;
  /** Telegram bot username for the Login Widget (TELEGRAM_BOT_USERNAME). */
  telegramBotUsername: string;
  /**
   * Explicit demo mode (DEMO_MODE=1). Demo payments can only be
   * confirmed when this is set; an unconfigured rail in production
   * must never grant real packages.
   */
  demoMode: boolean;
  /**
   * Maintenance/write-freeze mode (MAINTENANCE_MODE=1 or true). While
   * enabled, the API returns 503 for every request except GET
   * /api/health and admin endpoints, so public traffic and provider
   * webhooks cannot write during a database cutover.
   */
  maintenanceMode: boolean;
  /** Sentry DSN (SENTRY_DSN). Empty = error monitoring disabled. */
  sentryDsn: string;
  /**
   * Salt for analytics visitor hashing (ANALYTICS_SALT): the key for
   * the HMAC of IP+User-Agent stored on app_views/app_clicks rows.
   * Falls back to a value derived from ADMIN_TOKEN/BOT_TOKEN so raw
   * IPs are never stored even when unset. Never log this value.
   */
  analyticsSalt: string;
  /**
   * Shared secret the Cloudflare Pages proxy sends as
   * x-proxy-secret (PROXY_SHARED_SECRET). When set, X-Forwarded-For
   * is trusted for rate limiting only on requests carrying it, so
   * direct-to-Render callers cannot spoof forwarding headers to
   * mint fresh rate-limit identities. Empty = legacy behaviour
   * (trust one proxy hop) until the secret is set on both the
   * Pages project and Render. Never log this value.
   */
  proxySharedSecret?: string;
}

/** True when card payments can be created (Stripe secret key present). */
export function stripeEnabled(config: Config): boolean {
  return config.stripeSecretKey.length > 0;
}

/** True when PayPal checkout can be created (client ID + secret present). */
export function paypalEnabled(config: Config): boolean {
  return config.paypalClientId.length > 0 && config.paypalClientSecret.length > 0;
}

function envInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clampedEnvInt(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(env[name] ?? '', 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/** Production site origins, always allowed. */
export const DEFAULT_CORS_ORIGINS: readonly string[] = [
  'https://minibazaar.app',
  'https://www.minibazaar.app',
];

/**
 * Vite dev-server origins. Localhost is dev-only: in production
 * (NODE_ENV=production, set by Render) a localhost origin must not
 * be reflected — any local process/page could otherwise call the
 * API with the user's ambient credentials. CORS_ORIGINS can still
 * add an origin explicitly when really needed.
 */
export const DEV_CORS_ORIGINS: readonly string[] = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const botToken = (env.BOT_TOKEN ?? env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const explicitSecret = (env.WEBHOOK_SECRET ?? '').trim();
  // Stable fallback secret so webhook verification works out of the box in
  // real mode. Derived from the bot token; never logged anywhere.
  const webhookSecret =
    explicitSecret ||
    (botToken ? createHash('sha256').update(botToken).digest('hex').slice(0, 32) : '');
  const adminToken = (env.ADMIN_TOKEN ?? '').trim();
  const analyticsSalt =
    (env.ANALYTICS_SALT ?? '').trim() ||
    createHash('sha256')
      .update(`minibazaar-analytics:${adminToken || botToken || 'minibazaar'}`)
      .digest('hex');

  // Non-breaking config validation: warn (never refuse to boot and
  // never log secret values) on configurations that are likely
  // operator mistakes. A short ADMIN_TOKEN still works — rotating
  // it is the operator's call — but it is brute-forceable online.
  if (adminToken && adminToken.length < 32) {
    console.warn(
      '[minibazaar] ADMIN_TOKEN is shorter than 32 characters; use a long random token',
    );
  }
  if ((env.PROXY_SHARED_SECRET ?? '').trim() && (env.PROXY_SHARED_SECRET ?? '').trim().length < 32) {
    console.warn('[minibazaar] PROXY_SHARED_SECRET is shorter than 32 characters; use a long random secret');
  }
  if ((env.STRIPE_SECRET_KEY ?? '').trim() && !(env.STRIPE_WEBHOOK_SECRET ?? '').trim()) {
    console.warn('[minibazaar] STRIPE_SECRET_KEY set without STRIPE_WEBHOOK_SECRET; card settlement via webhook is disabled');
  }
  if (
    Boolean((env.PAYPAL_CLIENT_ID ?? '').trim()) !==
    Boolean((env.PAYPAL_CLIENT_SECRET ?? '').trim())
  ) {
    console.warn('[minibazaar] PayPal client id/secret only partially configured; PayPal checkout stays disabled');
  }
  for (const [name, value] of [
    ['SITE_URL', env.SITE_URL],
    ['PUBLIC_URL', env.PUBLIC_URL],
  ] as const) {
    if (value && !/^https?:\/\/[^\s]+$/.test(value.trim())) {
      console.warn(`[minibazaar] ${name} does not look like an http(s) URL`);
    }
  }
  const portRaw = envInt(env, 'PORT', 3000);

  return {
    port: portRaw >= 1 && portRaw <= 65535 ? portRaw : 3000,
    // Fail closed: unset CORS_ORIGINS means the default allowlist
    // above, NOT reflect-any-origin. Env entries extend the defaults
    // (e.g. a pages.dev preview origin) so a stale env value can
    // never lock the production site out of its own API.
    corsOrigins: [
      ...new Set([
        ...DEFAULT_CORS_ORIGINS,
        ...((env.NODE_ENV ?? '').trim().toLowerCase() === 'production'
          ? []
          : DEV_CORS_ORIGINS),
        ...(env.CORS_ORIGINS ?? '')
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      ]),
    ],
    botToken,
    tonWalletAddress: (env.TON_WALLET_ADDRESS ?? '').trim(),
    publicUrl: (env.PUBLIC_URL ?? '').trim().replace(/\/+$/, ''),
    webhookSecret,
    adminToken,
    analyticsSalt,
    proxySharedSecret: (env.PROXY_SHARED_SECRET ?? '').trim(),
    googleSafeBrowsingKey: (env.GOOGLE_SAFE_BROWSING_KEY ?? '').trim(),
    stripeSecretKey: (env.STRIPE_SECRET_KEY ?? '').trim(),
    stripeWebhookSecret: (env.STRIPE_WEBHOOK_SECRET ?? '').trim(),
    stripePriceAuditStandard: (env.STRIPE_PRICE_AUDIT_STANDARD ?? '').trim(),
    stripePriceAuditAdvanced: (env.STRIPE_PRICE_AUDIT_ADVANCED ?? '').trim(),
    stripePriceDevPro: (env.STRIPE_PRICE_DEVPRO ?? '').trim(),
    paypalClientId: (env.PAYPAL_CLIENT_ID ?? '').trim(),
    paypalClientSecret: (env.PAYPAL_CLIENT_SECRET ?? '').trim(),
    paypalWebhookId: (env.PAYPAL_WEBHOOK_ID ?? '').trim(),
    paypalEnv: (env.PAYPAL_ENV ?? '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox',
    siteUrl: (env.SITE_URL ?? 'https://minibazaar.app').trim().replace(/\/+$/, ''),
    webacyApiKey: (env.WEBACY_API_KEY ?? env.Webacy_api_key ?? '').trim(),
    webacyApiBaseUrl: (env.WEBACY_API_BASE_URL ?? 'https://api.webacy.com').trim().replace(/\/+$/, ''),
    dbMode: ((): Config['dbMode'] => {
      const raw = (env.DB_MODE ?? '').trim().toLowerCase();
      if (raw === '' || raw === 'sqlite') return 'sqlite';
      if (raw === 'pg' || raw === 'mongo') return raw;
      throw new Error(`Unknown DB_MODE "${raw}": expected sqlite, pg or mongo`);
    })(),
    databaseUrl: (env.DATABASE_URL ?? '').trim(),
    voyageApiKey: (env.VOYAGE_API_KEY ?? '').trim(),
    voyageModel: (env.VOYAGE_MODEL ?? 'voyage-4-lite').trim() || 'voyage-4-lite',
    voyageDimensions: [256, 512, 1024, 2048].includes(
      Number.parseInt(env.VOYAGE_DIMENSIONS ?? '1024', 10),
    )
      ? Number.parseInt(env.VOYAGE_DIMENSIONS ?? '1024', 10)
      : 1024,
    voyageApiBaseUrl: (env.VOYAGE_API_BASE_URL ?? '').trim().replace(/\/+$/, ''),
    mongodbUri: (env.MONGODB_URI ?? '').trim(),
    mongodbDatabase: (env.MONGODB_DATABASE ?? 'minibazaar').trim() || 'minibazaar',
    mongodbCollection:
      (env.MONGODB_COLLECTION ?? 'app_embeddings').trim() || 'app_embeddings',
    mongodbReplicaPrefix: (() => {
      const raw = (env.MONGODB_REPLICA_PREFIX ?? 'replica_').trim();
      return /^[A-Za-z][A-Za-z0-9_]*$/.test(raw) ? raw : 'replica_';
    })(),
    mongodbReplicaBatchSize: clampedEnvInt(env, 'MONGODB_REPLICA_BATCH_SIZE', 500, 1, 2000),
    semanticMinScore: (() => {
      const parsed = Number.parseFloat(env.SEMANTIC_MIN_SCORE ?? '0.35');
      return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0.35;
    })(),
    semanticSyncBatchSize: clampedEnvInt(env, 'SEMANTIC_SYNC_BATCH_SIZE', 12, 1, 64),
    semanticSyncMaxBatchChars: clampedEnvInt(env, 'SEMANTIC_SYNC_MAX_BATCH_CHARS', 7_000, 1_000, 100_000),
    semanticSyncDelayMs: clampedEnvInt(env, 'SEMANTIC_SYNC_DELAY_MS', 21_000, 0, 300_000),
    semanticSyncMaxRetries: clampedEnvInt(env, 'SEMANTIC_SYNC_MAX_RETRIES', 5, 0, 10),
    semanticSyncRetryBaseDelayMs: clampedEnvInt(env, 'SEMANTIC_SYNC_RETRY_BASE_DELAY_MS', 21_000, 0, 300_000),
    semanticQueryCooldownMs: clampedEnvInt(env, 'SEMANTIC_QUERY_COOLDOWN_MS', 60_000, 0, 3_600_000),
    googleClientId: (env.GOOGLE_CLIENT_ID ?? '').trim(),
    appleClientId: (env.APPLE_CLIENT_ID ?? '').trim(),
    resendApiKey: (env.RESEND_API_KEY ?? '').trim(),
    emailFrom: (env.EMAIL_FROM ?? 'MiniBazaar <login@minibazaar.app>').trim(),
    telegramBotUsername: (env.TELEGRAM_BOT_USERNAME ?? 'minibazaar_bot').trim().replace(/^@/, ''),
    sentryDsn: (env.SENTRY_DSN ?? '').trim(),
    demoMode: ['1', 'true', 'yes'].includes((env.DEMO_MODE ?? '').trim().toLowerCase()),
    maintenanceMode: ['1', 'true'].includes(
      (env.MAINTENANCE_MODE ?? '').trim().toLowerCase(),
    ),
  };
}
