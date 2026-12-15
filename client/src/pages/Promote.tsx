import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { PayPalCheckout } from '../components/PayPalCheckout';
import { PricingCards } from '../components/PricingCards';
import { ErrorState, LoadingState } from '../components/States';
import {
  claimPayment,
  createPayPalOrder,
  createStarsInvoice,
  createStripeCheckout,
  createStripePortal,
  createStripeSubscriptionCheckout,
  createTonIntent,
  demoConfirmPayment,
  fetchApps,
  fetchPackages,
  fetchPayment,
  fetchSlots,
  fetchSubscriptions,
} from '../lib/api';
import { useI18n } from '../i18n';
import { formatDateLocale, formatEurLocale, formatNumber, formatStarsLocale, formatTonLocale } from '../lib/format';
import { isTelegramMiniApp, openExternalCheckout } from '../lib/telegram';
import { safeExternalUrl } from '../lib/safety';
import type {
  MarketplaceApp,
  PackageId,
  Payment,
  PaymentMethod,
  PaymentModes,
  PayPalCreateOrderResult,
  PromotionPackage,
  SlotsInfo,
  StarsInvoiceResult,
  StripeCheckoutResult,
  SubscriptionStatusView,
  TonIntentResult,
} from '../types';

type Billing = 'one_off' | 'monthly';

function subMemoKey(appSlug: string, packageId: string): string {
  return `mb-sub-${appSlug}-${packageId}`;
}

function parsePackage(value: string | null): PackageId {
  return value === 'free' || value === 'hero' || value === 'category-top' || value === 'fast-track'
    ? value
    : 'featured';
}

export function PromotePage() {
  const { locale, t, lp, packageName, serverMessage, errorMessage } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [packages, setPackages] = useState<PromotionPackage[]>([]);
  const [slots, setSlots] = useState<SlotsInfo | null>(null);
  const [paymentModes, setPaymentModes] = useState<PaymentModes>({
    starsDemo: true,
    tonDemo: true,
    stripeEnabled: false,
  });
  const stripeReturn = searchParams.get('stripe');
  const stripeBillingReturn = searchParams.get('billing') === 'subscription';
  const [selectedAppSlug, setSelectedAppSlug] = useState(searchParams.get('app') ?? '');
  const [selectedPackage, setSelectedPackage] = useState<PackageId>(parsePackage(searchParams.get('package')));
  const [method, setMethod] = useState<PaymentMethod>('stars');
  const [billing, setBilling] = useState<Billing>(stripeBillingReturn ? 'monthly' : 'one_off');
  const [subscriptions, setSubscriptions] = useState<SubscriptionStatusView[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [starsResult, setStarsResult] = useState<StarsInvoiceResult | null>(null);
  const [tonResult, setTonResult] = useState<TonIntentResult | null>(null);
  const [stripeResult, setStripeResult] = useState<StripeCheckoutResult | null>(null);
  const [paypalResult, setPaypalResult] = useState<PayPalCreateOrderResult | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [walletConnected, setWalletConnected] = useState(false);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([fetchApps({ sort: 'top', supportsPersian: true }), fetchPackages(), fetchSlots().catch(() => null)])
      .then(([appRows, packageData, slotData]) => {
        if (cancelled) return;
        setApps(appRows);
        setPackages(packageData.packages);
        setSlots(slotData);
        setPaymentModes(packageData.paymentModes);
        if (stripeReturn && packageData.paymentModes.stripeEnabled) {
          setMethod('stripe');
        }
        setSelectedAppSlug((current) =>
          appRows.some((app) => app.slug === current) ? current : (appRows[0]?.slug ?? ''),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'promote.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedApp = useMemo(() => apps.find((app) => app.slug === selectedAppSlug), [apps, selectedAppSlug]);
  const selectedPkg = useMemo(() => packages.find((pkg) => pkg.id === selectedPackage), [packages, selectedPackage]);
  const isPaidPackage = selectedPackage !== 'free';
  const subscriptionsAvailable = paymentModes.stripeSubscriptions === true;
  // PayPal is a web checkout surface: inside Telegram, Stars stays the
  // primary rail and the PayPal tab is not shown.
  const paypalAvailable = paymentModes.paypalEnabled === true && !isTelegramMiniApp();
  const monthlyAvailable =
    subscriptionsAvailable && (selectedPkg?.monthlyEurAmount ?? 0) > 0;
  const effectiveBilling: Billing = billing === 'monthly' && monthlyAvailable ? 'monthly' : 'one_off';
  // Subscriptions are card-only; Stars/TON remain one-off methods.
  const effectiveMethod: PaymentMethod = effectiveBilling === 'monthly' ? 'stripe' : method;
  const selectedSubscription = subscriptions.find((sub) => sub.packageId === selectedPackage);
  const subscriptionActive =
    selectedSubscription?.status === 'active' || selectedSubscription?.status === 'past_due';

  // The subscription portal proof now rides an HttpOnly cookie set
  // by the server at checkout creation (15 Dec Medium audit: a memo
  // in localStorage is stealable by any future XSS). Strip any
  // ?memo= from the Stripe return URL immediately and purge the
  // legacy localStorage copy.
  useEffect(() => {
    if (searchParams.has('memo')) {
      const next = new URLSearchParams(searchParams);
      next.delete('memo');
      setSearchParams(next, { replace: true });
    }
    if (selectedAppSlug) {
      try {
        window.localStorage.removeItem(subMemoKey(selectedAppSlug, selectedPackage));
      } catch {
        // Storage unavailable; nothing to purge.
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripeBillingReturn, selectedAppSlug]);

  useEffect(() => {
    if (!subscriptionsAvailable || !selectedAppSlug) {
      setSubscriptions([]);
      return;
    }
    let cancelled = false;
    fetchSubscriptions(selectedAppSlug)
      .then((rows) => {
        if (!cancelled) setSubscriptions(rows);
      })
      .catch(() => {
        if (!cancelled) setSubscriptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [subscriptionsAvailable, selectedAppSlug, payment?.status]);

  const slotNotes = useMemo(() => {
    if (!slots) return undefined;
    const categoryEntry = slots.categoryTop.byCategory.find(
      (entry) => entry.category === selectedApp?.category,
    );
    return {
      hero: { remaining: slots.hero.remaining, limit: slots.hero.limit },
      'category-top': categoryEntry
        ? { remaining: categoryEntry.remaining, limit: slots.categoryTop.limit }
        : undefined,
    };
  }, [slots, selectedApp?.category]);

  const selectedSlotFull =
    (selectedPackage === 'hero' && !!slots && slots.hero.remaining <= 0) ||
    (selectedPackage === 'category-top' &&
      !!slotNotes?.['category-top'] &&
      slotNotes['category-top'].remaining <= 0);

  function resetPaymentState() {
    setStarsResult(null);
    setTonResult(null);
    setStripeResult(null);
    setPaypalResult(null);
    setPayment(null);
    setWalletConnected(false);
    setMessage('');
    setError('');
    setCopied('');
  }

  function chooseApp(slug: string) {
    setSelectedAppSlug(slug);
    resetPaymentState();
  }

  function choosePackage(id: PackageId) {
    setSelectedPackage(id);
    resetPaymentState();
  }

  function chooseMethod(next: PaymentMethod) {
    setMethod(next);
    resetPaymentState();
  }

  function chooseBilling(next: Billing) {
    setBilling(next);
    if (next === 'monthly') setMethod('stripe');
    resetPaymentState();
  }

  // Legacy pre-cookie memo, sent once so the server can migrate it
  // into the HttpOnly cookie; purged after a successful portal call.
  function storedSubMemo(): string {
    if (!selectedApp) return '';
    try {
      return window.localStorage.getItem(subMemoKey(selectedApp.slug, selectedPackage)) ?? '';
    } catch {
      return '';
    }
  }

  async function handleManageSubscription() {
    if (!selectedApp) return;
    const memo = storedSubMemo();
    setWorking(true);
    setError('');
    try {
      const url = await createStripePortal({
        appSlug: selectedApp.slug,
        packageId: selectedPackage,
        memo,
      });
      try {
        window.localStorage.removeItem(subMemoKey(selectedApp.slug, selectedPackage));
      } catch {
        // Already purged.
      }
      openExternalCheckout(url);
    } catch (err) {
      setError(errorMessage(err, 'promote.errPortal'));
    } finally {
      setWorking(false);
    }
  }

  async function handleStars() {
    if (!selectedApp || !isPaidPackage) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await createStarsInvoice({ appSlug: selectedApp.slug, packageId: selectedPackage });
      setStarsResult(result);
      setPayment(result.payment);
      setMessage(serverMessage(result.messageFa));
    } catch (err) {
      setError(errorMessage(err, 'submit.errStarsInvoice'));
    } finally {
      setWorking(false);
    }
  }

  async function handleTon() {
    if (!selectedApp || !isPaidPackage) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await createTonIntent({ appSlug: selectedApp.slug, packageId: selectedPackage });
      setTonResult(result);
      setPayment(result.payment);
      setMessage(serverMessage(result.messageFa));
    } catch (err) {
      setError(errorMessage(err, 'submit.errTonIntent'));
    } finally {
      setWorking(false);
    }
  }

  async function handleStripe() {
    if (!selectedApp || !isPaidPackage) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result =
        effectiveBilling === 'monthly'
          ? await createStripeSubscriptionCheckout({ appSlug: selectedApp.slug, packageId: selectedPackage })
          : await createStripeCheckout({ appSlug: selectedApp.slug, packageId: selectedPackage });
      setStripeResult(result);
      setPayment(result.payment);
      setMessage(serverMessage(result.messageFa));
      openExternalCheckout(result.checkoutUrl);
    } catch (err) {
      setError(errorMessage(err, effectiveBilling === 'monthly' ? 'promote.errSubCheckout' : 'submit.errCardCheckout'));
    } finally {
      setWorking(false);
    }
  }

  async function handleClaim() {
    if (!payment) return;
    setWorking(true);
    setError('');
    try {
      const result = await claimPayment(payment.id);
      setPayment(result.payment);
      setMessage(serverMessage(result.messageFa));
    } catch (err) {
      setError(errorMessage(err, 'promote.errClaim'));
    } finally {
      setWorking(false);
    }
  }

  async function handleDemoConfirm() {
    if (!payment) return;
    setWorking(true);
    setError('');
    try {
      const result = await demoConfirmPayment(payment.id);
      setPayment(result.payment);
      setMessage(serverMessage(result.messageFa));
      if (result.app) {
        setApps((rows) => rows.map((row) => (row.slug === result.app?.slug ? result.app : row)));
      }
      fetchSlots().then(setSlots).catch(() => undefined);
    } catch (err) {
      setError(errorMessage(err, 'submit.errDemoConfirm'));
    } finally {
      setWorking(false);
    }
  }

  async function refreshPayment() {
    if (!payment) return;
    setWorking(true);
    try {
      setPayment(await fetchPayment(payment.id));
    } catch (err) {
      setError(errorMessage(err, 'submit.errRefresh'));
    } finally {
      setWorking(false);
    }
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setCopied('');
    }
  }

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message={t('promote.loading')} />
      </main>
    );
  }

  if (error && apps.length === 0) {
    return (
      <main className="container page-main">
        <ErrorState message={error} />
      </main>
    );
  }

  return (
    <main className="container page-main promote-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('promote.kicker')}</span>
        <h1>{paymentModes.stripeEnabled ? t('promote.titleCard') : t('promote.title')}</h1>
        <p>{paymentModes.stripeEnabled ? t('promote.subtitleCard') : t('promote.subtitle')}</p>
      </div>

      {stripeReturn === 'success' && (
        <div className="notice success" role="status">
          {stripeBillingReturn ? t('promote.stripeSubSuccess') : t('promote.stripeSuccess')}
        </div>
      )}
      {stripeReturn === 'cancel' && (
        <div className="notice error" role="alert">
          {t('promote.stripeCancel')}
        </div>
      )}

      <section className="promote-step">
        <h2>{t('promote.step1')}</h2>
        <label className="app-select-label">
          {t('promote.yourApp')}
          <select value={selectedAppSlug} onChange={(event) => chooseApp(event.target.value)}>
            {apps.map((app) => (
              <option key={app.id} value={app.slug}>
                {app.nameFa} — @{app.username}
              </option>
            ))}
          </select>
        </label>
        {selectedApp && (
          <div className="selected-app-preview">
            <AppCard app={selectedApp} />
          </div>
        )}
      </section>

      <section className="promote-step">
        <h2>{t('promote.step2')}</h2>
        {subscriptionsAvailable && (
          <div className="method-tabs" role="tablist" aria-label={t('promote.billingAria')}>
            <button type="button" className={effectiveBilling === 'one_off' ? 'active' : ''} onClick={() => chooseBilling('one_off')}>
              {t('promote.billingOneOff')}
            </button>
            <button type="button" className={effectiveBilling === 'monthly' ? 'active' : ''} onClick={() => chooseBilling('monthly')}>
              {t('promote.billingMonthly')}
            </button>
          </div>
        )}
        <PricingCards
          packages={packages}
          paymentModes={paymentModes}
          selectedPackage={selectedPackage}
          onSelect={choosePackage}
          slotNotes={slotNotes}
          billing={effectiveBilling}
        />
      </section>

      <section className="promote-step checkout-panel">
        <h2>{t('promote.step3')}</h2>
        {selectedPkg && (
          <p className="checkout-summary">
            {t('promote.summary', { package: packageName(selectedPkg.id, selectedPkg.nameFa), app: selectedApp?.nameFa ?? '' })}
            {effectiveBilling === 'monthly' ? (
              <>{' '}<strong dir="ltr">{formatEurLocale(locale, selectedPkg.monthlyEurAmount ?? 0, t('common.free'))}{t('pkg.perMonth')}</strong></>
            ) : (
              <>
                {' '}<strong>{formatStarsLocale(locale, selectedPkg.starsAmount, t('common.free'))}</strong>{t('submit.fastTrackOr')}<strong dir="ltr">{formatTonLocale(locale, selectedPkg.tonAmount, t('common.free'))}</strong>
                {(paymentModes.stripeEnabled || paypalAvailable) && selectedPkg.eurAmount > 0 && (
                  <>{t('submit.fastTrackOr')}<strong dir="ltr">{formatEurLocale(locale, selectedPkg.eurAmount, t('common.free'))}</strong></>
                )}
              </>
            )}
          </p>
        )}

        {subscriptionsAvailable && selectedSubscription && (
          <div className="payment-box">
            <h3>{t('promote.subStatusTitle')}</h3>
            <p>
              {selectedSubscription.status === 'canceled'
                ? t('promote.subCanceled', {
                    date: selectedSubscription.currentPeriodEnd
                      ? formatDateLocale(locale, selectedSubscription.currentPeriodEnd)
                      : '',
                  })
                : selectedSubscription.status === 'past_due'
                  ? t('promote.subPastDue')
                  : t('promote.subActiveUntil', {
                      date: selectedSubscription.currentPeriodEnd
                        ? formatDateLocale(locale, selectedSubscription.currentPeriodEnd)
                        : '',
                    })}
              {selectedSubscription.cancelAtPeriodEnd && selectedSubscription.status === 'active' && (
                <> {t('promote.subCancelAtPeriodEnd')}</>
              )}
            </p>
            {subscriptionActive && (
              <button className="button button-secondary" type="button" onClick={handleManageSubscription} disabled={working}>
                {t('promote.subManage')}
              </button>
            )}
          </div>
        )}

        {!isPaidPackage ? (
          <div className="notice success">
            {t('promote.freeNotice')}
            {' '}<Link to={lp('/submit')}>{t('promote.goSubmit')}</Link>
          </div>
        ) : selectedSlotFull ? (
          <div className="notice error" role="alert">{t('promote.slotFull')}</div>
        ) : (
          <>
            {effectiveBilling !== 'monthly' && (
              <div className="method-tabs" role="tablist" aria-label={t('promote.methodAria')}>
                <button type="button" className={method === 'stars' ? 'active' : ''} onClick={() => chooseMethod('stars')}>
                  {t('submit.payStarsTab')}
                </button>
                <button type="button" className={method === 'ton' ? 'active' : ''} onClick={() => chooseMethod('ton')}>
                  {t('submit.payTonTab')}
                </button>
                {paymentModes.stripeEnabled && (
                  <button type="button" className={method === 'stripe' ? 'active' : ''} onClick={() => chooseMethod('stripe')}>
                    {t('submit.payCardTab')}
                  </button>
                )}
                {paypalAvailable && (
                  <button type="button" className={method === 'paypal' ? 'active' : ''} onClick={() => chooseMethod('paypal')}>
                    {t('submit.payPayPalTab')}
                  </button>
                )}
              </div>
            )}

            {error && <div className="notice error" role="alert">{error}</div>}
            {message && <div className="notice success" role="status">{message}</div>}

            {effectiveMethod === 'stars' && (
              <div className="payment-box">
                <h3>{t('submit.starsTitle')}</h3>
                <p>
                  {t('promote.amount')} <strong>{selectedPkg ? formatStarsLocale(locale, selectedPkg.starsAmount, t('common.free')) : ''}</strong>
                  {paymentModes.starsDemo ? t('promote.starsDemoNote') : t('promote.starsRealNote')}
                </p>
                {!starsResult && (
                  <button className="button button-primary" type="button" onClick={handleStars} disabled={working}>
                    {working ? t('submit.starsCreating') : t('submit.starsCreate')}
                  </button>
                )}
                {starsResult && (
                  <div className="payment-result">
                    <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, starsResult.payment.id)}</strong></p>
                    {starsResult.demo ? (
                      <>
                        <p>{t('submit.demoInvoiceRef')} <code dir="ltr">{starsResult.invoiceRef}</code></p>
                        <button className="button button-primary" type="button" onClick={handleDemoConfirm} disabled={working || payment?.status === 'paid'}>
                          {payment?.status === 'paid' ? t('promote.demoPaid') : t('submit.demoComplete')}
                        </button>
                      </>
                    ) : (
                      <>
                        <a className="button button-primary" href={safeExternalUrl(starsResult.invoiceLink, { telegramOnly: true }) ?? '#'} target="_blank" rel="noreferrer">
                          {t('submit.openTelegramPay')}
                        </a>
                        <button className="button button-secondary" type="button" onClick={refreshPayment} disabled={working}>
                          {t('submit.checkStatus')}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {effectiveMethod === 'ton' && (
              <div className="payment-box">
                <h3>{t('submit.tonTitle')}</h3>
                <p>
                  {t('promote.amount')} <strong dir="ltr">{selectedPkg ? formatTonLocale(locale, selectedPkg.tonAmount, t('common.free')) : ''}</strong>
                  {paymentModes.tonDemo ? t('promote.tonDemoNote') : t('promote.tonRealNote')}
                </p>
                {!tonResult && (
                  <button className="button button-primary" type="button" onClick={handleTon} disabled={working}>
                    {working ? t('submit.tonCreating') : t('submit.tonCreate')}
                  </button>
                )}
                {tonResult && (
                  <div className="payment-result">
                    <div className="payment-field">
                      <span>{t('submit.walletAddress')}</span>
                      <code dir="ltr">{tonResult.walletAddress}</code>
                      <button type="button" onClick={() => copyText(tonResult.walletAddress, 'address')}>{t('submit.copy')}</button>
                    </div>
                    <div className="payment-field">
                      <span>{t('submit.exactAmount')}</span>
                      <code dir="ltr">{tonResult.amountTon} TON ({tonResult.amountNano} nanoTON)</code>
                      <button type="button" onClick={() => copyText(String(tonResult.amountTon), 'amount')}>{t('submit.copy')}</button>
                    </div>
                    <div className="payment-field">
                      <span>{t('submit.memo')}</span>
                      <code dir="ltr">{tonResult.memo}</code>
                      <button type="button" onClick={() => copyText(tonResult.memo, 'memo')}>{t('submit.copy')}</button>
                    </div>
                    {copied && <p className="copy-note">{t('submit.copied')}</p>}

                    <div className="ton-actions">
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => setWalletConnected(true)}
                        disabled={walletConnected}
                      >
                        {walletConnected ? t('promote.walletConnected') : t('promote.connectWallet')}
                      </button>
                      <button className="button button-primary" type="button" onClick={handleClaim} disabled={working || payment?.status === 'paid'}>
                        {t('promote.iPaid')}
                      </button>
                      {tonResult.demo && (
                        <button className="button button-outline" type="button" onClick={handleDemoConfirm} disabled={working || payment?.status === 'paid'}>
                          {t('submit.demoConfirm')}
                        </button>
                      )}
                    </div>
                    <p className="payment-status">
                      {t('promote.statusLabel')} {payment?.status === 'paid' ? t('promote.statusPaid') : payment?.claimedAt ? t('promote.statusReview') : t('promote.statusPending')}
                    </p>
                  </div>
                )}
              </div>
            )}

            {effectiveMethod === 'stripe' && paymentModes.stripeEnabled && (
              <div className="payment-box">
                <h3>{effectiveBilling === 'monthly' ? t('promote.subTitle') : t('submit.cardTitle')}</h3>
                <p>
                  {t('promote.amount')}{' '}
                  <strong dir="ltr">
                    {selectedPkg
                      ? effectiveBilling === 'monthly'
                        ? `${formatEurLocale(locale, selectedPkg.monthlyEurAmount ?? 0, t('common.free'))}${t('pkg.perMonth')}`
                        : formatEurLocale(locale, selectedPkg.eurAmount, t('common.free'))
                      : ''}
                  </strong>
                  {effectiveBilling === 'monthly' ? t('promote.subNote') : t('submit.cardNote')}
                </p>
                {effectiveBilling === 'monthly' && subscriptionActive ? (
                  <div className="notice success">{t('promote.subAlready')}</div>
                ) : !stripeResult ? (
                  <button className="button button-primary" type="button" onClick={handleStripe} disabled={working}>
                    {working
                      ? effectiveBilling === 'monthly'
                        ? t('promote.subCreating')
                        : t('submit.cardCreating')
                      : effectiveBilling === 'monthly'
                        ? t('promote.subContinue')
                        : t('submit.cardContinue')}
                  </button>
                ) : null}
                {stripeResult && (
                  <div className="payment-result">
                    <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, stripeResult.payment.id)}</strong></p>
                    <p className="payment-status">
                      {t('promote.statusLabel')} {payment?.status === 'paid' ? t('promote.statusPaid') : t('promote.cardStatusPending')}
                    </p>
                    <a className="button button-primary" href={safeExternalUrl(stripeResult.checkoutUrl) ?? '#'} target="_blank" rel="noreferrer">
                      {t('submit.cardOpenCheckout')}
                    </a>
                    <button className="button button-secondary" type="button" onClick={refreshPayment} disabled={working}>
                      {t('submit.checkStatus')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {effectiveMethod === 'paypal' && paypalAvailable && (
              <div className="payment-box">
                <h3>{t('submit.paypalTitle')}</h3>
                <p>
                  {t('promote.amount')}{' '}
                  <strong dir="ltr">
                    {selectedPkg ? formatEurLocale(locale, selectedPkg.eurAmount, t('common.free')) : ''}
                  </strong>
                  {t('submit.paypalNote')}
                </p>
                {payment?.status !== 'paid' && (
                  <PayPalCheckout
                    createOrder={async () => {
                      if (!selectedApp) throw new Error('no app selected');
                      const result = await createPayPalOrder({
                        appSlug: selectedApp.slug,
                        packageId: selectedPackage,
                      });
                      setPaypalResult(result);
                      setPayment(result.payment);
                      return { orderId: result.orderId, paymentId: result.payment.id };
                    }}
                    onSuccess={(result) => {
                      setPayment(result.payment);
                      setMessage(t('submit.paypalSuccess'));
                      setError('');
                      if (result.app) {
                        setApps((rows) => rows.map((row) => (row.slug === result.app?.slug ? result.app : row)));
                      }
                      fetchSlots().then(setSlots).catch(() => undefined);
                    }}
                    onCancel={() => setError(t('submit.paypalCancelled'))}
                    onError={() => setError(t('submit.paypalError'))}
                  />
                )}
                {paypalResult && (
                  <div className="payment-result">
                    <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, paypalResult.payment.id)}</strong></p>
                    <p className="payment-status">
                      {t('promote.statusLabel')} {payment?.status === 'paid' ? t('promote.statusPaid') : t('promote.cardStatusPending')}
                    </p>
                    <button className="button button-secondary" type="button" onClick={refreshPayment} disabled={working}>
                      {t('submit.checkStatus')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {payment?.status === 'paid' && selectedApp && (
              <div className="notice success">
                {t('promote.applied')} <Link to={lp(`/app/${selectedApp.slug}`)}>{t('promote.viewApp')}</Link>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
