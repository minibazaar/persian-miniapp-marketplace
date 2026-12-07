import { randomUUID } from 'node:crypto';
import type { Config } from './config.js';
import type { AppRow, PromotionPackage } from './types.js';

export const DEMO_TON_WALLET_ADDRESS = 'DEMO_TON_WALLET_ADDRESS_NOT_FOR_PAYMENT';

export function makePaymentMemo(appSlug: string, packageId: string, method: string): string {
  return `MB-${method.toUpperCase()}-${appSlug}-${packageId}-${randomUUID().slice(0, 8)}`;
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
  return {
    title: `MiniBazaar ${pkg.id}`.slice(0, 32),
    description: `${pkg.nameFa} برای «${app.nameFa}» در مینی‌بازار`.slice(0, 255),
    payload: memo.slice(0, 128),
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: `${pkg.nameFa} — ${app.nameFa}`.slice(0, 64), amount: pkg.starsAmount }],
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
