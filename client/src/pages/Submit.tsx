import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PayPalCheckout } from '../components/PayPalCheckout';
import { PricingCards } from '../components/PricingCards';
import {
  createPayPalOrder,
  createStarsInvoice,
  createStripeCheckout,
  createTonIntent,
  demoConfirmPayment,
  fetchCategories,
  fetchPackages,
  fetchPayment,
  submitApp,
  verifyTonPayment,
} from '../lib/api';
import { useI18n } from '../i18n';
import { formatEurLocale, formatNumber, formatStarsLocale, formatTonLocale } from '../lib/format';
import { isTelegramMiniApp, openExternalCheckout, openTelegramInvoice } from '../lib/telegram';
import { safeExternalUrl } from '../lib/safety';
import { trackEvent } from '../lib/analytics';
import type {
  CategorySummary,
  FastTrackOffer,
  FastTrackPricing,
  Payment,
  PaymentMethod,
  PaymentModes,
  PayPalCreateOrderResult,
  PromotionPackage,
  StarsInvoiceResult,
  StripeCheckoutResult,
  SubmitPayload,
  TonIntentResult,
} from '../types';

const initialForm: SubmitPayload = {
  name: '',
  username: '',
  link: '',
  category: 'بازی',
  description: '',
  contact: '',
  origin: 'global',
  supportsPersian: true,
  languages: 'fa',
  nameAr: '',
  descriptionAr: '',
  nameEn: '',
  screenshots: ['', '', '', '', ''],
  fastTrack: false,
};

const FALLBACK_FAST_TRACK: FastTrackPricing = {
  packageId: 'fast-track',
  nameFa: 'بررسی سریع',
  starsAmount: 100,
  tonAmount: 0.6,
  eurAmount: 200,
};

/** Opens a Stars invoice inside Telegram when running as a Mini App. */
function openStarsInvoice(invoiceLink: string): boolean {
  return openTelegramInvoice(invoiceLink);
}

export function SubmitPage() {
  const { locale, t, lp, categoryName, categorySlugByFa, serverMessage, errorMessage } = useI18n();
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [packages, setPackages] = useState<PromotionPackage[]>([]);
  const [paymentModes, setPaymentModes] = useState<PaymentModes | undefined>();
  const [fastTrackPricing, setFastTrackPricing] = useState<FastTrackPricing>(FALLBACK_FAST_TRACK);
  const [form, setForm] = useState<SubmitPayload>(initialForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [fastTrackOffer, setFastTrackOffer] = useState<FastTrackOffer | null>(null);
  const [ftMethod, setFtMethod] = useState<PaymentMethod>('stars');
  const [ftWorking, setFtWorking] = useState(false);
  const [ftError, setFtError] = useState('');
  const [ftMessage, setFtMessage] = useState('');
  const [ftStarsResult, setFtStarsResult] = useState<StarsInvoiceResult | null>(null);
  const [ftTonResult, setFtTonResult] = useState<TonIntentResult | null>(null);
  const [ftStripeResult, setFtStripeResult] = useState<StripeCheckoutResult | null>(null);
  const [ftPaypalResult, setFtPaypalResult] = useState<PayPalCreateOrderResult | null>(null);
  const [ftPayment, setFtPayment] = useState<Payment | null>(null);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    fetchPackages()
      .then((data) => {
        setPackages(data.packages);
        setPaymentModes(data.paymentModes);
        if (data.fastTrack) setFastTrackPricing(data.fastTrack);
      })
      .catch(() => setPackages([]));
  }, []);

  const submitStartedRef = useRef(false);
  function update(field: keyof SubmitPayload, value: string | boolean) {
    if (!submitStartedRef.current) {
      submitStartedRef.current = true;
      // Aggregate only: no form values are ever sent.
      trackEvent('submit_start', { language: locale });
    }
    setForm((current) => ({ ...current, [field]: value }));
  }

  const selectedLanguages = (form.languages ?? 'fa').split(',').filter(Boolean);
  // PayPal is a web checkout surface: inside Telegram, Stars stays primary.
  const paypalAvailable = paymentModes?.paypalEnabled === true && !isTelegramMiniApp();

  function toggleLanguage(code: string, checked: boolean) {
    const next = checked
      ? [...selectedLanguages, code]
      : selectedLanguages.filter((item) => item !== code);
    const ordered = ['fa', 'ar', 'en'].filter((item) => next.includes(item));
    setForm((current) => ({
      ...current,
      languages: ordered.join(','),
      supportsPersian: ordered.includes('fa'),
    }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const payload: SubmitPayload = {
      name: form.name.trim(),
      username: form.username.trim().replace(/^@+/, ''),
      link: form.link.trim(),
      category: form.category,
      description: form.description.trim(),
      contact: form.contact.trim(),
      origin: form.origin,
      supportsPersian: selectedLanguages.includes('fa'),
      languages: selectedLanguages.join(','),
      nameAr: (form.nameAr ?? '').trim() || undefined,
      descriptionAr: (form.descriptionAr ?? '').trim() || undefined,
      nameEn: (form.nameEn ?? '').trim() || undefined,
      screenshots: (form.screenshots ?? []).map((url) => url.trim()).filter(Boolean),
      fastTrack: form.fastTrack === true,
    };

    if (!payload.name || !payload.username || !payload.link || !payload.description || !payload.contact) {
      setError(t('submit.errFields'));
      return;
    }
    if (selectedLanguages.length === 0) {
      setError(t('submit.errLanguages'));
      return;
    }
    if (!/^https:\/\/(t\.me|telegram\.me)\//.test(payload.link)) {
      setError(t('submit.errLink'));
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitApp(payload);
      setSuccess(serverMessage(result.messageFa));
      setFastTrackOffer(result.fastTrack ?? null);
      setFtStarsResult(null);
      setFtTonResult(null);
      setFtStripeResult(null);
      setFtPaypalResult(null);
      setFtPayment(null);
      setFtError('');
      setFtMessage('');
      setForm(initialForm);
    } catch (err) {
      setError(errorMessage(err, 'submit.errSubmit'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFastTrackStars() {
    if (!fastTrackOffer) return;
    setFtWorking(true);
    setFtError('');
    try {
      const result = await createStarsInvoice({
        submissionId: fastTrackOffer.submissionId,
        packageId: 'fast-track',
      });
      setFtStarsResult(result);
      setFtPayment(result.payment);
      setFtMessage(serverMessage(result.messageFa));
      if (!result.demo && result.invoiceLink) openStarsInvoice(result.invoiceLink);
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errStarsInvoice'));
    } finally {
      setFtWorking(false);
    }
  }

  async function handleFastTrackTon() {
    if (!fastTrackOffer) return;
    setFtWorking(true);
    setFtError('');
    try {
      const result = await createTonIntent({
        submissionId: fastTrackOffer.submissionId,
        packageId: 'fast-track',
      });
      setFtTonResult(result);
      setFtPayment(result.payment);
      setFtMessage(serverMessage(result.messageFa));
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errTonIntent'));
    } finally {
      setFtWorking(false);
    }
  }

  async function handleFastTrackStripe() {
    if (!fastTrackOffer) return;
    setFtWorking(true);
    setFtError('');
    try {
      const result = await createStripeCheckout({
        submissionId: fastTrackOffer.submissionId,
        packageId: 'fast-track',
      });
      setFtStripeResult(result);
      setFtPayment(result.payment);
      setFtMessage(serverMessage(result.messageFa));
      openExternalCheckout(result.checkoutUrl);
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errCardCheckout'));
    } finally {
      setFtWorking(false);
    }
  }

  async function handleFastTrackDemoConfirm() {
    if (!ftPayment) return;
    setFtWorking(true);
    setFtError('');
    try {
      const result = await demoConfirmPayment(ftPayment.id);
      setFtPayment(result.payment);
      setFtMessage(serverMessage(result.messageFa));
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errDemoConfirm'));
    } finally {
      setFtWorking(false);
    }
  }

  async function handleFastTrackVerifyTon() {
    if (!ftPayment) return;
    setFtWorking(true);
    setFtError('');
    try {
      const result = await verifyTonPayment(ftPayment.id);
      setFtPayment(result.payment);
      setFtMessage(serverMessage(result.messageFa));
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errVerifyTon'));
    } finally {
      setFtWorking(false);
    }
  }

  async function handleFastTrackRefresh() {
    if (!ftPayment) return;
    setFtWorking(true);
    try {
      setFtPayment(await fetchPayment(ftPayment.id));
    } catch (err) {
      setFtError(errorMessage(err, 'submit.errRefresh'));
    } finally {
      setFtWorking(false);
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

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('submit.kicker')}</span>
        <h1>{t('submit.title')}</h1>
        <p>{t('submit.subtitle')}</p>
        <p>
          <Link to={lp('/developers')}>{t('developers.heroTitle')}</Link>
          {' · '}
          <Link to={`${lp('/developers')}#packages`}>{t('developers.pkgTitle')}</Link>
        </p>
      </div>

      <div className="form-layout">
        <form className="market-form" onSubmit={handleSubmit}>
          {success && <div className="notice success" role="status">✓ {success}</div>}
          {error && <div className="notice error" role="alert">{error}</div>}

          <label>
            {t('submit.name')}
            <input value={form.name} onChange={(e) => update('name', e.target.value)} placeholder={t('submit.namePlaceholder')} required />
          </label>

          <div className="form-row">
            <label>
              {t('submit.username')}
              <input dir="ltr" value={form.username} onChange={(e) => update('username', e.target.value)} placeholder="@YourBot" required />
            </label>
            <label>
              {t('submit.category')}
              <select value={form.category} onChange={(e) => update('category', e.target.value)} required>
                {(categories.length ? categories : [{ name: 'بازی' } as CategorySummary]).map((category) => (
                  <option key={category.name} value={category.name}>{categoryName(category.slug ?? categorySlugByFa(category.name), category.name)}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="form-row">
            <fieldset className="language-fields">
              <legend>{t('submit.languagesLegend')}</legend>
              {(['fa', 'ar', 'en'] as const).map((code) => (
                <label key={code} className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={selectedLanguages.includes(code)}
                    onChange={(e) => toggleLanguage(code, e.target.checked)}
                  />
                  <span>{code === 'fa' ? 'فارسی' : code === 'ar' ? 'العربية' : 'English'}</span>
                </label>
              ))}
              <p className="form-note">{t('submit.languagesNote')}</p>
            </fieldset>
          </div>

          <label>
            {t('submit.link')}
            <input dir="ltr" value={form.link} onChange={(e) => update('link', e.target.value)} placeholder="https://t.me/YourBot" required />
          </label>

          <label>
            {t('submit.description')}
            <textarea
              value={form.description}
              onChange={(e) => update('description', e.target.value)}
              placeholder={t('submit.descriptionPlaceholder')}
              rows={6}
              required
            />
          </label>

          {selectedLanguages.includes('ar') && (
            <>
              <label>
                {t('submit.nameAr')}
                <input value={form.nameAr ?? ''} onChange={(e) => update('nameAr', e.target.value)} />
              </label>
              <label>
                {t('submit.descriptionAr')}
                <textarea
                  value={form.descriptionAr ?? ''}
                  onChange={(e) => update('descriptionAr', e.target.value)}
                  rows={4}
                />
              </label>
            </>
          )}

          {selectedLanguages.includes('en') && (
            <label>
              {t('submit.nameEn')}
              <input dir="ltr" value={form.nameEn ?? ''} onChange={(e) => update('nameEn', e.target.value)} />
            </label>
          )}

          <label>
            {t('submit.contact')}
            <input value={form.contact} onChange={(e) => update('contact', e.target.value)} placeholder={t('submit.contactPlaceholder')} required />
          </label>

          <fieldset className="screenshot-fields">
            <legend>{t('submit.screenshotsLegend')}</legend>
            {(form.screenshots ?? []).map((url, index) => (
              <input
                key={index}
                dir="ltr"
                value={url}
                onChange={(e) =>
                  setForm((current) => ({
                    ...current,
                    screenshots: (current.screenshots ?? []).map((item, i) => (i === index ? e.target.value : item)),
                  }))
                }
                placeholder={`https://example.com/screenshot-${index + 1}.png`}
              />
            ))}
            <p className="form-note">{t('submit.screenshotsNote')}</p>
          </fieldset>

          {isTelegramMiniApp() && (
            <p className="notice success" role="status">{t('submit.telegramNotice')}</p>
          )}

          <label className="checkbox-field fasttrack-field">
            <input
              type="checkbox"
              checked={form.fastTrack === true}
              onChange={(e) => update('fastTrack', e.target.checked)}
            />
            <span>
              {t('submit.fastTrackCheck')}
              {formatStarsLocale(locale, fastTrackPricing.starsAmount, t('common.free'))}{t('submit.fastTrackOr')}<span dir="ltr">{formatTonLocale(locale, fastTrackPricing.tonAmount, t('common.free'))}</span>{(paymentModes?.stripeEnabled || paypalAvailable) && fastTrackPricing.eurAmount > 0 && <>{t('submit.fastTrackOr')}<span dir="ltr">{formatEurLocale(locale, fastTrackPricing.eurAmount, t('common.free'))}</span></>})
            </span>
          </label>

          <button className="button button-primary button-block" type="submit" disabled={submitting}>
            {submitting ? t('submit.sending') : t('submit.send')}
          </button>
          <p className="form-note">
            {t('submit.formNoteA')}<Link to={lp('/rules')}>{t('submit.formNoteLink')}</Link>{t('submit.formNoteB')}
          </p>
        </form>

        <aside className="form-side">
          <h2>{t('submit.howTitle')}</h2>
          <ol>
            <li>{t('submit.how1')}</li>
            <li>{t('submit.how2')}</li>
            <li>{t('submit.how3')}</li>
            <li>{t('submit.how4')}</li>
          </ol>
          <div className="mini-warning">
            <strong>{t('submit.warningStrong')}</strong>{t('submit.warningText')}
          </div>
          <Link to={lp('/scam-check')}>{t('submit.scamToolLink')}</Link>
        </aside>
      </div>

      {fastTrackOffer && (
        <section className="fasttrack-panel" aria-labelledby="fasttrack-title">
          <h2 id="fasttrack-title">{t('submit.ftTitle')}</h2>
          <p>{serverMessage(fastTrackOffer.messageFa)}</p>
          <p className="checkout-summary">
            {t('submit.ftSummary')} <strong>{formatStarsLocale(locale, fastTrackOffer.starsAmount, t('common.free'))}</strong>{t('submit.fastTrackOr')}
            <strong dir="ltr">{formatTonLocale(locale, fastTrackOffer.tonAmount, t('common.free'))}</strong>
            {(paymentModes?.stripeEnabled || paypalAvailable) && (
              <>{t('submit.fastTrackOr')}<strong dir="ltr">{formatEurLocale(locale, fastTrackOffer.eurAmount, t('common.free'))}</strong></>
            )}
            {' '}— {t('submit.ftRequestNo')} {formatNumber(locale, fastTrackOffer.submissionId)}
          </p>

          {ftError && <div className="notice error" role="alert">{ftError}</div>}
          {ftMessage && <div className="notice success" role="status">{ftMessage}</div>}

          {ftPayment?.status === 'paid' ? (
            <div className="notice success">{t('submit.ftPaid')}</div>
          ) : (
            <>
              <div className="method-tabs" role="tablist" aria-label={t('submit.ftMethodAria')}>
                <button type="button" className={ftMethod === 'stars' ? 'active' : ''} onClick={() => setFtMethod('stars')}>
                  {t('submit.payStarsTab')}
                </button>
                <button type="button" className={ftMethod === 'ton' ? 'active' : ''} onClick={() => setFtMethod('ton')}>
                  {t('submit.payTonTab')}
                </button>
                {paymentModes?.stripeEnabled && (
                  <button type="button" className={ftMethod === 'stripe' ? 'active' : ''} onClick={() => setFtMethod('stripe')}>
                    {t('submit.payCardTab')}
                  </button>
                )}
                {paypalAvailable && (
                  <button type="button" className={ftMethod === 'paypal' ? 'active' : ''} onClick={() => setFtMethod('paypal')}>
                    {t('submit.payPayPalTab')}
                  </button>
                )}
              </div>

              {ftMethod === 'stars' && (
                <div className="payment-box">
                  <h3>{t('submit.starsTitle')}</h3>
                  {!ftStarsResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackStars} disabled={ftWorking}>
                      {ftWorking ? t('submit.starsCreating') : t('submit.starsCreate')}
                    </button>
                  )}
                  {ftStarsResult && (
                    <div className="payment-result">
                      <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, ftStarsResult.payment.id)}</strong></p>
                      {ftStarsResult.demo ? (
                        <>
                          <p>{t('submit.demoInvoiceRef')} <code dir="ltr">{ftStarsResult.invoiceRef}</code></p>
                          <button className="button button-primary" type="button" onClick={handleFastTrackDemoConfirm} disabled={ftWorking}>
                            {t('submit.demoComplete')}
                          </button>
                        </>
                      ) : (
                        <>
                          <a className="button button-primary" href={safeExternalUrl(ftStarsResult.invoiceLink, { telegramOnly: true }) ?? '#'} target="_blank" rel="noreferrer">
                            {t('submit.openTelegramPay')}
                          </a>
                          <button className="button button-secondary" type="button" onClick={handleFastTrackRefresh} disabled={ftWorking}>
                            {t('submit.checkStatus')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {ftMethod === 'stripe' && paymentModes?.stripeEnabled && (
                <div className="payment-box">
                  <h3>{t('submit.cardTitle')}</h3>
                  <p>
                    {t('promote.amount')} <strong dir="ltr">{formatEurLocale(locale, fastTrackOffer.eurAmount, t('common.free'))}</strong>
                    {t('submit.cardNote')}
                  </p>
                  {!ftStripeResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackStripe} disabled={ftWorking}>
                      {ftWorking ? t('submit.cardCreating') : t('submit.cardContinue')}
                    </button>
                  )}
                  {ftStripeResult && (
                    <div className="payment-result">
                      <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, ftStripeResult.payment.id)}</strong></p>
                      <a className="button button-primary" href={safeExternalUrl(ftStripeResult.checkoutUrl) ?? '#'} target="_blank" rel="noreferrer">
                        {t('submit.cardOpenCheckout')}
                      </a>
                      <button className="button button-secondary" type="button" onClick={handleFastTrackRefresh} disabled={ftWorking}>
                        {t('submit.checkStatus')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {ftMethod === 'paypal' && paypalAvailable && (
                <div className="payment-box">
                  <h3>{t('submit.paypalTitle')}</h3>
                  <p>
                    {t('promote.amount')} <strong dir="ltr">{formatEurLocale(locale, fastTrackOffer.eurAmount, t('common.free'))}</strong>
                    {t('submit.paypalNote')}
                  </p>
                  <PayPalCheckout
                    createOrder={async () => {
                      const result = await createPayPalOrder({
                        submissionId: fastTrackOffer.submissionId,
                        packageId: 'fast-track',
                      });
                      setFtPaypalResult(result);
                      setFtPayment(result.payment);
                      return { orderId: result.orderId, paymentId: result.payment.id };
                    }}
                    onSuccess={(result) => {
                      setFtPayment(result.payment);
                      setFtMessage(t('submit.paypalFtSuccess'));
                      setFtError('');
                    }}
                    onCancel={() => setFtError(t('submit.paypalCancelled'))}
                    onError={() => setFtError(t('submit.paypalError'))}
                  />
                  {ftPaypalResult && (
                    <div className="payment-result">
                      <p>{t('submit.paymentNo')} <strong>{formatNumber(locale, ftPaypalResult.payment.id)}</strong></p>
                      <button className="button button-secondary" type="button" onClick={handleFastTrackRefresh} disabled={ftWorking}>
                        {t('submit.checkStatus')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {ftMethod === 'ton' && (
                <div className="payment-box">
                  <h3>{t('submit.tonTitle')}</h3>
                  {!ftTonResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackTon} disabled={ftWorking}>
                      {ftWorking ? t('submit.tonCreating') : t('submit.tonCreate')}
                    </button>
                  )}
                  {ftTonResult && (
                    <div className="payment-result">
                      <div className="payment-field">
                        <span>{t('submit.walletAddress')}</span>
                        <code dir="ltr">{ftTonResult.walletAddress}</code>
                        <button type="button" onClick={() => copyText(ftTonResult.walletAddress, 'address')}>{t('submit.copy')}</button>
                      </div>
                      <div className="payment-field">
                        <span>{t('submit.exactAmount')}</span>
                        <code dir="ltr">{ftTonResult.amountTon} TON ({ftTonResult.amountNano} nanoTON)</code>
                        <button type="button" onClick={() => copyText(String(ftTonResult.amountTon), 'amount')}>{t('submit.copy')}</button>
                      </div>
                      <div className="payment-field">
                        <span>{t('submit.memo')}</span>
                        <code dir="ltr">{ftTonResult.memo}</code>
                        <button type="button" onClick={() => copyText(ftTonResult.memo, 'memo')}>{t('submit.copy')}</button>
                      </div>
                      {copied && <p className="copy-note">{t('submit.copied')}</p>}
                      <div className="ton-actions">
                        {ftTonResult.demo ? (
                          <button className="button button-primary" type="button" onClick={handleFastTrackDemoConfirm} disabled={ftWorking}>
                            {t('submit.demoConfirm')}
                          </button>
                        ) : (
                          <button className="button button-primary" type="button" onClick={handleFastTrackVerifyTon} disabled={ftWorking}>
                            {t('submit.paidVerify')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section className="pricing-section" aria-labelledby="pricing-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{paymentModes?.stripeEnabled ? t('submit.pricingKickerCard') : t('submit.pricingKicker')}</span>
            <h2 id="pricing-title">{t('submit.pricingTitle')}</h2>
          </div>
          <Link to={lp('/promote')}>{t('submit.goPromote')}</Link>
        </div>
        <p className="pricing-intro">{paymentModes?.stripeEnabled ? t('submit.pricingIntroCard') : t('submit.pricingIntro')}</p>
        {packages.length > 0 && <PricingCards packages={packages} paymentModes={paymentModes} compact />}
      </section>
    </main>
  );
}
