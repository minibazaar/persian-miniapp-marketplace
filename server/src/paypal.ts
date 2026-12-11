/**
 * PayPal checkout (Orders API v2). Fully inert until PAYPAL_CLIENT_ID
 * + PAYPAL_CLIENT_SECRET are set: the PayPal endpoints 503 and the
 * client hides the PayPal option, exactly like Stripe without
 * STRIPE_SECRET_KEY. Settlement reuses store.confirmPaidPayment, the
 * same fulfillment path as Stars/TON/Stripe.
 *
 * Flow: the server creates a PayPal order (intent CAPTURE, EUR amount
 * from the server-side package price — never a client-sent amount),
 * the browser approves it with the PayPal JS SDK (or the approve
 * link), then the server captures it and verifies status + amount +
 * currency before fulfilling. PAYMENT.CAPTURE.COMPLETED webhooks
 * (signature-verified through PayPal's verify-webhook-signature API)
 * settle the same payment idempotently, so a closed browser tab
 * after approval cannot lose a paid order.
 *
 * API facts (developer.paypal.com, Orders API v2):
 * - OAuth2 client-credentials: POST /v1/oauth2/token with HTTP Basic
 *   auth (client_id:secret), body grant_type=client_credentials →
 *   { access_token, expires_in }.
 * - Create order: POST /v2/checkout/orders, intent CAPTURE,
 *   purchase_units[].amount { currency_code, value "49.00" };
 *   the approve link is links[rel="approve"].href.
 * - Capture: POST /v2/checkout/orders/{id}/capture → order COMPLETED
 *   with purchase_units[].payments.captures[].
 * - Webhook verification: POST /v1/notifications/verify-webhook-signature
 *   with the paypal-* transmission headers + webhook_id + the parsed
 *   webhook_event → { verification_status: "SUCCESS" | "FAILURE" }.
 */
import { paypalEnabled, type Config } from './config.js';

export type PayPalEnv = 'sandbox' | 'live';

export function paypalBaseUrl(env: PayPalEnv): string {
  return env === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

/** True when PayPal checkout is configured (client ID + secret set). */
export function isPayPalEnabled(config: Config): boolean {
  return paypalEnabled(config);
}

/** EUR cents (the house unit, packages.ts) → PayPal decimal string. */
export function eurCentsToPayPalValue(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * PayPal decimal string ("49.00") → EUR cents. Strict: anything that
 * is not a plain non-negative decimal with at most 2 fraction digits
 * returns null so a malformed amount can never settle a payment.
 */
export function payPalValueToCents(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '0').padEnd(2, '0'));
  const cents = whole * 100 + fraction;
  return Number.isSafeInteger(cents) ? cents : null;
}

export type PayPalFetchFn = (url: string, init: RequestInit) => Promise<Response>;

const defaultFetch: PayPalFetchFn = (url, init) => fetch(url, init);

export class PayPalError extends Error {
  readonly status: number;
  /** PayPal issue codes (details[].issue / name), when present. */
  readonly issues: string[];

  constructor(message: string, status = 0, issues: string[] = []) {
    super(message);
    this.name = 'PayPalError';
    this.status = status;
    this.issues = issues;
  }

  hasIssue(issue: string): boolean {
    return this.issues.includes(issue);
  }
}

export interface PayPalClientOptions {
  clientId?: string;
  clientSecret?: string;
  webhookId?: string;
  env?: PayPalEnv;
  fetchFn?: PayPalFetchFn;
  timeoutMs?: number;
  now?: () => number;
}

export interface PayPalCreateOrderInput {
  /** Server-side package price in EUR cents. */
  amountCents: number;
  /** Local payment memo; rides in custom_id so webhooks find the row. */
  customId: string;
  description: string;
  /** Redirect targets for the approve-link fallback flow. */
  returnUrl?: string;
  cancelUrl?: string;
}

export interface PayPalCreatedOrder {
  id: string;
  status: string;
  /** Buyer approval URL (rel="approve" link), when PayPal sent one. */
  approveUrl: string | null;
}

export interface PayPalCapture {
  captureId: string;
  status: string;
  amountCents: number | null;
  currency: string;
  customId: string;
  /** Payee email from the capture/order, when PayPal reports one. */
  payeeEmail: string;
}

export interface PayPalOrderDetails {
  id: string;
  status: string;
  customId: string;
  payerEmail: string;
  captures: PayPalCapture[];
}

export interface PayPalWebhookHeaders {
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
}

interface TokenCache {
  accessToken: string;
  expiresAtMs: number;
}

/** Refresh the OAuth token this long before PayPal says it expires. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseCaptures(order: Record<string, unknown>): PayPalCapture[] {
  const captures: PayPalCapture[] = [];
  const units = Array.isArray(order.purchase_units) ? order.purchase_units : [];
  for (const unitRaw of units) {
    const unit = asRecord(unitRaw);
    const payments = asRecord(unit.payments);
    const list = Array.isArray(payments.captures) ? payments.captures : [];
    for (const captureRaw of list) {
      const capture = asRecord(captureRaw);
      const amount = asRecord(capture.amount);
      captures.push({
        captureId: asString(capture.id),
        status: asString(capture.status),
        amountCents: payPalValueToCents(amount.value),
        currency: asString(amount.currency_code),
        customId: asString(capture.custom_id) || asString(unit.custom_id),
        payeeEmail: asString(asRecord(unit.payee).email_address),
      });
    }
  }
  return captures;
}

function parseOrder(order: Record<string, unknown>): PayPalOrderDetails {
  const units = Array.isArray(order.purchase_units) ? order.purchase_units : [];
  const firstUnit = asRecord(units[0]);
  return {
    id: asString(order.id),
    status: asString(order.status),
    customId: asString(firstUnit.custom_id),
    payerEmail: asString(asRecord(order.payer).email_address),
    captures: parseCaptures(order),
  };
}

/**
 * Minimal PayPal Orders API client. The fetch implementation is
 * injectable so tests mock PayPal HTTP responses without network
 * (same pattern as webacy.ts). Methods throw PayPalError on any
 * failure: a payment call that did not clearly succeed must never
 * be read as "paid".
 */
export class PayPalClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly webhookId: string;
  private readonly baseUrl: string;
  private readonly fetchFn: PayPalFetchFn;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private tokenCache: TokenCache | null = null;

  constructor(options: PayPalClientOptions = {}) {
    this.clientId = (options.clientId ?? '').trim();
    this.clientSecret = (options.clientSecret ?? '').trim();
    this.webhookId = (options.webhookId ?? '').trim();
    this.baseUrl = paypalBaseUrl(options.env ?? 'sandbox');
    this.fetchFn = options.fetchFn ?? defaultFetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.now = options.now ?? Date.now;
  }

  get enabled(): boolean {
    return this.clientId.length > 0 && this.clientSecret.length > 0;
  }

  get webhookConfigured(): boolean {
    return this.enabled && this.webhookId.length > 0;
  }

  private async request(path: string, init: RequestInit): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new PayPalError(
        `PayPal request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const data = asRecord(await response.json().catch(() => null));
    if (!response.ok) {
      const details = Array.isArray(data.details) ? data.details : [];
      const issues = details
        .map((detail) => asString(asRecord(detail).issue))
        .filter(Boolean);
      if (asString(data.name)) issues.push(asString(data.name));
      throw new PayPalError(
        asString(data.message) || `PayPal request failed with status ${response.status}`,
        response.status,
        issues,
      );
    }
    return data;
  }

  /** OAuth2 client-credentials token, cached until near expiry. */
  async getAccessToken(): Promise<string> {
    if (!this.enabled) throw new PayPalError('PayPal is not configured');
    const now = this.now();
    if (this.tokenCache && now < this.tokenCache.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS) {
      return this.tokenCache.accessToken;
    }
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const data = await this.request('/v1/oauth2/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const accessToken = asString(data.access_token);
    if (!accessToken) throw new PayPalError('PayPal token response had no access_token');
    const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    this.tokenCache = { accessToken, expiresAtMs: now + expiresInSec * 1000 };
    return accessToken;
  }

  private async authedRequest(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const token = await this.getAccessToken();
    return this.request(path, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  /** Creates an order (intent CAPTURE) for the given EUR amount. */
  async createOrder(input: PayPalCreateOrderInput): Promise<PayPalCreatedOrder> {
    const data = await this.authedRequest('/v2/checkout/orders', {
      method: 'POST',
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            custom_id: input.customId.slice(0, 127),
            description: input.description.slice(0, 127),
            amount: {
              currency_code: 'EUR',
              value: eurCentsToPayPalValue(input.amountCents),
            },
          },
        ],
        ...(input.returnUrl || input.cancelUrl
          ? {
              payment_source: {
                paypal: {
                  experience_context: {
                    ...(input.returnUrl ? { return_url: input.returnUrl } : {}),
                    ...(input.cancelUrl ? { cancel_url: input.cancelUrl } : {}),
                    user_action: 'PAY_NOW',
                  },
                },
              },
            }
          : {}),
      }),
    });
    const id = asString(data.id);
    if (!id) throw new PayPalError('PayPal order response had no id');
    const links = Array.isArray(data.links) ? data.links : [];
    const approve = links
      .map((link) => asRecord(link))
      .find((link) => link.rel === 'approve' || link.rel === 'payer-action');
    return {
      id,
      status: asString(data.status),
      approveUrl: approve ? asString(approve.href) || null : null,
    };
  }

  /** Captures an approved order. Throws PayPalError on any failure. */
  async captureOrder(orderId: string): Promise<PayPalOrderDetails> {
    const data = await this.authedRequest(
      `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      { method: 'POST', body: '{}' },
    );
    return parseOrder(data);
  }

  /** Reads an order (used to reconcile already-captured orders). */
  async getOrder(orderId: string): Promise<PayPalOrderDetails> {
    const data = await this.authedRequest(`/v2/checkout/orders/${encodeURIComponent(orderId)}`);
    return parseOrder(data);
  }

  /**
   * Verifies a webhook delivery through PayPal's
   * verify-webhook-signature API. Returns true only on an explicit
   * SUCCESS verdict; any failure (including a missing webhook ID)
   * returns false so the caller rejects the delivery.
   */
  async verifyWebhookSignature(
    headers: PayPalWebhookHeaders,
    webhookEvent: unknown,
  ): Promise<boolean> {
    if (!this.webhookConfigured) return false;
    try {
      const data = await this.authedRequest('/v1/notifications/verify-webhook-signature', {
        method: 'POST',
        body: JSON.stringify({
          auth_algo: headers.authAlgo,
          cert_url: headers.certUrl,
          transmission_id: headers.transmissionId,
          transmission_sig: headers.transmissionSig,
          transmission_time: headers.transmissionTime,
          webhook_id: this.webhookId,
          webhook_event: webhookEvent,
        }),
      });
      return data.verification_status === 'SUCCESS';
    } catch {
      return false;
    }
  }
}

let cachedClient: PayPalClient | null = null;
let cachedClientKey = '';

/**
 * PayPal client for the configured credentials (cached per credential
 * set, like stripeForConfig). `fetchFn` is the test seam: when given,
 * a fresh client is built so tests never share token state.
 */
export function paypalClientForConfig(config: Config, fetchFn?: PayPalFetchFn): PayPalClient {
  if (fetchFn) {
    return new PayPalClient({
      clientId: config.paypalClientId,
      clientSecret: config.paypalClientSecret,
      webhookId: config.paypalWebhookId,
      env: config.paypalEnv,
      fetchFn,
    });
  }
  const key = `${config.paypalEnv}:${config.paypalClientId}:${config.paypalWebhookId}`;
  if (!cachedClient || cachedClientKey !== key) {
    cachedClient = new PayPalClient({
      clientId: config.paypalClientId,
      clientSecret: config.paypalClientSecret,
      webhookId: config.paypalWebhookId,
      env: config.paypalEnv,
    });
    cachedClientKey = key;
  }
  return cachedClient;
}
