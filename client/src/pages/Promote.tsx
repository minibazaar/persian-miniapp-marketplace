import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { PricingCards } from '../components/PricingCards';
import { ErrorState, LoadingState } from '../components/States';
import {
  claimPayment,
  createStarsInvoice,
  createStripeCheckout,
  createTonIntent,
  demoConfirmPayment,
  fetchApps,
  fetchPackages,
  fetchPayment,
  fetchSlots,
} from '../lib/api';
import { formatEur, formatFaNumber, formatStars, formatTon } from '../lib/format';
import { openExternalCheckout } from '../lib/telegram';
import type {
  MarketplaceApp,
  PackageId,
  Payment,
  PaymentMethod,
  PaymentModes,
  PromotionPackage,
  SlotsInfo,
  StarsInvoiceResult,
  StripeCheckoutResult,
  TonIntentResult,
} from '../types';

function parsePackage(value: string | null): PackageId {
  return value === 'free' || value === 'verified' || value === 'hero' || value === 'category-top'
    ? value
    : 'featured';
}

export function PromotePage() {
  const [searchParams] = useSearchParams();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [packages, setPackages] = useState<PromotionPackage[]>([]);
  const [slots, setSlots] = useState<SlotsInfo | null>(null);
  const [paymentModes, setPaymentModes] = useState<PaymentModes>({
    starsDemo: true,
    tonDemo: true,
    stripeEnabled: false,
  });
  const stripeReturn = searchParams.get('stripe');
  const [selectedAppSlug, setSelectedAppSlug] = useState(searchParams.get('app') ?? '');
  const [selectedPackage, setSelectedPackage] = useState<PackageId>(parsePackage(searchParams.get('package')));
  const [method, setMethod] = useState<PaymentMethod>('stars');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [starsResult, setStarsResult] = useState<StarsInvoiceResult | null>(null);
  const [tonResult, setTonResult] = useState<TonIntentResult | null>(null);
  const [stripeResult, setStripeResult] = useState<StripeCheckoutResult | null>(null);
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
        if (!cancelled) setError(err instanceof Error ? err.message : 'صفحه ارتقا بارگذاری نشد.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedApp = useMemo(() => apps.find((app) => app.slug === selectedAppSlug), [apps, selectedAppSlug]);
  const selectedPkg = useMemo(() => packages.find((pkg) => pkg.id === selectedPackage), [packages, selectedPackage]);
  const isPaidPackage = selectedPackage !== 'free';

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

  async function handleStars() {
    if (!selectedApp || !isPaidPackage) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await createStarsInvoice({ appSlug: selectedApp.slug, packageId: selectedPackage });
      setStarsResult(result);
      setPayment(result.payment);
      setMessage(result.messageFa);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ساخت فاکتور استارز انجام نشد.');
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
      setMessage(result.messageFa);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ساخت درخواست پرداخت TON انجام نشد.');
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
      const result = await createStripeCheckout({ appSlug: selectedApp.slug, packageId: selectedPackage });
      setStripeResult(result);
      setPayment(result.payment);
      setMessage(result.messageFa);
      openExternalCheckout(result.checkoutUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ساخت صفحه پرداخت کارت انجام نشد.');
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
      setMessage(result.messageFa);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت پرداخت انجام نشد.');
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
      setMessage(result.messageFa);
      if (result.app) {
        setApps((rows) => rows.map((row) => (row.slug === result.app?.slug ? result.app : row)));
      }
      fetchSlots().then(setSlots).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تأیید نمایشی پرداخت انجام نشد.');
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
      setError(err instanceof Error ? err.message : 'به‌روزرسانی وضعیت پرداخت انجام نشد.');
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
        <LoadingState message="در حال آماده‌سازی صفحه ارتقای اپ…" />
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
        <span className="section-kicker">ارتقای اپ</span>
        <h1>{paymentModes.stripeEnabled ? 'اپت را با استارز، TON یا کارت ارتقا بده' : 'اپت را با استارز یا TON ارتقا بده'}</h1>
        <p>
          {paymentModes.stripeEnabled
            ? 'پکیج ویژه یا نشان تأییدشده را با Telegram Stars، ‏TON یا کارت بانکی (یورو) بخر. پرداخت کارتی از طریق Stripe انجام می‌شود و پس از تأیید نهایی، اثر پکیج روی اپ اعمال می‌شود.'
            : 'بدون ریال و بدون کارت بانکی: پکیج ویژه یا نشان تأییدشده را با Telegram Stars یا TON بخر. در حالت دمو، پرداخت‌ها فقط به‌صورت intent ثبت می‌شوند و پول واقعی جابه‌جا نمی‌شود.'}
        </p>
      </div>

      {stripeReturn === 'success' && (
        <div className="notice success" role="status">
          پرداخت کارت شما دریافت شد. پس از تأیید نهایی Stripe، اثر پکیج روی اپ اعمال می‌شود؛ اگر نشان یا اسلات را هنوز نمی‌بینید، چند دقیقه بعد صفحه اپ را دوباره بررسی کنید.
        </div>
      )}
      {stripeReturn === 'cancel' && (
        <div className="notice error" role="alert">
          پرداخت کارت لغو شد و مبلغی کسر نشده است. می‌توانید دوباره تلاش کنید یا با استارز و TON پرداخت کنید.
        </div>
      )}

      <section className="promote-step">
        <h2>۱. اپ را انتخاب کن</h2>
        <label className="app-select-label">
          اپ شما
          <select value={selectedAppSlug} onChange={(event) => chooseApp(event.target.value)}>
            {apps.map((app) => (
              <option key={app.id} value={app.slug}>
                {app.nameFa} — @{app.username} ({app.origin === 'iran' ? 'ساخته‌شده در ایران' : 'جهانی فارسی‌زبان'})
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
        <h2>۲. پکیج را انتخاب کن</h2>
        <PricingCards
          packages={packages}
          paymentModes={paymentModes}
          selectedPackage={selectedPackage}
          onSelect={choosePackage}
          slotNotes={slotNotes}
        />
      </section>

      <section className="promote-step checkout-panel">
        <h2>۳. روش پرداخت</h2>
        {selectedPkg && (
          <p className="checkout-summary">
            پکیج «{selectedPkg.nameFa}» برای «{selectedApp?.nameFa}»:
            {' '}<strong>{formatStars(selectedPkg.starsAmount)}</strong> یا <strong dir="ltr">{formatTon(selectedPkg.tonAmount)}</strong>
            {paymentModes.stripeEnabled && selectedPkg.eurAmount > 0 && (
              <> یا <strong dir="ltr">{formatEur(selectedPkg.eurAmount)}</strong></>
            )}
          </p>
        )}

        {!isPaidPackage ? (
          <div className="notice success">
            پکیج رایگان نیازی به پرداخت ندارد. اگر اپ هنوز ثبت نشده است، از صفحه ثبت اپ شروع کنید.
            {' '}<Link to="/submit">رفتن به ثبت اپ ←</Link>
          </div>
        ) : selectedSlotFull ? (
          <div className="notice error" role="alert">
            ظرفیت این اسلات تکمیل است. پس از پایان دوره نمایش فعلی، دوباره برای خرید تلاش کنید.
          </div>
        ) : (
          <>
            <div className="method-tabs" role="tablist" aria-label="روش پرداخت">
              <button type="button" className={method === 'stars' ? 'active' : ''} onClick={() => chooseMethod('stars')}>
                ⭐ پرداخت با استارز
              </button>
              <button type="button" className={method === 'ton' ? 'active' : ''} onClick={() => chooseMethod('ton')}>
                💎 پرداخت با TON
              </button>
              {paymentModes.stripeEnabled && (
                <button type="button" className={method === 'stripe' ? 'active' : ''} onClick={() => chooseMethod('stripe')}>
                  💳 پرداخت با کارت
                </button>
              )}
            </div>

            {error && <div className="notice error" role="alert">{error}</div>}
            {message && <div className="notice success" role="status">{message}</div>}

            {method === 'stars' && (
              <div className="payment-box">
                <h3>پرداخت با Telegram Stars</h3>
                <p>
                  مبلغ: <strong>{selectedPkg ? formatStars(selectedPkg.starsAmount) : ''}</strong>
                  {paymentModes.starsDemo
                    ? ' — چون BOT_TOKEN تنظیم نشده، فاکتور نمایشی ساخته می‌شود و مبلغ واقعی کسر نمی‌شود.'
                    : ' — لینک رسمی پرداخت استارز تلگرام ساخته می‌شود.'}
                </p>
                {!starsResult && (
                  <button className="button button-primary" type="button" onClick={handleStars} disabled={working}>
                    {working ? 'در حال ساخت فاکتور…' : 'ساخت فاکتور استارز'}
                  </button>
                )}
                {starsResult && (
                  <div className="payment-result">
                    <p>شماره پرداخت: <strong>{formatFaNumber(starsResult.payment.id)}</strong></p>
                    {starsResult.demo ? (
                      <>
                        <p>مرجع فاکتور نمایشی: <code dir="ltr">{starsResult.invoiceRef}</code></p>
                        <button className="button button-primary" type="button" onClick={handleDemoConfirm} disabled={working || payment?.status === 'paid'}>
                          {payment?.status === 'paid' ? '✓ پرداخت نمایشی تأیید شد' : 'تکمیل پرداخت نمایشی'}
                        </button>
                      </>
                    ) : (
                      <>
                        <a className="button button-primary" href={starsResult.invoiceLink} target="_blank" rel="noreferrer">
                          باز کردن پرداخت در تلگرام
                        </a>
                        <button className="button button-secondary" type="button" onClick={refreshPayment} disabled={working}>
                          بررسی وضعیت پرداخت
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {method === 'ton' && (
              <div className="payment-box">
                <h3>پرداخت با TON</h3>
                <p>
                  مبلغ: <strong dir="ltr">{selectedPkg ? formatTon(selectedPkg.tonAmount) : ''}</strong>
                  {paymentModes.tonDemo
                    ? ' — چون TON_WALLET_ADDRESS تنظیم نشده، آدرس نمایشی استفاده می‌شود و نباید پول واقعی ارسال شود.'
                    : ' — مبلغ دقیق را با یادداشت زیر به آدرس کیف پول مینی‌بازار بفرستید.'}
                </p>
                {!tonResult && (
                  <button className="button button-primary" type="button" onClick={handleTon} disabled={working}>
                    {working ? 'در حال ساخت درخواست…' : 'ساخت درخواست پرداخت TON'}
                  </button>
                )}
                {tonResult && (
                  <div className="payment-result">
                    <div className="payment-field">
                      <span>آدرس کیف پول</span>
                      <code dir="ltr">{tonResult.walletAddress}</code>
                      <button type="button" onClick={() => copyText(tonResult.walletAddress, 'address')}>کپی</button>
                    </div>
                    <div className="payment-field">
                      <span>مبلغ دقیق</span>
                      <code dir="ltr">{tonResult.amountTon} TON ({tonResult.amountNano} nanoTON)</code>
                      <button type="button" onClick={() => copyText(String(tonResult.amountTon), 'amount')}>کپی</button>
                    </div>
                    <div className="payment-field">
                      <span>یادداشت پرداخت (memo)</span>
                      <code dir="ltr">{tonResult.memo}</code>
                      <button type="button" onClick={() => copyText(tonResult.memo, 'memo')}>کپی</button>
                    </div>
                    {copied && <p className="copy-note">کپی شد.</p>}

                    <div className="ton-actions">
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => setWalletConnected(true)}
                        disabled={walletConnected}
                      >
                        {walletConnected ? '✓ کیف پول نمایشی متصل شد' : 'اتصال کیف پول'}
                      </button>
                      <button className="button button-primary" type="button" onClick={handleClaim} disabled={working || payment?.status === 'paid'}>
                        پرداخت کردم
                      </button>
                      {tonResult.demo && (
                        <button className="button button-outline" type="button" onClick={handleDemoConfirm} disabled={working || payment?.status === 'paid'}>
                          تأیید نمایشی پرداخت
                        </button>
                      )}
                    </div>
                    <p className="payment-status">
                      وضعیت: {payment?.status === 'paid' ? 'پرداخت‌شده' : payment?.claimedAt ? 'در انتظار بررسی' : 'در انتظار پرداخت'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {method === 'stripe' && paymentModes.stripeEnabled && (
              <div className="payment-box">
                <h3>پرداخت با کارت بانکی</h3>
                <p>
                  مبلغ: <strong dir="ltr">{selectedPkg ? formatEur(selectedPkg.eurAmount) : ''}</strong>
                  {' '}— پرداخت امن از طریق Stripe انجام می‌شود و اطلاعات کارت شما نزد مینی‌بازار ذخیره نمی‌شود.
                </p>
                {!stripeResult && (
                  <button className="button button-primary" type="button" onClick={handleStripe} disabled={working}>
                    {working ? 'در حال ساخت صفحه پرداخت…' : 'ادامه به پرداخت کارت'}
                  </button>
                )}
                {stripeResult && (
                  <div className="payment-result">
                    <p>شماره پرداخت: <strong>{formatFaNumber(stripeResult.payment.id)}</strong></p>
                    <p className="payment-status">
                      وضعیت: {payment?.status === 'paid' ? 'پرداخت‌شده' : 'در انتظار تأیید پرداخت'}
                    </p>
                    <a className="button button-primary" href={stripeResult.checkoutUrl} target="_blank" rel="noreferrer">
                      باز کردن صفحه پرداخت Stripe
                    </a>
                    <button className="button button-secondary" type="button" onClick={refreshPayment} disabled={working}>
                      بررسی وضعیت پرداخت
                    </button>
                  </div>
                )}
              </div>
            )}

            {payment?.status === 'paid' && selectedApp && (
              <div className="notice success">
                اثر پکیج روی اپ اعمال شد. <Link to={`/app/${selectedApp.slug}`}>مشاهده صفحه اپ ←</Link>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
