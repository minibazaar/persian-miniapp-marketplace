import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { capturePayPalOrder, fetchPaymentsConfig } from '../lib/api';
import type { PayPalCaptureResult } from '../types';

/**
 * PayPal checkout button (JS SDK flow).
 *
 * The SDK flow is used instead of a redirect to the approve URL: the
 * buyer approves in-page, and this component then asks our server to
 * capture — success is shown only after the server verifies the
 * capture (status + EUR amount) and fulfills, mirroring how Stripe
 * success is only trusted after server confirmation. A redirect flow
 * would need return-URL reconciliation for the same guarantee. The
 * server also settles via webhook, so closing the tab mid-approval
 * cannot lose a paid order.
 *
 * The SDK script is loaded once per client ID from
 * GET /api/payments/config (the client ID is public-safe). PayPal
 * has no Persian UI, so fa falls back to en_US; ar uses ar_EG.
 */

interface PayPalButtonsInstance {
  render: (element: HTMLElement) => Promise<void>;
  close: () => Promise<void>;
}

interface PayPalButtonsOptions {
  style?: Record<string, string>;
  createOrder: () => Promise<string>;
  onApprove: (data: { orderID: string }) => Promise<void>;
  onCancel?: () => void;
  onError?: () => void;
}

interface PayPalNamespace {
  Buttons: (options: PayPalButtonsOptions) => PayPalButtonsInstance;
}

const SDK_LOCALES: Record<string, string> = { fa: 'en_US', ar: 'ar_EG', en: 'en_US' };

let sdkPromise: Promise<PayPalNamespace> | null = null;
let sdkKey = '';

function loadPayPalSdk(clientId: string, locale: string): Promise<PayPalNamespace> {
  const key = `${clientId}:${locale}`;
  if (sdkPromise && sdkKey === key) return sdkPromise;
  sdkKey = key;
  sdkPromise = new Promise<PayPalNamespace>((resolve, reject) => {
    const existing = (window as unknown as { paypal?: PayPalNamespace }).paypal;
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement('script');
    script.src =
      `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}` +
      `&currency=EUR&intent=capture&locale=${locale}`;
    script.async = true;
    script.onload = () => {
      const paypal = (window as unknown as { paypal?: PayPalNamespace }).paypal;
      if (paypal) resolve(paypal);
      else reject(new Error('PayPal SDK loaded without a namespace'));
    };
    script.onerror = () => reject(new Error('PayPal SDK failed to load'));
    document.head.appendChild(script);
  });
  return sdkPromise;
}

export interface PayPalCheckoutProps {
  /**
   * Creates the server-side PayPal order (or returns a pre-created
   * one, e.g. from audit-order creation) and resolves with its ID.
   */
  createOrder: () => Promise<{ orderId: string; paymentId?: number }>;
  /** Called after the server captured and fulfilled the payment. */
  onSuccess: (result: PayPalCaptureResult) => void;
  /** Buyer closed the PayPal window without paying. */
  onCancel: () => void;
  /** SDK, create-order, or capture failure (nothing was fulfilled). */
  onError: () => void;
  disabled?: boolean;
}

export function PayPalCheckout({ createOrder, onSuccess, onCancel, onError, disabled = false }: PayPalCheckoutProps) {
  const { t, locale } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ready, setReady] = useState(false);
  // Latest callbacks/payment ID without re-rendering the SDK buttons.
  const callbacksRef = useRef({ createOrder, onSuccess, onCancel, onError });
  callbacksRef.current = { createOrder, onSuccess, onCancel, onError };
  const paymentIdRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    let buttons: PayPalButtonsInstance | null = null;

    void (async () => {
      try {
        const config = await fetchPaymentsConfig();
        if (!config.paypal.enabled || !config.paypal.clientId) {
          if (!cancelled) setLoadFailed(true);
          return;
        }
        const paypal = await loadPayPalSdk(config.paypal.clientId, SDK_LOCALES[locale] ?? 'en_US');
        if (cancelled || !containerRef.current) return;
        buttons = paypal.Buttons({
          style: { layout: 'vertical', color: 'gold', shape: 'rect', label: 'paypal' },
          createOrder: async () => {
            const created = await callbacksRef.current.createOrder();
            paymentIdRef.current = created.paymentId;
            return created.orderId;
          },
          onApprove: async (data) => {
            try {
              const result = await capturePayPalOrder({
                orderId: data.orderID,
                paymentId: paymentIdRef.current,
              });
              callbacksRef.current.onSuccess(result);
            } catch {
              callbacksRef.current.onError();
            }
          },
          onCancel: () => callbacksRef.current.onCancel(),
          onError: () => callbacksRef.current.onError(),
        });
        await buttons.render(containerRef.current);
        if (!cancelled) setReady(true);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      void buttons?.close().catch(() => undefined);
    };
    // Buttons are rendered once per mount; callbacks read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, locale]);

  if (loadFailed) {
    return (
      <p className="notice error" role="alert">
        {t('paypal.loadError')}
      </p>
    );
  }

  return (
    <div className="paypal-checkout">
      {!ready && <p role="status">{t('paypal.loading')}</p>}
      <div ref={containerRef} />
    </div>
  );
}
