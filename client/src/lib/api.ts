import type {
  AuditCurrency,
  AuditOrder,
  AuditOrderResult,
  AuditPricing,
  AuditTier,
  AuthConfig,
  AuthUser,
  MyActivity,
  AdminKpis,
  AppDetail,
  AppOrigin,
  CategorySummary,
  DevApp,
  DevAppAnalytics,
  DevEditPayload,
  DevEditResult,
  DevProCheckoutResult,
  DevProPricing,
  DevProStatus,
  FastTrackPricing,
  MarketplaceApp,
  MarketplaceStats,
  Payment,
  PaymentConfirmResult,
  PaymentModes,
  PaymentsConfig,
  PaymentTarget,
  PayPalCaptureResult,
  PayPalCreateOrderResult,
  PromotionPackage,
  ReviewPayload,
  ReviewsResult,
  ReviewSubmitResult,
  DeveloperProfile,
  ScamCheckResult,
  ScamCheckV2,
  ScamStats,
  TrustStats,
  ScamReportPayload,
  ScamReportSubmission,
  AppReport,
  AppReportCategory,
  AppReportStatus,
  FollowDeveloperResult,
  MyReportsResult,
  ReportAppPayload,
  ReportAppResult,
  ScamWarning,
  SlotsInfo,
  SortMode,
  StarsInvoiceResult,
  StripeCheckoutResult,
  SubscriptionStatusView,
  SubmitPayload,
  SubmitResult,
  TonIntentResult,
} from '../types';
import { getTelegramInitData } from './telegram';

// Production: same-origin /api proxied by Cloudflare Pages to the Render
// server (see public/_redirects) — avoids direct onrender.com reachability
// issues (VPN/ISP blocking) and CORS. Local dev keeps VITE_API_URL.
const API_BASE = import.meta.env.DEV
  ? ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '')
  : '';

export class ApiError extends Error {
  status: number;
  /** Machine-readable server error code, for localized display. */
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// The API runs on Render's free tier, which sleeps after ~15 min idle; the
// first call then takes ~10s while the server wakes. GETs therefore retry
// with a generous per-attempt timeout, and the UI shows a friendly
// "connecting" state (via the waking signal below) instead of an error.
// Mutations (POST/PATCH) get the same long timeout but no auto-retry, so a
// submission can never be duplicated by a silent resend.
const ATTEMPT_TIMEOUT_MS = 25_000;
const GET_MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [2_000, 5_000];
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const WAKING_AFTER_MS = 3_000;

// --- Server-waking signal -------------------------------------------------
// True while at least one request has been pending long enough (or is being
// retried) that the server is probably waking up. UI subscribes via
// useSyncExternalStore to swap loading copy / show a connecting banner.
let wakingContributors = 0;
let serverWaking = false;
const wakingListeners = new Set<() => void>();

function setServerWaking(value: boolean) {
  if (serverWaking === value) return;
  serverWaking = value;
  wakingListeners.forEach((listener) => listener());
}

export function subscribeServerWaking(listener: () => void): () => void {
  wakingListeners.add(listener);
  return () => {
    wakingListeners.delete(listener);
  };
}

export function isServerWaking(): boolean {
  return serverWaking;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

/**
 * Per-request controls beyond fetch's RequestInit:
 * - `retries`: override the GET retry count (semantic search passes 0
 *   so a slow query is never tripled by auto-retry).
 * - `waking: false`: background/enhancement fetches (auth probe,
 *   stats, similar, reviews, semantic re-ranking) must not hold the
 *   floating "connecting" pill on screen after the page itself has
 *   loaded or errored — only blocking content fetches drive it.
 * - `timeoutMs`: per-attempt timeout override.
 * `signal` (from RequestInit) aborts the whole request, including
 * retry backoff; an aborted request never retries and never counts
 * as server-waking.
 */
interface RequestOptions extends RequestInit {
  retries?: number;
  waking?: boolean;
  timeoutMs?: number;
}

// Cookie-only sessions: the HttpOnly mb_session cookie is the sole
// credential. The bearer token is never stored in localStorage
// (XSS-exfiltrable); any legacy stored token is purged on load.
export const SESSION_TOKEN_KEY = 'mb_session_token';
try {
  window.localStorage.removeItem(SESSION_TOKEN_KEY);
} catch {
  /* storage unavailable */
}

export function getSessionToken(): string | null {
  return null;
}

export function setSessionToken(_token: string | null): void {
  try {
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* storage unavailable — cookie session still applies */
  }
}

async function fetchOnce(path: string, init: RequestOptions | undefined, initData: string | null): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init?.timeoutMs ?? ATTEMPT_TIMEOUT_MS);
  const callerSignal = init?.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  const { retries: _retries, waking: _waking, timeoutMs: _timeoutMs, ...fetchInit } = init ?? {};
  try {
    return await fetch(`${API_BASE}${path}`, {
      ...fetchInit,
      credentials: 'same-origin',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-minibazaar-csrf': '1',
        ...(initData ? { 'x-telegram-init-data': initData } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  // Inside Telegram, every API call carries the signed initData so the
  // server can attribute reviews/submissions and authorize dev edits.
  const initData = getTelegramInitData();
  const method = (init?.method ?? 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? (init?.retries ?? GET_MAX_ATTEMPTS - 1) + 1 : 1;
  const drivesWaking = init?.waking !== false;

  let countedAsWaking = false;
  const markWaking = () => {
    if (countedAsWaking) return;
    countedAsWaking = true;
    wakingContributors += 1;
    setServerWaking(true);
  };
  const wakingTimer = drivesWaking ? setTimeout(markWaking, WAKING_AFTER_MS) : null;

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response: Response;
      try {
        response = await fetchOnce(path, init, initData);
      } catch (err) {
        // Caller aborted (superseded search/navigation): stop at
        // once — no retry, no waking pill, no stale result.
        if (init?.signal?.aborted) throw err;
        // Network failure or our 25s timeout: the server may still be
        // waking. Retry GETs; mutations fail once, as before.
        if (attempt < maxAttempts) {
          if (drivesWaking) markWaking();
          await sleep(RETRY_BACKOFF_MS[attempt - 1] ?? 5_000, init?.signal);
          continue;
        }
        throw new ApiError('اتصال به سرور مینی‌بازار برقرار نشد. لطفاً دوباره تلاش کنید.', 0);
      }

      if (RETRYABLE_STATUSES.has(response.status) && attempt < maxAttempts) {
        if (drivesWaking) markWaking();
        await sleep(RETRY_BACKOFF_MS[attempt - 1] ?? 5_000, init?.signal);
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      const payload = (await response.json().catch(() => null)) as
        | { messageFa?: string; error?: string }
        | null;
      // A stale service worker / proxy can answer an API GET with a
      // 200 HTML shell. Treating that as `{}` made fetchCategories()
      // return undefined and crashed Browse (`categories.find`),
      // blanking direct search. Malformed success payloads are a
      // retryable transport failure, never data.
      if (response.ok && (!payload || typeof payload !== 'object' || !contentType.includes('json'))) {
        if (attempt < maxAttempts) {
          if (drivesWaking) markWaking();
          await sleep(RETRY_BACKOFF_MS[attempt - 1] ?? 5_000, init?.signal);
          continue;
        }
        throw new ApiError('پاسخ سرور معتبر نبود. لطفاً دوباره تلاش کنید.', 502, 'invalid_response');
      }
      if (!response.ok) {
        throw new ApiError(
          payload?.messageFa ?? 'درخواست انجام نشد. لطفاً دوباره تلاش کنید.',
          response.status,
          payload?.error,
        );
      }
      return payload as T;
    }
    // Unreachable: the loop always returns or throws.
    throw new ApiError('اتصال به سرور مینی‌بازار برقرار نشد. لطفاً دوباره تلاش کنید.', 0);
  } finally {
    if (wakingTimer !== null) clearTimeout(wakingTimer);
    if (countedAsWaking) {
      wakingContributors -= 1;
      if (wakingContributors <= 0) {
        wakingContributors = 0;
        setServerWaking(false);
      }
    }
  }
}

export async function fetchApps(options: {
  search?: string;
  category?: string;
  sort?: SortMode;
  supportsPersian?: boolean;
  /** UI language filter (fa/ar/en); the server filters by app languages. */
  lang?: string;
  origin?: AppOrigin;
  /** Page size (server max 500); omit for the full filtered catalog. */
  limit?: number;
  offset?: number;
} = {}): Promise<MarketplaceApp[]> {
  const params = new URLSearchParams();
  if (options.search) params.set('search', options.search);
  if (options.category) params.set('category', options.category);
  if (options.sort) params.set('sort', options.sort);
  if (options.lang) params.set('lang', options.lang);
  else if (options.supportsPersian) params.set('supportsPersian', 'true');
  if (options.origin) params.set('origin', options.origin);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset !== undefined) params.set('offset', String(options.offset));
  const query = params.toString();
  const data = await request<{ apps: MarketplaceApp[] }>(`/api/apps${query ? `?${query}` : ''}`);
  return Array.isArray(data.apps) ? data.apps : [];
}

/**
 * Hybrid search order from the server (lexical matches first, then
 * semantic-only matches when Voyage/Atlas are configured). Returns
 * slugs only; Browse already holds the catalog. Throws on network
 * failure so callers can keep instant client-side lexical search.
 */
export async function fetchSearchSlugs(
  query: string,
  signal?: AbortSignal,
  lang?: string,
): Promise<string[]> {
  // Slug-only projection + explicit page size: Browse already holds
  // the catalog, so hybrid search must not download 50 full cards.
  // lang scopes the hybrid ranking to the visible language pool
  // (the /api/apps lang filter fetchApps already uses), so semantic
  // slots are not wasted on apps the pool would filter out anyway.
  const params = new URLSearchParams({ search: query, fields: 'slug', limit: '50' });
  if (lang) params.set('lang', lang);
  // Enhancement only (lexical results are already on screen): one
  // attempt, no auto-retry tripling a slow hybrid search, no waking
  // pill, and the caller aborts superseded queries so a stale
  // response can never mutate the result count.
  const data = await request<{ apps: Array<{ slug: string }> }>(`/api/apps?${params.toString()}`, {
    signal,
    retries: 0,
    waking: false,
    timeoutMs: 15_000,
  });
  return Array.isArray(data.apps) ? data.apps.map((app) => app.slug).filter(Boolean) : [];
}

export async function fetchApp(slug: string): Promise<AppDetail> {
  const data = await request<{ app: AppDetail }>(`/api/apps/${encodeURIComponent(slug)}`);
  return data.app;
}

/**
 * Records an "Open in Telegram" outbound click. Fire-and-forget:
 * the t.me link opens in a new tab regardless, and a failed count
 * must never block or delay navigation.
 */
export function recordAppClick(slug: string): void {
  void request<{ ok: boolean }>(`/api/apps/${encodeURIComponent(slug)}/click`, {
    method: 'POST',
  }).catch(() => undefined);
}

export async function upvoteApp(slug: string): Promise<number> {
  const data = await request<{ upvotes: number }>(`/api/apps/${encodeURIComponent(slug)}/upvote`, {
    method: 'POST',
  });
  return data.upvotes;
}

export async function fetchCategories(supportsPersian = false, lang?: string): Promise<CategorySummary[]> {
  const query = lang ? `?lang=${encodeURIComponent(lang)}` : supportsPersian ? '?supportsPersian=true' : '';
  const data = await request<{ categories: CategorySummary[] }>(`/api/categories${query}`, { waking: false });
  return Array.isArray(data.categories) ? data.categories : [];
}

export async function fetchStats(): Promise<MarketplaceStats> {
  return request<MarketplaceStats>('/api/stats', { waking: false });
}

export async function submitApp(payload: SubmitPayload): Promise<SubmitResult> {
  return request<SubmitResult>('/api/submit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function checkScam(username: string): Promise<ScamCheckResult> {
  return request<ScamCheckResult>(`/api/scam-check?username=${encodeURIComponent(username)}`);
}

/** v2 scam check: accepts a username, t.me link, URL or wallet address. */
function sessionToken(): string {
  // Dedicated anonymous check-session id — never the auth credential.
  const KEY = 'mb_check_session';
  let token: string | null = null;
  try {
    token = window.localStorage.getItem(KEY);
  } catch {
    /* storage unavailable: fall through to an in-memory id */
  }
  if (!token) {
    token = `s-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    try {
      window.localStorage.setItem(KEY, token);
    } catch {
      /* storage unavailable */
    }
  }
  return token;
}

export async function postScamCheck(input: string): Promise<ScamCheckV2> {
  return request<ScamCheckV2>('/api/scam-check', {
    method: 'POST',
    body: JSON.stringify({ input, sessionToken: sessionToken() }),
  });
}

/** Stored check result by slug; throws ApiError with status 404 when absent. */
export async function fetchCheckBySlug(slug: string): Promise<ScamCheckV2> {
  return request<ScamCheckV2>(`/api/scam-check/${encodeURIComponent(slug)}`, {
    headers: { 'X-Session-Token': sessionToken() },
  });
}

export async function fetchScamStats(): Promise<ScamStats> {
  return request<ScamStats>('/api/scam-stats', { waking: false });
}

export async function fetchTrustStats(): Promise<TrustStats> {
  return request<TrustStats>('/api/trust-stats', { waking: false });
}

/** Developer page data; tolerates {developer, apps} or a flat profile. */
export async function fetchDeveloper(slug: string): Promise<DeveloperProfile> {
  const data = await request<DeveloperProfile & { developer?: Partial<DeveloperProfile> }>(
    `/api/developers/${encodeURIComponent(slug)}`,
  );
  const dev = data.developer ?? data;
  return {
    slug: dev.slug ?? slug,
    name: dev.name ?? slug,
    verified: dev.verified ?? false,
    apps: data.apps ?? dev.apps ?? [],
    joinedAt: dev.joinedAt ?? null,
    telegram: dev.telegram ?? (data as { developerTelegram?: string }).developerTelegram,
    website: dev.website ?? (data as { developerWebsite?: string }).developerWebsite,
    followerCount: dev.followerCount ?? data.followerCount,
  };
}

/** Toggle a signed-in user's "helpful" vote (401 when signed out). */
export async function postReviewHelpful(
  reviewId: number,
): Promise<{ helpful: number; voted: boolean }> {
  return request<{ helpful: number; voted: boolean }>(`/api/reviews/${reviewId}/helpful`, {
    method: 'POST',
    body: '{}',
  });
}

export async function fetchScamWarnings(): Promise<ScamWarning[]> {
  const data = await request<{ warnings: ScamWarning[] }>('/api/scam-warnings');
  return data.warnings;
}

export async function submitScamReport(payload: ScamReportPayload): Promise<{ ok: boolean; id: number }> {
  return request<{ ok: boolean; id: number }>('/api/scam-reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// Admin review queue (x-admin-token guarded on the server).
export async function fetchAdminKpis(token: string): Promise<AdminKpis> {
  return request<AdminKpis>('/api/admin/kpis', {
    headers: { 'x-admin-token': token },
  });
}

export async function fetchPendingScamReports(token: string): Promise<ScamReportSubmission[]> {
  const data = await request<{ reports: ScamReportSubmission[] }>('/api/admin/scam-reports?status=pending', {
    headers: { 'x-admin-token': token },
  });
  return data.reports;
}

export async function reviewScamReport(
  token: string,
  id: number,
  action: 'approve' | 'reject',
): Promise<ScamReportSubmission> {
  const data = await request<{ ok: boolean; report: ScamReportSubmission }>(
    `/api/admin/scam-reports/${id}/${action}`,
    { method: 'POST', headers: { 'x-admin-token': token } },
  );
  return data.report;
}

/** Developer edits waiting for admin approval (soft-edit moderation). */
export async function fetchPendingEdits(token: string): Promise<DevApp[]> {
  const data = await request<{ apps: DevApp[] }>('/api/admin/apps/pending-edits', {
    headers: { 'x-admin-token': token },
  });
  return Array.isArray(data.apps) ? data.apps : [];
}

export async function reviewPendingEdit(
  token: string,
  slug: string,
  action: 'approve' | 'reject',
): Promise<DevApp> {
  const data = await request<{ ok: boolean; app: DevApp }>(
    `/api/admin/apps/${encodeURIComponent(slug)}/${action}-edit`,
    { method: 'POST', headers: { 'x-admin-token': token } },
  );
  return data.app;
}

export async function fetchPackages(): Promise<{
  packages: PromotionPackage[];
  fastTrack: FastTrackPricing;
  paymentModes: PaymentModes;
}> {
  return request<{
    packages: PromotionPackage[];
    fastTrack: FastTrackPricing;
    paymentModes: PaymentModes;
  }>('/api/packages');
}

export async function fetchSlots(): Promise<SlotsInfo> {
  const data = await request<{ ok: boolean } & SlotsInfo>('/api/slots');
  return { hero: data.hero, categoryTop: data.categoryTop };
}

export async function createStarsInvoice(target: PaymentTarget): Promise<StarsInvoiceResult> {
  return request<StarsInvoiceResult>('/api/payments/stars-invoice', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

export async function createTonIntent(target: PaymentTarget): Promise<TonIntentResult> {
  return request<TonIntentResult>('/api/payments/ton-intent', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

export async function createStripeCheckout(target: PaymentTarget): Promise<StripeCheckoutResult> {
  return request<StripeCheckoutResult>('/api/payments/stripe-checkout', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

export async function createStripeSubscriptionCheckout(
  target: PaymentTarget,
): Promise<StripeCheckoutResult> {
  return request<StripeCheckoutResult>('/api/payments/stripe-subscription-checkout', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

/** Public payment config (PayPal client ID for the JS SDK). */
export async function fetchPaymentsConfig(): Promise<PaymentsConfig> {
  return request<PaymentsConfig>('/api/payments/config');
}

export async function createPayPalOrder(target: PaymentTarget): Promise<PayPalCreateOrderResult> {
  return request<PayPalCreateOrderResult>('/api/payments/paypal/create-order', {
    method: 'POST',
    body: JSON.stringify(target),
  });
}

export async function capturePayPalOrder(input: {
  orderId: string;
  paymentId?: number;
}): Promise<PayPalCaptureResult> {
  return request<PayPalCaptureResult>('/api/payments/paypal/capture', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchSubscriptions(appSlug: string): Promise<SubscriptionStatusView[]> {
  const data = await request<{ subscriptions: SubscriptionStatusView[] }>(
    `/api/payments/subscriptions?appSlug=${encodeURIComponent(appSlug)}`,
  );
  return data.subscriptions;
}

export async function createStripePortal(input: {
  appSlug: string;
  packageId: string;
  memo: string;
}): Promise<string> {
  const data = await request<{ url: string }>('/api/payments/stripe-portal', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.url;
}

export async function fetchPayment(id: number): Promise<Payment> {
  const data = await request<{ payment: Payment }>(`/api/payments/${id}`);
  return data.payment;
}

export async function claimPayment(id: number): Promise<PaymentConfirmResult> {
  return request<PaymentConfirmResult>(`/api/payments/${id}/claim`, { method: 'POST' });
}

export async function demoConfirmPayment(id: number): Promise<PaymentConfirmResult> {
  return request<PaymentConfirmResult>(`/api/payments/${id}/demo-confirm`, { method: 'POST' });
}

export async function verifyTonPayment(id: number): Promise<PaymentConfirmResult> {
  return request<PaymentConfirmResult>(`/api/payments/${id}/verify-ton`, { method: 'POST' });
}

// --- Security-audit orders --------------------------------------------------
// Server endpoints landed in e85c7a1; until the Render deploy they 404.
// Callers treat ApiError 404/503 as "ordering not live yet" and fall back
// to the EUR Stripe Payment Link — never to a dead button.

export async function fetchAuditPricing(): Promise<AuditPricing> {
  return request<AuditPricing>('/api/audit/pricing');
}

export async function createAuditOrder(payload: {
  currency: AuditCurrency;
  tier?: AuditTier;
  target: string;
  contact?: string;
  note?: string;
}): Promise<AuditOrderResult> {
  return request<AuditOrderResult>('/api/audit/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** Order status; the memo from order creation is the buyer's proof. */
export async function fetchAuditOrder(id: number, memo: string): Promise<AuditOrder> {
  const data = await request<{ ok: boolean; order: AuditOrder }>(
    `/api/audit/orders/${id}?memo=${encodeURIComponent(memo)}`,
  );
  return data.order;
}

export async function verifyAuditTon(id: number, memo: string): Promise<AuditOrder> {
  const data = await request<{ ok: boolean; order: AuditOrder }>(`/api/audit/orders/${id}/verify-ton`, {
    method: 'POST',
    body: JSON.stringify({ memo }),
  });
  return data.order;
}

export async function fetchReviews(slug: string): Promise<ReviewsResult> {
  return request<ReviewsResult>(`/api/apps/${encodeURIComponent(slug)}/reviews`, { waking: false });
}

export async function postReview(slug: string, payload: ReviewPayload): Promise<ReviewSubmitResult> {
  return request<ReviewSubmitResult>(`/api/apps/${encodeURIComponent(slug)}/reviews`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchDevApps(): Promise<DevApp[]> {
  const data = await request<{ apps: DevApp[] }>('/api/dev/apps');
  return Array.isArray(data.apps) ? data.apps : [];
}

/** Views/clicks for the signed-in developer's claimed apps.
 * Pro accounts also get 90-day fields; `pro` carries entitlement. */
export async function fetchDevAnalytics(): Promise<{
  apps: DevAppAnalytics[];
  pro: DevProStatus | null;
}> {
  const data = await request<{ apps: DevAppAnalytics[]; pro?: DevProStatus }>('/api/dev/analytics');
  return { apps: data.apps, pro: data.pro ?? null };
}

export async function fetchDevProStatus(): Promise<{
  pro: DevProStatus;
  pricing: DevProPricing;
}> {
  return request<{ pro: DevProStatus; pricing: DevProPricing }>('/api/dev/pro/status');
}

export async function createDevProCheckout(
  method: 'stripe' | 'stars' | 'ton',
): Promise<DevProCheckoutResult> {
  return request<DevProCheckoutResult>('/api/dev/pro/checkout', {
    method: 'POST',
    body: JSON.stringify({ method }),
  });
}

export async function verifyDevProTon(
  paymentId: number,
  memo: string,
): Promise<{ status: string; pro: DevProStatus }> {
  return request<{ status: string; pro: DevProStatus }>('/api/dev/pro/verify-ton', {
    method: 'POST',
    body: JSON.stringify({ paymentId, memo }),
  });
}

/** Downloads the Pro analytics CSV (403 pro_required when free). */
export async function downloadDevAnalyticsCsv(): Promise<void> {
  const headers: Record<string, string> = {};
  const token = getSessionToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const initData = getTelegramInitData();
  if (initData) headers['x-telegram-init-data'] = initData;
  const response = await fetch(`${API_BASE}/api/dev/analytics.csv`, { headers });
  if (!response.ok) {
    throw new ApiError('CSV download failed', response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'minibazaar-analytics.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function patchDevApp(slug: string, payload: DevEditPayload): Promise<DevEditResult> {
  return request<DevEditResult>(`/api/dev/apps/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// --- Accounts ---------------------------------------------------------------

export async function fetchAuthConfig(): Promise<AuthConfig> {
  return request<AuthConfig>('/api/auth/config', { waking: false, retries: 0 });
}

export async function fetchMe(): Promise<AuthUser | null> {
  const data = await request<{ user: AuthUser | null }>('/api/auth/me', { waking: false, retries: 0 });
  return data.user;
}

interface AuthSessionResult {
  user: AuthUser;
  token?: string;
  linked?: boolean;
}

async function authPost(path: string, body: unknown): Promise<AuthSessionResult> {
  const data = await request<AuthSessionResult>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (data.token) setSessionToken(data.token);
  return data;
}

export function loginWithTelegramInitData(initData: string): Promise<AuthSessionResult> {
  return authPost('/api/auth/telegram/initdata', { initData });
}

export function loginWithTelegramWidget(fields: Record<string, unknown>): Promise<AuthSessionResult> {
  return authPost('/api/auth/telegram/widget', fields);
}

export function loginWithGoogle(credential: string): Promise<AuthSessionResult> {
  return authPost('/api/auth/google', { credential });
}

export function loginWithApple(idToken: string, name?: string): Promise<AuthSessionResult> {
  return authPost('/api/auth/apple', { idToken, user: name ? { name } : undefined });
}

export function registerWithEmail(
  email: string,
  password: string,
  displayName: string,
  currentPassword?: string,
): Promise<AuthSessionResult> {
  // Signed-in rotation: the server requires the current password
  // before replacing an existing one (a hijacked session alone must
  // not lock the owner out), so forward it when the form collected it.
  return authPost('/api/auth/email/register', {
    email,
    password,
    displayName,
    ...(currentPassword ? { currentPassword } : {}),
  });
}

export function loginWithEmail(email: string, password: string): Promise<AuthSessionResult> {
  return authPost('/api/auth/email/login', { email, password });
}

export async function requestMagicLink(email: string, locale: string): Promise<void> {
  await request('/api/auth/email/magic', { method: 'POST', body: JSON.stringify({ email, locale }) });
}

export function verifyMagicLink(token: string): Promise<AuthSessionResult> {
  return authPost('/api/auth/email/magic/verify', { token });
}

export async function logout(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

export async function logoutAll(): Promise<void> {
  try {
    await request('/api/auth/logout-all', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

export async function updateProfile(patch: { displayName?: string; locale?: string }): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.user;
}

export async function fetchMyActivity(): Promise<MyActivity> {
  return request<MyActivity>('/api/auth/my-activity');
}

export async function fetchServerWishlist(): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/wishlist');
  return data.slugs;
}

export async function addServerWishlist(slug: string): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/wishlist', {
    method: 'POST',
    body: JSON.stringify({ slug }),
  });
  return data.slugs;
}

export async function removeServerWishlist(slug: string): Promise<string[]> {
  const data = await request<{ slugs: string[] }>(`/api/auth/wishlist/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
  });
  return data.slugs;
}

export async function mergeServerWishlist(slugs: string[]): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/wishlist/merge', {
    method: 'POST',
    body: JSON.stringify({ slugs }),
  });
  return data.slugs;
}

// --- Compare + recommendations (workstreams 2+4) ---------------------------

/** Similar apps ranked server-side (gate → category → languages → trust). */
export async function fetchSimilar(slug: string, locale: string): Promise<MarketplaceApp[]> {
  const data = await request<{ apps: MarketplaceApp[] }>(
    `/api/apps/${encodeURIComponent(slug)}/similar?locale=${encodeURIComponent(locale)}`,
    { waking: false },
  );
  return Array.isArray(data.apps) ? data.apps : [];
}

export interface CompareResult {
  apps: AppDetail[];
  missing: string[];
}

/** Comparison payload for up to 3 apps, with real view/click counts. */
export async function fetchCompare(slugs: string[]): Promise<CompareResult> {
  return request<CompareResult>(`/api/compare?apps=${slugs.map(encodeURIComponent).join(',')}`);
}

export interface RecommendationsResult {
  apps: MarketplaceApp[];
  /** True only when real history drove the ranking (label honestly). */
  personalized: boolean;
}

/**
 * "For you" row. Signed-in callers use account history server-side;
 * guests pass their localStorage favorites/recent slugs.
 */
export async function fetchRecommendations(
  locale: string,
  history: { favorites: string[]; recent: string[] },
): Promise<RecommendationsResult> {
  const params = new URLSearchParams({ locale });
  if (history.favorites.length) params.set('fav', history.favorites.slice(0, 24).join(','));
  if (history.recent.length) params.set('recent', history.recent.slice(0, 12).join(','));
  return request<RecommendationsResult>(`/api/recommendations?${params.toString()}`);
}

// --- Recently viewed (account sync; guests stay in localStorage) -----------

export async function fetchServerRecent(): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/recent');
  return data.slugs;
}

export async function recordServerRecent(slug: string): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/recent', {
    method: 'POST',
    body: JSON.stringify({ slug }),
  });
  return data.slugs;
}

export async function mergeServerRecent(slugs: string[]): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/recent/merge', {
    method: 'POST',
    body: JSON.stringify({ slugs }),
  });
  return data.slugs;
}

export async function removeServerRecent(slug: string): Promise<string[]> {
  const data = await request<{ slugs: string[] }>(`/api/auth/recent/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
  });
  return data.slugs;
}

export async function clearServerRecent(): Promise<string[]> {
  const data = await request<{ slugs: string[] }>('/api/auth/recent', { method: 'DELETE' });
  return data.slugs;
}

// --- App reports + developer follows (pass 2) ------------------------------

/**
 * Report a catalog app. Works signed out (rate-limited server-side)
 * and signed in; a 422 with code 'report_blocked_security' means the
 * details text tripped the scam-phrase scan.
 */
export async function reportApp(slug: string, payload: ReportAppPayload): Promise<ReportAppResult> {
  return request<ReportAppResult>(`/api/apps/${encodeURIComponent(slug)}/report`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** The signed-in user's reporter points + report history. */
export async function fetchMyReports(): Promise<MyReportsResult> {
  return request<MyReportsResult>('/api/account/reports');
}

/** Developer slugs the signed-in user follows. */
export async function fetchMyFollows(): Promise<string[]> {
  const data = await request<{ follows: string[] }>('/api/account/follows');
  return data.follows;
}

export async function followDeveloper(slug: string): Promise<FollowDeveloperResult> {
  return request<FollowDeveloperResult>(`/api/developers/${encodeURIComponent(slug)}/follow`, {
    method: 'POST',
  });
}

export async function unfollowDeveloper(slug: string): Promise<FollowDeveloperResult> {
  return request<FollowDeveloperResult>(`/api/developers/${encodeURIComponent(slug)}/follow`, {
    method: 'DELETE',
  });
}

// --- Admin: app reports + Editor's Choice (pass 2) -------------------------

const APP_REPORT_CATEGORIES: AppReportCategory[] = [
  'scam',
  'impersonation',
  'malware',
  'spam',
  'misleading',
  'other',
];

/**
 * Normalizes one admin app-report row. The admin payload is read
 * defensively (field-name fallbacks) so a server-side rename never
 * blanks the queue; unknown categories fall back to 'other'.
 */
function normalizeAdminAppReport(raw: Record<string, unknown>): AppReport {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const category = text(raw.reasonCategory ?? raw.category);
  const status = text(raw.status);
  const appSlug = text(raw.appSlug ?? raw.slug);
  return {
    id: typeof raw.id === 'number' ? raw.id : Number(raw.id ?? 0),
    appSlug,
    appNameFa: text(raw.appNameFa ?? raw.nameFa) || appSlug,
    appNameEn: text(raw.appNameEn ?? raw.nameEn),
    reasonCategory: (APP_REPORT_CATEGORIES as string[]).includes(category)
      ? (category as AppReportCategory)
      : 'other',
    details: text(raw.details ?? raw.description),
    status: status === 'confirmed' || status === 'dismissed' ? status : 'pending',
    createdAt: text(raw.createdAt),
    reviewedAt: typeof raw.reviewedAt === 'string' ? raw.reviewedAt : null,
    reporterSignedIn: Boolean(
      raw.reporterSignedIn ?? raw.signedIn ?? raw.reporterUserId ?? raw.userId ?? raw.reporterId ?? raw.accountId,
    ),
  };
}

export async function fetchAdminAppReports(
  token: string,
  status?: AppReportStatus,
): Promise<AppReport[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const data = await request<{ reports?: Array<Record<string, unknown>>; appReports?: Array<Record<string, unknown>> }>(
    `/api/admin/app-reports${query}`,
    { headers: { 'x-admin-token': token } },
  );
  return (data.reports ?? data.appReports ?? []).map(normalizeAdminAppReport);
}

export async function reviewAdminAppReport(
  token: string,
  id: number,
  action: 'confirm' | 'dismiss',
): Promise<AppReport> {
  const data = await request<{ ok: boolean; report: Record<string, unknown> }>(
    `/api/admin/app-reports/${id}/${action}`,
    { method: 'POST', headers: { 'x-admin-token': token } },
  );
  return normalizeAdminAppReport(data.report ?? {});
}

/** Toggle an app's Editor's Choice flag; returns the updated app. */
export async function setAdminEditorChoice(
  token: string,
  slug: string,
  editorChoice: boolean,
): Promise<MarketplaceApp> {
  const data = await request<{ ok: boolean; app: MarketplaceApp }>(
    `/api/admin/apps/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      headers: { 'x-admin-token': token },
      body: JSON.stringify({ editorChoice }),
    },
  );
  return data.app;
}
