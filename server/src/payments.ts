import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import type { Config } from './config.js';
import type { AppRow, PaymentRow, PromotionPackage } from './types.js';

export const DEMO_TON_WALLET_ADDRESS = 'DEMO_TON_WALLET_ADDRESS_NOT_FOR_PAYMENT';

/**
 * Payment memo = proof-of-purchase credential (audit status, Stripe
 * portal, TON matching), so the random suffix is 96 bits — the old
 * 8-hex-char (32-bit) suffix was brute-forceable against sequential
 * payment/order ids. Subject is capped so the whole memo stays
 * inside Telegram's 128-byte invoice-payload limit.
 */
export function makePaymentMemo(appSlug: string, packageId: string, method: string): string {
  const subject = appSlug.slice(0, 48);
  return `MB-${method.toUpperCase()}-${subject}-${packageId}-${randomBytes(12).toString('hex')}`;
}

export function tonAmountNano(tonAmount: number): string {
  return Math.round(tonAmount * 1_000_000_000).toString();
}

export interface StarsInvoicePayload {
  title: string;
  description: string;
  payload: string;
  provider_token: string;
  currency: 'XTR';
  prices: Array<{ label: string; amount: number }>;
}

export function buildStarsInvoicePayload(app: AppRow, pkg: PromotionPackage, memo: string): StarsInvoicePayload {
  return buildStarsInvoicePayloadFor(app.nameFa, pkg, memo);
}

/** Stars invoice payload for a named target (app promotion or fast-track review). */
export function buildStarsInvoicePayloadFor(
  displayName: string,
  pkg: PromotionPackage,
  memo: string,
): StarsInvoicePayload {
  return {
    title: `MiniBazaar ${pkg.id}`.slice(0, 32),
    description: `${pkg.nameFa} برای «${displayName}» در مینی‌بازار`.slice(0, 255),
    payload: memo.slice(0, 128),
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: `${pkg.nameFa} — ${displayName}`.slice(0, 64), amount: pkg.starsAmount }],
  };
}

export async function createRealStarsInvoiceLink(
  config: Config,
  payload: StarsInvoicePayload,
): Promise<string> {
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/createInvoiceLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: string;
    description?: string;
  };
  if (!response.ok || !data.ok || !data.result) {
    throw new Error(data.description ?? 'Telegram Stars invoice creation failed');
  }
  return data.result;
}

export function tonWalletForConfig(config: Config): { address: string; demo: boolean } {
  return config.tonWalletAddress
    ? { address: config.tonWalletAddress, demo: false }
    : { address: DEMO_TON_WALLET_ADDRESS, demo: true };
}

/**
 * Answers a Telegram pre_checkout_query. Must be called within 10 seconds
 * of the query or Telegram cancels the checkout. No-op without a bot token.
 */
export async function answerPreCheckoutQuery(
  config: Config,
  queryId: string,
  ok: boolean,
  errorMessage?: string,
): Promise<void> {
  if (!config.botToken) return;
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/answerPreCheckoutQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      ok
        ? { pre_checkout_query_id: queryId, ok: true }
        : {
            pre_checkout_query_id: queryId,
            ok: false,
            error_message: errorMessage ?? 'این پرداخت در مینی‌بازار معتبر نیست.',
          },
    ),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
  };
  if (!response.ok || !data.ok) {
    throw new Error(data.description ?? 'answerPreCheckoutQuery failed');
  }
}

/**
 * Registers the Telegram webhook for Stars settlement updates. Throws on
 * failure; callers log and continue (the server must never crash on this).
 */
export async function setTelegramWebhook(config: Config): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: `${config.publicUrl}/api/telegram/webhook`,
      ...(config.webhookSecret ? { secret_token: config.webhookSecret } : {}),
      allowed_updates: ['pre_checkout_query', 'message'],
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
  };
  if (!response.ok || !data.ok) {
    throw new Error(data.description ?? 'setWebhook failed');
  }
}

interface ToncenterInMsg {
  value?: string;
  decoded_body?: { type?: string; comment?: string };
  message_content?: { decoded?: { type?: string; comment?: string } };
}

interface ToncenterTransaction {
  hash?: string;
  in_msg?: ToncenterInMsg;
}

function tonInMsgComment(inMsg: ToncenterInMsg): string {
  const comment =
    inMsg.decoded_body?.comment ?? inMsg.message_content?.decoded?.comment ?? '';
  return typeof comment === 'string' ? comment.trim() : '';
}

export interface TonVerificationResult {
  verified: boolean;
  txHash?: string;
}

/**
 * Looks for an incoming TON transfer to the configured wallet whose text
 * comment equals the payment memo and whose value covers the package
 * price. Throws on Toncenter API/network errors so callers can surface a
 * retryable failure instead of a false "not paid".
 */
export async function verifyTonPayment(
  config: Config,
  payment: PaymentRow,
  pkg: PromotionPackage,
): Promise<TonVerificationResult> {
  const expectedNano = BigInt(tonAmountNano(pkg.tonAmount));
  // Scan up to 3 pages of 200 (was latest-50 only): a dust flood or a
  // busy wallet must not push a real payment out of the window.
  const transactions: ToncenterTransaction[] = [];
  for (let page = 0; page < 3; page += 1) {
    const url =
      `https://toncenter.com/api/v3/transactions?account=${encodeURIComponent(config.tonWalletAddress)}` +
      `&limit=200&offset=${page * 200}&sort=desc`;
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) {
      throw new Error(`Toncenter request failed with status ${response.status}`);
    }
    const data = (await response.json()) as { transactions?: ToncenterTransaction[] };
    const batch = data.transactions ?? [];
    transactions.push(...batch);
    if (batch.length < 200) break;
    // Stop early once the memo is in hand.
    if (batch.some((tx) => tx.in_msg && tonInMsgComment(tx.in_msg) === payment.memo)) break;
  }
  for (const tx of transactions) {
    const inMsg = tx.in_msg;
    if (!inMsg) continue;
    if (tonInMsgComment(inMsg) !== payment.memo) continue;
    let value: bigint;
    try {
      value = BigInt(inMsg.value ?? '0');
    } catch {
      continue;
    }
    if (value >= expectedNano) {
      return { verified: true, txHash: tx.hash };
    }
  }
  return { verified: false };
}

// ---------------------------------------------------------------------------
// Stripe card payments. Fully inert until STRIPE_SECRET_KEY is set: the
// checkout endpoint 503s and the client hides the card option. Settlement
// arrives via POST /api/payments/stripe-webhook (signature-verified with
// STRIPE_WEBHOOK_SECRET) and reuses store.confirmPaidPayment, exactly like
// Stars webhook settlement.
// ---------------------------------------------------------------------------

let stripeClient: Stripe | null = null;
let stripeClientKey = '';

/** Lazily built Stripe client for the configured secret key. */
export function stripeForConfig(config: Config): Stripe {
  if (!stripeClient || stripeClientKey !== config.stripeSecretKey) {
    stripeClient = new Stripe(config.stripeSecretKey);
    stripeClientKey = config.stripeSecretKey;
  }
  return stripeClient;
}

export interface StripeCheckoutInput {
  pkg: PromotionPackage;
  displayName: string;
  memo: string;
  paymentId: number;
  appSlug: string | null;
  submissionId: number | null;
  /** Site-relative redirect paths; default to the /promote flow. */
  successPath?: string;
  cancelPath?: string;
  /**
   * Dashboard Stripe Price ID. When set, the line item uses it
   * instead of inline price_data (audit tiers / Developer Pro).
   */
  priceId?: string;
  /** Extra metadata merged into session + subscription metadata. */
  extraMetadata?: Record<string, string>;
}

/**
 * Creates a Stripe Checkout Session (mode=payment, EUR) for a package.
 * The payment memo rides in client_reference_id so the webhook can find
 * the local payment row; package/target details go in metadata.
 */
export async function createStripeCheckoutSession(
  config: Config,
  input: StripeCheckoutInput,
): Promise<Stripe.Checkout.Session> {
  const stripe = stripeForConfig(config);
  return stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [
      input.priceId
        ? { quantity: 1, price: input.priceId }
        : {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: input.pkg.eurAmount,
              product_data: {
                name: `MiniBazaar — ${input.pkg.nameFa}`,
                description: `${input.pkg.nameFa} برای «${input.displayName}» در مینی‌بازار`,
              },
            },
          },
    ],
    success_url: `${config.siteUrl}${input.successPath ?? '/promote?stripe=success'}`,
    cancel_url: `${config.siteUrl}${input.cancelPath ?? '/promote?stripe=cancel'}`,
    client_reference_id: input.memo,
    metadata: {
      paymentId: String(input.paymentId),
      packageId: input.pkg.id,
      memo: input.memo,
      ...(input.appSlug ? { appSlug: input.appSlug } : {}),
      ...(input.submissionId !== null ? { submissionId: String(input.submissionId) } : {}),
      ...(input.extraMetadata ?? {}),
    },
  });
}

/**
 * Creates a Stripe Checkout Session (mode=subscription, EUR monthly,
 * tax-inclusive inline price) for a package subscription. The memo
 * rides in client_reference_id and in subscription metadata so both
 * checkout.session.completed and later invoice events can find the
 * local payment/subscription rows. No dashboard product setup needed:
 * the recurring price is defined inline via price_data.
 */
export async function createStripeSubscriptionCheckoutSession(
  config: Config,
  input: StripeCheckoutInput,
): Promise<Stripe.Checkout.Session> {
  const stripe = stripeForConfig(config);
  return stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      input.priceId
        ? { quantity: 1, price: input.priceId }
        : {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: input.pkg.monthlyEurAmount,
              tax_behavior: 'inclusive',
              recurring: { interval: 'month' },
              product_data: {
                name: `MiniBazaar — ${input.pkg.nameFa} (ماهانه)`,
                description: `اشتراک ماهانه ${input.pkg.nameFa} برای «${input.displayName}» در مینی‌بازار`,
              },
            },
          },
    ],
    subscription_data: {
      metadata: {
        paymentId: String(input.paymentId),
        packageId: input.pkg.id,
        memo: input.memo,
        ...(input.appSlug ? { appSlug: input.appSlug } : {}),
        ...(input.extraMetadata ?? {}),
      },
    },
    success_url: `${config.siteUrl}${input.successPath ?? `/promote?stripe=success&billing=subscription&memo=${encodeURIComponent(input.memo)}`}`,
    cancel_url: `${config.siteUrl}${input.cancelPath ?? '/promote?stripe=cancel&billing=subscription'}`,
    client_reference_id: input.memo,
    metadata: {
      paymentId: String(input.paymentId),
      packageId: input.pkg.id,
      memo: input.memo,
      billing: 'subscription',
      ...(input.appSlug ? { appSlug: input.appSlug } : {}),
      ...(input.extraMetadata ?? {}),
    },
  });
}

/**
 * Creates a Stripe Billing Portal session so a subscriber can manage
 * or cancel their subscription. Requires the customer id recorded at
 * subscription creation.
 */
export async function createStripePortalSession(
  config: Config,
  customerId: string,
): Promise<Stripe.BillingPortal.Session> {
  const stripe = stripeForConfig(config);
  return stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${config.siteUrl}/promote`,
  });
}

/**
 * Verifies a Stripe webhook signature against the raw request body and
 * returns the parsed event. Throws on any signature/payload problem.
 */
export function constructStripeEvent(
  config: Config,
  rawBody: Buffer,
  signature: string,
): Stripe.Event {
  const stripe = stripeForConfig(config);
  return stripe.webhooks.constructEvent(rawBody, signature, config.stripeWebhookSecret);
}
