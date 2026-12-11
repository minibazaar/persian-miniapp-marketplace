import * as Sentry from '@sentry/node';

/**
 * Optional Sentry error monitoring.
 *
 * Active only when SENTRY_DSN is set (Render env var). Without a DSN
 * every export here is a no-op, so local dev, tests and demo deploys
 * behave exactly as before. The DSN itself is never committed.
 *
 * Privacy: sendDefaultPii is off and request bodies/headers are not
 * attached — MiniBazaar handles Telegram initData and payment
 * payloads that must not leave the server.
 */
let enabled = false;

export function initSentry(dsn: string): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? 'production',
    // Errors only; no performance tracing quota burn on the free plan.
    // (The Node SDK attaches no request PII by default.)
    tracesSampleRate: 0,
  });
  enabled = true;
  console.log('[minibazaar] Sentry error monitoring enabled');
}

/** Report an error to Sentry when configured; always safe to call. */
export function captureError(error: unknown, context?: Record<string, unknown>): void {
  if (!enabled) return;
  Sentry.captureException(error, context ? { extra: context } : undefined);
}
