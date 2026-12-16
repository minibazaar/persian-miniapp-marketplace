import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { CATEGORIES } from './categories.js';
import { renderBadgeSvg, type BadgeLocale, type BadgeStatus } from './badge.js';
import { paypalEnabled, stripeEnabled, type Config } from './config.js';
import {
  AUDIT_ADVANCED_PRICE_BASIS,
  AUDIT_ADVANCED_SCOPE,
  AUDIT_PACKAGE,
  AUDIT_PRICE_BASIS,
  AUDIT_STANDARD_SCOPE,
  auditPackageForTier,
  DEV_PRO_PACKAGE,
  DEV_PRO_PASS_DAYS,
  FAST_TRACK_PACKAGE,
  isPackageId,
  isSlotPackage,
  isSubscriptionPackage,
  packageById,
  PROMOTION_PACKAGES,
  SUBSCRIPTION_PERIOD_DAYS,
} from './packages.js';
import {
  answerPreCheckoutQuery,
  buildStarsInvoicePayload,
  buildStarsInvoicePayloadFor,
  constructStripeEvent,
  createRealStarsInvoiceLink,
  createStripeCheckoutSession,
  createStripePortalSession,
  createStripeSubscriptionCheckoutSession,
  makePaymentMemo,
  tonAmountNano,
  tonWalletForConfig,
  verifyTonPayment,
} from './payments.js';
import {
  checkUrlsSafety,
  createRateLimiter,
  trustedClientIp,
  extractUrls,
  isValidBotLink,
  isValidTelegramUsername,
  scanSubmissionText,
  validateInitData,
  validateScreenshots,
  verifyBotExists,
} from './security.js';
import {
  isPayPalEnabled,
  payPalValueToCents,
  PayPalError,
  paypalClientForConfig,
  type PayPalFetchFn,
  type PayPalOrderDetails,
} from './paypal.js';
import { HeuristicProvider, parseCheckInput, type RiskProvider } from './check-v2.js';
import { WebacyClient, WebacyProvider } from './webacy.js';
import {
  BotRateLimiter,
  handleBotMessage,
  sendTelegramMessage,
  type TelegramBotUpdate,
} from './bot-check.js';
import { captureError } from './sentry.js';
import {
  AuthStore,
  normalizeEmail,
  sendMagicLinkEmail,
  telegramProfileFromInitData,
  telegramProfileFromWidget,
  verifyAppleIdToken,
  verifyGoogleIdToken,
  type AuthUser,
  type ProviderIdentity,
} from './auth.js';
import {
  APP_REPORT_REASON_CATEGORIES,
  DuplicateReviewError,
  DuplicateUsernameError,
  normalizeUsername,
  SLOT_RESERVATION_MS,
  SlotFullError,
  type MiniBazaarStore,
} from './store.js';
import { touchesProfileFields, validateProfileEdit } from './app-profile.js';
import { toAppListItem } from './app-list.js';
import {
  createSemanticSearch,
  sanitizeSemanticError,
  type SemanticDiagnostic,
  type SemanticSearch,
  type SemanticSyncProgress,
  type SemanticSyncResult,
} from './semantic-search.js';
import { parseTelegramUsername, SCAM_REPORT_CATEGORIES } from './scam-risk.js';
import {
  createMongoReplication,
  sanitizeReplicationError,
  type MongoReplication,
  type ReplicationDiagnostic,
  type ReplicationProgress,
  type ReplicationResult,
} from './mongo-replication.js';
import {
  createMongoPrimary,
  type MongoPrimary,
} from './mongo-primary.js';
import type {
  AppOrigin,
  AppReportReasonCategory,
  AppReportStatus,
  AuditTier,
  DevProStatus,
  PackageId,
  PaymentRow,
  PendingEdit,
  ReviewStatus,
  ScamReportStatus,
  SortMode,
  SubmissionInput,
  SubmissionStatus,
} from './types.js';

function asyncHandler(
  handler: (req: Request, res: Response) => Promise<void> | void,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function parseSort(value: unknown): SortMode {
  return value === 'new' || value === 'users' ? value : 'top';
}

function parseOrigin(value: unknown): AppOrigin | undefined {
  return value === 'iran' || value === 'global' ? value : undefined;
}

/**
 * Strict query-string readers for public catalog filters. Invalid
 * values are a client error (400), never silently ignored: an
 * `origin=iranian` typo previously returned the full catalog.
 * Returns undefined when absent, null when present-but-invalid
 * (including repeated params, which Express parses as arrays).
 */
function queryString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : null;
}

function queryBoolean(value: unknown): boolean | undefined | null {
  const raw = queryString(value);
  if (raw === undefined || raw === null) return raw;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return null;
}

const QUERY_LANG_PATTERN = /^[a-z]{2,3}(-[a-z]{2})?$/i;

/** Strict bounded integer query param; null when present-but-invalid. */
function queryInteger(
  value: unknown,
  min: number,
  max: number,
): number | undefined | null {
  const raw = queryString(value);
  if (raw === undefined || raw === null) return raw;
  if (!/^(0|[1-9]\d*)$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

type PaymentTarget =
  | { kind: 'app'; appSlug: string; packageId: PackageId }
  | { kind: 'submission'; submissionId: number; packageId: 'fast-track' };

/**
 * Payment creation accepts either an app promotion ({appSlug, packageId})
 * or a fast-track review payment ({submissionId, packageId:'fast-track'}).
 */
function parsePaymentBody(body: Record<string, unknown>): PaymentTarget | null {
  const submissionIdRaw = body.submissionId;
  if (submissionIdRaw !== undefined && submissionIdRaw !== null && submissionIdRaw !== '') {
    const submissionId = Number(submissionIdRaw);
    if (!Number.isInteger(submissionId) || submissionId <= 0) return null;
    if (body.packageId !== undefined && body.packageId !== 'fast-track') return null;
    return { kind: 'submission', submissionId, packageId: 'fast-track' };
  }
  const appSlug = cleanText(body.appSlug, 160);
  if (!appSlug || !isPackageId(body.packageId) || body.packageId === 'fast-track') return null;
  return { kind: 'app', appSlug, packageId: body.packageId };
}

function parsePaymentId(value: string | string[] | undefined): number | null {
  const id = Number.parseInt(routeParam(value), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Payment view safe for unauthenticated status reads: memo is a
 * proof-of-purchase credential (Stripe portal) and providerRef can
 * identify provider objects — never expose either by payment id. */
function publicPayment<T extends { memo?: unknown; providerRef?: unknown }>(payment: T): Omit<T, 'memo' | 'providerRef'> {
  const { memo: _memo, providerRef: _providerRef, ...rest } = payment;
  return rest;
}

/**
 * Submission view for payment-status responses: never the full row
 * (contact, description, screenshots, submitter id). Anyone who
 * knows a sequential payment id could otherwise harvest the
 * submitter's contact from verify/demo/capture responses.
 */
function publicSubmission(
  submission: {
    id: number;
    name: string;
    username: string;
    status: string;
    priority: boolean;
  } | null,
): { id: number; name: string; username: string; status: string; priority: boolean } | null {
  if (!submission) return null;
  const { id, name, username, status, priority } = submission;
  return { id, name, username, status, priority };
}

/** Review view for public responses: identity ids never leave. */
function publicReview<T extends { tgUserId?: unknown; userId?: unknown }>(
  review: T,
): Omit<T, 'userId'> {
  const { userId: _userId, ...rest } = review;
  return { ...rest, tgUserId: null } as Omit<T, 'userId'>;
}

/** Site languages a listing must support at least one of. */
const SITE_LANGUAGES = ['fa', 'ar', 'en'];

/**
 * Parses the submission `languages` value (comma string or array of
 * codes) into a normalized comma list. Legacy clients that only send
 * `supportsPersian: true` map to "fa". Returns null when no site
 * language (fa/ar/en) is present.
 */
function parseSubmissionLanguages(body: Record<string, unknown>): string | null {
  const raw: string[] = Array.isArray(body.languages)
    ? body.languages.filter((item): item is string => typeof item === 'string')
    : typeof body.languages === 'string'
      ? body.languages.split(',')
      : [];
  const codes: string[] = [];
  for (const item of raw) {
    const code = item.trim().toLowerCase();
    if (/^[a-z]{2,3}(-[a-z]{2})?$/.test(code) && !codes.includes(code)) codes.push(code);
  }
  if (body.supportsPersian === true && !codes.includes('fa')) codes.unshift('fa');
  if (!codes.some((code) => SITE_LANGUAGES.includes(code))) return null;
  return codes.join(',');
}

function parseSubmission(
  body: Record<string, unknown>,
  screenshots: string[],
  submitterTgId: number | null,
): SubmissionInput | null {
  const name = cleanText(body.name, 120);
  const username = normalizeUsername(cleanText(body.username, 120));
  const link = cleanText(body.link, 300);
  const category = cleanText(body.category, 80);
  const description = cleanText(body.description, 1200);
  const contact = cleanText(body.contact, 200);
  const origin = parseOrigin(body.origin) ?? 'iran';
  const languages = parseSubmissionLanguages(body);
  const nameAr = cleanText(body.nameAr, 120);
  const descriptionAr = cleanText(body.descriptionAr, 1200);
  const nameEn = cleanText(body.nameEn, 120);

  if (!name || !username || !link || !category || !description || !contact) return null;
  if (!languages) return null;
  const supportsPersian = languages.split(',').includes('fa');
  // Telegram usernames are 5–32 chars; the listing link must be an https
  // t.me URL for exactly this username (rejects shorteners and links to
  // a different bot than the one claimed).
  if (!isValidTelegramUsername(username)) return null;
  if (!isValidBotLink(username, link)) return null;
  if (!CATEGORIES.some((item) => item.name === category)) return null;

  return {
    name,
    username,
    link,
    category,
    description,
    contact,
    origin,
    supportsPersian,
    languages,
    nameAr,
    descriptionAr,
    nameEn,
    screenshots,
    submitterTgId,
  };
}

function secretMatches(provided: string, expected: string): boolean {
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  return (
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
}

interface TelegramPreCheckoutQuery {
  id?: string;
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
}

interface TelegramSuccessfulPayment {
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
  telegram_payment_charge_id?: string;
}

/** Stripe ids arrive either as strings or as expanded objects. */
function stripeIdOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id;
  }
  return '';
}

interface StripeInvoiceLike {
  id?: string;
  currency?: string;
  amount_paid?: number;
  billing_reason?: string;
  subscription?: unknown;
  parent?: {
    subscription_details?: { subscription?: unknown; metadata?: Record<string, string> };
  };
  lines?: { data?: Array<{ period?: { end?: number } }> };
}

function invoiceSubscriptionId(invoice: StripeInvoiceLike): string {
  return (
    stripeIdOf(invoice.subscription) ||
    stripeIdOf(invoice.parent?.subscription_details?.subscription)
  );
}

function invoiceMetadata(invoice: StripeInvoiceLike): Record<string, string> {
  return invoice.parent?.subscription_details?.metadata ?? {};
}

function invoicePeriodEndIso(invoice: StripeInvoiceLike): string | null {
  const end = invoice.lines?.data?.[0]?.period?.end;
  return typeof end === 'number' && end > 0 ? new Date(end * 1000).toISOString() : null;
}

function unixToIso(value: unknown): string | null {
  return typeof value === 'number' && value > 0 ? new Date(value * 1000).toISOString() : null;
}

/** Optional seams for tests (e.g. capturing bot replies without Telegram). */
export interface AppDeps {
  telegramSendMessage?: (
    chatId: number,
    text: string,
    replyToMessageId?: number,
  ) => Promise<void>;
  /** Mock PayPal HTTP transport for tests; production uses fetch. */
  paypalFetch?: PayPalFetchFn;
  /** Mock semantic search for tests; production builds from env config. */
  semanticSearch?: SemanticSearch;
  /** Mock MongoDB replication for tests; production builds from env config. */
  mongoReplication?: MongoReplication;
  /** Mock MongoDB primary tooling for tests; production builds from env config. */
  mongoPrimary?: MongoPrimary;
}

export function createApp(
  config: Config,
  store: MiniBazaarStore,
  deps: AppDeps = {},
): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind Render/Netlify-style proxies the first X-Forwarded-For hop is
  // the client; rate limiting keys on req.ip, so trust exactly one hop.
  app.set('trust proxy', 1);

  // Baseline security headers for the JSON API. Payment, webhook and
  // admin responses additionally opt out of caching entirely.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // JSON/SVG/CSV API only: nothing may load or frame these
    // responses. Safe for badge <img> embedding (CSP on an image
    // response does not restrict the embedding page).
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    // HSTS only over HTTPS (direct or via the trusted proxy hop);
    // never pin plain-HTTP local development to HTTPS.
    const forwardedProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    if (req.secure || forwardedProto === 'https') {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    if (
      req.path.startsWith('/api/payments') ||
      req.path.startsWith('/api/telegram') ||
      req.path.startsWith('/api/admin') ||
      req.path.startsWith('/api/auth') ||
      req.path.startsWith('/api/dev')
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Maintenance/write-freeze for database cutovers. This runs before
  // body parsing and every route handler, so public reads, writes,
  // auth, Telegram updates and payment webhooks cannot touch the
  // database while final replication/import/parity is in progress.
  // Provider webhooks receive 503 and retry after the freeze. Only
  // health checks and the already admin-guarded /api/admin/ surface
  // pass through.
  if (config.maintenanceMode) {
    app.use((req, res, next) => {
      let pathname = req.path;
      try {
        pathname = decodeURIComponent(pathname);
      } catch {
        pathname = '';
      }
      const segments: string[] = [];
      for (const segment of pathname.split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') segments.pop();
        else segments.push(segment);
      }
      const normalizedPath = `/${segments.join('/')}`;
      const isApiRequest = normalizedPath === '/api' || normalizedPath.startsWith('/api/');
      const isHealth = req.method === 'GET' && normalizedPath === '/api/health';
      const isAdmin = normalizedPath.startsWith('/api/admin/');
      if (!isApiRequest || isHealth || isAdmin) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Retry-After', '300');
      res.status(503).json({
        ok: false,
        error: 'maintenance',
        maintenance: true,
        messageFa: 'مینی‌بازار برای به‌روزرسانی کوتاه در دسترس نیست. لطفاً چند دقیقه دیگر دوباره تلاش کنید.',
      });
    });
  }

  // Stripe webhook signatures are computed over the exact raw body, so
  // that route must bypass the JSON parser below.
  app.use('/api/payments/stripe-webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  // PayPal webhook verification posts the parsed event back to PayPal;
  // the raw body is preserved so the event reaches verification (and
  // settlement) exactly as delivered.
  app.use('/api/payments/paypal/webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  app.use(express.json({ limit: '256kb' }));

  const HOUR_MS = 60 * 60 * 1000;
  // Rate-limit identity: forwarded IP only when the Pages proxy
  // attests it with the shared secret (see trustedClientIp).
  const clientIp = (req: Request): string =>
    trustedClientIp(req, config.proxySharedSecret);
  const ipKey = { keyFn: clientIp };
  const submissionRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 3, ...ipKey });
  const paymentRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 10, ...ipKey });
  const upvoteRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 30, ...ipKey });
  const clickRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 120, ...ipKey });
  const scamCheckRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 60, ...ipKey });
  // Reads (stored checks, stats, developer pages) get a lighter limit.
  const scamCheckReadRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 300, ...ipKey });
  const helpfulRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 60, ...ipKey });
  // Semantic queries call Voyage; cap provider spend per IP. Cache
  // hits below do not consume this budget, and exhausting it falls
  // back to lexical search instead of failing public search.
  const semanticHits = new Map<string, number[]>();
  const semanticBudgetAvailable = (req: Request): boolean => {
    const key = clientIp(req);
    const now = Date.now();
    const recent = (semanticHits.get(key) ?? []).filter((ts) => ts > now - HOUR_MS);
    if (recent.length >= 300) {
      semanticHits.set(key, recent);
      return false;
    }
    recent.push(now);
    semanticHits.set(key, recent);
    while (semanticHits.size > 10_000) {
      const oldest = semanticHits.keys().next().value;
      if (oldest === undefined) break;
      semanticHits.delete(oldest);
    }
    return true;
  };
  const semanticSearch = deps.semanticSearch ?? createSemanticSearch(config);
  const mongoReplication =
    deps.mongoReplication ?? createMongoReplication(config, store.replicationDb());
  const mongoPrimary =
    deps.mongoPrimary ?? createMongoPrimary(config, store.replicationDb());
  const scamReportRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 5, ...ipKey });
  const appReportRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 5, ...ipKey });
  const reviewRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 5, ...ipKey });
  const claimRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 10, ...ipKey });
  const magicEmailRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 3, keyFn: (req: Request) => normalizeEmail((req.body as Record<string, unknown>)?.email) || clientIp(req) });

  // CORS fails closed: only allowlisted origins (config.corsOrigins,
  // which always contains the production defaults) are reflected.
  // Disallowed origins get no Access-Control-Allow-* headers at all;
  // requests without an Origin header are non-browser calls and pass
  // through without CORS headers.
  app.use((req, res, next) => {
    const origin = req.header('origin');
    const allowed = origin !== undefined && config.corsOrigins.includes(origin);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, X-Telegram-Init-Data, X-Admin-Token, X-Client-Token, X-Session-Token, Authorization, X-Minibazaar-Csrf',
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(allowed || origin === undefined ? 204 : 403).end();
      return;
    }
    next();
  });

  type TelegramUserResolution =
    | { kind: 'absent' }
    | { kind: 'invalid' }
    | { kind: 'ok'; userId: number | null };

  /**
   * Resolves the Telegram Mini App caller from x-telegram-init-data.
   * 'absent' = plain web visitor (or demo mode without a bot token, where
   * initData cannot be verified); 'invalid' = initData was sent but its
   * HMAC/freshness check failed; 'ok' = verified caller.
   */
  function resolveTelegramUser(req: Request): TelegramUserResolution {
    const initData = req.header('x-telegram-init-data');
    if (!initData || !config.botToken) return { kind: 'absent' };
    const validation = validateInitData(initData, config.botToken);
    if (!validation.valid) return { kind: 'invalid' };
    return { kind: 'ok', userId: validation.userId ?? null };
  }

  const INVALID_INIT_DATA = {
    error: 'invalid_init_data',
    messageFa: 'اعتبارسنجی ورود تلگرام ناموفق بود. لطفاً مینی‌اپ را دوباره باز کنید.',
  } as const;

  /**
   * Guard for developer endpoints: only a verified Telegram caller with a
   * user id may proceed. Returns the user id, or null after responding.
   */
  function requireTelegramUser(req: Request, res: Response): number | null {
    const resolved = resolveTelegramUser(req);
    if (resolved.kind === 'invalid') {
      res.status(403).json(INVALID_INIT_DATA);
      return null;
    }
    if (resolved.kind !== 'ok' || resolved.userId === null) {
      res.status(401).json({
        error: 'telegram_auth_required',
        messageFa: 'برای مدیریت اپ‌هایتان، مینی‌بازار را از داخل تلگرام (ربات @minibazaar_bot) باز کنید.',
      });
      return null;
    }
    return resolved.userId;
  }

  /**
   * Privacy-light visitor identity for event tracking: an HMAC of
   * IP+User-Agent keyed by the server analytics salt. The raw IP is
   * used only transiently here and never stored or logged.
   */
  function visitorHash(req: Request): string {
    return createHmac('sha256', config.analyticsSalt)
      .update(`${clientIp(req)}|${req.header('user-agent') ?? ''}`)
      .digest('hex');
  }

  /**
   * Guard for developer analytics: accepts either a verified Telegram
   * caller (Mini App initData, the /my-apps flow) or a signed-in
   * session whose account has a linked Telegram id. Returns the
   * Telegram user id that owns the claimed apps, or null after
   * responding.
   */
  async function requireDeveloperTgId(
    req: Request,
    res: Response,
  ): Promise<{ tgUserId: number; userId: number | null } | null> {
    const resolved = resolveTelegramUser(req);
    if (resolved.kind === 'invalid') {
      res.status(403).json(INVALID_INIT_DATA);
      return null;
    }
    const user = await sessionUser(req);
    if (resolved.kind === 'ok' && resolved.userId !== null) {
      return { tgUserId: resolved.userId, userId: user?.id ?? null };
    }
    if (user?.telegramId) return { tgUserId: user.telegramId, userId: user.id };
    if (user) {
      res.status(403).json({
        error: 'telegram_not_linked',
        messageFa: 'برای دیدن آمار اپ‌ها، حساب تلگرامتان را به حساب کاربری متصل کنید یا مینی‌بازار را از داخل تلگرام باز کنید.',
      });
      return null;
    }
    res.status(401).json({
      error: 'telegram_auth_required',
      messageFa: 'برای دیدن آمار اپ‌هایتان، مینی‌بازار را از داخل تلگرام (ربات @minibazaar_bot) باز کنید.',
    });
    return null;
  }

  interface ResolvedPaymentTarget {
    pkg: NonNullable<ReturnType<typeof packageById>>;
    appSlug: string | null;
    submissionId: number | null;
    memoSubject: string;
    displayName: string;
  }

  /**
   * Validates a payment-creation target: app promotions (with premium
   * slot inventory enforced) or fast-track review for a pending
   * submission. Returns an error descriptor instead of throwing so both
   * payment endpoints share identical responses.
   */
  async function resolvePaymentTarget(
    target: PaymentTarget,
  ): Promise<{ ok: true; resolved: ResolvedPaymentTarget } | { ok: false; status: number; error: string; messageFa: string }> {
    if (target.kind === 'submission') {
      const submission = await store.getSubmission(target.submissionId);
      if (!submission) {
        return { ok: false, status: 404, error: 'submission_not_found', messageFa: 'این درخواست ثبت پیدا نشد.' };
      }
      if (submission.status !== 'pending') {
        return { ok: false, status: 409, error: 'submission_not_pending', messageFa: 'این درخواست قبلاً بررسی شده و بررسی سریع برای آن ممکن نیست.' };
      }
      if (submission.priority) {
        return { ok: false, status: 409, error: 'already_fast_tracked', messageFa: 'بررسی سریع برای این درخواست قبلاً فعال شده است.' };
      }
      return {
        ok: true,
        resolved: {
          pkg: FAST_TRACK_PACKAGE,
          appSlug: null,
          submissionId: submission.id,
          memoSubject: `sub${submission.id}`,
          displayName: submission.name,
        },
      };
    }

    // Light slot-fields lookup: checkout validation never needed
    // the full detail payload (catalog + similar ranking).
    const appDetail = await store.appPaymentTarget(target.appSlug);
    const pkg = packageById(target.packageId);
    if (!appDetail || !pkg) {
      return { ok: false, status: 404, error: 'app_not_found', messageFa: 'اپ یا پکیج پیدا نشد.' };
    }
    if (pkg.id === 'free') {
      return { ok: false, status: 400, error: 'free_package', messageFa: 'پکیج رایگان نیازی به پرداخت ندارد.' };
    }
    if (isSlotPackage(pkg.id) && await store.slotFullFor(pkg.id, appDetail)) {
      return {
        ok: false,
        status: 409,
        error: 'slot_full',
        messageFa: 'ظرفیت این اسلات تکمیل است. پس از پایان دوره نمایش فعلی دوباره تلاش کنید.',
      };
    }
    return {
      ok: true,
      resolved: {
        pkg,
        appSlug: appDetail.slug,
        submissionId: null,
        memoSubject: appDetail.slug,
        displayName: appDetail.nameFa,
      },
    };
  }

  /**
   * Creates a pending payment, translating the atomic slot-capacity
   * recheck (store.createPayment) into the same 409 slot_full the
   * pre-check returns. Null means the response was already sent.
   */
  // Slot-griefing guard (15 Dec Medium audit): checkout creation is
  // unauthenticated, so one IP may hold at most one fresh premium
  // slot reservation at a time and create at most 3 slot checkouts
  // per hour. In-memory is adequate for the single Render instance;
  // a restart merely resets the window. Non-slot packages and
  // fast-track are unaffected.
  const slotReservationsByIp = new Map<string, number>();
  const slotCreationsByIp = new Map<string, number[]>();
  function slotGuardReject(req: Request): boolean {
    const now = Date.now();
    const ip = clientIp(req);
    const heldUntil = slotReservationsByIp.get(ip) ?? 0;
    if (heldUntil > now) return true;
    if (heldUntil) slotReservationsByIp.delete(ip);
    const recent = (slotCreationsByIp.get(ip) ?? []).filter(
      (ts) => now - ts < HOUR_MS,
    );
    slotCreationsByIp.set(ip, recent);
    return recent.length >= 3;
  }
  function slotGuardRecord(req: Request): void {
    const now = Date.now();
    const ip = clientIp(req);
    slotReservationsByIp.set(ip, now + SLOT_RESERVATION_MS);
    const recent = (slotCreationsByIp.get(ip) ?? []).filter(
      (ts) => now - ts < HOUR_MS,
    );
    recent.push(now);
    slotCreationsByIp.set(ip, recent);
    while (slotReservationsByIp.size > 10_000) {
      const oldest = slotReservationsByIp.keys().next().value;
      if (oldest === undefined) break;
      slotReservationsByIp.delete(oldest);
    }
    while (slotCreationsByIp.size > 10_000) {
      const oldest = slotCreationsByIp.keys().next().value;
      if (oldest === undefined) break;
      slotCreationsByIp.delete(oldest);
    }
  }

  async function createPaymentOrSlotFull(
    req: Request,
    res: Response,
    input: Parameters<MiniBazaarStore['createPayment']>[0],
  ): Promise<Awaited<ReturnType<MiniBazaarStore['createPayment']>> | null> {
    const isSlot = input.packageId === 'hero' || input.packageId === 'category-top';
    if (isSlot && slotGuardReject(req)) {
      res.setHeader('Retry-After', String(Math.ceil(SLOT_RESERVATION_MS / 1000)));
      res.status(429).json({
        error: 'slot_reservation_limit',
        messageFa: 'یک رزرو فعال برای اسلات دارید یا تعداد تلاش‌ها زیاد است. لطفاً چند دقیقه دیگر دوباره تلاش کنید.',
      });
      return null;
    }
    if (isSlot) slotGuardRecord(req);
    try {
      const payment = await store.createPayment(input);
      return payment;
    } catch (error) {
      if (error instanceof SlotFullError) {
        res.status(409).json({
          error: 'slot_full',
          messageFa: 'ظرفیت این اسلات تکمیل است. پس از پایان دوره نمایش فعلی دوباره تلاش کنید.',
        });
        return null;
      }
      throw error;
    }
  }

  /**
   * Best-effort on-chain check for a pending real TON payment: confirms and
   * applies the package when a matching transfer is found. Returns the
   * freshest payment row. Throws on Toncenter errors so the explicit
   * verify endpoint can report them; passive callers swallow errors.
   */
  const tonVerifyCooldown = new Map<number, number>();
  async function verifyPendingTonPayment(payment: PaymentRow): Promise<PaymentRow> {
    const lastTonCheck = tonVerifyCooldown.get(payment.id) ?? 0;
    if (Date.now() - lastTonCheck < 30_000) return payment;
    tonVerifyCooldown.set(payment.id, Date.now());
    if (tonVerifyCooldown.size > 5000) tonVerifyCooldown.clear();
    // A failed-but-never-paid row can still settle from on-chain
    // evidence (settled-after-failed); refunded rows (paidAt set)
    // and paid rows are final.
    const settleable =
      payment.status === 'pending' ||
      (payment.status === 'failed' && !payment.paidAt);
    if (payment.method !== 'ton' || payment.demo || !settleable) {
      return payment;
    }
    const pkg = packageById(payment.packageId);
    if (!pkg) return payment;
    const result = await verifyTonPayment(config, payment, pkg);
    if (!result.verified) return payment;
    // A tx hash settles exactly one payment (memo reuse/replay guard).
    const txOwner = result.txHash ? await store.getPaymentByProviderRef(result.txHash) : null;
    if (txOwner && txOwner.id !== payment.id && txOwner.status === 'paid') {
      console.error(`[minibazaar] TON tx already settled payment ${txOwner.id}; refusing reuse for ${payment.id}`);
      return payment;
    }
    const confirmed = await store.confirmPaidPayment(payment.id, result.txHash, {
      allowFailedSettlement: true,
    });
    return confirmed?.payment ?? await store.getPayment(payment.id) ?? payment;
  }

  // -------------------------------------------------------------------
  // PayPal settlement. Capture-on-return and the
  // PAYMENT.CAPTURE.COMPLETED webhook funnel into settlePayPalCapture,
  // which verifies the capture against the local payment row (memo,
  // EUR amount, capture not reused by another payment) and then calls
  // confirmPaidPayment — the same fulfillment Stripe uses. The
  // pending→paid check-and-set inside confirmPaidPayment makes the
  // capture/webhook race fulfill exactly once.
  // -------------------------------------------------------------------

  const paypal = paypalClientForConfig(config, deps.paypalFetch);

  interface PayPalCaptureFacts {
    captureId: string;
    amountCents: number | null;
    currency: string;
    customId: string;
  }

  type PayPalSettleResult =
    | { ok: true; confirmed: NonNullable<Awaited<ReturnType<MiniBazaarStore['confirmPaidPayment']>>> }
    | { ok: false; error: 'paypal_amount_mismatch' | 'paypal_verification_failed' | 'slot_full' };

  async function settlePayPalCapture(
    payment: PaymentRow,
    facts: PayPalCaptureFacts,
  ): Promise<PayPalSettleResult> {
    if (
      payment.method !== 'paypal' ||
      (payment.status === 'failed' && payment.paidAt)
    ) {
      return { ok: false, error: 'paypal_verification_failed' };
    }
    if (facts.customId && facts.customId !== payment.memo) {
      return { ok: false, error: 'paypal_verification_failed' };
    }
    if (
      facts.currency !== 'EUR' ||
      payment.currency !== 'EUR' ||
      facts.amountCents === null ||
      facts.amountCents !== payment.amount
    ) {
      return { ok: false, error: 'paypal_amount_mismatch' };
    }
    if (!facts.captureId) {
      return { ok: false, error: 'paypal_verification_failed' };
    }
    // A capture settles exactly one payment: refuse a capture ID that
    // already paid a different row.
    const captureOwner = await store.getPaymentByProviderRef(facts.captureId);
    if (captureOwner && captureOwner.id !== payment.id) {
      return { ok: false, error: 'paypal_verification_failed' };
    }
    const confirmed = await store.confirmPaidPayment(payment.id, facts.captureId, {
      allowFailedSettlement: true,
    });
    if (!confirmed || confirmed.expired) {
      return { ok: false, error: 'paypal_verification_failed' };
    }
    // Capacity recheck lost at settlement: captured but not
    // granted; payment is failed with the capture id recorded for
    // refund. Never report this as a successful fulfillment.
    if (confirmed.slotFull) return { ok: false, error: 'slot_full' };
    return { ok: true, confirmed };
  }

  /** The completed capture of an order, or null when none completed. */
  function completedCaptureOf(details: PayPalOrderDetails): PayPalCaptureFacts | null {
    const capture = details.captures.find((item) => item.status === 'COMPLETED');
    if (!capture) return null;
    return {
      captureId: capture.captureId,
      amountCents: capture.amountCents,
      currency: capture.currency,
      customId: capture.customId || details.customId,
    };
  }

  /**
   * Finds the local PayPal payment for an order ID. While pending the
   * payment's providerRef is the order ID; once paid it becomes the
   * capture ID, so an already-settled order is reconciled through the
   * order's custom_id (the payment memo).
   */
  async function findPayPalPayment(
    orderId: string,
    paymentId: number | null,
  ): Promise<{ payment: PaymentRow; details: PayPalOrderDetails | null } | null> {
    if (paymentId !== null) {
      const byId = await store.getPayment(paymentId);
      if (byId && byId.method === 'paypal') return { payment: byId, details: null };
    }
    const byRef = await store.getPaymentByProviderRef(orderId);
    if (byRef && byRef.method === 'paypal') return { payment: byRef, details: null };
    let details: PayPalOrderDetails;
    try {
      details = await paypal.getOrder(orderId);
    } catch (error) {
      // An order PayPal has never heard of is simply not found; other
      // failures stay retryable 502s at the route.
      if (error instanceof PayPalError && error.status === 404) return null;
      throw error;
    }
    if (details.customId) {
      const byMemo = await store.getPaymentByMemo(details.customId);
      if (byMemo && byMemo.method === 'paypal') return { payment: byMemo, details };
    }
    return null;
  }

  /** True when the PayPal order demonstrably belongs to this payment. */
  function paypalOrderBelongsToPayment(
    payment: PaymentRow,
    orderId: string,
    details: PayPalOrderDetails | null,
  ): boolean {
    if (payment.providerRef === orderId) return true;
    if (!details) return false;
    if (details.customId && details.customId === payment.memo) return true;
    return details.captures.some((capture) => capture.captureId === payment.providerRef);
  }

  app.get('/api/health', asyncHandler(async (_req, res) => {
    // Readiness, not just liveness: a wedged database must fail
    // the health check so the platform restarts/alerts instead of
    // serving 500s behind a green probe. Bounded so a hung DB
    // cannot hang the probe itself.
    try {
      await Promise.race([
        store.healthCheck(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('health_timeout')), 2000),
        ),
      ]);
      res.json({ ok: true, service: 'minibazaar', db: 'ok' });
    } catch {
      res.status(503).json({ ok: false, service: 'minibazaar', db: 'error' });
    }
  }));

  // Public catalog reads are identical for every visitor and change
  // only when the catalog is edited, so a short shared cache cuts
  // the heavy /api/apps payload cost (audit 13 Dec 2026). Auth,
  // admin, payment and account routes are never matched here.
  const PUBLIC_CATALOG_GET =
    /^\/api\/(apps(\/[^/]+(\/similar)?)?|categories|developers(\/[^/]+)?|compare|stats)$/;
  app.use((req, res, next) => {
    if (req.method === 'GET' && PUBLIC_CATALOG_GET.test(req.path)) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    }
    next();
  });

  // -------------------------------------------------------------------
  // Accounts (Play-style sign-in: Telegram, Google, Apple, email)
  // -------------------------------------------------------------------

  const auth = new AuthStore(store.authDb());
  const authRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 30, ...ipKey });
  // Per-account login lockout (in-memory): 10 failures / 15 min per
  // email, independent of source IP (credential-stuffing bound).
  const loginFailures = new Map<string, number[]>();
  const loginLocked = (email: string): boolean => {
    const now = Date.now();
    const recent = (loginFailures.get(email) ?? []).filter((ts) => now - ts < 15 * 60 * 1000);
    loginFailures.set(email, recent);
    return recent.length >= 10;
  };
  const recordLoginFailure = (email: string): void => {
    const recent = loginFailures.get(email) ?? [];
    recent.push(Date.now());
    loginFailures.set(email, recent.slice(-20));
    while (loginFailures.size > 5000) {
      const oldest = loginFailures.keys().next().value;
      if (oldest === undefined) break;
      loginFailures.delete(oldest);
    }
  };
  const authStrictRateLimit = createRateLimiter({ windowMs: HOUR_MS, max: 10, ...ipKey });
  const SESSION_COOKIE = 'mb_session';

  function sessionTokenFromRequest(req: Request): string {
    const header = req.header('authorization');
    if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim();
    const cookie = req.header('cookie') ?? '';
    for (const part of cookie.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === SESSION_COOKIE) { try { return decodeURIComponent(rest.join('=')); } catch { return ''; } }
    }
    return '';
  }

  function setSessionCookie(res: Response, token: string, expiresAt: string): void {
    const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`,
    );
  }

  // Subscription portal proof-of-purchase: the checkout memo used
  // to live in localStorage, where any future XSS could steal a
  // durable credential. It now rides an HttpOnly cookie set at
  // subscription-checkout creation (map appSlug|packageId -> memo,
  // path-scoped to the payments API, CSRF header still required on
  // the portal POST). The portal endpoint still accepts a legacy
  // memo in the body once and migrates it into the cookie.
  const PORTAL_PROOF_COOKIE = 'mb_portal_proof';
  function portalProofFromRequest(req: Request): Record<string, string> {
    const cookie = req.header('cookie') ?? '';
    for (const part of cookie.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name !== PORTAL_PROOF_COOKIE) continue;
      try {
        const parsed = JSON.parse(decodeURIComponent(rest.join('='))) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const out: Record<string, string> = {};
          for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof value === 'string' && value.length <= 160) out[key] = value;
          }
          return out;
        }
      } catch {
        return {};
      }
    }
    return {};
  }
  function setPortalProofCookie(
    req: Request,
    res: Response,
    appSlug: string,
    packageId: string,
    memo: string,
  ): void {
    const proofs = portalProofFromRequest(req);
    proofs[`${appSlug}|${packageId}`] = memo;
    // Bound cookie size: keep at most the 8 most recent proofs.
    const entries = Object.entries(proofs).slice(-8);
    const value = encodeURIComponent(JSON.stringify(Object.fromEntries(entries)));
    const maxAge = 180 * 24 * 60 * 60;
    res.setHeader(
      'Set-Cookie',
      `${PORTAL_PROOF_COOKIE}=${value}; Path=/api/payments; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`,
    );
  }

  function clearSessionCookie(res: Response): void {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    );
  }

  /**
   * Cookie-authenticated mutations must carry the custom CSRF header
   * (a cross-site form cannot set it). Bearer-authenticated requests
   * are exempt — the token itself is not ambient authority.
   */
  function csrfOk(req: Request): boolean {
    if (req.header('authorization')?.startsWith('Bearer ')) return true;
    return req.header('x-minibazaar-csrf') === '1';
  }

  async function sessionUser(req: Request): Promise<AuthUser | null> {
    return auth.userForSession(sessionTokenFromRequest(req));
  }

  async function requireSessionUser(req: Request, res: Response): Promise<AuthUser | null> {
    const user = await sessionUser(req);
    if (!user) {
      res.status(401).json({
        error: 'auth_required',
        messageFa: 'برای ادامه وارد حساب کاربری شوید.',
      });
      return null;
    }
    if (req.method !== 'GET' && !csrfOk(req)) {
      res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
      return null;
    }
    return user;
  }

  /** Issues a fresh session (rotation: any prior session token is dropped). */
  async function respondWithSession(req: Request, res: Response, user: AuthUser): Promise<void> {
    const prior = sessionTokenFromRequest(req);
    if (prior) await auth.deleteSession(prior);
    const { token, expiresAt } = await auth.createSession(user.id, req.header('user-agent') ?? '');
    setSessionCookie(res, token, expiresAt);
    res.json({ user, token, expiresAt });
  }

  /**
   * Shared provider sign-in: when already signed in, the verified
   * identity links to the current account; otherwise it finds or
   * creates the account and starts a session.
   */
  async function handleProviderIdentity(
    req: Request,
    res: Response,
    identity: ProviderIdentity,
  ): Promise<void> {
    const current = await sessionUser(req);
    if (current) {
      if (!csrfOk(req)) {
        res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
        return;
      }
      const linked = await auth.linkIdentity(current.id, identity);
      if ('error' in linked) {
        res.status(409).json({
          error: linked.error,
          messageFa: 'این روش ورود به حساب دیگری متصل است و ادغام ممکن نیست.',
        });
        return;
      }
      res.json({ user: linked.user, linked: true });
      return;
    }
    const user = await auth.findOrCreateUser(identity);
    await respondWithSession(req, res, user);
  }

  app.get('/api/auth/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      googleClientId: config.googleClientId || null,
      appleClientId: config.appleClientId || null,
      telegramBotUsername: config.telegramBotUsername,
      telegramLoginEnabled: Boolean(config.botToken),
      magicLinkEnabled: Boolean(config.resendApiKey),
      emailPasswordEnabled: true,
    });
  });

  app.post(
    '/api/auth/telegram/initdata',
    authRateLimit,
    asyncHandler(async (req, res) => {
      const initData = cleanText((req.body as Record<string, unknown>)?.initData, 8192);
      const profile = initData ? telegramProfileFromInitData(initData, config.botToken) : null;
      if (!profile) {
        res.status(401).json({ error: 'invalid_init_data', messageFa: INVALID_INIT_DATA.messageFa });
        return;
      }
      await handleProviderIdentity(req, res, {
        provider: 'telegram',
        telegramId: profile.telegramId,
        displayName: profile.displayName,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        locale: profile.locale,
      });
    }),
  );

  app.post(
    '/api/auth/telegram/widget',
    authRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const profile = telegramProfileFromWidget(body, config.botToken);
      if (!profile) {
        res.status(401).json({
          error: 'invalid_telegram_auth',
          messageFa: 'اعتبارسنجی ورود تلگرام ناموفق بود.',
        });
        return;
      }
      await handleProviderIdentity(req, res, {
        provider: 'telegram',
        telegramId: profile.telegramId,
        displayName: profile.displayName,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        locale: profile.locale,
      });
    }),
  );

  app.post(
    '/api/auth/google',
    authRateLimit,
    asyncHandler(async (req, res) => {
      if (!config.googleClientId) {
        res.status(503).json({ error: 'google_not_configured', messageFa: 'ورود با گوگل هنوز فعال نشده است.' });
        return;
      }
      const credential = cleanText((req.body as Record<string, unknown>)?.credential, 8192);
      const claims = credential ? await verifyGoogleIdToken(credential, config.googleClientId) : null;
      if (!claims) {
        res.status(401).json({ error: 'invalid_google_token', messageFa: 'اعتبارسنجی ورود گوگل ناموفق بود.' });
        return;
      }
      await handleProviderIdentity(req, res, {
        provider: 'google',
        providerId: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: claims.displayName,
        avatarUrl: claims.avatarUrl,
        locale: claims.locale,
      });
    }),
  );

  app.post(
    '/api/auth/apple',
    authRateLimit,
    asyncHandler(async (req, res) => {
      if (!config.appleClientId) {
        res.status(503).json({ error: 'apple_not_configured', messageFa: 'ورود با اپل هنوز فعال نشده است.' });
        return;
      }
      const idToken = cleanText((req.body as Record<string, unknown>)?.idToken, 8192);
      const claims = idToken ? await verifyAppleIdToken(idToken, config.appleClientId) : null;
      if (!claims) {
        res.status(401).json({ error: 'invalid_apple_token', messageFa: 'اعتبارسنجی ورود اپل ناموفق بود.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const givenName = cleanText((body.user as Record<string, unknown> | undefined)?.name, 120);
      await handleProviderIdentity(req, res, {
        provider: 'apple',
        providerId: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: claims.displayName || givenName,
      });
    }),
  );

  app.post(
    '/api/auth/email/register',
    authStrictRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || password.length < 8 || password.length > 200) {
        res.status(400).json({
          error: 'invalid_credentials',
          messageFa: 'ایمیل معتبر و رمز عبور حداقل ۸ نویسه لازم است.',
        });
        return;
      }
      const current = await sessionUser(req);
      if (current) {
        if (!csrfOk(req)) {
          res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
          return;
        }
        // Changing an existing password requires proving the old
        // one: a hijacked session alone must not lock the owner
        // out by rotating the password (and claiming an email).
        if (current.hasPassword) {
          const currentPassword =
            typeof body.currentPassword === 'string' ? body.currentPassword : '';
          if (!currentPassword || !(await auth.verifyUserPassword(current.id, currentPassword))) {
            res.status(403).json({
              error: 'current_password_required',
              messageFa: 'برای تغییر رمز عبور، رمز فعلی را وارد کنید.',
            });
            return;
          }
        }
        // Claiming a *different* email than the account's verified
        // one is refused; an unverified claim is stored unverified
        // and is detached if the real owner later verifies it
        // (pre-hijack neutralisation in AuthStore).
        if (current.email && current.email !== email) {
          res.status(409).json({
            error: 'link_conflict',
            messageFa: 'این حساب ایمیل دیگری دارد.',
          });
          return;
        }
        const linked = await auth.linkIdentity(current.id, { provider: 'email', email });
        if ('error' in linked) {
          res.status(409).json({ error: linked.error, messageFa: 'این ایمیل به حساب دیگری متصل است.' });
          return;
        }
        await auth.setPassword(current.id, password);
        // Password change revokes other sessions.
        await auth.deleteOtherSessions(current.id, sessionTokenFromRequest(req));
        const user = await auth.getUser(current.id);
        res.json({ user, linked: true });
        return;
      }
      const result = await auth.registerWithEmail(email, password, cleanText(body.displayName, 120));
      if ('error' in result) {
        res.status(409).json({ error: result.error, messageFa: 'حسابی با این ایمیل وجود دارد؛ وارد شوید.' });
        return;
      }
      await respondWithSession(req, res, result.user);
    }),
  );

  app.post(
    '/api/auth/email/login',
    authStrictRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';
      if (email && loginLocked(email)) {
        res.status(429).json({ error: 'login_locked', messageFa: 'تلاش‌های ورود بیش از حد است؛ ۱۵ دقیقه بعد دوباره تلاش کنید.' });
        return;
      }
      const user = email && password && password.length <= 200 ? await auth.loginWithEmail(email, password) : null;
      if (!user) {
        if (email) recordLoginFailure(email);
        res.status(401).json({ error: 'invalid_credentials', messageFa: 'ایمیل یا رمز عبور نادرست است.' });
        return;
      }
      if (email) loginFailures.delete(email);
      await respondWithSession(req, res, user);
    }),
  );

  app.post(
    '/api/auth/email/magic',
    authStrictRateLimit,
    magicEmailRateLimit,
    asyncHandler(async (req, res) => {
      const email = normalizeEmail((req.body as Record<string, unknown>)?.email);
      if (!email) {
        res.status(400).json({ error: 'invalid_email', messageFa: 'ایمیل معتبر وارد کنید.' });
        return;
      }
      if (!config.resendApiKey) {
        res.status(503).json({ error: 'magic_link_not_configured', messageFa: 'ورود با لینک ایمیلی هنوز فعال نشده است.' });
        return;
      }
      const token = await auth.createMagicToken(email);
      const locale = cleanText((req.body as Record<string, unknown>)?.locale, 8);
      const prefix = locale === 'ar' || locale === 'en' ? `/${locale}` : '';
      const link = `${config.siteUrl}${prefix}/signin?magic=${encodeURIComponent(token)}`;
      const sent = await sendMagicLinkEmail({
        resendApiKey: config.resendApiKey,
        from: config.emailFrom,
        to: email,
        link,
      });
      if (!sent) {
        res.status(502).json({ error: 'email_send_failed', messageFa: 'ارسال ایمیل ناموفق بود.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/auth/email/magic/verify',
    authRateLimit,
    asyncHandler(async (req, res) => {
      const token = cleanText((req.body as Record<string, unknown>)?.token, 512);
      const user = token ? await auth.consumeMagicToken(token) : null;
      if (!user) {
        res.status(401).json({ error: 'invalid_magic_token', messageFa: 'لینک ورود نامعتبر یا منقضی شده است.' });
        return;
      }
      const current = await sessionUser(req);
      if (current && current.id !== user.id) {
        if (!csrfOk(req)) {
          res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
          return;
        }
        const linked = await auth.linkIdentity(current.id, {
          provider: 'email',
          email: user.email,
          emailVerified: true,
        });
        if ('error' in linked) {
          res.status(409).json({ error: linked.error, messageFa: 'ادغام حساب‌ها ممکن نیست.' });
          return;
        }
        res.json({ user: linked.user, linked: true });
        return;
      }
      await respondWithSession(req, res, user);
    }),
  );

  app.get(
    '/api/auth/me',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const user = await sessionUser(req);
      res.json({ user });
    }),
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      await auth.deleteSession(sessionTokenFromRequest(req));
      clearSessionCookie(res);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/auth/logout-all',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      await auth.deleteAllSessions(user.id);
      clearSessionCookie(res);
      res.json({ ok: true });
    }),
  );

  app.patch(
    '/api/auth/profile',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const locale = cleanText(body.locale, 8);
      const updated = await auth.updateProfile(user.id, {
        displayName: typeof body.displayName === 'string' ? cleanText(body.displayName, 120) : undefined,
        locale: ['fa', 'ar', 'en'].includes(locale) ? locale : undefined,
      });
      res.json({ user: updated });
    }),
  );

  app.get(
    '/api/auth/my-activity',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json(await auth.myActivity(user));
    }),
  );

  app.get(
    '/api/auth/wishlist',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ slugs: await auth.wishlistSlugs(user.id) });
    }),
  );

  app.post(
    '/api/auth/wishlist',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const slug = cleanText((req.body as Record<string, unknown>)?.slug, 160);
      if (!slug || (await store.appIdBySlug(slug)) === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ slugs: await auth.addWishlist(user.id, slug) });
    }),
  );

  app.post(
    '/api/auth/wishlist/merge',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const raw = Array.isArray((req.body as Record<string, unknown>)?.slugs)
        ? ((req.body as Record<string, unknown>).slugs as unknown[]).filter(
            (item): item is string => typeof item === 'string',
          )
        : [];
      // Only real catalog slugs, deduped and capped (the account
      // wishlist itself is capped in AuthStore).
      const candidates = [...new Set(raw.map((slug) => slug.trim().slice(0, 160)).filter(Boolean))].slice(0, 200);
      const knownFlags = await Promise.all(
        candidates.map(async (slug) => (await store.appIdBySlug(slug)) !== null),
      );
      const known = candidates.filter((_, index) => knownFlags[index]);
      res.json({ slugs: await auth.mergeWishlist(user.id, known) });
    }),
  );

  app.delete(
    '/api/auth/wishlist/:slug',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ slugs: await auth.removeWishlist(user.id, routeParam(req.params.slug)) });
    }),
  );

  // Account-synced recently-viewed apps (cap 12, newest first).
  // Guests keep the same list in localStorage; on sign-in the
  // client merges it via /merge. Recording validates the slug so
  // the account list can only hold real catalog apps.
  app.get(
    '/api/auth/recent',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ slugs: await auth.recentSlugs(user.id) });
    }),
  );

  app.post(
    '/api/auth/recent',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const slug = cleanText((req.body as Record<string, unknown>)?.slug, 160);
      if (!slug || (await store.appIdBySlug(slug)) === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ slugs: await auth.recordRecent(user.id, slug) });
    }),
  );

  app.post(
    '/api/auth/recent/merge',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const raw = Array.isArray((req.body as Record<string, unknown>)?.slugs)
        ? ((req.body as Record<string, unknown>).slugs as unknown[]).filter(
            (item): item is string => typeof item === 'string',
          )
        : [];
      const candidates = [...new Set(raw.slice(0, 24))];
      const knownFlags = await Promise.all(
        candidates.map(async (slug) => (await store.appIdBySlug(slug)) !== null),
      );
      const known = candidates.filter((_, index) => knownFlags[index]);
      res.json({ slugs: await auth.mergeRecent(user.id, known) });
    }),
  );

  app.delete(
    '/api/auth/recent/:slug',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ slugs: await auth.removeRecent(user.id, routeParam(req.params.slug)) });
    }),
  );

  app.delete(
    '/api/auth/recent',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ slugs: await auth.clearRecent(user.id) });
    }),
  );

  // The reporter's own app reports + reporter-points balance
  // (points are awarded when an admin confirms a report).
  app.get(
    '/api/account/reports',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json(await store.accountReports(user.id));
    }),
  );

  // Developer slugs this account follows.
  app.get(
    '/api/account/follows',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      res.json({ follows: await store.listDeveloperFollows(user.id) });
    }),
  );

  // In-memory cache for the catalog list, keyed by the normalized
  // query params (audit 14 Dec 2026: ~670KB / 5.5s uncached).
  // listApps recomputes every row's green check + data safety on
  // each call, so repeat list reads within the TTL serve the
  // serialized body directly. Simple TTL only, no invalidation:
  // catalog edits, votes, reports and view/click counts can lag
  // up to 60s in list responses (detail reads are never cached).
  const APP_LIST_CACHE_TTL_MS = 60_000;
  const APP_LIST_CACHE_MAX_ENTRIES = 64;
  const appListCache = new Map<
    string,
    { expiresAt: number; body: string; etag: string; securityVersion: number }
  >();
  // Express generates a weak ETag but does not answer conditional
  // requests for res.send(string) here, so list responses carry an
  // explicit strong ETag and honor If-None-Match with a bodyless 304.
  const sendAppListBody = (req: Request, res: Response, body: string, etag: string): void => {
    res.setHeader('ETag', etag);
    const ifNoneMatch = req.header('if-none-match');
    const candidates = ifNoneMatch?.split(',').map((value) => value.trim()) ?? [];
    if (candidates.includes('*') || candidates.includes(etag) || candidates.includes(`W/${etag}`)) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(body);
  };
  const appListEtag = (body: string): string =>
    `"${createHash('sha256').update(body).digest('base64url')}"`;

  app.get(
    '/api/apps',
    asyncHandler(async (req, res) => {
      // Strict filter validation: invalid origin/sort/lang/boolean
      // values (or repeated params) are 400, never silently
      // ignored into a full-catalog response. An unknown but
      // well-formed category/lang simply matches nothing.
      const invalidFilter = (error: string): void => {
        res.status(400).json({
          error,
          messageFa: 'پارامترهای فیلتر معتبر نیستند.',
        });
      };
      const searchParam = queryString(req.query.search);
      const categoryParam = queryString(req.query.category);
      const sortParam = queryString(req.query.sort);
      const langParam = queryString(req.query.lang);
      const originParam = queryString(req.query.origin);
      const supportsPersianParam = queryBoolean(
        req.query.supportsPersian ?? req.query.persian,
      );
      const fullParam = queryBoolean(req.query.full);
      const fieldsParam = queryString(req.query.fields);
      const limitParam = queryInteger(req.query.limit, 1, 500);
      const offsetParam = queryInteger(req.query.offset, 0, 100_000);
      if (
        searchParam === null ||
        categoryParam === null ||
        sortParam === null ||
        langParam === null ||
        originParam === null ||
        supportsPersianParam === null ||
        fullParam === null
      ) {
        invalidFilter('invalid_filter');
        return;
      }
      if (
        sortParam !== undefined &&
        sortParam !== 'top' &&
        sortParam !== 'new' &&
        sortParam !== 'users'
      ) {
        invalidFilter('invalid_sort');
        return;
      }
      if (originParam !== undefined && !parseOrigin(originParam)) {
        invalidFilter('invalid_origin');
        return;
      }
      if (langParam !== undefined && !QUERY_LANG_PATTERN.test(langParam)) {
        invalidFilter('invalid_lang');
        return;
      }
      if (fieldsParam === null) {
        invalidFilter('invalid_fields');
        return;
      }
      if (limitParam === null || offsetParam === null) {
        invalidFilter('invalid_pagination');
        return;
      }
      if (
        (searchParam !== undefined && searchParam.length > 200) ||
        (categoryParam !== undefined && categoryParam.length > 80)
      ) {
        invalidFilter('invalid_filter');
        return;
      }
      if (
        fieldsParam !== undefined &&
        fieldsParam !== 'card' &&
        fieldsParam !== 'slug'
      ) {
        invalidFilter('invalid_fields');
        return;
      }
      if (fullParam && fieldsParam === 'slug') {
        invalidFilter('invalid_fields');
        return;
      }
      const options = {
        search: searchParam,
        category: categoryParam,
        sort: parseSort(sortParam),
        supportsPersian: supportsPersianParam ?? false,
        lang: langParam,
        origin: parseOrigin(originParam),
      };
      // Default responses are slim list items (app-list.ts);
      // ?full=1 returns complete rows for the SEO prerender
      // refresh, which builds app shells from descriptions,
      // features, screenshots and dataSafety.
      const full = fullParam ?? false;
      const fields = fieldsParam ?? 'card';
      // full=1 returns complete rows (prerender refresh): cap the
      // page so it cannot dump an unbounded catalog in one body.
      const limit = full ? Math.min(limitParam ?? 500, 500) : limitParam;
      const offset = offsetParam ?? 0;
      const cacheKey = JSON.stringify({ ...options, full, fields, limit, offset });
      const cached = appListCache.get(cacheKey);
      if (
        cached &&
        cached.expiresAt > Date.now() &&
        // A trust-relevant write (report filed/confirmed, new
        // listing) bumps the store security version and drops
        // cached list bodies immediately.
        cached.securityVersion === store.securityContextVersion + store.catalogVersion
      ) {
        sendAppListBody(req, res, cached.body, cached.etag);
        return;
      }
      const query = options.search?.trim() ?? '';
      const semanticAttempted =
        Boolean(query) && semanticSearch.enabled && semanticBudgetAvailable(req);
      // One catalog fetch derives both lexical rows and the
      // semantic universe; the Voyage call runs in parallel with
      // it instead of after a first listApps + before a second.
      const [{ lexical: lexicalRows, universe }, hits] = await Promise.all([
        store.listAppsForSearch(options),
        semanticAttempted
          ? semanticSearch.search(query, 50)
          : Promise.resolve(null),
      ]);
      let rows = lexicalRows;
      let searchMode: 'lexical' | 'hybrid' = 'lexical';
      if (hits) {
        searchMode = 'hybrid';
        const bySlug = new Map(universe.map((app) => [app.slug, app]));
        const seen = new Set(lexicalRows.map((app) => app.slug));
        rows = [
          ...lexicalRows,
          ...hits.flatMap((hit) => {
            const app = bySlug.get(hit.slug);
            if (!app || seen.has(hit.slug)) return [];
            seen.add(hit.slug);
            return [app];
          }),
        ];
      }
      const total = rows.length;
      const pageRows = rows.slice(offset, limit === undefined ? undefined : offset + limit);
      const body = JSON.stringify({
        apps:
          fields === 'slug'
            ? pageRows.map((app) => ({ slug: app.slug }))
            : full
              ? pageRows
              : pageRows.map(toAppListItem),
        pagination: {
          total,
          limit: limit ?? total,
          offset,
          returned: pageRows.length,
          hasMore: offset + pageRows.length < total,
        },
        ...(query ? { search: { mode: searchMode, semantic: searchMode === 'hybrid' } } : {}),
      });
      // Never cache a lexical fallback while semantic search is
      // enabled: a Voyage 429/cooldown/budget miss would otherwise
      // mask hybrid recovery for the full list-cache TTL (and for
      // other IPs whose budget is not exhausted).
      const etag = appListEtag(body);
      const cacheable = !(query && semanticSearch.enabled && searchMode === 'lexical');
      if (cacheable) {
        if (appListCache.size >= APP_LIST_CACHE_MAX_ENTRIES) {
          // Bound memory: drop expired entries, then oldest first.
          const now = Date.now();
          for (const [key, entry] of appListCache) {
            if (entry.expiresAt <= now) appListCache.delete(key);
          }
          while (appListCache.size >= APP_LIST_CACHE_MAX_ENTRIES) {
            const oldest = appListCache.keys().next().value;
            if (oldest === undefined) break;
            appListCache.delete(oldest);
          }
        }
        appListCache.set(cacheKey, {
          expiresAt: Date.now() + APP_LIST_CACHE_TTL_MS,
          body,
          etag,
          securityVersion: store.securityContextVersion + store.catalogVersion,
        });
      }
      sendAppListBody(req, res, body, etag);
    }),
  );

  // Developer trust badge: dynamic SVG reflecting the CURRENT
  // recorded status (downgrades automatically; payment cannot buy
  // it). Public URL minibazaar.app/badge/<slug>.svg proxies here.
  const badgeLocale = (value: unknown): BadgeLocale =>
    value === 'fa' || value === 'ar' ? value : 'en';
  const sendBadge = (res: Response, status: BadgeStatus, locale: BadgeLocale, checkedAt: string | null) => {
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    // Short cache: status changes propagate within minutes.
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.send(renderBadgeSvg({ status, locale, checkedAt }));
  };
  app.get(
    '/api/badge/:file',
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.file).replace(/\.svg$/, '');
      const appDetail = await store.getApp(slug);
      if (!appDetail) {
        res.status(404).json({ error: 'badge_not_found' });
        return;
      }
      const status: BadgeStatus =
        appDetail.securityStatus === 'reported'
          ? 'warning'
          : appDetail.security.greenCheck
            ? 'security'
            : appDetail.developerVerified || appDetail.verified
              ? 'identity'
              : 'unverified';
      sendBadge(res, status, badgeLocale(req.query.lang), appDetail.securityCheckedAt);
    }),
  );

  app.get(
    '/api/apps/:slug',
    asyncHandler(async (req, res) => {
      // Detail reads record a view and carry live counts: never
      // shared-cache them (a cached copy would both freeze the
      // count and suppress/duplicate view recording).
      res.setHeader('Cache-Control', 'private, no-store');
      const slug = routeParam(req.params.slug);
      const startedAt = performance.now();
      const [appId, user] = await Promise.all([
        store.appIdBySlug(slug),
        sessionUser(req).catch(() => null),
      ]);
      const lookupMs = performance.now() - startedAt;
      if (appId === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      // Record the app-page view (deduped per visitor for 30 min).
      // Analytics must never break the page: failures are swallowed
      // and the detail response proceeds without the event.
      const viewStartedAt = performance.now();
      try {
        await store.recordAppView({
          appId,
          visitorHash: visitorHash(req),
          userId: user?.id ?? null,
        });
      } catch {
        /* view recording is best-effort */
      }
      const viewMs = performance.now() - viewStartedAt;
      const detailStartedAt = performance.now();
      const appDetail = await store.getApp(slug);
      const detailMs = performance.now() - detailStartedAt;
      if (!appDetail) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      // Phase timings for latency audits (no visitor data).
      res.setHeader(
        'Server-Timing',
        `lookup;dur=${lookupMs.toFixed(1)}, view;dur=${viewMs.toFixed(1)}, detail;dur=${detailMs.toFixed(1)}`,
      );
      res.json({ app: appDetail });
    }),
  );

  function parseLocale(value: unknown): 'fa' | 'ar' | 'en' {
    return value === 'ar' || value === 'en' ? value : 'fa';
  }

  function parseSlugList(value: unknown, max: number): string[] {
    if (typeof value !== 'string') return [];
    const slugs: string[] = [];
    for (const part of value.split(',')) {
      const slug = part.trim().slice(0, 160);
      if (slug && !slugs.includes(slug)) slugs.push(slug);
      if (slugs.length >= max) break;
    }
    return slugs;
  }

  // Similar apps for one listing (recommend.ts ranking, per-locale).
  app.get(
    '/api/apps/:slug/similar',
    asyncHandler(async (req, res) => {
      const apps = await store.similarAppsBySlug(
        routeParam(req.params.slug),
        parseLocale(req.query.locale),
      );
      if (!apps) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ apps });
    }),
  );

  // Side-by-side comparison data for up to 3 apps (?apps=a,b,c).
  app.get(
    '/api/compare',
    asyncHandler(async (req, res) => {
      const slugs = parseSlugList(req.query.apps, 3);
      if (slugs.length === 0) {
        res.status(400).json({ error: 'no_apps', messageFa: 'دست‌کم یک اپ برای مقایسه انتخاب کنید.' });
        return;
      }
      res.json(await store.compareApps(slugs));
    }),
  );

  // "For you" recommendations. Signed-in callers get their account
  // wishlist + recent history; guests may pass ?fav=a,b&recent=c,d
  // from localStorage. With no usable history the response is the
  // trust-weighted popular order with personalized=false.
  app.get(
    '/api/recommendations',
    asyncHandler(async (req, res) => {
      const user = await sessionUser(req);
      const [favoriteSlugs, recentSlugs] = user
        ? await Promise.all([auth.wishlistSlugs(user.id), auth.recentSlugs(user.id)])
        : [parseSlugList(req.query.fav, 24), parseSlugList(req.query.recent, 12)];
      const result = await store.forYouApps(
        { favoriteSlugs, recentSlugs },
        parseLocale(req.query.locale),
      );
      res.json(result);
    }),
  );

  // "Open in Telegram" outbound click. The client fires this
  // fire-and-forget alongside opening the t.me link; the response is
  // intentionally minimal. Same dedupe + privacy rules as views.
  app.post(
    '/api/apps/:slug/click',
    clickRateLimit,
    asyncHandler(async (req, res) => {
      const appId = await store.appIdBySlug(routeParam(req.params.slug));
      if (appId === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      const user = await sessionUser(req);
      const recorded = await store.recordAppClick({
        appId,
        visitorHash: visitorHash(req),
        userId: user?.id ?? null,
      });
      res.json({ ok: true, recorded });
    }),
  );

  // Trusted Discovery Rate funnel events (privacy-respecting: the
  // client sends a random per-tab session id, stored only as an HMAC;
  // no IP, query text or user id is recorded). Fire-and-forget.
  app.post(
    '/api/discovery/events',
    clickRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const eventType = body.eventType;
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      const productKind = body.productKind === 'mini-app' || body.productKind === 'ai-tool'
        ? body.productKind : '';
      const productSlug = typeof body.productSlug === 'string' &&
        /^[a-z0-9][a-z0-9-]{0,80}$/.test(body.productSlug) ? body.productSlug : '';
      const source = body.source === 'search' || body.source === 'finder' ? body.source : '';
      const locale = body.locale === 'fa' || body.locale === 'ar' || body.locale === 'en'
        ? body.locale : '';
      if (
        !/^[A-Za-z0-9_-]{16,64}$/.test(sessionId) ||
        (eventType !== 'discovery' && eventType !== 'product_view' &&
         eventType !== 'evidence_view' && eventType !== 'open_click') ||
        (eventType === 'discovery' && !source) ||
        (eventType !== 'discovery' && (!productKind || !productSlug))
      ) {
        res.status(400).json({ error: 'invalid_discovery_event' });
        return;
      }
      const recorded = await store.recordDiscoveryEvent({
        sessionHash: createHmac('sha256', config.analyticsSalt)
          .update(`discovery|${sessionId}`).digest('hex'),
        eventType,
        productKind,
        productSlug,
        source,
        locale,
      });
      res.json({ ok: true, recorded });
    }),
  );

  app.post(
    '/api/apps/:slug/upvote',
    upvoteRateLimit,
    asyncHandler(async (req, res) => {
      // Telegram Mini App clients send initData in x-telegram-init-data.
      // When present and a bot token is configured, it must validate
      // (HMAC + freshness) or the vote is rejected. Plain web visitors
      // send no initData and are allowed through, bounded by the rate
      // limiter above. Without a bot token the server cannot verify
      // initData, so demo mode also falls back to rate limiting only.
      const initData = req.header('x-telegram-init-data');
      if (initData && config.botToken) {
        const validation = validateInitData(initData, config.botToken);
        if (!validation.valid) {
          res.status(403).json({
            error: 'invalid_init_data',
            messageFa: 'اعتبارسنجی ورود تلگرام ناموفق بود. لطفاً مینی‌اپ را دوباره باز کنید.',
          });
          return;
        }
      }
      const tg = resolveTelegramUser(req);
      const voterHash =
        tg.kind === 'ok' && tg.userId !== null
          ? `tg:${tg.userId}`
          : `v:${visitorHash(req)}`;
      const appRow = await store.upvoteApp(routeParam(req.params.slug), voterHash);
      if (!appRow) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ ok: true, upvotes: appRow.upvotes, app: appRow });
    }),
  );

  // Report a listed app. Auth is optional: a valid session links
  // the report to the account (dedupe + reporter points on
  // confirmation); anonymous reports are allowed under the rate
  // limit. The details text is pattern-scanned exactly like public
  // scam reports so the form can't spread drainer phrasing.
  app.post(
    '/api/apps/:slug/report',
    appReportRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const reasonCategory = cleanText(body.reasonCategory, 40);
      if (!(APP_REPORT_REASON_CATEGORIES as readonly string[]).includes(reasonCategory)) {
        res.status(400).json({ error: 'invalid_reason_category', messageFa: 'دسته گزارش را انتخاب کنید.' });
        return;
      }
      const slug = routeParam(req.params.slug);
      if ((await store.appIdBySlug(slug)) === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      const details = cleanText(body.details, 1000);
      const scan = scanSubmissionText(details);
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'report_blocked_security',
          reasons: scan.hard,
          messageFa: 'متن گزارش حاوی عبارت‌های خطرناک است؛ لطفاً بدون بازنشر متن کلاهبرداری، رفتار را توصیف کنید.',
        });
        return;
      }
      const user = await sessionUser(req);
      const result = await store.createAppReport({
        appSlug: slug,
        userId: user?.id ?? null,
        reasonCategory: reasonCategory as AppReportReasonCategory,
        details,
      });
      if (!result) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.status(result.deduped ? 200 : 201).json({
        ok: true,
        report: result.report,
        ...(result.deduped ? { deduped: true } : {}),
        messageFa: result.deduped
          ? 'گزارش قبلی شما برای این اپ هنوز در حال بررسی است.'
          : 'گزارش شما ثبت شد و پس از بررسی مدیریت نتیجه آن مشخص می‌شود.',
      });
    }),
  );

  app.get('/api/categories', asyncHandler(async (req, res) => {
    const langParam = queryString(req.query.lang);
    const supportsPersianParam = queryBoolean(
      req.query.supportsPersian ?? req.query.persian,
    );
    if (
      langParam === null ||
      supportsPersianParam === null ||
      (langParam !== undefined && !QUERY_LANG_PATTERN.test(langParam))
    ) {
      res.status(400).json({
        error: 'invalid_filter',
        messageFa: 'پارامترهای فیلتر معتبر نیستند.',
      });
      return;
    }
    res.json({
      categories: await store.listCategories(
        supportsPersianParam ?? false,
        langParam,
      ),
    });
  }));

  // ---------------------------------------------------------------------
  // Text reviews. Approved reviews drive the displayed app rating.
  // Flagged (soft-pattern) reviews wait for admin approval; hard scam
  // patterns are rejected outright, exactly like submissions.
  // ---------------------------------------------------------------------
  app.get(
    '/api/apps/:slug/reviews',
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const limitParam = queryInteger(req.query.limit, 1, 100);
      const offsetParam = queryInteger(req.query.offset, 0, 100_000);
      if (limitParam === null || offsetParam === null) {
        res.status(400).json({ error: 'invalid_pagination', messageFa: 'پارامترهای صفحه‌بندی معتبر نیستند.' });
        return;
      }
      const [appId, user] = await Promise.all([
        store.appIdBySlug(slug),
        sessionUser(req),
      ]);
      if (appId === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      const result = await store.listAppReviews(slug, user?.id, {
        limit: limitParam,
        offset: offsetParam,
      });
      res.json({ ...result, reviews: result.reviews.map(publicReview) });
    }),
  );

  app.post(
    '/api/apps/:slug/reviews',
    reviewRateLimit,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      if ((await store.appIdBySlug(slug)) === null) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const authorName = cleanText(body.authorName, 60);
      const text = cleanText(body.text, 500);
      const rating = Number(body.rating);
      if (!authorName || !text || !Number.isInteger(rating) || rating < 1 || rating > 5) {
        res.status(400).json({
          error: 'invalid_review',
          messageFa: 'نام، امتیاز (۱ تا ۵ ستاره) و متن نظر (حداکثر ۵۰۰ نویسه) را کامل کنید.',
        });
        return;
      }

      const telegramUser = resolveTelegramUser(req);
      if (telegramUser.kind === 'invalid') {
        res.status(403).json(INVALID_INIT_DATA);
        return;
      }
      const session = await sessionUser(req);
      // Cookie-authenticated review creation is a mutation.
      if (session && !csrfOk(req)) {
        res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
        return;
      }
      // A signed-in account with a linked Telegram id reviews as
      // that identity too, so web + Mini App cannot double-review.
      const tgUserId =
        telegramUser.kind === 'ok' && telegramUser.userId !== null
          ? telegramUser.userId
          : (session?.telegramId ?? null);

      const scan = scanSubmissionText(authorName, text);
      if (scan.hard.length > 0) {
        res.status(400).json({
          error: 'review_rejected_security',
          messageFa: 'این نظر به دلیل نشانه‌های کلاهبرداری رد شد.',
        });
        return;
      }

      if (await store.hasReviewFromIdentity(slug, tgUserId, session?.id ?? null)) {
        res.status(409).json({
          error: 'duplicate_review',
          messageFa: 'شما قبلاً برای این اپ نظر ثبت کرده‌اید.',
        });
        return;
      }

      // Anonymous reviews (no Telegram identity, no signed-in
      // account) wait for moderation: auto-approved anonymous reviews
      // were a Sybil rating-manipulation vector.
      const status: ReviewStatus =
        scan.soft.length > 0 || (tgUserId === null && !session) ? 'pending' : 'approved';
      let review;
      try {
        review = await store.createReview({ appSlug: slug, tgUserId, userId: session?.id ?? null, authorName, rating, text, status });
      } catch (error) {
        if (error instanceof DuplicateReviewError) {
          res.status(409).json({
            error: 'duplicate_review',
            messageFa: 'شما قبلاً برای این اپ نظر ثبت کرده‌اید.',
          });
          return;
        }
        throw error;
      }
      res.status(201).json({
        ok: true,
        review: publicReview(review),
        messageFa:
          status === 'pending'
            ? 'نظر شما ثبت شد و پس از بررسی منتشر می‌شود.'
            : 'نظر شما منتشر شد. ممنون از مشارکتتان!',
      });
    }),
  );

  // "Helpful" votes on reviews: signed-in MiniBazaar users only,
  // one vote per user per review, toggleable (second click removes
  // the vote). Reviews sort by helpful count, then recency.
  app.post(
    '/api/reviews/:id/helpful',
    helpfulRateLimit,
    asyncHandler(async (req, res) => {
      const user = await sessionUser(req);
      if (!user) {
        res.status(401).json({
          error: 'login_required',
          messageFa: 'برای رأی «مفید بود» ابتدا وارد شوید.',
        });
        return;
      }
      if (!csrfOk(req)) {
        res.status(403).json({ error: 'csrf_check_failed', messageFa: 'درخواست نامعتبر است.' });
        return;
      }
      const reviewId = Number.parseInt(routeParam(req.params.id), 10);
      if (!Number.isInteger(reviewId) || reviewId <= 0) {
        res.status(404).json({ error: 'review_not_found', messageFa: 'این نظر پیدا نشد.' });
        return;
      }
      const result = await store.toggleReviewHelpful(reviewId, user.id);
      if (!result) {
        res.status(404).json({ error: 'review_not_found', messageFa: 'این نظر پیدا نشد.' });
        return;
      }
      res.json(result);
    }),
  );

  // Developer directory: every developer slug with real counts.
  // Registered before /api/developers/:slug so the list route wins.
  app.get(
    '/api/developers',
    scamCheckReadRateLimit,
    asyncHandler(async (_req, res) => {
      res.json({ developers: await store.listDevelopers() });
    }),
  );

  // Developer page: apps grouped by the canonical developer slug.
  app.get(
    '/api/developers/:slug',
    scamCheckReadRateLimit,
    asyncHandler(async (req, res) => {
      const developer = await store.getDeveloper(routeParam(req.params.slug));
      if (!developer) {
        res.status(404).json({ error: 'developer_not_found', messageFa: 'این توسعه‌دهنده پیدا نشد.' });
        return;
      }
      res.json(developer);
    }),
  );

  // Follow/unfollow a developer (signed-in accounts only). Both
  // are idempotent and return the real follower count.
  app.post(
    '/api/developers/:slug/follow',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const followerCount = await store.followDeveloper(user.id, routeParam(req.params.slug));
      if (followerCount === null) {
        res.status(404).json({ error: 'developer_not_found', messageFa: 'این توسعه‌دهنده پیدا نشد.' });
        return;
      }
      res.json({ ok: true, following: true, followerCount });
    }),
  );

  app.delete(
    '/api/developers/:slug/follow',
    asyncHandler(async (req, res) => {
      const user = await requireSessionUser(req, res);
      if (!user) return;
      const followerCount = await store.unfollowDeveloper(user.id, routeParam(req.params.slug));
      if (followerCount === null) {
        res.status(404).json({ error: 'developer_not_found', messageFa: 'این توسعه‌دهنده پیدا نشد.' });
        return;
      }
      res.json({ ok: true, following: false, followerCount });
    }),
  );

  /**
   * Shared submission intake: validation, hard scam scan, blocklist,
   * duplicate and bot-existence checks, then stores the pending
   * submission. Used by the public /api/submit route and by the
   * admin catalog-seeding route, so both get identical treatment.
   */
  async function intakeSubmission(
    body: Record<string, unknown>,
    submitterTgId: number | null,
  ): Promise<
    | { ok: true; id: number; reviewReasons: string[] }
    | { ok: false; status: number; body: Record<string, unknown> }
  > {
    const screenshotsResult = validateScreenshots(body.screenshots);
    if (!screenshotsResult.ok) {
      return { ok: false, status: 400, body: { error: screenshotsResult.error, messageFa: screenshotsResult.messageFa } };
    }

    const submission = parseSubmission(body, screenshotsResult.screenshots, submitterTgId);
    if (!submission) {
      return {
        ok: false,
        status: 400,
        body: {
          error: 'invalid_submission',
          messageFa: 'لطفاً همه فیلدها را کامل کنید؛ اپ باید دست‌کم از یکی از زبان‌های سایت (فارسی، عربی یا انگلیسی) پشتیبانی کند و نام کاربری، لینک تلگرام و دسته‌بندی باید معتبر باشند. لینک باید دقیقاً به همین نام کاربری در t.me اشاره کند.',
        },
      };
    }

    // Hard scam-pattern scan: drainer phrasing is rejected outright.
    const scan = scanSubmissionText(
      submission.name,
      submission.description,
      submission.nameAr,
      submission.descriptionAr,
      submission.nameEn,
      submission.contact,
      submission.category,
      ...submission.screenshots,
    );
    if (scan.hard.length > 0) {
      await store.bumpIntakeCounter('intake_scam_rejected');
      return {
        ok: false,
        status: 400,
        body: {
          error: 'submission_rejected_security',
          messageFa: 'این درخواست به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی، وعده سود تضمینی یا دو برابر کردن پول) رد شد.',
        },
      };
    }

    // Blocklist + duplicate probes are independent reads.
    const [blocked, taken] = await Promise.all([
      store.isScamBlocked(submission.username),
      store.usernameTaken(submission.username),
    ]);
    // Blocklist: usernames with scam reports can never be listed.
    if (blocked) {
      await store.bumpIntakeCounter('intake_scam_rejected');
      return {
        ok: false,
        status: 400,
        body: {
          error: 'submission_blocklisted',
          messageFa: 'برای این نام کاربری گزارش کلاهبرداری ثبت شده است و امکان ثبت آن در مینی‌بازار وجود ندارد.',
        },
      };
    }

    // One listing per bot: reject duplicates of listed/pending apps.
    // (Authoritative recheck happens atomically in createSubmission.)
    if (taken) {
      return {
        ok: false,
        status: 409,
        body: {
          error: 'duplicate_username',
          messageFa: 'این اپ قبلاً در مینی‌بازار ثبت شده یا در حال بررسی است.',
        },
      };
    }

    // Optional URL safety (Google Safe Browsing). Skipped silently
    // when no API key is configured or the API errors.
    const urlsToCheck = [
      submission.link,
      ...extractUrls(
        `${submission.description}\n${submission.descriptionAr}\n${submission.contact}`,
        10,
      ),
      ...submission.screenshots.filter((url) => url.startsWith('https://')),
    ];
    // URL safety and bot-existence are independent external calls.
    const [urlSafety, botCheck] = await Promise.all([
      checkUrlsSafety(config, urlsToCheck),
      config.botToken
        ? verifyBotExists(config, submission.username)
        : Promise.resolve(null),
    ]);
    if (urlSafety === 'blocked') {
      await store.bumpIntakeCounter('intake_scam_rejected');
      return {
        ok: false,
        status: 400,
        body: {
          error: 'submission_rejected_url_safety',
          messageFa: 'لینک ارسال‌شده در فهرست لینک‌های خطرناک (بدافزار یا فیشینگ) قرار دارد و درخواست رد شد.',
        },
      };
    }

    // Optional bot-existence verification. A definite "not found" or
    // "not a bot" rejects; an API outage only flags for review so
    // legitimate submissions are never blocked by our downtime.
    const reviewReasons = [...scan.soft];
    // Safe Browsing configured but unreachable = unchecked, not safe:
    // flag for manual review instead of failing open silently.
    if (config.googleSafeBrowsingKey && urlSafety === 'skipped') {
      reviewReasons.push('url_safety_unchecked');
    }
    let botVerified = false;
    if (config.botToken && botCheck !== null) {
      if (botCheck === 'not-found' || botCheck === 'not-bot') {
        return {
          ok: false,
          status: 400,
          body: {
            error: 'bot_not_found',
            messageFa: 'رباتی با این نام کاربری در تلگرام پیدا نشد. نام کاربری و لینک را بررسی کنید.',
          },
        };
      }
      if (botCheck === 'unknown') reviewReasons.push('bot_unverified');
      botVerified = botCheck === 'bot';
    }

    let id: number;
    try {
      id = await store.createSubmission(submission, {
        needsReview: reviewReasons.length > 0,
        reviewReasons,
        botVerified,
      });
    } catch (error) {
      if (error instanceof DuplicateUsernameError) {
        return {
          ok: false,
          status: 409,
          body: {
            error: 'duplicate_username',
            messageFa: 'این اپ قبلاً در مینی‌بازار ثبت شده یا در حال بررسی است.',
          },
        };
      }
      throw error;
    }
    return { ok: true, id, reviewReasons };
  }

  app.post(
    '/api/submit',
    submissionRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;

      // Mini App submitters are linked to their Telegram account so the
      // listing can be self-managed after approval. Forged initData is
      // rejected; plain web submissions stay anonymous (contact field).
      const telegramUser = resolveTelegramUser(req);
      if (telegramUser.kind === 'invalid') {
        res.status(403).json(INVALID_INIT_DATA);
        return;
      }
      const submitterTgId = telegramUser.kind === 'ok' ? telegramUser.userId : null;

      const intake = await intakeSubmission(body, submitterTgId);
      if (!intake.ok) {
        res.status(intake.status).json(intake.body);
        return;
      }
      const { id, reviewReasons } = intake;

      // Fast-track is an optional paid queue jump: the submission is
      // stored as pending either way, and priority flips only after the
      // fast-track payment settles. It never auto-approves.
      const fastTrackRequested = body.fastTrack === true;
      res.status(201).json({
        ok: true,
        id,
        status: 'pending',
        needsReview: reviewReasons.length > 0,
        ...(fastTrackRequested
          ? {
              fastTrack: {
                submissionId: id,
                packageId: FAST_TRACK_PACKAGE.id,
                starsAmount: FAST_TRACK_PACKAGE.starsAmount,
                tonAmount: FAST_TRACK_PACKAGE.tonAmount,
                eurAmount: FAST_TRACK_PACKAGE.eurAmount,
                messageFa: stripeEnabled(config)
                  ? 'برای بررسی سریع، پرداخت را با استارز، TON یا کارت کامل کنید تا درخواست شما در ابتدای صف بررسی قرار بگیرد. تأیید نهایی همچنان پس از بررسی امنیتی انجام می‌شود.'
                  : 'برای بررسی سریع، پرداخت را با استارز یا TON کامل کنید تا درخواست شما در ابتدای صف بررسی قرار بگیرد. تأیید نهایی همچنان پس از بررسی امنیتی انجام می‌شود.',
              },
            }
          : {}),
        messageFa: 'درخواست ثبت اپ شما دریافت شد و پس از بررسی در مینی‌بازار منتشر می‌شود.',
      });
    }),
  );

  app.get('/api/packages', (_req, res) => {
    res.json({
      packages: PROMOTION_PACKAGES,
      fastTrack: {
        packageId: FAST_TRACK_PACKAGE.id,
        nameFa: FAST_TRACK_PACKAGE.nameFa,
        starsAmount: FAST_TRACK_PACKAGE.starsAmount,
        tonAmount: FAST_TRACK_PACKAGE.tonAmount,
        eurAmount: FAST_TRACK_PACKAGE.eurAmount,
      },
      paymentModes: {
        starsDemo: !config.botToken,
        tonDemo: !config.tonWalletAddress,
        stripeEnabled: stripeEnabled(config),
        // Older clients ignore this; newer clients gate the monthly
        // billing toggle on it so a not-yet-deployed server hides it.
        stripeSubscriptions: stripeEnabled(config),
        paypalEnabled: isPayPalEnabled(config),
      },
    });
  });

  // Public payment configuration for web checkout surfaces. The
  // PayPal client ID is public-safe (the JS SDK needs it in the
  // browser); the secret never leaves the server. Registered before
  // GET /api/payments/:id so 'config' is never read as a payment ID.
  app.get('/api/payments/config', (_req, res) => {
    const enabled = isPayPalEnabled(config);
    res.json({
      paypal: {
        enabled,
        env: config.paypalEnv,
        clientId: enabled ? config.paypalClientId : null,
      },
    });
  });

  app.get('/api/slots', asyncHandler(async (_req, res) => {
    res.json({ ok: true, ...(await store.slotAvailability()) });
  }));

  app.post(
    '/api/payments/stars-invoice',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const resolution = await resolvePaymentTarget(parsed);
      if (!resolution.ok) {
        res.status(resolution.status).json({ error: resolution.error, messageFa: resolution.messageFa });
        return;
      }
      const { pkg, appSlug, submissionId, memoSubject, displayName } = resolution.resolved;

      const demo = !config.botToken;
      const memo = makePaymentMemo(memoSubject, pkg.id, 'stars');
      const invoicePayload = buildStarsInvoicePayloadFor(displayName, pkg, memo);
      let payment = await createPaymentOrSlotFull(req, res, {
        appSlug,
        submissionId,
        packageId: pkg.id,
        method: 'stars',
        amount: pkg.starsAmount,
        currency: 'XTR',
        memo,
        demo,
      });
      if (!payment) return;

      if (demo) {
        payment = await store.updatePayment(payment.id, { providerRef: `DEMO-STARS-${payment.id}` }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: true,
          payment,
          invoiceRef: payment.providerRef,
          invoicePayload,
          messageFa: 'فاکتور نمایشی استارز ساخته شد. در حالت دمو هیچ مبلغ واقعی پرداخت نمی‌شود.',
        });
        return;
      }

      try {
        const invoiceLink = await createRealStarsInvoiceLink(config, invoicePayload);
        payment = await store.updatePayment(payment.id, { providerRef: invoiceLink }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          payment,
          invoiceLink,
          invoicePayload,
          messageFa: 'لینک پرداخت استارز ساخته شد. پس از پرداخت، وضعیت پرداخت برای تأیید نهایی بررسی می‌شود.',
        });
      } catch (error) {
        payment = await store.updatePayment(payment.id, { status: 'failed' }) ?? payment;
        console.error('[minibazaar] Stars invoice creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stars_invoice_failed',
          payment,
          messageFa: 'ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  app.post(
    '/api/payments/ton-intent',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const resolution = await resolvePaymentTarget(parsed);
      if (!resolution.ok) {
        res.status(resolution.status).json({ error: resolution.error, messageFa: resolution.messageFa });
        return;
      }
      const { pkg, appSlug, submissionId, memoSubject } = resolution.resolved;

      const wallet = tonWalletForConfig(config);
      const memo = makePaymentMemo(memoSubject, pkg.id, 'ton');
      const payment = await createPaymentOrSlotFull(req, res, {
        appSlug,
        submissionId,
        packageId: pkg.id,
        method: 'ton',
        amount: pkg.tonAmount,
        currency: 'TON',
        memo,
        demo: wallet.demo,
        providerRef: wallet.address,
      });
      if (!payment) return;

      res.status(201).json({
        ok: true,
        demo: wallet.demo,
        payment,
        walletAddress: wallet.address,
        amountTon: pkg.tonAmount,
        amountNano: tonAmountNano(pkg.tonAmount),
        memo,
        messageFa: wallet.demo
          ? 'درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.'
          : 'درخواست پرداخت TON ساخته شد. مبلغ دقیق را با همین یادداشت پرداخت کنید.',
      });
    }),
  );

  app.post(
    '/api/payments/stripe-checkout',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      if (!stripeEnabled(config)) {
        res.status(503).json({
          error: 'stripe_not_configured',
          messageFa: 'پرداخت با کارت هنوز فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const resolution = await resolvePaymentTarget(parsed);
      if (!resolution.ok) {
        res.status(resolution.status).json({ error: resolution.error, messageFa: resolution.messageFa });
        return;
      }
      const { pkg, appSlug, submissionId, memoSubject, displayName } = resolution.resolved;

      const memo = makePaymentMemo(memoSubject, pkg.id, 'stripe');
      let payment = await createPaymentOrSlotFull(req, res, {
        appSlug,
        submissionId,
        packageId: pkg.id,
        method: 'stripe',
        amount: pkg.eurAmount,
        currency: 'EUR',
        memo,
        demo: false,
      });
      if (!payment) return;

      try {
        const session = await createStripeCheckoutSession(config, {
          pkg,
          displayName,
          memo,
          paymentId: payment.id,
          appSlug,
          submissionId,
        });
        if (!session.url) throw new Error('Stripe Checkout session has no URL');
        payment = await store.updatePayment(payment.id, { providerRef: session.id }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          payment,
          checkoutUrl: session.url,
          messageFa: 'صفحه پرداخت کارت ساخته شد. پس از پرداخت، وضعیت پرداخت برای تأیید نهایی بررسی می‌شود.',
        });
      } catch (error) {
        payment = await store.updatePayment(payment.id, { status: 'failed' }) ?? payment;
        console.error('[minibazaar] Stripe checkout creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stripe_checkout_failed',
          payment,
          messageFa: 'ساخت صفحه پرداخت کارت انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // PayPal one-off checkout (EUR). Mirrors stripe-checkout's request
  // shape ({appSlug, packageId} or {submissionId, packageId:
  // 'fast-track'}); the amount always comes from the server-side
  // package price. Returns the PayPal order ID for the JS SDK flow
  // plus the approve URL as a redirect fallback. Subscriptions stay
  // Stripe-only: PayPal here is one-off (intent CAPTURE).
  app.post(
    '/api/payments/paypal/create-order',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      if (!isPayPalEnabled(config)) {
        res.status(503).json({
          error: 'paypal_not_configured',
          messageFa: 'پرداخت PayPal هنوز فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const resolution = await resolvePaymentTarget(parsed);
      if (!resolution.ok) {
        res.status(resolution.status).json({ error: resolution.error, messageFa: resolution.messageFa });
        return;
      }
      const { pkg, appSlug, submissionId, memoSubject, displayName } = resolution.resolved;
      if (pkg.eurAmount <= 0) {
        res.status(400).json({ error: 'paypal_not_available', messageFa: 'این پکیج قیمت یورویی ندارد.' });
        return;
      }

      const memo = makePaymentMemo(memoSubject, pkg.id, 'paypal');
      let payment = await createPaymentOrSlotFull(req, res, {
        appSlug,
        submissionId,
        packageId: pkg.id,
        method: 'paypal',
        amount: pkg.eurAmount,
        currency: 'EUR',
        memo,
        demo: false,
      });
      if (!payment) return;

      try {
        const returnBase = submissionId !== null ? '/submit' : '/promote';
        const order = await paypal.createOrder({
          amountCents: pkg.eurAmount,
          customId: memo,
          description: `MiniBazaar ${pkg.id} for ${displayName}`,
          returnUrl: `${config.siteUrl}${returnBase}?paypal=return`,
          cancelUrl: `${config.siteUrl}${returnBase}?paypal=cancel`,
        });
        payment = await store.updatePayment(payment.id, { providerRef: order.id }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          payment,
          orderId: order.id,
          approveUrl: order.approveUrl,
          messageFa: 'سفارش PayPal ساخته شد. پرداخت را در پنجره PayPal کامل کنید.',
        });
      } catch (error) {
        payment = await store.updatePayment(payment.id, { status: 'failed' }) ?? payment;
        console.error('[minibazaar] PayPal order creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'paypal_checkout_failed',
          payment,
          messageFa: 'ساخت سفارش PayPal انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // Captures an approved PayPal order and fulfills it. Idempotent:
  // an already-paid payment returns ok without re-fulfilling, so the
  // webhook and the browser return can race safely.
  app.post(
    '/api/payments/paypal/capture',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      if (!isPayPalEnabled(config)) {
        res.status(503).json({
          error: 'paypal_not_configured',
          messageFa: 'پرداخت PayPal هنوز فعال نشده است.',
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const orderId = cleanText(body.orderId, 128);
      const paymentIdRaw = Number(body.paymentId);
      const paymentId = Number.isInteger(paymentIdRaw) && paymentIdRaw > 0 ? paymentIdRaw : null;
      if (!orderId) {
        res.status(400).json({ error: 'invalid_order', messageFa: 'شناسه سفارش PayPal معتبر نیست.' });
        return;
      }

      let found: Awaited<ReturnType<typeof findPayPalPayment>>;
      try {
        found = await findPayPalPayment(orderId, paymentId);
      } catch (error) {
        console.error('[minibazaar] PayPal order lookup failed:', error instanceof Error ? error.message : error);
        res.status(502).json({ error: 'paypal_capture_failed', messageFa: 'بررسی سفارش PayPal در حال حاضر ممکن نیست. لطفاً کمی بعد دوباره تلاش کنید.' });
        return;
      }
      if (!found) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      const { payment } = found;
      let details = found.details;

      if (payment.status === 'failed' && payment.paidAt) {
        // Refunded/reversed: final. A failed-but-never-paid row may
        // still reconcile below if PayPal already captured it, but
        // we never capture a fresh charge for a failed payment.
        res.status(409).json({ error: 'payment_failed', messageFa: 'این پرداخت ناموفق ثبت شده و قابل تکمیل نیست.' });
        return;
      }

      try {
        if (!paypalOrderBelongsToPayment(payment, orderId, details)) {
          details = await paypal.getOrder(orderId);
          if (!paypalOrderBelongsToPayment(payment, orderId, details)) {
            res.status(400).json({ error: 'paypal_verification_failed', messageFa: 'این سفارش PayPal با پرداخت شما مطابقت ندارد.' });
            return;
          }
        }

        if (payment.status === 'paid') {
          res.json({
            ok: true,
            alreadyPaid: true,
            payment: publicPayment(payment),
            app: payment.appSlug ? await store.getApp(payment.appSlug) : null,
            submission: publicSubmission(
              payment.submissionId !== null ? await store.getSubmission(payment.submissionId) : null,
            ),
            ...(payment.packageId === 'audit'
              ? { order: await auditOrderViewForPayment(payment) }
              : {}),
            messageFa: 'این پرداخت قبلاً تأیید شده است.',
          });
          return;
        }

        if (!details || details.status !== 'COMPLETED') {
          if (payment.status === 'failed') {
            res.status(409).json({ error: 'payment_failed', messageFa: 'این پرداخت ناموفق ثبت شده و قابل تکمیل نیست.' });
            return;
          }
          try {
            details = await paypal.captureOrder(orderId);
          } catch (error) {
            // The webhook (or a double-click) may have captured first;
            // reconcile from the order instead of failing the buyer.
            if (error instanceof PayPalError && error.hasIssue('ORDER_ALREADY_CAPTURED')) {
              details = await paypal.getOrder(orderId);
            } else {
              throw error;
            }
          }
        }

        if (details.status !== 'COMPLETED') {
          res.status(422).json({
            error: 'paypal_capture_incomplete',
            messageFa: 'پرداخت PayPal هنوز کامل نشده است. اگر مبلغی کسر شده، چند دقیقه بعد وضعیت پرداخت را بررسی کنید.',
          });
          return;
        }
        const facts = completedCaptureOf(details);
        if (!facts) {
          res.status(422).json({
            error: 'paypal_capture_incomplete',
            messageFa: 'پرداخت PayPal هنوز کامل نشده است. اگر مبلغی کسر شده، چند دقیقه بعد وضعیت پرداخت را بررسی کنید.',
          });
          return;
        }

        const settled = await settlePayPalCapture(payment, facts);
        if (!settled.ok) {
          res.status(422).json({
            error: settled.error,
            messageFa:
              settled.error === 'paypal_amount_mismatch'
                ? 'مبلغ پرداخت PayPal با مبلغ سفارش مطابقت ندارد و پرداخت اعمال نشد.'
                : 'تأیید پرداخت PayPal انجام نشد و پرداخت اعمال نشد.',
          });
          return;
        }

        res.json({
          ok: true,
          payment: publicPayment(settled.confirmed.payment),
          app: settled.confirmed.app,
          submission: publicSubmission(settled.confirmed.submission),
          ...(payment.packageId === 'audit'
            ? { order: await auditOrderViewForPayment(settled.confirmed.payment) }
            : {}),
          messageFa:
            payment.packageId === 'audit'
              ? 'پرداخت PayPal تأیید شد؛ ممیزی شما در صف انجام قرار گرفت.'
              : payment.submissionId !== null
                ? 'پرداخت PayPal تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.'
                : 'پرداخت PayPal تأیید شد و اثر پکیج روی اپ اعمال شد.',
        });
      } catch (error) {
        console.error('[minibazaar] PayPal capture failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'paypal_capture_failed',
          messageFa: 'تکمیل پرداخت PayPal در حال حاضر ممکن نیست. اگر مبلغی کسر شده، چند دقیقه بعد وضعیت پرداخت را بررسی کنید.',
        });
      }
    }),
  );

  app.post(
    '/api/payments/stripe-subscription-checkout',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      if (!stripeEnabled(config)) {
        res.status(503).json({
          error: 'stripe_not_configured',
          messageFa: 'پرداخت با کارت هنوز فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      // Subscriptions are app promotions only: fast-track stays one-off.
      if (parsed.kind !== 'app' || !isSubscriptionPackage(parsed.packageId)) {
        res.status(400).json({
          error: 'subscription_not_available',
          messageFa: 'این پکیج اشتراک ماهانه ندارد.',
        });
        return;
      }
      const resolution = await resolvePaymentTarget(parsed);
      if (!resolution.ok) {
        res.status(resolution.status).json({ error: resolution.error, messageFa: resolution.messageFa });
        return;
      }
      const { pkg, appSlug, memoSubject, displayName } = resolution.resolved;
      if (!appSlug) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      if (await store.activeSubscriptionFor(appSlug, pkg.id)) {
        res.status(409).json({
          error: 'already_subscribed',
          messageFa: 'اشتراک ماهانه این پکیج برای این اپ فعال است.',
        });
        return;
      }

      const memo = makePaymentMemo(memoSubject, pkg.id, 'stripe');
      let payment = await createPaymentOrSlotFull(req, res, {
        appSlug,
        submissionId: null,
        packageId: pkg.id,
        method: 'stripe',
        billing: 'subscription',
        amount: pkg.monthlyEurAmount,
        currency: 'EUR',
        memo,
        demo: false,
      });
      if (!payment) return;

      try {
        const session = await createStripeSubscriptionCheckoutSession(config, {
          pkg,
          displayName,
          memo,
          paymentId: payment.id,
          appSlug,
          submissionId: null,
        });
        if (!session.url) throw new Error('Stripe Checkout session has no URL');
        payment = await store.updatePayment(payment.id, { providerRef: session.id }) ?? payment;
        setPortalProofCookie(req, res, appSlug, pkg.id, memo);
        res.status(201).json({
          ok: true,
          demo: false,
          payment,
          checkoutUrl: session.url,
          messageFa: 'صفحه پرداخت اشتراک ماهانه ساخته شد. پس از پرداخت، اشتراک فعال و هر ماه به‌صورت خودکار تمدید می‌شود.',
        });
      } catch (error) {
        payment = await store.updatePayment(payment.id, { status: 'failed' }) ?? payment;
        console.error('[minibazaar] Stripe subscription checkout creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stripe_checkout_failed',
          payment,
          messageFa: 'ساخت صفحه پرداخت اشتراک انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  app.get(
    '/api/payments/subscriptions',
    asyncHandler(async (req, res) => {
      const appSlug = cleanText(typeof req.query.appSlug === 'string' ? req.query.appSlug : '', 160);
      if (!appSlug || !await store.getApp(appSlug)) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'اپ پیدا نشد.' });
        return;
      }
      res.json({ ok: true, subscriptions: await store.subscriptionStatusesForApp(appSlug) });
    }),
  );

  app.post(
    '/api/payments/stripe-portal',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      // Portal proof may ride the HttpOnly cookie (ambient), so the
      // custom CSRF header is mandatory here.
      if (!csrfOk(req)) {
        res.status(403).json({ error: 'csrf', messageFa: 'درخواست معتبر نیست.' });
        return;
      }
      if (!stripeEnabled(config)) {
        res.status(503).json({
          error: 'stripe_not_configured',
          messageFa: 'پرداخت با کارت هنوز فعال نشده است.',
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const appSlug = cleanText(body.appSlug, 160);
      const memo =
        cleanText(body.memo, 160) ||
        (isPackageId(body.packageId)
          ? (portalProofFromRequest(req)[`${appSlug}|${body.packageId}`] ?? '')
          : '');
      if (!appSlug || !isPackageId(body.packageId) || !memo) {
        res.status(400).json({ error: 'invalid_request', messageFa: 'درخواست معتبر نیست.' });
        return;
      }
      const subscription = await store.activeSubscriptionFor(appSlug, body.packageId);
      if (!subscription) {
        res.status(404).json({ error: 'subscription_not_found', messageFa: 'اشتراک فعالی برای این اپ پیدا نشد.' });
        return;
      }
      // The checkout memo is the subscriber's proof of purchase; it is
      // handed back only in the post-checkout redirect to their browser.
      const payment = await store.getPayment(subscription.paymentId);
      if (!payment || payment.memo !== memo) {
        res.status(403).json({ error: 'memo_mismatch', messageFa: 'این اشتراک با اطلاعات پرداخت شما مطابقت ندارد.' });
        return;
      }
      if (!subscription.stripeCustomerId) {
        res.status(409).json({ error: 'portal_unavailable', messageFa: 'مدیریت اشتراک در حال حاضر ممکن نیست.' });
        return;
      }
      // Migrate a legacy body memo into the HttpOnly cookie so the
      // client can purge it from localStorage for good.
      setPortalProofCookie(req, res, appSlug, body.packageId, memo);
      try {
        const session = await createStripePortalSession(config, subscription.stripeCustomerId);
        res.json({ ok: true, url: session.url });
      } catch (error) {
        console.error('[minibazaar] Stripe portal creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({ error: 'portal_failed', messageFa: 'ساخت صفحه مدیریت اشتراک انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.' });
      }
    }),
  );

  app.get(
    '/api/payments/:id',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      let payment = id ? await store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      // Passive TON settlement: a pending real TON payment is checked
      // on-chain whenever its status is read. Errors are ignored here;
      // the explicit verify endpoint reports them.
      try {
        payment = await verifyPendingTonPayment(payment);
      } catch {
        // Keep the stored payment state.
      }
      res.json({ payment: publicPayment(payment) });
    }),
  );

  app.post(
    '/api/payments/:id/claim',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? await store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (payment.method !== 'ton') {
        res.status(400).json({ error: 'claim_not_supported', messageFa: 'ثبت ادعای پرداخت فقط برای TON است.' });
        return;
      }
      const claimed = await store.claimPayment(payment.id) ?? payment;
      res.json({
        ok: true,
        payment: publicPayment(claimed),
        messageFa: 'پرداخت شما ثبت شد و در وضعیت «در انتظار بررسی» قرار گرفت.',
      });
    }),
  );

  app.post(
    '/api/payments/:id/demo-confirm',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? await store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (!payment.demo || !config.demoMode) {
        res.status(403).json({ error: 'demo_confirm_unavailable', messageFa: 'تأیید نمایشی فقط برای پرداخت‌های دمو فعال است.' });
        return;
      }
      const confirmed = await store.demoConfirmPayment(payment.id);
      if (!confirmed) {
        res.status(409).json({ error: 'payment_not_confirmable', messageFa: 'این پرداخت قابل تأیید نمایشی نیست.' });
        return;
      }
      if (confirmed.slotFull) {
        res.status(409).json({
          error: 'slot_full',
          payment: publicPayment(confirmed.payment),
          messageFa: 'ظرفیت این اسلات تکمیل است و پرداخت اعمال نشد.',
        });
        return;
      }
      res.json({
        ok: true,
        payment: publicPayment(confirmed.payment),
        app: confirmed.app,
        submission: publicSubmission(confirmed.submission),
        messageFa: confirmed.submission
          ? 'پرداخت بررسی سریع تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.'
          : 'پرداخت نمایشی تأیید شد و اثر پکیج روی اپ اعمال شد.',
      });
    }),
  );

  app.post(
    '/api/payments/:id/verify-ton',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? await store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (payment.method !== 'ton') {
        res.status(400).json({ error: 'verify_not_supported', messageFa: 'بررسی روی شبکه فقط برای پرداخت‌های TON است.' });
        return;
      }
      if (payment.demo) {
        res.status(403).json({ error: 'verify_unavailable_demo', messageFa: 'بررسی واقعی TON فقط برای پرداخت‌های غیردمو فعال است.' });
        return;
      }
      if (payment.status === 'paid') {
        res.json({
          ok: true,
          verified: true,
          payment: publicPayment(payment),
          app: payment.appSlug ? await store.getApp(payment.appSlug) : null,
          submission: publicSubmission(
            payment.submissionId !== null ? await store.getSubmission(payment.submissionId) : null,
          ),
          messageFa: 'این پرداخت قبلاً تأیید شده است.',
        });
        return;
      }
      if (payment.status === 'failed' && payment.paidAt) {
        res.status(409).json({ error: 'payment_failed', messageFa: 'این پرداخت ناموفق ثبت شده و قابل بررسی نیست.' });
        return;
      }

      try {
        const updated = await verifyPendingTonPayment(payment);
        if (updated.status === 'paid') {
          res.json({
            ok: true,
            verified: true,
            payment: publicPayment(updated),
            app: updated.appSlug ? await store.getApp(updated.appSlug) : null,
            submission: publicSubmission(
              updated.submissionId !== null
                ? await store.getSubmission(updated.submissionId)
                : null,
            ),
            messageFa:
              updated.submissionId !== null
                ? 'پرداخت TON تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.'
                : 'پرداخت TON روی شبکه تأیید شد و اثر پکیج روی اپ اعمال شد.',
          });
          return;
        }
        res.json({
          ok: true,
          verified: false,
          payment: publicPayment(updated),
          messageFa:
            'پرداخت TON هنوز روی شبکه پیدا نشد. اگر پرداخت را انجام داده‌اید، چند دقیقه صبر کنید و دوباره بررسی کنید؛ مبلغ و یادداشت پرداخت باید دقیقاً مطابق درخواست باشد.',
        });
      } catch (error) {
        console.error('[minibazaar] TON verification failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'ton_verify_failed',
          messageFa: 'بررسی پرداخت TON در حال حاضر ممکن نیست. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // -------------------------------------------------------------------
  // Security-audit orders (€49 audit on /audit). The order row carries
  // the audit target + buyer contact; the money side is a regular
  // payments row (package 'audit') settled by the same Stars webhook,
  // TON verification, and Stripe webhook as promotions. EUR via
  // Stripe Checkout needs STRIPE_SECRET_KEY; until then the client's
  // Stripe Payment Link remains the EUR path and this endpoint 503s.
  // -------------------------------------------------------------------

  function auditOrderView(
    order: NonNullable<Awaited<ReturnType<MiniBazaarStore['getAuditOrder']>>>,
    payment: PaymentRow,
    // The memo is the buyer's proof of purchase: handed back once
    // at creation, never echoed by status/verify/capture views.
    includeMemo = false,
  ) {
    return {
      id: order.id,
      tier: order.tier,
      scope:
        order.tier === 'advanced' ? [...AUDIT_ADVANCED_SCOPE] : [...AUDIT_STANDARD_SCOPE],
      currency: order.currency,
      amount: order.amount,
      target: order.target,
      status: order.status,
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      paymentId: payment.id,
      paymentStatus: payment.status,
      method: payment.method,
      ...(includeMemo ? { memo: payment.memo } : {}),
      demo: payment.demo,
    };
  }

  /** Audit-order view for a payment row, or null when it has no order. */
  async function auditOrderViewForPayment(payment: PaymentRow) {
    const order = await store.getAuditOrderByPaymentId(payment.id);
    return order ? auditOrderView(order, payment) : null;
  }

  app.get('/api/audit/pricing', (_req, res) => {
    const advanced = auditPackageForTier('advanced');
    res.json({
      ok: true,
      // Legacy top-level fields = the standard tier (older clients).
      eurAmount: AUDIT_PACKAGE.eurAmount,
      starsAmount: AUDIT_PACKAGE.starsAmount,
      tonAmount: AUDIT_PACKAGE.tonAmount,
      basis: AUDIT_PRICE_BASIS,
      tiers: {
        standard: {
          id: AUDIT_PACKAGE.id,
          eurAmount: AUDIT_PACKAGE.eurAmount,
          starsAmount: AUDIT_PACKAGE.starsAmount,
          tonAmount: AUDIT_PACKAGE.tonAmount,
          basis: AUDIT_PRICE_BASIS,
          scope: [...AUDIT_STANDARD_SCOPE],
        },
        advanced: {
          id: advanced.id,
          eurAmount: advanced.eurAmount,
          starsAmount: advanced.starsAmount,
          tonAmount: advanced.tonAmount,
          basis: AUDIT_ADVANCED_PRICE_BASIS,
          scope: [...AUDIT_ADVANCED_SCOPE],
        },
      },
      paymentModes: {
        starsDemo: !config.botToken,
        tonDemo: !config.tonWalletAddress,
        stripeEnabled: stripeEnabled(config),
        // Card checkout for the advanced tier needs its Stripe
        // Price ID (STRIPE_PRICE_AUDIT_ADVANCED); until then the
        // client disables EUR for that tier (Stars/TON still work).
        stripeAdvancedEnabled: stripeEnabled(config) && Boolean(config.stripePriceAuditAdvanced),
        paypalEnabled: isPayPalEnabled(config),
      },
    });
  });

  app.post(
    '/api/audit/orders',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const currency = cleanText(body.currency, 20).toLowerCase();
      if (currency !== 'stars' && currency !== 'ton' && currency !== 'eur' && currency !== 'paypal') {
        res.status(400).json({
          error: 'invalid_currency',
          messageFa: 'واحد پرداخت را انتخاب کنید: استارز، TON، یورو یا PayPal.',
        });
        return;
      }
      const targetRaw = cleanText(body.target, 300);
      const parsedTarget = parseCheckInput(targetRaw);
      if (parsedTarget.inputType !== 'telegram' && parsedTarget.inputType !== 'url') {
        res.status(400).json({
          error: 'invalid_target',
          messageFa: 'نام کاربری یا لینک ربات/اپی را که باید ممیزی شود وارد کنید.',
        });
        return;
      }
      const target =
        parsedTarget.inputType === 'telegram'
          ? `@${parsedTarget.normalized}`
          : parsedTarget.normalized;
      const contact = cleanText(body.contact, 200);
      const note = cleanText(body.note, 1000);

      const tierRaw = cleanText(body.tier, 20).toLowerCase();
      if (tierRaw !== '' && tierRaw !== 'standard' && tierRaw !== 'advanced') {
        res.status(400).json({
          error: 'invalid_tier',
          messageFa: 'سطح ممیزی را انتخاب کنید: استاندارد یا پیشرفته.',
        });
        return;
      }
      const tier: AuditTier = tierRaw === 'advanced' ? 'advanced' : 'standard';
      const auditPkg = auditPackageForTier(tier);

      if (currency === 'eur' && !stripeEnabled(config)) {
        res.status(503).json({
          error: 'stripe_not_configured',
          messageFa: 'پرداخت یورویی با کارت هنوز روی سرور فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }

      // The advanced tier's card price lives in Stripe as a Price
      // object (STRIPE_PRICE_AUDIT_ADVANCED). Until that ID is
      // configured, card checkout for advanced is unavailable —
      // Stars and TON rails work immediately.
      if (currency === 'eur' && tier === 'advanced' && !config.stripePriceAuditAdvanced) {
        res.status(503).json({
          error: 'checkout_unavailable',
          messageFa: 'پرداخت کارتی ممیزی پیشرفته هنوز فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }

      if (currency === 'paypal' && !isPayPalEnabled(config)) {
        res.status(503).json({
          error: 'paypal_not_configured',
          messageFa: 'پرداخت PayPal هنوز روی سرور فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }

      const method = currency === 'eur' ? 'stripe' : currency;
      const amount =
        currency === 'stars'
          ? auditPkg.starsAmount
          : currency === 'ton'
            ? auditPkg.tonAmount
            : auditPkg.eurAmount;
      const wallet = tonWalletForConfig(config);
      const demo = currency === 'stars' ? !config.botToken : currency === 'ton' ? wallet.demo : false;
      const memo = makePaymentMemo('audit', auditPkg.id, method);
      let payment = await store.createPayment({
        appSlug: null,
        submissionId: null,
        packageId: auditPkg.id,
        method,
        amount,
        currency: currency === 'stars' ? 'XTR' : currency === 'ton' ? 'TON' : 'EUR',
        memo,
        demo,
        ...(currency === 'ton' ? { providerRef: wallet.address } : {}),
      });
      let order = await store.createAuditOrder({
        paymentId: payment.id,
        tier,
        currency,
        amount,
        target,
        contact,
        note,
      });

      const failOrder = async () => {
        payment = (await store.updatePayment(payment.id, { status: 'failed' })) ?? payment;
        order = (await store.markAuditOrderFailed(payment.id)) ?? order;
      };

      if (currency === 'stars') {
        const invoicePayload = buildStarsInvoicePayloadFor(target, auditPkg, memo);
        if (demo) {
          payment =
            (await store.updatePayment(payment.id, { providerRef: `DEMO-STARS-${payment.id}` })) ??
            payment;
          res.status(201).json({
            ok: true,
            demo: true,
            order: auditOrderView(order, payment, true),
            invoiceRef: payment.providerRef,
            invoicePayload,
            messageFa: 'سفارش ممیزی با فاکتور نمایشی استارز ساخته شد. در حالت دمو مبلغ واقعی پرداخت نمی‌شود.',
          });
          return;
        }
        try {
          const invoiceLink = await createRealStarsInvoiceLink(config, invoicePayload);
          payment = (await store.updatePayment(payment.id, { providerRef: invoiceLink })) ?? payment;
          res.status(201).json({
            ok: true,
            demo: false,
            order: auditOrderView(order, payment, true),
            invoiceLink,
            invoicePayload,
            messageFa: 'سفارش ممیزی ساخته شد. پس از پرداخت استارز، ممیزی در صف انجام قرار می‌گیرد.',
          });
        } catch (error) {
          await failOrder();
          console.error('[minibazaar] Audit Stars invoice creation failed:', error instanceof Error ? error.message : error);
          res.status(502).json({
            error: 'stars_invoice_failed',
            order: auditOrderView(order, payment, true),
            messageFa: 'ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
          });
        }
        return;
      }

      if (currency === 'ton') {
        res.status(201).json({
          ok: true,
          demo: wallet.demo,
          order: auditOrderView(order, payment, true),
          walletAddress: wallet.address,
          amountTon: auditPkg.tonAmount,
          amountNano: tonAmountNano(auditPkg.tonAmount),
          memo,
          messageFa: wallet.demo
            ? 'سفارش ممیزی با درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.'
            : 'سفارش ممیزی ساخته شد. مبلغ دقیق TON را با همین یادداشت پرداخت کنید؛ پس از تأیید روی شبکه، ممیزی در صف انجام قرار می‌گیرد.',
        });
        return;
      }

      // EUR via PayPal: create the order now; the client approves it
      // with the PayPal JS SDK and settles through
      // POST /api/payments/paypal/capture (the webhook is the backstop).
      if (currency === 'paypal') {
        try {
          const paypalOrder = await paypal.createOrder({
            amountCents: auditPkg.eurAmount,
            customId: memo,
            description: `MiniBazaar ${tier} security audit for ${target}`,
            returnUrl: `${config.siteUrl}/audit/thanks?paypal=return`,
            cancelUrl: `${config.siteUrl}/audit?paypal=cancel`,
          });
          payment = (await store.updatePayment(payment.id, { providerRef: paypalOrder.id })) ?? payment;
          res.status(201).json({
            ok: true,
            demo: false,
            order: auditOrderView(order, payment, true),
            paypal: { orderId: paypalOrder.id, approveUrl: paypalOrder.approveUrl },
            messageFa: 'سفارش ممیزی ساخته شد. پرداخت را با PayPal کامل کنید تا ممیزی در صف انجام قرار بگیرد.',
          });
        } catch (error) {
          await failOrder();
          console.error('[minibazaar] Audit PayPal order creation failed:', error instanceof Error ? error.message : error);
          res.status(502).json({
            error: 'paypal_checkout_failed',
            order: auditOrderView(order, payment, true),
            messageFa: 'ساخت سفارش PayPal انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
          });
        }
        return;
      }

      // EUR via Stripe Checkout.
      try {
        const session = await createStripeCheckoutSession(config, {
          pkg: auditPkg,
          displayName: target,
          memo,
          paymentId: payment.id,
          appSlug: null,
          submissionId: null,
          successPath: '/audit/thanks?stripe=success',
          cancelPath: '/audit?stripe=cancel',
          priceId:
            tier === 'advanced' ? config.stripePriceAuditAdvanced : config.stripePriceAuditStandard,
          extraMetadata: { auditTier: tier },
        });
        if (!session.url) throw new Error('Stripe Checkout session has no URL');
        payment = (await store.updatePayment(payment.id, { providerRef: session.id })) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          order: auditOrderView(order, payment, true),
          checkoutUrl: session.url,
          messageFa: 'سفارش ممیزی ساخته شد. پرداخت را در صفحه امن Stripe کامل کنید.',
        });
      } catch (error) {
        await failOrder();
        console.error('[minibazaar] Audit Stripe checkout creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stripe_checkout_failed',
          order: auditOrderView(order, payment, true),
          messageFa: 'ساخت صفحه پرداخت کارت انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  async function loadAuditOrderForBuyer(
    req: Request,
    res: Response,
    memo: string,
  ): Promise<{ order: NonNullable<Awaited<ReturnType<MiniBazaarStore['getAuditOrder']>>>; payment: PaymentRow } | null> {
    const id = parsePaymentId(req.params.id);
    const order = id ? await store.getAuditOrder(id) : null;
    if (!order) {
      res.status(404).json({ error: 'audit_order_not_found', messageFa: 'این سفارش ممیزی پیدا نشد.' });
      return null;
    }
    const payment = await store.getPayment(order.paymentId);
    if (!payment) {
      res.status(404).json({ error: 'audit_order_not_found', messageFa: 'این سفارش ممیزی پیدا نشد.' });
      return null;
    }
    // The memo is the buyer's proof of purchase (handed back at order
    // creation); order status is never exposed without it.
    if (!memo || payment.memo !== memo) {
      res.status(403).json({ error: 'memo_mismatch', messageFa: 'اطلاعات پرداخت این سفارش مطابقت ندارد.' });
      return null;
    }
    return { order, payment };
  }

  app.get(
    '/api/audit/orders/:id',
    asyncHandler(async (req, res) => {
      const memo = typeof req.query.memo === 'string' ? req.query.memo.slice(0, 200) : '';
      const loaded = await loadAuditOrderForBuyer(req, res, memo);
      if (!loaded) return;
      let { order, payment } = loaded;
      // Passive TON settlement, mirroring GET /api/payments/:id.
      try {
        payment = await verifyPendingTonPayment(payment);
        if (payment.status === 'paid') {
          order = (await store.getAuditOrder(order.id)) ?? order;
        }
      } catch {
        // Keep the stored state; the explicit verify endpoint reports errors.
      }
      res.json({ ok: true, order: auditOrderView(order, payment) });
    }),
  );

  app.post(
    '/api/audit/orders/:id/verify-ton',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const loaded = await loadAuditOrderForBuyer(req, res, cleanText(body.memo, 200));
      if (!loaded) return;
      const { order, payment } = loaded;
      if (payment.method !== 'ton') {
        res.status(400).json({ error: 'verify_not_supported', messageFa: 'بررسی روی شبکه فقط برای سفارش‌های TON است.' });
        return;
      }
      if (payment.demo) {
        res.status(403).json({ error: 'verify_unavailable_demo', messageFa: 'بررسی واقعی TON فقط برای پرداخت‌های غیردمو فعال است.' });
        return;
      }
      if (payment.status === 'paid') {
        res.json({
          ok: true,
          verified: true,
          order: auditOrderView(order, payment),
          messageFa: 'پرداخت این سفارش قبلاً تأیید شده و ممیزی در صف انجام است.',
        });
        return;
      }
      if (payment.status === 'failed' && payment.paidAt) {
        res.status(409).json({ error: 'payment_failed', messageFa: 'این پرداخت ناموفق ثبت شده و قابل بررسی نیست.' });
        return;
      }
      try {
        const updated = await verifyPendingTonPayment(payment);
        const freshOrder = (await store.getAuditOrder(order.id)) ?? order;
        if (updated.status === 'paid') {
          res.json({
            ok: true,
            verified: true,
            order: auditOrderView(freshOrder, updated),
            messageFa: 'پرداخت TON تأیید شد؛ ممیزی شما در صف انجام قرار گرفت.',
          });
          return;
        }
        res.json({
          ok: true,
          verified: false,
          order: auditOrderView(freshOrder, updated),
          messageFa:
            'پرداخت TON هنوز روی شبکه پیدا نشد. اگر پرداخت را انجام داده‌اید، چند دقیقه صبر کنید و دوباره بررسی کنید؛ مبلغ و یادداشت پرداخت باید دقیقاً مطابق سفارش باشد.',
        });
      } catch (error) {
        console.error('[minibazaar] Audit TON verification failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'ton_verify_failed',
          messageFa: 'بررسی پرداخت TON در حال حاضر ممکن نیست. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // Per-user limiter for bot forward-check replies (see bot-check.ts).
  const botRateLimiter = new BotRateLimiter();

  app.post(
    '/api/telegram/webhook',
    asyncHandler(async (req, res) => {
      if (config.webhookSecret) {
        const provided = req.header('x-telegram-bot-api-secret-token') ?? '';
        if (!secretMatches(provided, config.webhookSecret)) {
          res.status(403).json({ ok: false });
          return;
        }
      } else if (!config.demoMode && !deps.telegramSendMessage) {
        // Fail closed: without BOT_TOKEN (or an explicit
        // WEBHOOK_SECRET) no secret can be derived, so a forged
        // successful_payment update must never settle a payment.
        // Exemptions are non-production only: explicit DEMO_MODE, or
        // an injected test sender (never wired in index.ts).
        res.status(503).json({ ok: false, error: 'webhook_not_configured' });
        return;
      }

      const update = (req.body ?? {}) as Record<string, unknown>;
      try {
        const preCheckout = update.pre_checkout_query as TelegramPreCheckoutQuery | undefined;
        if (preCheckout?.id) {
          const payment = preCheckout.invoice_payload
            ? await store.getPaymentByMemo(preCheckout.invoice_payload)
            : null;
          const ok =
            payment !== null &&
            payment.method === 'stars' &&
            payment.status === 'pending' &&
            preCheckout.currency === 'XTR' &&
            Number(preCheckout.total_amount) === payment.amount;
          await answerPreCheckoutQuery(
            config,
            preCheckout.id,
            ok,
            ok ? undefined : 'این پرداخت در مینی‌بازار پیدا نشد یا مبلغ آن معتبر نیست.',
          );
        }

        const message = update.message as
          | {
              successful_payment?: TelegramSuccessfulPayment;
              refunded_payment?: { invoice_payload?: string };
            }
          | undefined;
        // Stars refund: revoke the grant the payment bought.
        if (message?.refunded_payment?.invoice_payload) {
          const refunded = await store.getPaymentByMemo(message.refunded_payment.invoice_payload);
          if (refunded && refunded.method === 'stars') {
            await store.refundPayment(refunded.id);
          }
        }
        const successfulPayment = message?.successful_payment;
        if (successfulPayment?.invoice_payload) {
          const payment = await store.getPaymentByMemo(successfulPayment.invoice_payload);
          if (
            payment &&
            payment.method === 'stars' &&
            (payment.status === 'pending' ||
              (payment.status === 'failed' && !payment.paidAt)) &&
            successfulPayment.currency === 'XTR' &&
            Number(successfulPayment.total_amount) === payment.amount
          ) {
            await store.confirmPaidPayment(
              payment.id,
              successfulPayment.telegram_payment_charge_id,
              { allowFailedSettlement: true },
            );
          }
        } else if (message) {
          // Forward-check bot: forwards and username/link messages get
          // a scam-check verdict reply (see bot-check.ts). Runs only
          // when a real sender exists (bot token or injected test
          // sender) so demo servers never burn scam-check work.
          if (config.botToken || deps.telegramSendMessage) {
            await handleBotMessage(
              update as TelegramBotUpdate,
              {
                runScamCheck: (input) =>
                  store.runScamCheck(input, { providers: scamCheckProviders }),
                sendMessage:
                  deps.telegramSendMessage ??
                  ((chatId, text, replyToMessageId) =>
                    sendTelegramMessage(config, chatId, text, replyToMessageId)),
                siteUrl: config.siteUrl,
                botUsername: config.telegramBotUsername,
              },
              botRateLimiter,
            );
          }
        }
      } catch (error) {
        console.error(
          '[minibazaar] telegram webhook handling failed:',
          error instanceof Error ? error.message : error,
        );
        // Settlement updates must be retried by Telegram (5xx), never
        // acked-and-lost; bot-message failures stay acked to avoid
        // reply loops.
        const isSettlement =
          Boolean((update as { pre_checkout_query?: unknown }).pre_checkout_query) ||
          Boolean(
            (update.message as { successful_payment?: unknown; refunded_payment?: unknown } | undefined)
              ?.successful_payment,
          ) ||
          Boolean(
            (update.message as { refunded_payment?: unknown } | undefined)?.refunded_payment,
          );
        if (isSettlement) {
          res.status(500).json({ ok: false });
          return;
        }
      }

      res.json({ ok: true });
    }),
  );

  /**
   * Applies one verified Stripe event. One-off checkouts settle via
   * confirmPaidPayment; subscriptions additionally record the Stripe
   * subscription/customer and then live off invoice events:
   * invoice.paid extends the promotion, invoice.payment_failed only
   * flags past_due (Stripe retries; the promotion lapses at period
   * end on its own), customer.subscription.deleted clamps the
   * promotion to the paid period end. Every branch is idempotent
   * (payment status, last-invoice guard, processed-event table).
   */
  async function handleStripeEvent(event: { type: string; data: { object: unknown } }): Promise<void> {
    if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
      const charge = event.data.object as { payment_intent?: unknown };
      const paymentIntent = stripeIdOf(charge.payment_intent);
      const payment = paymentIntent ? await store.getPaymentByProviderRef(paymentIntent) : null;
      if (payment && payment.method === 'stripe') {
        await store.refundPayment(payment.id);
      }
      return;
    }

    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const session = event.data.object as {
        id: string;
        mode?: string;
        payment_status?: string;
        client_reference_id?: string | null;
        currency?: string;
        amount_total?: number;
        payment_intent?: unknown;
        subscription?: unknown;
        customer?: unknown;
      };
      // Delayed payment methods complete checkout before money moves:
      // settle only when Stripe says the session is actually paid.
      if (session.payment_status && session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') {
        return;
      }
      const memo = session.client_reference_id ?? '';
      const payment = memo ? await store.getPaymentByMemo(memo) : null;
      if (
        !payment ||
        payment.method !== 'stripe' ||
        (payment.status !== 'pending' &&
          !(payment.status === 'failed' && !payment.paidAt)) ||
        session.currency !== 'eur' ||
        Number(session.amount_total) !== payment.amount
      ) {
        return;
      }
      if (session.mode === 'subscription' && payment.billing === 'subscription' && payment.packageId === 'dev-pro') {
        // Developer Pro subscription: confirmPaidPayment grants the
        // first 30-day period; record the Stripe linkage for
        // renewals. The period end comes from the grant itself.
        const stripeSubscriptionId = stripeIdOf(session.subscription);
        const confirmed = await store.confirmPaidPayment(
          payment.id,
          stripeSubscriptionId || session.id,
          { allowFailedSettlement: true },
        );
        if (confirmed && confirmed.payment.status === 'paid' && stripeSubscriptionId) {
          let devSub = await store.getDevSubscriptionByPaymentId(payment.id);
          if (!devSub) {
            devSub = await store.createDevSubscription({
              userId: null,
              tgUserId: null,
              method: 'stripe',
              paymentId: payment.id,
            });
            await store.grantDevProFromPayment(payment);
          }
          const granted = await store.getDevSubscription(devSub.id);
          await store.updateDevSubscription(devSub.id, {
            status: 'active',
            stripeSubscriptionId,
            stripeCustomerId: stripeIdOf(session.customer),
            currentPeriodEnd: granted?.currentPeriodEnd ?? null,
          });
        }
        return;
      }
      if (session.mode === 'subscription' && payment.billing === 'subscription') {
        const stripeSubscriptionId = stripeIdOf(session.subscription);
        const confirmed = await store.confirmPaidPayment(
          payment.id,
          stripeSubscriptionId || session.id,
          { durationDays: SUBSCRIPTION_PERIOD_DAYS, allowFailedSettlement: true },
        );
        if (
          confirmed &&
          confirmed.payment.status === 'paid' &&
          stripeSubscriptionId &&
          payment.appSlug
        ) {
          const app = confirmed.app;
          const periodEnd =
            payment.packageId === 'featured'
              ? app?.featuredUntil
              : payment.packageId === 'hero'
                ? app?.heroUntil
                : payment.packageId === 'category-top'
                  ? app?.categoryTopUntil
                  : null;
          await store.createSubscriptionRecord({
            paymentId: payment.id,
            appSlug: payment.appSlug,
            packageId: payment.packageId,
            stripeSubscriptionId,
            stripeCustomerId: stripeIdOf(session.customer),
            status: 'active',
            currentPeriodEnd: periodEnd ?? null,
          });
        }
        return;
      }
      const paymentIntent = stripeIdOf(session.payment_intent) || session.id;
      await store.confirmPaidPayment(payment.id, paymentIntent, {
        allowFailedSettlement: true,
      });
      return;
    }

    if (event.type === 'invoice.paid') {
      const invoice = event.data.object as StripeInvoiceLike;
      const stripeSubscriptionId = invoiceSubscriptionId(invoice);
      if (!stripeSubscriptionId || invoice.currency !== 'eur' || !(Number(invoice.amount_paid) > 0)) {
        return;
      }
      // Developer Pro renewals first (its subscriptions live in
      // dev_subscriptions, not the promotion subscriptions table).
      const devSub = await store.getDevSubscriptionByStripeId(stripeSubscriptionId);
      if (devSub) {
        if (invoice.billing_reason === 'subscription_create') {
          await store.updateDevSubscription(devSub.id, {
            status: 'active',
            lastInvoiceId: invoice.id ?? devSub.lastInvoiceId,
            currentPeriodEnd: invoicePeriodEndIso(invoice) ?? devSub.currentPeriodEnd,
          });
          return;
        }
        await store.applyDevProRenewal(devSub, invoice.id ?? '', invoicePeriodEndIso(invoice));
        return;
      }
      let subscription = await store.getSubscriptionByStripeId(stripeSubscriptionId);
      if (!subscription) {
        // Checkout event was missed: rebuild from subscription metadata.
        const memo = invoiceMetadata(invoice).memo ?? '';
        const payment = memo ? await store.getPaymentByMemo(memo) : null;
        if (payment && payment.packageId === 'dev-pro' && payment.billing === 'subscription') {
          if (
            payment.status === 'pending' ||
            (payment.status === 'failed' && !payment.paidAt)
          ) {
            await store.confirmPaidPayment(payment.id, stripeSubscriptionId, {
              allowFailedSettlement: true,
            });
          }
          let rebuilt = await store.getDevSubscriptionByPaymentId(payment.id);
          if (!rebuilt) {
            rebuilt = await store.createDevSubscription({
              userId: null,
              tgUserId: null,
              method: 'stripe',
              paymentId: payment.id,
            });
            await store.grantDevProFromPayment(payment);
          }
          await store.updateDevSubscription(rebuilt.id, {
            status: 'active',
            stripeSubscriptionId,
            lastInvoiceId: invoice.id ?? '',
            currentPeriodEnd: invoicePeriodEndIso(invoice) ?? rebuilt.currentPeriodEnd,
          });
          return;
        }
        if (!payment || payment.method !== 'stripe' || payment.billing !== 'subscription' || !payment.appSlug) {
          return;
        }
        if (
          payment.status === 'pending' ||
          (payment.status === 'failed' && !payment.paidAt)
        ) {
          await store.confirmPaidPayment(payment.id, stripeSubscriptionId, {
            durationDays: SUBSCRIPTION_PERIOD_DAYS,
            allowFailedSettlement: true,
          });
        }
        subscription = await store.createSubscriptionRecord({
          paymentId: payment.id,
          appSlug: payment.appSlug,
          packageId: payment.packageId,
          stripeSubscriptionId,
          stripeCustomerId: '',
          status: 'active',
          currentPeriodEnd: null,
        });
        // The creating invoice is already covered by the confirmation
        // above; record it so it is never applied twice.
        await store.updateSubscription(subscription.id, {
          lastInvoiceId: invoice.id ?? '',
          currentPeriodEnd: invoicePeriodEndIso(invoice),
        });
        return;
      }
      if (invoice.billing_reason === 'subscription_create') {
        // First period was granted by checkout confirmation.
        await store.updateSubscription(subscription.id, {
          status: 'active',
          lastInvoiceId: invoice.id ?? subscription.lastInvoiceId,
          currentPeriodEnd: invoicePeriodEndIso(invoice) ?? subscription.currentPeriodEnd,
        });
        return;
      }
      await store.applySubscriptionRenewal(subscription, invoice.id ?? '', invoicePeriodEndIso(invoice));
      return;
    }

    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as StripeInvoiceLike;
      const devSub = await store.getDevSubscriptionByStripeId(invoiceSubscriptionId(invoice));
      if (devSub && devSub.status === 'active') {
        await store.updateDevSubscription(devSub.id, { status: 'past_due' });
        return;
      }
      const subscription = await store.getSubscriptionByStripeId(invoiceSubscriptionId(invoice));
      if (subscription && subscription.status === 'active') {
        // Do not cut the promotion: Stripe retries the charge and the
        // promotion lapses at current_period_end if retries fail.
        await store.updateSubscription(subscription.id, { status: 'past_due' });
      }
      return;
    }

    if (event.type === 'customer.subscription.updated') {
      const stripeSub = event.data.object as {
        id: string;
        status?: string;
        current_period_end?: number;
        cancel_at_period_end?: boolean;
        customer?: unknown;
      };
      const devSub = await store.getDevSubscriptionByStripeId(stripeSub.id);
      if (devSub) {
        const devStatus =
          stripeSub.status === 'active' || stripeSub.status === 'trialing'
            ? 'active'
            : stripeSub.status === 'past_due'
              ? 'past_due'
              : stripeSub.status === 'canceled' || stripeSub.status === 'unpaid' || stripeSub.status === 'incomplete_expired'
                ? 'canceled'
                : devSub.status;
        await store.updateDevSubscription(devSub.id, {
          status: devStatus,
          currentPeriodEnd: unixToIso(stripeSub.current_period_end) ?? devSub.currentPeriodEnd,
          cancelAtPeriodEnd: stripeSub.cancel_at_period_end === true,
          ...(stripeIdOf(stripeSub.customer)
            ? { stripeCustomerId: stripeIdOf(stripeSub.customer) }
            : {}),
        });
        return;
      }
      const subscription = await store.getSubscriptionByStripeId(stripeSub.id);
      if (!subscription) return;
      const status =
        stripeSub.status === 'active' || stripeSub.status === 'trialing'
          ? 'active'
          : stripeSub.status === 'past_due'
            ? 'past_due'
            : stripeSub.status === 'canceled' || stripeSub.status === 'unpaid' || stripeSub.status === 'incomplete_expired'
              ? 'canceled'
              : subscription.status;
      await store.updateSubscription(subscription.id, {
        status,
        currentPeriodEnd: unixToIso(stripeSub.current_period_end) ?? subscription.currentPeriodEnd,
        cancelAtPeriodEnd: stripeSub.cancel_at_period_end === true,
        ...(stripeIdOf(stripeSub.customer)
          ? { stripeCustomerId: stripeIdOf(stripeSub.customer) }
          : {}),
      });
      return;
    }

    if (event.type === 'customer.subscription.deleted') {
      const stripeSub = event.data.object as { id: string; current_period_end?: number };
      const devSub = await store.getDevSubscriptionByStripeId(stripeSub.id);
      if (devSub) {
        await store.updateDevSubscription(devSub.id, {
          status: 'canceled',
          cancelAtPeriodEnd: false,
          currentPeriodEnd: unixToIso(stripeSub.current_period_end) ?? devSub.currentPeriodEnd,
        });
        return;
      }
      const subscription = await store.getSubscriptionByStripeId(stripeSub.id);
      if (subscription) {
        await store.endSubscription(subscription, unixToIso(stripeSub.current_period_end));
      }
    }
  }

  // Stripe settlement webhook. The raw body was preserved by the
  // express.raw parser registered for this path; signature verification
  // happens before any state change. Settlement reuses
  // confirmPaidPayment, which is idempotent, so Stripe retries and
  // duplicate deliveries are safe.
  const stripeEventsInFlight = new Set<string>();
  app.post('/api/payments/stripe-webhook', async (req, res) => {
    if (!stripeEnabled(config) || !config.stripeWebhookSecret) {
      res.status(503).json({ error: 'stripe_not_configured' });
      return;
    }
    const signature = req.header('stripe-signature') ?? '';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let event;
    try {
      event = constructStripeEvent(config, rawBody, signature);
    } catch (error) {
      console.error(
        '[minibazaar] stripe webhook signature verification failed:',
        error instanceof Error ? error.message : error,
      );
      res.status(400).json({ error: 'invalid_signature' });
      return;
    }

    if (stripeEventsInFlight.has(event.id)) { res.json({ received: true, duplicate: true }); return; }
    stripeEventsInFlight.add(event.id);
    try {
      if (!await store.isStripeEventProcessed(event.id)) {
        await handleStripeEvent(event);
        await store.markStripeEventProcessed(event.id, event.type);
      }
    } catch (error) {
      // Never ack a failed settlement: 5xx makes Stripe retry, and
      // the event is not marked processed, so the retry re-applies.
      console.error(
        '[minibazaar] stripe webhook handling failed:',
        error instanceof Error ? error.message : error,
      );
      stripeEventsInFlight.delete(event.id);
      res.status(500).json({ error: 'settlement_failed' });
      return;
    }
    stripeEventsInFlight.delete(event.id);
    res.json({ received: true });
  });

  // PayPal settlement webhook. The raw body was preserved by the
  // express.raw parser registered for this path; the delivery is
  // verified through PayPal's verify-webhook-signature API before any
  // state change. PAYMENT.CAPTURE.COMPLETED settles through
  // settlePayPalCapture (same fulfillment as capture-on-return);
  // every other event is acknowledged and ignored. Mismatched
  // captures are logged and acknowledged without fulfilling, matching
  // the Stripe webhook's behavior.
  app.post('/api/payments/paypal/webhook', async (req, res) => {
    if (!isPayPalEnabled(config) || !config.paypalWebhookId) {
      res.status(503).json({ error: 'paypal_not_configured' });
      return;
    }
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }

    const verified = await paypal.verifyWebhookSignature(
      {
        authAlgo: req.header('paypal-auth-algo') ?? '',
        certUrl: req.header('paypal-cert-url') ?? '',
        transmissionId: req.header('paypal-transmission-id') ?? '',
        transmissionSig: req.header('paypal-transmission-sig') ?? '',
        transmissionTime: req.header('paypal-transmission-time') ?? '',
      },
      event,
    );
    if (!verified) {
      console.error('[minibazaar] paypal webhook signature verification failed');
      res.status(400).json({ error: 'invalid_signature' });
      return;
    }

    try {
      if (
        event.event_type === 'PAYMENT.CAPTURE.REFUNDED' ||
        event.event_type === 'PAYMENT.CAPTURE.REVERSED'
      ) {
        const resource = (event.resource ?? {}) as {
          id?: string;
          custom_id?: string;
          supplementary_data?: { related_ids?: { order_id?: string } };
        };
        let payment = resource.custom_id
          ? await store.getPaymentByMemo(resource.custom_id)
          : null;
        if (!payment && resource.id) payment = await store.getPaymentByProviderRef(resource.id);
        if (payment && payment.method === 'paypal') {
          await store.refundPayment(payment.id);
        }
      }
      if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
        const resource = (event.resource ?? {}) as {
          id?: string;
          status?: string;
          custom_id?: string;
          amount?: { currency_code?: string; value?: string };
          supplementary_data?: { related_ids?: { order_id?: string } };
        };
        const captureId = resource.id ?? '';
        const orderId = resource.supplementary_data?.related_ids?.order_id ?? '';
        const customId = resource.custom_id ?? '';
        let payment = customId ? await store.getPaymentByMemo(customId) : null;
        if (!payment && orderId) payment = await store.getPaymentByProviderRef(orderId);
        if (!payment && captureId) payment = await store.getPaymentByProviderRef(captureId);

        if (payment && payment.method === 'paypal' && resource.status === 'COMPLETED') {
          const settled = await settlePayPalCapture(payment, {
            captureId,
            amountCents: payPalValueToCents(resource.amount?.value),
            currency: resource.amount?.currency_code ?? '',
            customId,
          });
          if (!settled.ok) {
            console.error(
              `[minibazaar] paypal webhook capture not settled (${settled.error}) for payment ${payment.id}`,
            );
          }
        }
      }
    } catch (error) {
      console.error(
        '[minibazaar] paypal webhook handling failed:',
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: 'settlement_failed' });
      return;
    }

    res.json({ received: true });
  });

  // Scam-check v2 providers: heuristics always; Webacy (DD.xyz)
  // external risk signals join only when WEBACY_API_KEY is set.
  // Without a key — or on any Webacy failure — results are exactly
  // the heuristic-only ones.
  const scamCheckProviders: RiskProvider[] = [
    new HeuristicProvider(),
    ...(config.webacyApiKey
      ? [
          new WebacyProvider(
            new WebacyClient({ apiKey: config.webacyApiKey, baseUrl: config.webacyApiBaseUrl }),
          ),
        ]
      : []),
  ];

  const sessionTokenOf = (req: Request, body?: Record<string, unknown>): string => {
    const fromBody = body ? cleanText(body.sessionToken, 200) : '';
    if (fromBody) return fromBody;
    const header = req.header('x-session-token');
    return header ? header.slice(0, 200) : '';
  };

  // v2: accepts {input} (any Telegram handle/link, URL or wallet
  // address) and legacy {username}. The response carries the v2
  // shape plus every legacy field the pre-v2 client reads.
  app.post(
    '/api/scam-check',
    scamCheckRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const input = cleanText(body.input, 500) || cleanText(body.username, 500);
      if (!input) {
        res.status(400).json({
          error: 'input_required',
          messageFa: 'نام کاربری، لینک یا نشانی کیف پول را وارد کنید.',
        });
        return;
      }
      const result = await store.runScamCheck(input, {
        sessionToken: sessionTokenOf(req, body),
        providers: scamCheckProviders,
      });
      res.json(result);
    }),
  );

  // Legacy GET form (?username=) kept for pre-v2 clients, including
  // its original 400s; the payload is the merged v2+legacy shape.
  app.get(
    '/api/scam-check',
    scamCheckRateLimit,
    asyncHandler(async (req, res) => {
      const raw = typeof req.query.username === 'string' ? req.query.username : '';
      const parsed = parseTelegramUsername(raw);
      if (!parsed.ok) {
        if (parsed.error === 'not_telegram_link') {
          res.status(400).json({
            error: 'not_telegram_link',
            messageFa: 'این لینک تلگرامی نیست. نام کاربری یا لینک t.me را وارد کنید.',
          });
          return;
        }
        res.status(400).json({
          error: parsed.error === 'empty' ? 'username_required' : 'invalid_username',
          messageFa: 'نام کاربری تلگرام را وارد کنید.',
        });
        return;
      }
      res.json(
        await store.runScamCheck(parsed.username, {
          sessionToken: sessionTokenOf(req),
          providers: scamCheckProviders,
        }),
      );
    }),
  );

  // Stored check by slug (for /check/<slug> pages). 404 when the
  // input was never checked.
  app.get(
    '/api/scam-check/:slug',
    scamCheckReadRateLimit,
    asyncHandler(async (req, res) => {
      const result = await store.getScamCheckBySlug(routeParam(req.params.slug));
      if (!result) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      res.json(result);
    }),
  );

  // Trust stats (scam-check counters + screening totals). The same
  // payload serves both paths; recentlyFlagged entries are automated
  // flags, not confirmed findings.
  const scamStatsHandler = asyncHandler(async (_req: Request, res: Response) => {
    res.json(await store.scamStats());
  });
  app.get('/api/scam-stats', scamCheckReadRateLimit, scamStatsHandler);
  app.get('/api/trust-stats', scamCheckReadRateLimit, scamStatsHandler);

  // Public warnings wall: confirmed (admin-approved) blocklist entries.
  app.get('/api/scam-warnings', asyncHandler(async (_req, res) => {
    res.json({ warnings: await store.listScamWarnings() });
  }));

  // Public scam-report submission. Reports are never auto-published:
  // they wait in a pending queue for admin review. The description is
  // pattern-scanned so the report form itself can't be used to spread
  // drainer phrasing.
  app.post(
    '/api/scam-reports',
    scamReportRateLimit,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parsed = parseTelegramUsername(cleanText(body.username, 200));
      if (!parsed.ok) {
        res.status(400).json({
          error: parsed.error === 'not_telegram_link' ? 'not_telegram_link' : 'invalid_username',
          messageFa: 'نام کاربری یا لینک t.me معتبر وارد کنید.',
        });
        return;
      }
      const category = cleanText(body.category, 40);
      if (!(SCAM_REPORT_CATEGORIES as readonly string[]).includes(category)) {
        res.status(400).json({ error: 'invalid_category', messageFa: 'دسته گزارش را انتخاب کنید.' });
        return;
      }
      const description = cleanText(body.description, 1000);
      if (description.length < 10) {
        res.status(400).json({
          error: 'description_too_short',
          messageFa: 'توضیح گزارش را کامل‌تر بنویسید (حداقل ۱۰ نویسه).',
        });
        return;
      }
      const scan = scanSubmissionText(description);
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'report_blocked_security',
          reasons: scan.hard,
          messageFa: 'متن گزارش حاوی عبارت‌های خطرناک است؛ لطفاً بدون بازنشر متن کلاهبرداری، رفتار را توصیف کنید.',
        });
        return;
      }
      const evidenceUrl = cleanText(body.evidenceUrl, 500);
      if (evidenceUrl && !/^https?:\/\/\S+$/i.test(evidenceUrl)) {
        res.status(400).json({ error: 'invalid_evidence_url', messageFa: 'لینک مدرک معتبر نیست.' });
        return;
      }
      const submission = await store.createScamReportSubmission({
        username: parsed.username,
        category,
        description,
        evidenceUrl,
        reporterContact: cleanText(body.reporterContact, 200),
      });
      res.status(201).json({
        ok: true,
        id: submission.id,
        messageFa: 'گزارش شما ثبت شد و پس از بررسی مدیریت، در صورت تأیید منتشر می‌شود.',
      });
    }),
  );

  app.get('/api/stats', asyncHandler(async (_req, res) => {
    res.json(await store.stats());
  }));

  // ---------------------------------------------------------------------
  // Developer self-management. Ownership comes from the Telegram user id
  // captured at submission time (verified initData only). Clean edits go
  // live immediately; edits with soft security flags wait for admin
  // review as a pending edit; hard patterns are rejected outright.
  // Username and link are immutable here.
  // ---------------------------------------------------------------------
  app.get(
    '/api/dev/apps',
    asyncHandler(async (req, res) => {
      const userId = requireTelegramUser(req, res);
      if (userId === null) return;
      res.json({ apps: await store.listAppsByOwner(userId) });
    }),
  );

  // Per-app views/clicks for the signed-in developer's claimed apps
  // only. Ownership is proven by Telegram initData or by a session
  // with a linked Telegram id (requireDeveloperTgId). Free tier:
  // 7d + 30d windows. Developer Pro adds 90d totals, 90d
  // conversion, per-app view share, and CSV export. Pro buys
  // analytics depth only — never trust, badges, or ranking.
  app.get(
    '/api/dev/analytics',
    asyncHandler(async (req, res) => {
      const identity = await requireDeveloperTgId(req, res);
      if (identity === null) return;
      const pro = await store.devProStatus(identity.tgUserId, identity.userId);
      const apps = pro.active
        ? await store.devAnalyticsPro(identity.tgUserId)
        : await store.devAnalytics(identity.tgUserId);
      res.json({ apps, pro });
    }),
  );

  // CSV export of the Pro analytics (Developer Pro only).
  app.get(
    '/api/dev/analytics.csv',
    asyncHandler(async (req, res) => {
      const identity = await requireDeveloperTgId(req, res);
      if (identity === null) return;
      const pro = await store.devProStatus(identity.tgUserId, identity.userId);
      if (!pro.active) {
        res.status(403).json({
          error: 'pro_required',
          messageFa: 'خروجی CSV بخشی از اشتراک Developer Pro است.',
        });
        return;
      }
      const apps = await store.devAnalyticsPro(identity.tgUserId);
      const csvCell = (value: string | number | null): string => {
        let text = value === null ? '' : String(value);
        // Spreadsheet formula injection: app names are
        // attacker-controlled; a leading =/+/-/@ (or tab/CR
        // smuggling one) must render as text, not a formula.
        if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
        return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const header =
        'slug,nameFa,nameEn,views7d,views30d,views90d,clicks7d,clicks30d,clicks90d,conversion7d,conversion30d,conversion90d,viewShare90d';
      const lines = apps.map((app) =>
        [
          app.slug,
          app.nameFa,
          app.nameEn,
          app.views7d,
          app.views30d,
          app.views90d ?? 0,
          app.clicks7d,
          app.clicks30d,
          app.clicks90d ?? 0,
          app.conversion7d,
          app.conversion30d,
          app.conversion90d ?? null,
          app.viewShare90d ?? null,
        ]
          .map(csvCell)
          .join(','),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="minibazaar-analytics.csv"');
      res.send(`\uFEFF${header}\n${lines.join('\n')}\n`);
    }),
  );

  // Developer Pro entitlement + checkout. Stripe buys a true
  // auto-renewing monthly subscription (€9/mo, needs the
  // STRIPE_PRICE_DEVPRO price ID); Stars/TON buy a one-time
  // 30-day pass (475 Stars / 3 TON) that stacks onto remaining
  // paid time and does NOT auto-renew.
  app.get(
    '/api/dev/pro/status',
    asyncHandler(async (req, res) => {
      const identity = await requireDeveloperTgId(req, res);
      if (identity === null) return;
      const pro = await store.devProStatus(identity.tgUserId, identity.userId);
      res.json({
        ok: true,
        pro,
        pricing: {
          eurMonthlyAmount: DEV_PRO_PACKAGE.eurAmount,
          starsPassAmount: DEV_PRO_PACKAGE.starsAmount,
          tonPassAmount: DEV_PRO_PACKAGE.tonAmount,
          passDays: DEV_PRO_PASS_DAYS,
          stripeEnabled: stripeEnabled(config) && Boolean(config.stripePriceDevPro),
          starsDemo: !config.botToken,
          tonDemo: !config.tonWalletAddress,
        },
      });
    }),
  );

  app.post(
    '/api/dev/pro/checkout',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const identity = await requireDeveloperTgId(req, res);
      if (identity === null) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const method = cleanText(body.method, 20).toLowerCase();
      if (method !== 'stripe' && method !== 'stars' && method !== 'ton') {
        res.status(400).json({
          error: 'invalid_method',
          messageFa: 'روش پرداخت را انتخاب کنید: کارت، استارز یا TON.',
        });
        return;
      }
      if (method === 'stripe' && !stripeEnabled(config)) {
        res.status(503).json({
          error: 'stripe_not_configured',
          messageFa: 'پرداخت کارتی هنوز روی سرور فعال نشده است. با استارز یا TON پرداخت کنید.',
        });
        return;
      }
      if (method === 'stripe' && !config.stripePriceDevPro) {
        res.status(503).json({
          error: 'checkout_unavailable',
          messageFa: 'اشتراک کارتی Developer Pro هنوز فعال نشده است. با استارز یا TON، گذر ۳۰روزه بخرید.',
        });
        return;
      }

      const pkg = DEV_PRO_PACKAGE;
      const amount =
        method === 'stars' ? pkg.starsAmount : method === 'ton' ? pkg.tonAmount : pkg.eurAmount;
      const wallet = tonWalletForConfig(config);
      const demo = method === 'stars' ? !config.botToken : method === 'ton' ? wallet.demo : false;
      const memo = makePaymentMemo('devpro', pkg.id, method);
      let payment = await store.createPayment({
        appSlug: null,
        submissionId: null,
        packageId: pkg.id,
        method,
        amount,
        currency: method === 'stars' ? 'XTR' : method === 'ton' ? 'TON' : 'EUR',
        memo,
        demo,
        billing: method === 'stripe' ? 'subscription' : 'one_off',
        ...(method === 'ton' ? { providerRef: wallet.address } : {}),
      });
      const sub = await store.createDevSubscription({
        userId: identity.userId,
        tgUserId: identity.tgUserId,
        method,
        paymentId: payment.id,
      });
      const failCheckout = async () => {
        payment = (await store.updatePayment(payment.id, { status: 'failed' })) ?? payment;
        await store.updateDevSubscription(sub.id, { status: 'canceled' });
      };
      const proView = async (): Promise<DevProStatus> =>
        store.devProStatus(identity.tgUserId, identity.userId);

      if (method === 'stars') {
        const invoicePayload = buildStarsInvoicePayloadFor('Developer Pro', pkg, memo);
        if (demo) {
          payment =
            (await store.updatePayment(payment.id, { providerRef: `DEMO-STARS-${payment.id}` })) ??
            payment;
          res.status(201).json({
            ok: true,
            demo: true,
            paymentId: payment.id,
            memo,
            invoiceRef: payment.providerRef,
            invoicePayload,
            pro: await proView(),
            messageFa: 'گذر نمایشی Developer Pro ساخته شد. در حالت دمو مبلغ واقعی پرداخت نمی‌شود.',
          });
          return;
        }
        try {
          const invoiceLink = await createRealStarsInvoiceLink(config, invoicePayload);
          payment = (await store.updatePayment(payment.id, { providerRef: invoiceLink })) ?? payment;
          res.status(201).json({
            ok: true,
            demo: false,
            paymentId: payment.id,
            memo,
            invoiceLink,
            invoicePayload,
            pro: await proView(),
            messageFa: 'پس از پرداخت استارز، گذر ۳۰روزه Developer Pro فعال می‌شود (تمدید خودکار ندارد).',
          });
        } catch (error) {
          await failCheckout();
          console.error('[minibazaar] DevPro Stars invoice creation failed:', error instanceof Error ? error.message : error);
          res.status(502).json({
            error: 'stars_invoice_failed',
            messageFa: 'ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
          });
        }
        return;
      }

      if (method === 'ton') {
        res.status(201).json({
          ok: true,
          demo: wallet.demo,
          paymentId: payment.id,
          memo,
          walletAddress: wallet.address,
          amountTon: pkg.tonAmount,
          amountNano: tonAmountNano(pkg.tonAmount),
          pro: await proView(),
          messageFa: wallet.demo
            ? 'درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.'
            : 'مبلغ دقیق TON را با همین یادداشت پرداخت کنید؛ پس از تأیید روی شبکه، گذر ۳۰روزه Developer Pro فعال می‌شود (تمدید خودکار ندارد).',
        });
        return;
      }

      // Stripe monthly subscription.
      try {
        const session = await createStripeSubscriptionCheckoutSession(config, {
          pkg,
          displayName: 'Developer Pro',
          memo,
          paymentId: payment.id,
          appSlug: null,
          submissionId: null,
          successPath: '/my-apps?stripe=pro-success',
          cancelPath: '/my-apps?stripe=pro-cancel',
          priceId: config.stripePriceDevPro,
          extraMetadata: {
            devPro: '1',
            devSubscriptionId: String(sub.id),
            tgUserId: String(identity.tgUserId),
            userId: identity.userId ? String(identity.userId) : '',
          },
        });
        if (!session.url) throw new Error('Stripe Checkout session has no URL');
        payment = (await store.updatePayment(payment.id, { providerRef: session.id })) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          paymentId: payment.id,
          memo,
          checkoutUrl: session.url,
          pro: await proView(),
          messageFa: 'پرداخت اشتراک ماهانه را در صفحه امن Stripe کامل کنید.',
        });
      } catch (error) {
        await failCheckout();
        console.error('[minibazaar] DevPro Stripe checkout creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stripe_checkout_failed',
          messageFa: 'ساخت صفحه پرداخت کارت انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // TON settlement check for a Developer Pro pass (same memo-bound
  // verification as the audit flow).
  app.post(
    '/api/dev/pro/verify-ton',
    paymentRateLimit,
    asyncHandler(async (req, res) => {
      const identity = await requireDeveloperTgId(req, res);
      if (identity === null) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const paymentId = Number.parseInt(String(body.paymentId ?? ''), 10);
      const memo = cleanText(body.memo, 200);
      const payment = Number.isInteger(paymentId) ? await store.getPayment(paymentId) : null;
      const sub = payment ? await store.getDevSubscriptionByPaymentId(payment.id) : null;
      if (
        !payment ||
        payment.packageId !== 'dev-pro' ||
        !sub ||
        sub.tgUserId !== identity.tgUserId ||
        !memo ||
        payment.memo !== memo
      ) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (payment.status === 'paid') {
        res.json({ ok: true, status: 'paid', pro: await store.devProStatus(identity.tgUserId, identity.userId) });
        return;
      }
      const wallet = tonWalletForConfig(config);
      if (wallet.demo) {
        res.status(503).json({
          error: 'ton_not_configured',
          messageFa: 'پرداخت TON روی سرور فعال نیست.',
        });
        return;
      }
      try {
        const settled = await verifyPendingTonPayment(payment);
        res.json({
          ok: true,
          status: settled.status,
          pro: await store.devProStatus(identity.tgUserId, identity.userId),
          messageFa:
            settled.status === 'paid'
              ? 'پرداخت تأیید شد و گذر ۳۰روزه Developer Pro فعال شد.'
              : 'تراکنش هنوز روی شبکه پیدا نشد. چند لحظه دیگر دوباره بررسی کنید.',
        });
      } catch (error) {
        console.error('[minibazaar] DevPro TON verification failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'ton_verify_failed',
          messageFa: 'بررسی تراکنش TON انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  // Bot-ownership claim: the claimant places a one-time code in the
  // bot's public description (BotFather /setdescription); only then
  // does the listing gain an owner + developer-verified badge.
  app.post(
    '/api/dev/apps/:slug/claim',
    claimRateLimit,
    asyncHandler(async (req, res) => {
      const userId = requireTelegramUser(req, res);
      if (userId === null) return;
      const slug = routeParam(req.params.slug);
      const claim = await store.startOwnerClaim(slug, userId);
      if (!claim) {
        res.status(409).json({
          error: 'claim_unavailable',
          messageFa: 'این اپ پیدا نشد یا قبلاً مالک تأییدشده دارد.',
        });
        return;
      }
      res.json({
        ok: true,
        code: claim.code,
        username: claim.username,
        expiresAt: claim.expiresAt,
        messageFa: `کد ${claim.code} را در توضیحات ربات @${claim.username} در BotFather (دستور /setdescription) قرار دهید و سپس تأیید را بزنید. کد ۲۴ ساعت معتبر است و بعد از تأیید می‌توانید آن را حذف کنید.`,
      });
    }),
  );

  app.post(
    '/api/dev/apps/:slug/claim/verify',
    claimRateLimit,
    asyncHandler(async (req, res) => {
      const userId = requireTelegramUser(req, res);
      if (userId === null) return;
      const slug = routeParam(req.params.slug);
      const pending = await store.pendingOwnerClaim(slug, userId);
      if (!pending) {
        res.status(409).json({
          error: 'no_pending_claim',
          messageFa: 'درخواست مالکیت فعالی برای شما ثبت نشده یا منقضی شده است؛ دوباره شروع کنید.',
        });
        return;
      }
      let description = '';
      if (config.botToken) {
        try {
          const response = await fetch(
            `https://api.telegram.org/bot${config.botToken}/getChat?chat_id=${encodeURIComponent('@' + pending.username)}`,
            { signal: AbortSignal.timeout(8000) },
          );
          const data = (await response.json().catch(() => ({}))) as {
            result?: { description?: string; bio?: string };
          };
          description = `${data.result?.description ?? ''} ${data.result?.bio ?? ''}`;
        } catch {
          description = '';
        }
      }
      if (!description.includes(pending.code)) {
        try {
          const page = await fetch(`https://t.me/${encodeURIComponent(pending.username)}`, {
            headers: { 'user-agent': 'Mozilla/5.0 (compatible; MiniBazaarBotCheck/1.0)' },
            signal: AbortSignal.timeout(8000),
          });
          if (page.ok) description = await page.text();
        } catch {
          description = '';
        }
      }
      if (!description.includes(pending.code)) {
        res.status(422).json({
          error: 'claim_code_not_found',
          messageFa: 'کد در توضیحات ربات پیدا نشد. مطمئن شوید کد دقیقاً در توضیحات @' + pending.username + ' قرار گرفته و چند لحظه بعد دوباره تلاش کنید.',
        });
        return;
      }
      const completed = await store.completeOwnerClaim(slug, userId);
      if (!completed) {
        res.status(409).json({ error: 'claim_unavailable', messageFa: 'تأیید مالکیت انجام نشد؛ دوباره تلاش کنید.' });
        return;
      }
      res.json({
        ok: true,
        app: await store.getApp(slug),
        messageFa: 'مالکیت شما تأیید شد. حالا می‌توانید اپ را مدیریت کنید و کد را از توضیحات ربات حذف کنید.',
      });
    }),
  );

  app.patch(
    '/api/dev/apps/:slug',
    asyncHandler(async (req, res) => {
      const userId = requireTelegramUser(req, res);
      if (userId === null) return;

      const slug = routeParam(req.params.slug);
      const current = await store.getAppOwnerView(slug);
      if (!current) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      if (current.ownerTgId !== userId) {
        res.status(403).json({
          error: 'not_app_owner',
          messageFa: 'فقط توسعه‌دهنده‌ای که این اپ را ثبت کرده می‌تواند آن را ویرایش کند.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const edit: Omit<PendingEdit, 'reviewReasons' | 'submittedAt'> = {};

      if (body.descriptionFa !== undefined) {
        const descriptionFa = cleanText(body.descriptionFa, 1200);
        if (!descriptionFa) {
          res.status(400).json({ error: 'invalid_edit', messageFa: 'توضیح فارسی اپ نمی‌تواند خالی باشد.' });
          return;
        }
        edit.descriptionFa = descriptionFa;
      }
      if (body.descriptionEn !== undefined) {
        edit.descriptionEn = cleanText(body.descriptionEn, 1200);
      }
      if (body.category !== undefined) {
        const category = cleanText(body.category, 80);
        if (!CATEGORIES.some((item) => item.name === category)) {
          res.status(400).json({ error: 'invalid_category', messageFa: 'دسته‌بندی انتخاب‌شده معتبر نیست.' });
          return;
        }
        edit.category = category;
      }
      if (body.screenshots !== undefined) {
        const screenshotsResult = validateScreenshots(body.screenshots);
        if (!screenshotsResult.ok) {
          res.status(400).json({ error: screenshotsResult.error, messageFa: screenshotsResult.messageFa });
          return;
        }
        edit.screenshots = screenshotsResult.screenshots;
      }
      // Profile enrichment fields (release date, developer name,
      // website, intro video, Mini App short name). Present keys
      // set or clear (''/null clears); absent keys stay untouched.
      const profileResult = validateProfileEdit(body);
      if (!profileResult.ok) {
        res.status(400).json({ error: profileResult.error, messageFa: profileResult.messageFa });
        return;
      }
      Object.assign(edit, profileResult.value);
      if (Object.keys(edit).length === 0) {
        res.status(400).json({ error: 'empty_edit', messageFa: 'هیچ تغییری برای ذخیره ارسال نشده است.' });
        return;
      }

      const scan = scanSubmissionText(
        edit.descriptionFa ?? '',
        edit.descriptionEn ?? '',
        edit.developerName ?? '',
      );
      if (scan.hard.length > 0) {
        res.status(400).json({
          error: 'edit_rejected_security',
          messageFa: 'این ویرایش به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی یا وعده سود تضمینی) رد شد.',
        });
        return;
      }

      const urlsToCheck = [
        ...(edit.screenshots ?? []),
        ...(edit.officialWebsite ? [edit.officialWebsite] : []),
        ...(edit.introVideoUrl ? [edit.introVideoUrl] : []),
      ].filter((url) => url.startsWith('https://'));
      if (urlsToCheck.length > 0) {
        const urlSafety = await checkUrlsSafety(config, urlsToCheck);
        if (urlSafety === 'blocked') {
          res.status(400).json({
            error: 'edit_rejected_url_safety',
            messageFa: 'یکی از لینک‌های اسکرین‌شات در فهرست لینک‌های خطرناک قرار دارد و ویرایش رد شد.',
          });
          return;
        }
      }

      // Profile fields carry external URLs and identity claims, so
      // an edit touching them always waits for admin approval —
      // the same pending-edit moderation as soft-flagged edits.
      const reviewReasons = [
        ...scan.soft,
        ...(touchesProfileFields(edit) ? ['profile_fields'] : []),
        // Screenshot swaps and external links in descriptions are
        // classic bait-and-switch vectors: always moderated.
        ...(edit.screenshots !== undefined ? ['screenshots'] : []),
        ...(extractUrls(`${edit.descriptionFa ?? ''}\n${edit.descriptionEn ?? ''}`, 5).length > 0
          ? ['external_links']
          : []),
      ];
      if (reviewReasons.length > 0) {
        const pending = await store.setPendingEdit(slug, {
          ...edit,
          reviewReasons,
          submittedAt: new Date().toISOString(),
        });
        res.json({
          ok: true,
          pending: true,
          app: pending,
          messageFa:
            'ویرایش شما ثبت شد و پس از بررسی مدیریت منتشر می‌شود. تا آن زمان نسخه فعلی اپ نمایش داده می‌شود.',
        });
        return;
      }

      const updated = await store.applyAppEdit(slug, edit);
      res.json({
        ok: true,
        pending: false,
        app: updated,
        messageFa: 'تغییرات اپ شما منتشر شد.',
      });
    }),
  );

  // ---------------------------------------------------------------------
  // Admin review. Guarded by the x-admin-token header; when ADMIN_TOKEN
  // is not configured the whole surface is disabled (503) rather than
  // accidentally open.
  // ---------------------------------------------------------------------
  const adminFailures = new Map<string, number[]>();
  const adminGuard = (req: Request, res: Response, next: NextFunction): void => {
    const adminKey = clientIp(req);
    const nowMs = Date.now();
    const recentFails = (adminFailures.get(adminKey) ?? []).filter((ts) => nowMs - ts < HOUR_MS);
    if (recentFails.length >= 30) {
      res.status(429).json({ error: 'rate_limited', messageFa: 'درخواست‌های شما بیش از حد مجاز است.' });
      return;
    }
    if (!config.adminToken) {
      res.status(503).json({
        error: 'admin_disabled',
        messageFa: 'بخش مدیریت در این سرور فعال نیست.',
      });
      return;
    }
    const provided = req.header('x-admin-token') ?? '';
    if (!secretMatches(provided, config.adminToken)) {
      recentFails.push(nowMs);
      adminFailures.set(adminKey, recentFails);
      if (adminFailures.size > 5000) {
        for (const [k, v] of adminFailures) {
          if (v.every((ts) => nowMs - ts >= HOUR_MS)) adminFailures.delete(k);
          if (adminFailures.size <= 5000) break;
        }
        while (adminFailures.size > 5000) {
          const oldest = adminFailures.keys().next().value;
          if (oldest === undefined || oldest === adminKey) break;
          adminFailures.delete(oldest);
        }
      }
      res.status(401).json({
        error: 'unauthorized',
        messageFa: 'دسترسی مدیریت معتبر نیست.',
      });
      return;
    }
    next();
  };

  // Sentry verification: sends one test event through the live DSN so
  // the project leaves "waiting for first error". Admin-guarded.
  app.post(
    '/api/admin/sentry-test',
    adminGuard,
    asyncHandler(async (_req, res) => {
      captureError(new Error('MiniBazaar Sentry verification test event'), {
        source: 'admin-sentry-test',
      });
      res.json({ ok: true, sent: Boolean(config.sentryDsn) });
    }),
  );

  // Semantic-search index sync. Admin-only; embeds changed listings
  // into Atlas and prunes stale slugs. Voyage's no-payment tier
  // (3 RPM / 10K TPM) makes a full sync take minutes, so POST only
  // starts a background job (202) and GET .../status reports it;
  // a synchronous request would hit proxy/HTTP timeouts. Public
  // search keeps working lexically before, during, and after.
  interface SemanticSyncJob {
    status: 'idle' | 'running' | 'succeeded' | 'failed';
    startedAt: string | null;
    finishedAt: string | null;
    progress: SemanticSyncProgress | null;
    result: SemanticSyncResult | null;
    diagnostic: SemanticDiagnostic | null;
  }
  const semanticSyncJob: SemanticSyncJob = {
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: null,
    diagnostic: null,
  };
  const semanticSyncStatusBody = () => ({
    ok: semanticSyncJob.status !== 'failed',
    enabled: semanticSearch.enabled,
    status: semanticSyncJob.status,
    startedAt: semanticSyncJob.startedAt,
    finishedAt: semanticSyncJob.finishedAt,
    progress: semanticSyncJob.progress,
    result: semanticSyncJob.result,
    diagnostic: semanticSyncJob.diagnostic,
  });

  app.post(
    '/api/admin/semantic-search/sync',
    adminGuard,
    asyncHandler(async (_req, res) => {
      if (!semanticSearch.enabled) {
        res.status(503).json({
          error: 'semantic_search_disabled',
          messageFa: 'جست‌وجوی معنایی در این سرور فعال نیست.',
        });
        return;
      }
      if (semanticSyncJob.status === 'running') {
        res.status(202).json({ ...semanticSyncStatusBody(), alreadyRunning: true });
        return;
      }
      semanticSyncJob.status = 'running';
      semanticSyncJob.startedAt = new Date().toISOString();
      semanticSyncJob.finishedAt = null;
      semanticSyncJob.progress = null;
      semanticSyncJob.result = null;
      semanticSyncJob.diagnostic = null;
      void (async () => {
        try {
          const result = await semanticSearch.sync(await store.listApps({}), (progress) => {
            semanticSyncJob.progress = progress;
          });
          semanticSyncJob.result = result;
          semanticSyncJob.status = 'succeeded';
        } catch (error) {
          // Admin-only: sanitized diagnostic only, never the Mongo
          // URI, Voyage key, or admin token.
          const diagnostic = sanitizeSemanticError(error);
          console.error('[minibazaar] semantic search sync failed:', JSON.stringify(diagnostic));
          semanticSyncJob.diagnostic = diagnostic;
          semanticSyncJob.status = 'failed';
        } finally {
          semanticSyncJob.finishedAt = new Date().toISOString();
        }
      })();
      res.status(202).json({ ...semanticSyncStatusBody(), alreadyRunning: false });
    }),
  );

  app.get(
    '/api/admin/semantic-search/sync/status',
    adminGuard,
    asyncHandler(async (_req, res) => {
      res.json(semanticSyncStatusBody());
    }),
  );

  // MongoDB replica of the primary database (phase 1: verified copy
  // only; SQL stays authoritative). Admin-only background job like
  // the semantic sync: POST starts it (202), GET .../status reports
  // progress and the per-table count/checksum verification. Row data
  // never appears in responses or logs.
  interface ReplicationJob {
    status: 'idle' | 'running' | 'succeeded' | 'failed';
    startedAt: string | null;
    finishedAt: string | null;
    progress: ReplicationProgress | null;
    result: ReplicationResult | null;
    diagnostic: ReplicationDiagnostic | null;
  }
  const replicationJob: ReplicationJob = {
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    progress: null,
    result: null,
    diagnostic: null,
  };
  const replicationStatusBody = () => ({
    ok: replicationJob.status !== 'failed',
    enabled: mongoReplication.enabled,
    status: replicationJob.status,
    startedAt: replicationJob.startedAt,
    finishedAt: replicationJob.finishedAt,
    progress: replicationJob.progress,
    result: replicationJob.result,
    diagnostic: replicationJob.diagnostic,
  });

  app.post(
    '/api/admin/mongodb-replication/run',
    adminGuard,
    asyncHandler(async (_req, res) => {
      if (!mongoReplication.enabled) {
        res.status(503).json({
          error: 'mongo_replication_disabled',
          messageFa: 'رونوشت MongoDB در این سرور فعال نیست.',
        });
        return;
      }
      if (replicationJob.status === 'running') {
        res.status(202).json({ ...replicationStatusBody(), alreadyRunning: true });
        return;
      }
      replicationJob.status = 'running';
      replicationJob.startedAt = new Date().toISOString();
      replicationJob.finishedAt = null;
      replicationJob.progress = null;
      replicationJob.result = null;
      replicationJob.diagnostic = null;
      void (async () => {
        try {
          const result = await mongoReplication.run((progress) => {
            replicationJob.progress = progress;
          });
          replicationJob.result = result;
          replicationJob.status = 'succeeded';
          console.log(
            `[minibazaar] mongo replication verified: ${result.totalTables} tables, ${result.totalReplicaRows} rows, run ${result.runId}`,
          );
        } catch (error) {
          const diagnostic = sanitizeReplicationError(error);
          console.error('[minibazaar] mongo replication failed:', JSON.stringify(diagnostic));
          replicationJob.diagnostic = diagnostic;
          replicationJob.status = 'failed';
        } finally {
          replicationJob.finishedAt = new Date().toISOString();
        }
      })();
      res.status(202).json({ ...replicationStatusBody(), alreadyRunning: false });
    }),
  );

  app.get(
    '/api/admin/mongodb-replication/status',
    adminGuard,
    asyncHandler(async (_req, res) => {
      res.json(replicationStatusBody());
    }),
  );


  // MongoDB primary cutover tooling (docs/MONGO_PRIMARY.md). All
  // admin-guarded; responses carry counts/checksums only. Import and
  // reverse-sync are synchronous: catalog-scale data completes in
  // seconds, and the caller needs the verified result before the
  // next cutover step.
  const mongoPrimaryError = (res: Response, error: unknown): void => {
    const message = error instanceof Error ? error.message : 'mongo_primary_failed';
    const code = message.split(':')[0];
    const status = code === 'mongo_primary_disabled'
      ? 503
      : code.includes('confirm_mismatch')
        ? 400
        : code.startsWith('mongo_primary_')
          ? 409
          : 500;
    console.error('[minibazaar] mongo primary operation failed:', code);
    res.status(status).json({ error: code });
  };

  app.post(
    '/api/admin/mongodb-primary/backup',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { keep?: unknown };
      try {
        const result = await mongoPrimary.createBackup({
          keep: typeof body.keep === 'number' ? body.keep : undefined,
        });
        console.log(
          `[minibazaar] mongo backup verified: run ${result.runId}, ${result.totalRows} rows, ` +
            `consistency=${result.consistency}, pruned=${result.prunedRunIds.length}`,
        );
        res.json({ ok: result.verified, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.get(
    '/api/admin/mongodb-primary/backup/status',
    adminGuard,
    asyncHandler(async (_req, res) => {
      try {
        res.json({ ok: true, ...(await mongoPrimary.backupStatus()) });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/backup/verify',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { runId?: unknown };
      try {
        const result = await mongoPrimary.verifyBackup(
          typeof body.runId === 'string' ? body.runId : '',
        );
        res.json({ ok: result.verified, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/backup/restore',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { runId?: unknown; confirm?: unknown };
      try {
        const result = await mongoPrimary.restoreBackup({
          runId: typeof body.runId === 'string' ? body.runId : '',
          confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
          maintenanceConfirmed: config.maintenanceMode,
        });
        console.log(
          `[minibazaar] mongo backup restored: run ${result.runId}, ${result.totalRows} rows, ` +
            `safety backup ${result.safetyBackupRunId ?? 'none'}`,
        );
        res.json({ ok: result.verified, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/retention',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        dryRun?: unknown;
        confirm?: unknown;
        policies?: unknown;
      };
      try {
        const result = await mongoPrimary.pruneEventRetention({
          dryRun: body.dryRun !== false,
          confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
          policies:
            body.policies && typeof body.policies === 'object'
              ? (body.policies as never)
              : undefined,
        });
        console.log(
          `[minibazaar] mongo retention dryRun=${result.dryRun} ` +
            `eligible=${result.totalEligible} deleted=${result.totalDeleted}`,
        );
        res.json({ ok: true, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.get(
    '/api/admin/mongodb-primary/diagnostics',
    adminGuard,
    asyncHandler(async (_req, res) => {
      try {
        res.json({ ok: true, ...(await mongoPrimary.diagnostics()) });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/transaction-self-test',
    adminGuard,
    asyncHandler(async (_req, res) => {
      try {
        const result = await mongoPrimary.transactionSelfTest();
        console.log(
          `[minibazaar] mongo transaction self-test ok=${result.ok} ` +
            `rollback=${result.rollbackVerified} commit=${result.commitVerified}`,
        );
        res.json({ ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.get(
    '/api/admin/mongodb-primary/status',
    adminGuard,
    asyncHandler(async (_req, res) => {
      try {
        res.json({ ok: true, dbMode: config.dbMode, ...(await mongoPrimary.status()) });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/import',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        mode?: unknown;
        force?: unknown;
        confirm?: unknown;
      };
      try {
        const result = await mongoPrimary.importFromReplica({
          mode: body.mode === 'initial' || body.mode === 'refresh' ? body.mode : undefined,
          force: body.force === true,
          confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
          maintenanceConfirmed: config.maintenanceMode,
        });
        console.log(
          `[minibazaar] mongo primary import verified: ${result.totalRows} rows from run ${result.sourceRunId}`,
        );
        res.json({ ok: true, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/parity',
    adminGuard,
    asyncHandler(async (_req, res) => {
      try {
        const result = await mongoPrimary.parity();
        res.json({ ok: result.match, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.post(
    '/api/admin/mongodb-primary/reverse-sync',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { confirm?: unknown };
      try {
        const result = await mongoPrimary.reverseSync({
          confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
          maintenanceConfirmed: config.maintenanceMode,
        });
        console.log(
          `[minibazaar] mongo reverse-sync done: ${result.totalUpserted} upserted, ${result.totalDeleted} deleted, parity=${result.parity.match}`,
        );
        res.json({ ok: result.parity.match, ...result });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  // Off-cluster copy (15 Dec Medium audit): snapshot Mongo into
  // the existing PostgreSQL so a cluster loss still leaves an
  // independent, verified copy. No maintenance freeze: this is a
  // copy, not a rollback flip. Schedule daily after the backup.
  // Async job (15 Dec timeout fix): the first live run outlived
  // the client's 180s abort, leaving the outcome unknown. POST
  // starts (or returns the running) job with 202; poll the status
  // endpoint until state is verified/failed.
  app.post(
    '/api/admin/mongodb-primary/off-cluster-copy',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { confirm?: unknown };
      try {
        const job = mongoPrimary.startOffClusterCopy({
          confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
        });
        console.log(
          `[minibazaar] mongo off-cluster copy job ${job.jobId} state=${job.state}`,
        );
        res.status(202).json({ ok: job.state === 'running', ...job });
      } catch (error) {
        mongoPrimaryError(res, error);
      }
    }),
  );

  app.get(
    '/api/admin/mongodb-primary/off-cluster-copy/status',
    adminGuard,
    asyncHandler(async (_req, res) => {
      const job = mongoPrimary.offClusterCopyStatus();
      res.json({ ok: job.state === 'verified', ...job });
    }),
  );

  app.get(
    '/api/admin/submissions',
    adminGuard,
    asyncHandler(async (req, res) => {
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const status: SubmissionStatus =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      res.json({ submissions: await store.listSubmissions(status) });
    }),
  );

  // Security-audit work queue: paid orders are audits to perform.
  // Includes buyer contact/note, so it stays behind the admin guard.
  app.get(
    '/api/admin/audit-orders',
    adminGuard,
    asyncHandler(async (req, res) => {
      const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 100;
      const orders = await store.listAuditOrders(Number.isFinite(rawLimit) ? rawLimit : 100);
      res.json({ orders });
    }),
  );

  // Marketplace KPI summary: real recorded views/clicks, conversion,
  // active developers, catalog size, and review-queue SLA stats.
  app.get(
    '/api/admin/kpis',
    adminGuard,
    asyncHandler(async (_req, res) => {
      res.json(await store.adminKpis());
    }),
  );

  app.post(
    '/api/admin/submissions/:id/approve',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const submission = id ? await store.getSubmission(id) : null;
      if (!submission) {
        res.status(404).json({ error: 'submission_not_found', messageFa: 'این درخواست پیدا نشد.' });
        return;
      }
      if (submission.status !== 'pending') {
        res.status(409).json({ error: 'submission_not_pending', messageFa: 'این درخواست قبلاً بررسی شده است.' });
        return;
      }

      // Re-run the hard checks at approval time: a username may have
      // been blocklisted, or text edited, after the original submission.
      const scan = scanSubmissionText(
        submission.name,
        submission.description,
        submission.nameAr,
        submission.descriptionAr,
        submission.nameEn,
      );
      const blockReasons: string[] = [...scan.hard];
      if (await store.isScamBlocked(submission.username)) blockReasons.push('blocklisted');
      if (!isValidBotLink(submission.username, submission.link)) blockReasons.push('invalid_link');
      if (!validateScreenshots(submission.screenshots).ok) blockReasons.push('invalid_screenshots');
      if (blockReasons.length > 0) {
        res.status(422).json({
          error: 'approve_blocked_security',
          reasons: blockReasons,
          messageFa: 'این درخواست به دلیل نشانه‌های امنیتی قابل تأیید نیست.',
        });
        return;
      }

      const approved = await store.approveSubmission(submission.id);
      if (!approved) {
        res.status(409).json({ error: 'submission_not_pending', messageFa: 'این درخواست قبلاً بررسی شده است.' });
        return;
      }

      // Refresh the Bot-API flag at approval time when it was unknown
      // at submission, so the green check reflects a live verification.
      if (!approved.app.security.steps.find((step) => step.key === 'bot_verified')?.passed && config.botToken) {
        const botCheck = await verifyBotExists(config, approved.app.username);
        if (botCheck === 'bot') await store.setBotVerified(approved.app.username, true);
      }
      const finalApp = await store.getApp(approved.app.slug) ?? approved.app;
      res.json({
        ok: true,
        submission: approved.submission,
        app: finalApp,
        messageFa: 'اپ تأیید و در مینی‌بازار منتشر شد.',
      });
    }),
  );

  // Admin catalog seeding: runs the exact public intake pipeline
  // (validation, scam scan, blocklist, bot verification) and then
  // approves immediately. Only the public per-IP rate limit is
  // bypassed, so curated bulk additions stay fully screened.
  app.post(
    '/api/admin/apps',
    adminGuard,
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const intake = await intakeSubmission(body, null);
      if (!intake.ok) {
        res.status(intake.status).json(intake.body);
        return;
      }
      const approved = await store.approveSubmission(intake.id);
      if (!approved) {
        res.status(409).json({ error: 'submission_not_pending', messageFa: 'این درخواست قبلاً بررسی شده است.' });
        return;
      }
      if (!approved.app.security.steps.find((step) => step.key === 'bot_verified')?.passed && config.botToken) {
        const botCheck = await verifyBotExists(config, approved.app.username);
        if (botCheck === 'bot') await store.setBotVerified(approved.app.username, true);
      }
      const finalApp = (await store.getApp(approved.app.slug)) ?? approved.app;
      res.status(201).json({
        ok: true,
        submission: approved.submission,
        app: finalApp,
        messageFa: 'اپ تأیید و در مینی‌بازار منتشر شد.',
      });
    }),
  );

  app.post(
    '/api/admin/submissions/:id/reject',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const submission = id ? await store.getSubmission(id) : null;
      if (!submission) {
        res.status(404).json({ error: 'submission_not_found', messageFa: 'این درخواست پیدا نشد.' });
        return;
      }
      if (submission.status !== 'pending') {
        res.status(409).json({ error: 'submission_not_pending', messageFa: 'این درخواست قبلاً بررسی شده است.' });
        return;
      }
      const rejected = await store.setSubmissionStatus(submission.id, 'rejected');
      res.json({
        ok: true,
        submission: rejected,
        messageFa: 'درخواست رد شد.',
      });
    }),
  );

  app.get(
    '/api/admin/reviews',
    adminGuard,
    asyncHandler(async (req, res) => {
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const status: ReviewStatus =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      res.json({ reviews: await store.listReviewsByStatus(status) });
    }),
  );

  app.post(
    '/api/admin/reviews/:id/approve',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const review = id ? await store.getReview(id) : null;
      if (!review) {
        res.status(404).json({ error: 'review_not_found', messageFa: 'این نظر پیدا نشد.' });
        return;
      }
      if (review.status !== 'pending') {
        res.status(409).json({ error: 'review_not_pending', messageFa: 'این نظر قبلاً بررسی شده است.' });
        return;
      }
      const scan = scanSubmissionText(review.authorName, review.text);
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'approve_blocked_security',
          reasons: scan.hard,
          messageFa: 'این نظر به دلیل نشانه‌های امنیتی قابل تأیید نیست.',
        });
        return;
      }
      res.json({
        ok: true,
        review: await store.setReviewStatus(review.id, 'approved'),
        messageFa: 'نظر تأیید و منتشر شد.',
      });
    }),
  );

  app.post(
    '/api/admin/reviews/:id/reject',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const review = id ? await store.getReview(id) : null;
      if (!review) {
        res.status(404).json({ error: 'review_not_found', messageFa: 'این نظر پیدا نشد.' });
        return;
      }
      if (review.status !== 'pending') {
        res.status(409).json({ error: 'review_not_pending', messageFa: 'این نظر قبلاً بررسی شده است.' });
        return;
      }
      res.json({
        ok: true,
        review: await store.setReviewStatus(review.id, 'rejected'),
        messageFa: 'نظر رد شد.',
      });
    }),
  );

  app.get(
    '/api/admin/scam-reports',
    adminGuard,
    asyncHandler(async (req, res) => {
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const status: ScamReportStatus =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      res.json({ reports: await store.listScamReportSubmissions(status) });
    }),
  );

  app.post(
    '/api/admin/scam-reports/:id/approve',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const existing = id ? await store.getScamReportSubmission(id) : null;
      if (!existing) {
        res.status(404).json({ error: 'scam_report_not_found', messageFa: 'این گزارش پیدا نشد.' });
        return;
      }
      if (existing.status !== 'pending') {
        res.status(409).json({ error: 'scam_report_not_pending', messageFa: 'این گزارش قبلاً بررسی شده است.' });
        return;
      }
      const scan = scanSubmissionText(existing.description);
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'approve_blocked_security',
          reasons: scan.hard,
          messageFa: 'این گزارش به دلیل نشانه‌های امنیتی قابل تأیید نیست.',
        });
        return;
      }
      res.json({
        ok: true,
        report: await store.approveScamReportSubmission(existing.id),
        messageFa: 'گزارش تأیید و به فهرست هشدارها اضافه شد.',
      });
    }),
  );

  app.post(
    '/api/admin/scam-reports/:id/reject',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const existing = id ? await store.getScamReportSubmission(id) : null;
      if (!existing) {
        res.status(404).json({ error: 'scam_report_not_found', messageFa: 'این گزارش پیدا نشد.' });
        return;
      }
      if (existing.status !== 'pending') {
        res.status(409).json({ error: 'scam_report_not_pending', messageFa: 'این گزارش قبلاً بررسی شده است.' });
        return;
      }
      res.json({
        ok: true,
        report: await store.rejectScamReportSubmission(existing.id),
        messageFa: 'گزارش رد شد.',
      });
    }),
  );

  // App reports (against listed apps). Confirming publishes the
  // report to the scam_reports registry and awards the reporter
  // points; dismissing clears the app's 'reported' flag.
  app.get(
    '/api/admin/app-reports',
    adminGuard,
    asyncHandler(async (req, res) => {
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const status: AppReportStatus | 'all' =
        rawStatus === 'confirmed' || rawStatus === 'dismissed' || rawStatus === 'all'
          ? rawStatus
          : 'pending';
      res.json({ reports: await store.listAppReports(status) });
    }),
  );

  app.post(
    '/api/admin/app-reports/:id/confirm',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const existing = id ? await store.getAppReport(id) : null;
      if (!existing) {
        res.status(404).json({ error: 'app_report_not_found', messageFa: 'این گزارش پیدا نشد.' });
        return;
      }
      if (existing.status !== 'pending') {
        res.status(409).json({ error: 'app_report_not_pending', messageFa: 'این گزارش قبلاً بررسی شده است.' });
        return;
      }
      const scan = scanSubmissionText(existing.details);
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'approve_blocked_security',
          reasons: scan.hard,
          messageFa: 'این گزارش به دلیل نشانه‌های امنیتی قابل تأیید نیست.',
        });
        return;
      }
      res.json({
        ok: true,
        report: await store.confirmAppReport(existing.id),
        messageFa: 'گزارش تأیید و به فهرست هشدارها اضافه شد.',
      });
    }),
  );

  app.post(
    '/api/admin/app-reports/:id/dismiss',
    adminGuard,
    asyncHandler(async (req, res) => {
      const id = parsePaymentId(req.params.id);
      const existing = id ? await store.getAppReport(id) : null;
      if (!existing) {
        res.status(404).json({ error: 'app_report_not_found', messageFa: 'این گزارش پیدا نشد.' });
        return;
      }
      if (existing.status === 'dismissed') {
        res.status(409).json({ error: 'app_report_already_dismissed', messageFa: 'این گزارش قبلاً رد شده است.' });
        return;
      }
      res.json({
        ok: true,
        report: await store.dismissAppReport(existing.id),
        messageFa: 'گزارش رد شد.',
      });
    }),
  );

  app.get(
    '/api/admin/apps/pending-edits',
    adminGuard,
    asyncHandler(async (_req, res) => {
      res.json({ apps: await store.listPendingEdits() });
    }),
  );

  app.post(
    '/api/admin/apps/:slug/approve-edit',
    adminGuard,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const current = await store.getAppOwnerView(slug);
      if (!current) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      if (!current.pendingEdit) {
        res.status(409).json({ error: 'no_pending_edit', messageFa: 'برای این اپ ویرایش در انتظاری وجود ندارد.' });
        return;
      }

      // Re-run the hard checks on the pending content before it goes live.
      const pending = current.pendingEdit;
      const scan = scanSubmissionText(
        pending.descriptionFa ?? '',
        pending.descriptionEn ?? '',
        pending.developerName ?? '',
      );
      const blockReasons: string[] = [...scan.hard];
      if (pending.category && !CATEGORIES.some((item) => item.name === pending.category)) {
        blockReasons.push('invalid_category');
      }
      if (pending.screenshots && !validateScreenshots(pending.screenshots).ok) {
        blockReasons.push('invalid_screenshots');
      }
      const profileCheck = validateProfileEdit(pending as unknown as Record<string, unknown>);
      if (!profileCheck.ok) {
        blockReasons.push(profileCheck.error);
      }
      if (blockReasons.length > 0) {
        res.status(422).json({
          error: 'approve_edit_blocked_security',
          reasons: blockReasons,
          messageFa: 'این ویرایش به دلیل نشانه‌های امنیتی قابل تأیید نیست.',
        });
        return;
      }

      res.json({
        ok: true,
        app: await store.applyAppEdit(slug, pending),
        messageFa: 'ویرایش تأیید و منتشر شد.',
      });
    }),
  );

  // Admin security re-check: re-runs the green-check pipeline and
  // appends the run to the app's scan history (history is
  // append-only; earlier runs are never overwritten).
  app.post(
    '/api/admin/apps/:slug/recheck-security',
    adminGuard,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const app = await store.recheckAppSecurity(slug);
      if (!app) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({
        ok: true,
        app,
        scans: await store.listSecurityScans(slug),
        messageFa: 'بررسی امنیتی دوباره انجام و در تاریخچه ثبت شد.',
      });
    }),
  );

  // Admin curation patch for a live listing: localized (Arabic/English)
  // text, supported languages and icon. Hard scam patterns in any new
  // text block the patch; username/link are never touched.
  app.patch(
    '/api/admin/apps/:slug',
    adminGuard,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const current = await store.getApp(slug);
      if (!current) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const textField = (value: unknown, max: number): string | undefined =>
        typeof value === 'string' ? cleanText(value, max) : undefined;
      const listField = (value: unknown): string[] | undefined =>
        Array.isArray(value)
          ? value.filter((item): item is string => typeof item === 'string').map((item) => cleanText(item, 200)).filter(Boolean).slice(0, 8)
          : undefined;

      let languages: string | undefined;
      if (body.languages !== undefined) {
        const parsed = parseSubmissionLanguages({ languages: body.languages });
        if (!parsed) {
          res.status(400).json({
            error: 'invalid_languages',
            messageFa: 'زبان‌های اپ باید دست‌کم یکی از فارسی، عربی یا انگلیسی را شامل شوند.',
          });
          return;
        }
        languages = parsed;
      }

      // Payment presence is tri-state and never guessed: only an
      // explicit editorial mark ('yes'/'no') changes it.
      let hasPayments: 'unknown' | 'yes' | 'no' | undefined;
      if (body.hasPayments !== undefined) {
        if (body.hasPayments !== 'unknown' && body.hasPayments !== 'yes' && body.hasPayments !== 'no') {
          res.status(400).json({
            error: 'invalid_has_payments',
            messageFa: 'وضعیت پرداخت باید «نامشخص»، «دارد» یا «ندارد» باشد.',
          });
          return;
        }
        hasPayments = body.hasPayments;
      }

      let screenshots: string[] | undefined;
      if (body.screenshots !== undefined) {
        const screenshotsResult = validateScreenshots(body.screenshots);
        if (!screenshotsResult.ok) {
          res.status(400).json({
            error: 'invalid_screenshots',
            messageFa: 'تصاویر باید نشانی‌های معتبر http(s) یا مسیر /screenshots/ باشند.',
          });
          return;
        }
        screenshots = screenshotsResult.screenshots;
      }

      const fields = {
        nameAr: textField(body.nameAr, 120),
        shortAr: textField(body.shortAr, 200),
        descriptionAr: textField(body.descriptionAr, 1200),
        featuresAr: listField(body.featuresAr),
        featuresEn: listField(body.featuresEn),
        nameEn: textField(body.nameEn, 120),
        shortEn: textField(body.shortEn, 200),
        descriptionEn: textField(body.descriptionEn, 1200),
        featuresFa: listField(body.featuresFa),
        languages,
        iconEmoji: textField(body.iconEmoji, 16),
        iconColor: textField(body.iconColor, 16),
        developer: textField(body.developer, 120),
        featured: typeof body.featured === 'boolean' ? body.featured : undefined,
        editorChoice: typeof body.editorChoice === 'boolean' ? body.editorChoice : undefined,
        usefulPick: typeof body.usefulPick === 'boolean' ? body.usefulPick : undefined,
        editorNoteFa: textField(body.editorNoteFa, 200),
        editorNoteEn: textField(body.editorNoteEn, 200),
        editorNoteAr: textField(body.editorNoteAr, 200),
        hasPayments,
        beginnerFriendly:
          typeof body.beginnerFriendly === 'boolean' ? body.beginnerFriendly : undefined,
        screenshots,
      };

      // An editorial un-feature must not cancel a paid featured window.
      if (
        fields.featured === false &&
        current.featuredUntil &&
        Date.parse(current.featuredUntil) > Date.now()
      ) {
        res.status(409).json({
          error: 'paid_featured_active',
          messageFa: 'این اپ جایگاه ویژه پولی فعال دارد و تا پایان آن نمی‌توان ویژه بودنش را برداشت.',
        });
        return;
      }

      const scan = scanSubmissionText(
        fields.nameAr ?? '',
        fields.shortAr ?? '',
        fields.descriptionAr ?? '',
        fields.nameEn ?? '',
        fields.shortEn ?? '',
        fields.descriptionEn ?? '',
        ...(fields.featuresAr ?? []),
        ...(fields.featuresEn ?? []),
        ...(fields.featuresFa ?? []),
        fields.editorNoteFa ?? '',
        fields.editorNoteEn ?? '',
        fields.editorNoteAr ?? '',
      );
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'curation_blocked_security',
          reasons: scan.hard,
          messageFa: 'متن جدید به دلیل نشانه‌های امنیتی قابل اعمال نیست.',
        });
        return;
      }

      res.json({
        ok: true,
        app: await store.updateAppCuration(slug, fields),
        messageFa: 'مشخصات اپ به‌روزرسانی شد.',
      });
    }),
  );

  // Admin localization patch: localized listing text only (English /
  // Arabic name, short line, description). Only provided string
  // fields change; hard scam patterns in new text block the patch.
  app.patch(
    '/api/admin/apps/:slug/localization',
    adminGuard,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const current = await store.getApp(slug);
      if (!current) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const textField = (value: unknown, max: number): string | undefined =>
        typeof value === 'string' ? cleanText(value, max) : undefined;
      const listField = (value: unknown): string[] | undefined =>
        Array.isArray(value)
          ? value.filter((item): item is string => typeof item === 'string').map((item) => cleanText(item, 200)).filter(Boolean).slice(0, 8)
          : undefined;
      const fields = {
        shortEn: textField(body.shortEn, 200),
        descriptionEn: textField(body.descriptionEn, 1200),
        shortAr: textField(body.shortAr, 200),
        descriptionAr: textField(body.descriptionAr, 1200),
        nameEn: textField(body.nameEn, 120),
        nameAr: textField(body.nameAr, 120),
        featuresFa: listField(body.featuresFa),
        featuresAr: listField(body.featuresAr),
        featuresEn: listField(body.featuresEn),
      };
      const scan = scanSubmissionText(
        fields.shortEn ?? '',
        fields.descriptionEn ?? '',
        fields.shortAr ?? '',
        fields.descriptionAr ?? '',
        fields.nameEn ?? '',
        fields.nameAr ?? '',
        ...(fields.featuresFa ?? []),
        ...(fields.featuresAr ?? []),
        ...(fields.featuresEn ?? []),
      );
      if (scan.hard.length > 0) {
        res.status(422).json({
          error: 'localization_blocked_security',
          reasons: scan.hard,
          messageFa: 'متن جدید به دلیل نشانه‌های امنیتی قابل اعمال نیست.',
        });
        return;
      }
      res.json({
        ok: true,
        app: await store.updateAppLocalization(slug, fields),
        messageFa: 'متن‌های محلی اپ به‌روزرسانی شد.',
      });
    }),
  );

  app.post(
    '/api/admin/apps/:slug/reject-edit',
    adminGuard,
    asyncHandler(async (req, res) => {
      const slug = routeParam(req.params.slug);
      const current = await store.getAppOwnerView(slug);
      if (!current) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      if (!current.pendingEdit) {
        res.status(409).json({ error: 'no_pending_edit', messageFa: 'برای این اپ ویرایش در انتظاری وجود ندارد.' });
        return;
      }
      res.json({
        ok: true,
        app: await store.clearPendingEdit(slug),
        messageFa: 'ویرایش رد شد؛ نسخه فعلی اپ بدون تغییر می‌ماند.',
      });
    }),
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', messageFa: 'مسیر درخواستی پیدا نشد.' });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Body-parser client errors are 4xx, not server faults:
    // malformed JSON -> 400, oversized body -> 413. They must not
    // pollute Sentry or logs as 500s.
    const record =
      error && typeof error === 'object'
        ? (error as { type?: unknown; status?: unknown; statusCode?: unknown })
        : {};
    const type = typeof record.type === 'string' ? record.type : '';
    const status =
      typeof record.status === 'number'
        ? record.status
        : typeof record.statusCode === 'number'
          ? record.statusCode
          : 0;
    if (type === 'entity.parse.failed' || (status === 400 && type.startsWith('entity.'))) {
      res.status(400).json({
        error: 'invalid_json',
        messageFa: 'بدنه درخواست JSON معتبر نیست.',
      });
      return;
    }
    if (type === 'entity.too.large' || status === 413) {
      res.status(413).json({
        error: 'payload_too_large',
        messageFa: 'حجم درخواست بیش از حد مجاز است.',
      });
      return;
    }
    if (status >= 400 && status < 500 && (type.startsWith('entity.') || type.startsWith('charset.'))) {
      res.status(status).json({
        error: 'invalid_request_body',
        messageFa: 'بدنه درخواست معتبر نیست.',
      });
      return;
    }
    console.error('[minibazaar] request failed:', error);
    captureError(error, { source: 'express-error-handler' });
    res.status(500).json({ error: 'server_error', messageFa: 'خطایی در سرور رخ داد. لطفاً دوباره تلاش کنید.' });
  });

  return app;
}
