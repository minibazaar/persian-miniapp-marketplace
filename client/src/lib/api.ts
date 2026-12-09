import type {
  AppDetail,
  AppOrigin,
  CategorySummary,
  DevApp,
  DevEditPayload,
  DevEditResult,
  FastTrackPricing,
  MarketplaceApp,
  MarketplaceStats,
  Payment,
  PaymentConfirmResult,
  PaymentModes,
  PaymentTarget,
  PromotionPackage,
  ReviewPayload,
  ReviewsResult,
  ReviewSubmitResult,
  ScamCheckResult,
  SlotsInfo,
  SortMode,
  StarsInvoiceResult,
  StripeCheckoutResult,
  SubmitPayload,
  SubmitResult,
  TonIntentResult,
} from '../types';
import { getTelegramInitData } from './telegram';

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  // Inside Telegram, every API call carries the signed initData so the
  // server can attribute reviews/submissions and authorize dev edits.
  const initData = getTelegramInitData();
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(initData ? { 'x-telegram-init-data': initData } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('اتصال به سرور مینی‌بازار برقرار نشد. لطفاً دوباره تلاش کنید.', 0);
  }

  const payload = (await response.json().catch(() => ({}))) as { messageFa?: string; error?: string };
  if (!response.ok) {
    throw new ApiError(
      payload.messageFa ?? 'درخواست انجام نشد. لطفاً دوباره تلاش کنید.',
      response.status,
      payload.error,
    );
  }
  return payload as T;
}

export async function fetchApps(options: {
  search?: string;
  category?: string;
  sort?: SortMode;
  supportsPersian?: boolean;
  origin?: AppOrigin;
} = {}): Promise<MarketplaceApp[]> {
  const params = new URLSearchParams();
  if (options.search) params.set('search', options.search);
  if (options.category) params.set('category', options.category);
  if (options.sort) params.set('sort', options.sort);
  if (options.supportsPersian) params.set('supportsPersian', 'true');
  if (options.origin) params.set('origin', options.origin);
  const query = params.toString();
  const data = await request<{ apps: MarketplaceApp[] }>(`/api/apps${query ? `?${query}` : ''}`);
  return data.apps;
}

export async function fetchApp(slug: string): Promise<AppDetail> {
  const data = await request<{ app: AppDetail }>(`/api/apps/${encodeURIComponent(slug)}`);
  return data.app;
}

export async function upvoteApp(slug: string): Promise<number> {
  const data = await request<{ upvotes: number }>(`/api/apps/${encodeURIComponent(slug)}/upvote`, {
    method: 'POST',
  });
  return data.upvotes;
}

export async function fetchCategories(supportsPersian = false): Promise<CategorySummary[]> {
  const data = await request<{ categories: CategorySummary[] }>(
    `/api/categories${supportsPersian ? '?supportsPersian=true' : ''}`,
  );
  return data.categories;
}

export async function fetchStats(): Promise<MarketplaceStats> {
  return request<MarketplaceStats>('/api/stats');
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

export async function fetchReviews(slug: string): Promise<ReviewsResult> {
  return request<ReviewsResult>(`/api/apps/${encodeURIComponent(slug)}/reviews`);
}

export async function postReview(slug: string, payload: ReviewPayload): Promise<ReviewSubmitResult> {
  return request<ReviewSubmitResult>(`/api/apps/${encodeURIComponent(slug)}/reviews`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchDevApps(): Promise<DevApp[]> {
  const data = await request<{ apps: DevApp[] }>('/api/dev/apps');
  return data.apps;
}

export async function patchDevApp(slug: string, payload: DevEditPayload): Promise<DevEditResult> {
  return request<DevEditResult>(`/api/dev/apps/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
