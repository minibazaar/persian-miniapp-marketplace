import type {
  AppDetail,
  AppOrigin,
  CategorySummary,
  MarketplaceApp,
  MarketplaceStats,
  PackageId,
  Payment,
  PaymentConfirmResult,
  PaymentModes,
  PromotionPackage,
  ScamCheckResult,
  SortMode,
  StarsInvoiceResult,
  SubmitPayload,
  TonIntentResult,
} from '../types';

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('اتصال به سرور مینی‌بازار برقرار نشد. لطفاً دوباره تلاش کنید.', 0);
  }

  const payload = (await response.json().catch(() => ({}))) as { messageFa?: string };
  if (!response.ok) {
    throw new ApiError(payload.messageFa ?? 'درخواست انجام نشد. لطفاً دوباره تلاش کنید.', response.status);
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

export async function submitApp(payload: SubmitPayload): Promise<{ messageFa: string }> {
  return request<{ messageFa: string }>('/api/submit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function checkScam(username: string): Promise<ScamCheckResult> {
  return request<ScamCheckResult>(`/api/scam-check?username=${encodeURIComponent(username)}`);
}

export async function fetchPackages(): Promise<{ packages: PromotionPackage[]; paymentModes: PaymentModes }> {
  return request<{ packages: PromotionPackage[]; paymentModes: PaymentModes }>('/api/packages');
}

export async function createStarsInvoice(appSlug: string, packageId: PackageId): Promise<StarsInvoiceResult> {
  return request<StarsInvoiceResult>('/api/payments/stars-invoice', {
    method: 'POST',
    body: JSON.stringify({ appSlug, packageId }),
  });
}

export async function createTonIntent(appSlug: string, packageId: PackageId): Promise<TonIntentResult> {
  return request<TonIntentResult>('/api/payments/ton-intent', {
    method: 'POST',
    body: JSON.stringify({ appSlug, packageId }),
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
