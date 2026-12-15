import { useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { PayPalCheckout } from './PayPalCheckout';
import { ApiError, createAuditOrder, fetchAuditOrder, fetchAuditPricing, verifyAuditTon } from '../lib/api';
import { formatEurLocale, formatNumber } from '../lib/format';
import { isTelegramMiniApp, openExternalCheckout } from '../lib/telegram';
import { safeExternalUrl } from '../lib/safety';
import type { AuditCurrency, AuditOrder, AuditOrderResult, AuditPricing, AuditTier } from '../types';

/** EUR fallback while the order API is not deployed / Stripe Checkout
 * is not configured server-side: the existing Stripe Payment Link. */
export const AUDIT_PAYMENT_LINK = 'https://buy.stripe.com/14AdR86kQdHmgJh5ol3cc01';

/** Static fallback mirroring server AUDIT_PACKAGE (packages.ts):
 * €49 = 2,500 Stars = 15 TON at the house ratios. Shown until
 * GET /api/audit/pricing answers (and if it 404s pre-deploy). */
const FALLBACK_PRICING: AuditPricing = {
  ok: true,
  eurAmount: 4900,
  starsAmount: 2500,
  tonAmount: 15,
  basis: '',
  tiers: {
    standard: {
      id: 'audit',
      eurAmount: 4900,
      starsAmount: 2500,
      tonAmount: 15,
      basis: '',
      scope: [
        'bot_identity_and_token_hygiene',
        'initdata_validation',
        'payment_flow_review',
        'scam_pattern_scan',
        'privacy_and_permissions',
        'written_report_with_fixes',
      ],
    },
    advanced: {
      id: 'audit-advanced',
      eurAmount: 12900,
      starsAmount: 6800,
      tonAmount: 41,
      basis: '',
      scope: [
        'bot_identity_and_token_hygiene',
        'initdata_validation',
        'payment_flow_review',
        'scam_pattern_scan',
        'privacy_and_permissions',
        'written_report_with_fixes',
        'deeper_server_side_review',
        'api_security_review',
        'payment_flow_testing',
        'remediation_guidance',
      ],
    },
  },
  paymentModes: { starsDemo: false, tonDemo: false, stripeEnabled: false, paypalEnabled: false },
};

export function scopeLabel(t: (key: MessageKey) => string, scopeKey: string): string {
  const label = t(`audit.scope.${scopeKey}` as MessageKey);
  return label.startsWith('audit.scope.') ? scopeKey : label;
}

const ORDER_STORAGE_KEY = 'mb_audit_order';

const STATUS_KEYS: Record<AuditOrder['status'], MessageKey> = {
  pending: 'audit.statusPending',
  paid: 'audit.statusPaid',
  failed: 'audit.statusFailed',
};

function savedOrder(): { id: string; memo: string } {
  try {
    // Memo is a proof-of-purchase credential: sessionStorage only
    // (15 Dec Medium audit), and purge any legacy localStorage copy.
    window.localStorage.removeItem(ORDER_STORAGE_KEY);
    const raw = window.sessionStorage.getItem(ORDER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: number; memo?: string };
      if (parsed.id && parsed.memo) return { id: String(parsed.id), memo: parsed.memo };
    }
  } catch {
    /* storage unavailable */
  }
  return { id: '', memo: '' };
}

function CopyButton({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button button-ghost audit-copy-btn"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? t('audit.copied') : t('audit.copy')}
    </button>
  );
}

/**
 * Audit order flow (G-client): price options €49 / 2,500 Stars /
 * 15 TON, order creation via POST /api/audit/orders, Stars invoice
 * link / TON payment instructions with memo / EUR Stripe Checkout,
 * and order-status lookup by id + memo. Degrades honestly while the
 * server deploy is pending: prices stay visible, submit is disabled
 * with an explanation, and the EUR Payment Link remains available.
 */
export function AuditOrderForm() {
  const { t, locale } = useI18n();
  const [pricing, setPricing] = useState<AuditPricing>(FALLBACK_PRICING);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [currency, setCurrency] = useState<AuditCurrency>('stars');
  const [tier, setTier] = useState<AuditTier>('standard');
  const [target, setTarget] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [eurFallback, setEurFallback] = useState(false);
  const [paypalPaid, setPaypalPaid] = useState(false);
  const [result, setResult] = useState<AuditOrderResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [statusId, setStatusId] = useState(() => savedOrder().id);
  const [statusMemo, setStatusMemo] = useState(() => savedOrder().memo);
  const [statusOrder, setStatusOrder] = useState<AuditOrder | null>(null);
  const [statusError, setStatusError] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchAuditPricing()
      .then((data) => {
        if (cancelled) return;
        setPricing(data);
        setAvailable(true);
      })
      .catch(() => {
        // 404 until the Render deploy lands (or server unreachable):
        // keep the static prices, disable ordering honestly.
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const eur = (cents: number) => formatEurLocale(locale, cents, '€49');
  const tierPricing = pricing.tiers?.[tier] ?? {
    eurAmount: pricing.eurAmount,
    starsAmount: pricing.starsAmount,
    tonAmount: pricing.tonAmount,
    scope: [] as string[],
  };
  const advancedCardUnavailable =
    tier === 'advanced' && pricing.paymentModes.stripeAdvancedEnabled !== true;
  // PayPal is a web checkout surface: inside Telegram, Stars stays primary.
  const paypalAvailable = pricing.paymentModes.paypalEnabled === true && !isTelegramMiniApp();
  const currencyOptions: AuditCurrency[] = paypalAvailable
    ? ['stars', 'ton', 'eur', 'paypal']
    : ['stars', 'ton', 'eur'];
  const priceLabel: Record<AuditCurrency, string> = {
    eur: eur(tierPricing.eurAmount),
    paypal: eur(tierPricing.eurAmount),
    stars: `${formatNumber(locale, tierPricing.starsAmount)} ⭐`,
    ton: `${formatNumber(locale, tierPricing.tonAmount)} TON`,
  };
  const currencyLabel: Record<AuditCurrency, MessageKey> = {
    stars: 'audit.payStars',
    ton: 'audit.payTon',
    eur: 'audit.payEur',
    paypal: 'audit.payPayPal',
  };

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!target.trim()) {
      setError(t('audit.errTarget'));
      return;
    }
    setSubmitting(true);
    setError('');
    setEurFallback(false);
    setPaypalPaid(false);
    try {
      const created = await createAuditOrder({
        currency,
        tier,
        target: target.trim(),
        contact: contact.trim() || undefined,
        note: note.trim() || undefined,
      });
      setResult(created);
      setStatusId(String(created.order.id));
      setStatusMemo(created.order.memo);
      setStatusOrder(created.order);
      try {
        window.sessionStorage.setItem(
          ORDER_STORAGE_KEY,
          JSON.stringify({ id: created.order.id, memo: created.order.memo }),
        );
      } catch {
        /* storage unavailable */
      }
      if (created.checkoutUrl) {
        openExternalCheckout(created.checkoutUrl);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setAvailable(false);
      } else if (err instanceof ApiError && err.code === 'invalid_target') {
        setError(t('audit.errTarget'));
      } else if (err instanceof ApiError && err.code === 'stripe_not_configured') {
        setEurFallback(true);
      } else if (err instanceof ApiError && err.code === 'checkout_unavailable') {
        setError(t('audit.cardUnavailableAdvanced'));
      } else if (err instanceof ApiError && err.code === 'paypal_not_configured') {
        setError(t('audit.paypalUnavailable'));
      } else {
        setError(t('audit.errGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyTon() {
    if (!result) return;
    setVerifying(true);
    try {
      const order = await verifyAuditTon(result.order.id, result.order.memo);
      setStatusOrder(order);
      setResult({ ...result, order });
    } catch {
      setError(t('audit.errGeneric'));
    } finally {
      setVerifying(false);
    }
  }

  async function handleStatusCheck(event: FormEvent) {
    event.preventDefault();
    const id = Number.parseInt(statusId, 10);
    if (!Number.isInteger(id) || id <= 0 || !statusMemo.trim()) {
      setStatusError(t('audit.statusNotFound'));
      return;
    }
    setStatusBusy(true);
    setStatusError('');
    try {
      setStatusOrder(await fetchAuditOrder(id, statusMemo.trim()));
    } catch {
      setStatusOrder(null);
      setStatusError(t('audit.statusNotFound'));
    } finally {
      setStatusBusy(false);
    }
  }

  return (
    <div className="audit-order" id="audit-order">
      <h3>{t('audit.orderTitle')}</h3>
      <p>{t('audit.orderText')}</p>

      <div className="audit-tier-options" role="radiogroup" aria-label={t('audit.scopeTitle')}>
        {(['standard', 'advanced'] as AuditTier[]).map((option) => {
          const optionPricing = pricing.tiers?.[option];
          return (
            <label
              key={option}
              className={tier === option ? 'audit-tier-option selected' : 'audit-tier-option'}
            >
              <input
                type="radio"
                name="audit-tier"
                value={option}
                checked={tier === option}
                onChange={() => setTier(option)}
                disabled={available === false}
              />
              <span className="audit-tier-head">
                <strong>{t(option === 'advanced' ? 'audit.tierAdvanced' : 'audit.tierStandard')}</strong>
                <strong dir="ltr">{eur(optionPricing?.eurAmount ?? pricing.eurAmount)}</strong>
              </span>
              <span>{t(option === 'advanced' ? 'audit.tierAdvancedText' : 'audit.tierStandardText')}</span>
              <span className="audit-tier-prices" dir="ltr">
                {formatNumber(locale, optionPricing?.starsAmount ?? pricing.starsAmount)} ⭐ ·{' '}
                {formatNumber(locale, optionPricing?.tonAmount ?? pricing.tonAmount)} TON
              </span>
            </label>
          );
        })}
      </div>
      {tierPricing.scope.length > 0 && (
        <div className="audit-scope-box">
          <strong>{t('audit.scopeTitle')}</strong>
          <ul>
            {tierPricing.scope.map((scopeKey) => (
              <li key={scopeKey}>{scopeLabel(t, scopeKey)}</li>
            ))}
          </ul>
          <p>{t('audit.certificateScopeNote')}</p>
        </div>
      )}

      <div className="audit-price-options" role="radiogroup" aria-label={t('audit.orderTitle')}>
        {currencyOptions.map((option) => (
          <label key={option} className={currency === option ? 'audit-price-option selected' : 'audit-price-option'}>
            <input
              type="radio"
              name="audit-currency"
              value={option}
              checked={currency === option}
              onChange={() => setCurrency(option)}
              disabled={available === false || (option === 'eur' && advancedCardUnavailable)}
            />
            <span>{t(currencyLabel[option])}</span>
            <strong dir="ltr">{priceLabel[option]}</strong>
          </label>
        ))}
      </div>
      {advancedCardUnavailable && <p className="audit-price-note">{t('audit.cardUnavailableAdvanced')}</p>}
      <p className="audit-price-note">{t('audit.priceOptionsNote')}</p>

      {available === false ? (
        <div className="audit-order-unavailable">
          <p role="note">{t('audit.orderUnavailable')}</p>
          <a className="button button-primary" href={AUDIT_PAYMENT_LINK}>
            {t('audit.orderEurFallback')}
          </a>
        </div>
      ) : (
        <form className="audit-order-form" onSubmit={handleSubmit}>
          <label htmlFor="audit-target">{t('audit.orderTarget')}</label>
          <input
            id="audit-target"
            dir="ltr"
            required
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder={t('audit.orderTargetPh')}
          />
          <label htmlFor="audit-contact">{t('audit.orderContact')}</label>
          <input
            id="audit-contact"
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            autoComplete="email"
          />
          <label htmlFor="audit-note">{t('audit.orderNote')}</label>
          <textarea id="audit-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {eurFallback && (
            <div className="audit-order-unavailable">
              <p role="note">{t('audit.orderUnavailable')}</p>
              <a className="button button-primary" href={AUDIT_PAYMENT_LINK}>
                {t('audit.orderEurFallback')}
              </a>
            </div>
          )}
          <button className="button button-primary" type="submit" disabled={submitting || available === null}>
            {submitting ? t('audit.orderSubmitting') : t('audit.orderSubmit')}
          </button>
        </form>
      )}

      {result && (
        <div className="audit-order-result" role="status">
          <p>
            <strong>{t('audit.orderCreated', { id: formatNumber(locale, result.order.id) })}</strong>
          </p>
          {result.order.tier && (
            <p>
              {t('audit.orderTier', {
                tier: t(result.order.tier === 'advanced' ? 'audit.tierAdvanced' : 'audit.tierStandard'),
              })}
            </p>
          )}
          {result.order.currency === 'stars' &&
            (result.invoiceLink ? (
              <a className="button button-primary" href={safeExternalUrl(result.invoiceLink, { telegramOnly: true }) ?? '#'} target="_blank" rel="noopener noreferrer">
                {t('audit.starsPayCta')}
              </a>
            ) : (
              <p role="note">{t('audit.starsDemo')}</p>
            ))}
          {result.order.currency === 'ton' && result.walletAddress && (
            <div className="audit-ton-instructions">
              <p>{t('audit.tonInstructions', { amount: formatNumber(locale, result.amountTon ?? pricing.tonAmount) })}</p>
              <p>
                {t('audit.tonAddress')}: <code dir="ltr">{result.walletAddress}</code>{' '}
                <CopyButton value={result.walletAddress} />
              </p>
              <p>
                {t('audit.tonMemo')}: <code dir="ltr">{result.memo ?? result.order.memo}</code>{' '}
                <CopyButton value={result.memo ?? result.order.memo} />
              </p>
              {result.demo ? (
                <p role="note">{t('audit.tonDemo')}</p>
              ) : (
                <button type="button" className="button button-primary" onClick={() => void handleVerifyTon()} disabled={verifying}>
                  {t('audit.tonVerify')}
                </button>
              )}
            </div>
          )}
          {result.order.currency === 'eur' && result.checkoutUrl && <p>{t('audit.eurRedirect')}</p>}
          {result.order.currency === 'paypal' && result.paypal && (
            paypalPaid ? (
              <p className="notice success" role="status">
                {t('audit.paypalSuccess')}
              </p>
            ) : (
              <div className="audit-paypal">
                <p>{t('audit.paypalComplete')}</p>
                <PayPalCheckout
                  createOrder={async () => ({
                    orderId: result.paypal?.orderId ?? '',
                    paymentId: result.order.paymentId,
                  })}
                  onSuccess={(capture) => {
                    setPaypalPaid(true);
                    setError('');
                    if (capture.order) {
                      setStatusOrder(capture.order);
                      setResult({ ...result, order: capture.order });
                    } else {
                      void fetchAuditOrder(result.order.id, result.order.memo)
                        .then((order) => {
                          setStatusOrder(order);
                          setResult({ ...result, order });
                        })
                        .catch(() => undefined);
                    }
                  }}
                  onCancel={() => setError(t('submit.paypalCancelled'))}
                  onError={() => setError(t('audit.paypalError'))}
                />
              </div>
            )
          )}
          <p className="audit-status-note">{t('audit.statusSaveNote')}</p>
        </div>
      )}

      <form className="audit-status-form" onSubmit={handleStatusCheck}>
        <h4>{t('audit.statusTitle')}</h4>
        <div className="audit-status-row">
          <label htmlFor="audit-status-id">{t('audit.statusId')}</label>
          <input
            id="audit-status-id"
            dir="ltr"
            inputMode="numeric"
            value={statusId}
            onChange={(event) => setStatusId(event.target.value)}
          />
          <label htmlFor="audit-status-memo">{t('audit.statusMemo')}</label>
          <input
            id="audit-status-memo"
            dir="ltr"
            value={statusMemo}
            onChange={(event) => setStatusMemo(event.target.value)}
          />
          <button className="button button-secondary" type="submit" disabled={statusBusy}>
            {t('audit.statusCheck')}
          </button>
        </div>
        {statusError && (
          <p className="notice error" role="alert">
            {statusError}
          </p>
        )}
        {statusOrder && (
          <p className={`audit-status-result status-${statusOrder.status}`} role="status">
            {t(STATUS_KEYS[statusOrder.status])} · {t('audit.orderCreated', { id: formatNumber(locale, statusOrder.id) })}{' '}
            <span dir="ltr">{statusOrder.target}</span>
            {statusOrder.tier
              ? ` · ${t('audit.orderTier', {
                  tier: t(statusOrder.tier === 'advanced' ? 'audit.tierAdvanced' : 'audit.tierStandard'),
                })}`
              : ''}
          </p>
        )}
      </form>
    </div>
  );
}
