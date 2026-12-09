import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PricingCards } from '../components/PricingCards';
import {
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
import { formatEur, formatFaNumber, formatStars, formatTon } from '../lib/format';
import { isTelegramMiniApp, openExternalCheckout, openTelegramInvoice } from '../lib/telegram';
import type {
  AppOrigin,
  CategorySummary,
  FastTrackOffer,
  FastTrackPricing,
  Payment,
  PaymentMethod,
  PaymentModes,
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
  origin: 'iran',
  supportsPersian: true,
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

  function update(field: keyof SubmitPayload, value: string | boolean) {
    setForm((current) => ({ ...current, [field]: value }));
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
      supportsPersian: form.supportsPersian,
      screenshots: (form.screenshots ?? []).map((url) => url.trim()).filter(Boolean),
      fastTrack: form.fastTrack === true,
    };

    if (!payload.name || !payload.username || !payload.link || !payload.description || !payload.contact) {
      setError('لطفاً همه فیلدهای ستاره‌دار را کامل کنید.');
      return;
    }
    if (!payload.supportsPersian) {
      setError('مینی‌بازار فقط اپ‌های فارسی یا دارای پشتیبانی فارسی را فهرست می‌کند.');
      return;
    }
    if (!/^https:\/\/(t\.me|telegram\.me)\//.test(payload.link)) {
      setError('لینک اپ باید یک لینک رسمی تلگرام با https://t.me/ باشد.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitApp(payload);
      setSuccess(result.messageFa);
      setFastTrackOffer(result.fastTrack ?? null);
      setFtStarsResult(null);
      setFtTonResult(null);
      setFtStripeResult(null);
      setFtPayment(null);
      setFtError('');
      setFtMessage('');
      setForm(initialForm);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت اپ انجام نشد. لطفاً دوباره تلاش کنید.');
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
      setFtMessage(result.messageFa);
      if (!result.demo && result.invoiceLink) openStarsInvoice(result.invoiceLink);
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'ساخت فاکتور استارز انجام نشد.');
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
      setFtMessage(result.messageFa);
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'ساخت درخواست پرداخت TON انجام نشد.');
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
      setFtMessage(result.messageFa);
      openExternalCheckout(result.checkoutUrl);
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'ساخت صفحه پرداخت کارت انجام نشد.');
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
      setFtMessage(result.messageFa);
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'تأیید نمایشی پرداخت انجام نشد.');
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
      setFtMessage(result.messageFa);
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'بررسی پرداخت TON انجام نشد.');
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
      setFtError(err instanceof Error ? err.message : 'به‌روزرسانی وضعیت پرداخت انجام نشد.');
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
        <span className="section-kicker">برای توسعه‌دهندگان</span>
        <h1>ثبت اپ در مینی‌بازار</h1>
        <p>ثبت مینی‌اپ یا ربات فارسی رایگان است. اطلاعات را بفرستید تا پس از بررسی، صفحه اختصاصی اپ شما منتشر شود. هرگز توکن ربات را در این فرم وارد نکنید.</p>
      </div>

      <div className="form-layout">
        <form className="market-form" onSubmit={handleSubmit}>
          {success && <div className="notice success" role="status">✓ {success}</div>}
          {error && <div className="notice error" role="alert">{error}</div>}

          <label>
            نام اپ *
            <input value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="مثلاً کلمه" required />
          </label>

          <div className="form-row">
            <label>
              نام کاربری تلگرام *
              <input dir="ltr" value={form.username} onChange={(e) => update('username', e.target.value)} placeholder="@YourBot" required />
            </label>
            <label>
              دسته‌بندی *
              <select value={form.category} onChange={(e) => update('category', e.target.value)} required>
                {(categories.length ? categories : [{ name: 'بازی' } as CategorySummary]).map((category) => (
                  <option key={category.name} value={category.name}>{category.name}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="form-row">
            <label>
              خاستگاه اپ *
              <select value={form.origin} onChange={(e) => update('origin', e.target.value as AppOrigin)} required>
                <option value="iran">ساخته‌شده در ایران</option>
                <option value="global">جهانی با پشتیبانی فارسی</option>
              </select>
            </label>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={form.supportsPersian}
                onChange={(e) => update('supportsPersian', e.target.checked)}
              />
              <span>اپ فارسی است یا از زبان فارسی پشتیبانی می‌کند *</span>
            </label>
          </div>

          <label>
            لینک رسمی تلگرام *
            <input dir="ltr" value={form.link} onChange={(e) => update('link', e.target.value)} placeholder="https://t.me/YourBot" required />
          </label>

          <label>
            توضیح اپ *
            <textarea
              value={form.description}
              onChange={(e) => update('description', e.target.value)}
              placeholder="اپ شما چه کاری انجام می‌دهد؟ برای چه کاربرانی مناسب است؟ قابلیت‌های اصلی‌اش چیست؟"
              rows={6}
              required
            />
          </label>

          <label>
            راه تماس با توسعه‌دهنده *
            <input value={form.contact} onChange={(e) => update('contact', e.target.value)} placeholder="نام کاربری تلگرام یا ایمیل" required />
          </label>

          <fieldset className="screenshot-fields">
            <legend>لینک اسکرین‌شات‌های اپ (اختیاری، حداکثر ۵ لینک https)</legend>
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
            <p className="form-note">لینک مستقیم تصویر (https) بدهید؛ لینک‌های کوتاه‌شده پذیرفته نمی‌شوند. اسکرین‌شات‌ها در صفحه اپ نمایش داده می‌شوند.</p>
          </fieldset>

          {isTelegramMiniApp() && (
            <p className="notice success" role="status">
              ✓ شما از داخل تلگرام ثبت می‌کنید؛ بعد از تأیید، این اپ به حساب تلگرامتان متصل می‌شود و می‌توانید آن را از بخش «اپ‌های من» ویرایش کنید.
            </p>
          )}

          <label className="checkbox-field fasttrack-field">
            <input
              type="checkbox"
              checked={form.fastTrack === true}
              onChange={(e) => update('fastTrack', e.target.checked)}
            />
            <span>
              ⚡ بررسی سریع — درخواست جلوتر از صف عادی بررسی می‌شود (
              {formatStars(fastTrackPricing.starsAmount)} یا <span dir="ltr">{formatTon(fastTrackPricing.tonAmount)}</span>)
            </span>
          </label>

          <button className="button button-primary button-block" type="submit" disabled={submitting}>
            {submitting ? 'در حال ارسال…' : 'ارسال درخواست ثبت'}
          </button>
          <p className="form-note">
            با ارسال فرم، درخواست شما با وضعیت «در انتظار بررسی» ذخیره می‌شود. انتشار نهایی پس از بررسی لینک،
            توضیحات و امنیت اپ انجام می‌شود. قوانین ثبت و حریم خصوصی را در <Link to="/rules">این صفحه</Link> بخوانید.
          </p>
        </form>

        <aside className="form-side">
          <h2>چطور بررسی می‌شود؟</h2>
          <ol>
            <li>لینک رسمی و نام کاربری بررسی می‌شود.</li>
            <li>توضیحات فارسی و دسته‌بندی ویرایش می‌شود.</li>
            <li>نشانه‌های کلاهبرداری و درخواست‌های خطرناک بررسی می‌شود.</li>
            <li>اپ منتشر می‌شود و کاربران می‌توانند به آن رأی بدهند.</li>
          </ol>
          <div className="mini-warning">
            <strong>مهم:</strong> مینی‌بازار هرگز توکن ربات، رمز عبور یا عبارت بازیابی کیف پول نمی‌خواهد.
          </div>
          <Link to="/scam-check">ابزار بررسی کلاهبرداری را ببین ←</Link>
        </aside>
      </div>

      {fastTrackOffer && (
        <section className="fasttrack-panel" aria-labelledby="fasttrack-title">
          <h2 id="fasttrack-title">⚡ پرداخت بررسی سریع</h2>
          <p>{fastTrackOffer.messageFa}</p>
          <p className="checkout-summary">
            مبلغ بررسی سریع: <strong>{formatStars(fastTrackOffer.starsAmount)}</strong> یا{' '}
            <strong dir="ltr">{formatTon(fastTrackOffer.tonAmount)}</strong>
            {paymentModes?.stripeEnabled && (
              <> یا <strong dir="ltr">{formatEur(fastTrackOffer.eurAmount)}</strong></>
            )}
            {' '}— شماره درخواست: {formatFaNumber(fastTrackOffer.submissionId)}
          </p>

          {ftError && <div className="notice error" role="alert">{ftError}</div>}
          {ftMessage && <div className="notice success" role="status">{ftMessage}</div>}

          {ftPayment?.status === 'paid' ? (
            <div className="notice success">
              ✓ بررسی سریع فعال شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت. تأیید نهایی پس از بررسی امنیتی انجام می‌شود.
            </div>
          ) : (
            <>
              <div className="method-tabs" role="tablist" aria-label="روش پرداخت بررسی سریع">
                <button type="button" className={ftMethod === 'stars' ? 'active' : ''} onClick={() => setFtMethod('stars')}>
                  ⭐ پرداخت با استارز
                </button>
                <button type="button" className={ftMethod === 'ton' ? 'active' : ''} onClick={() => setFtMethod('ton')}>
                  💎 پرداخت با TON
                </button>
                {paymentModes?.stripeEnabled && (
                  <button type="button" className={ftMethod === 'stripe' ? 'active' : ''} onClick={() => setFtMethod('stripe')}>
                    💳 پرداخت با کارت
                  </button>
                )}
              </div>

              {ftMethod === 'stars' && (
                <div className="payment-box">
                  <h3>پرداخت با Telegram Stars</h3>
                  {!ftStarsResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackStars} disabled={ftWorking}>
                      {ftWorking ? 'در حال ساخت فاکتور…' : 'ساخت فاکتور استارز'}
                    </button>
                  )}
                  {ftStarsResult && (
                    <div className="payment-result">
                      <p>شماره پرداخت: <strong>{formatFaNumber(ftStarsResult.payment.id)}</strong></p>
                      {ftStarsResult.demo ? (
                        <>
                          <p>مرجع فاکتور نمایشی: <code dir="ltr">{ftStarsResult.invoiceRef}</code></p>
                          <button className="button button-primary" type="button" onClick={handleFastTrackDemoConfirm} disabled={ftWorking}>
                            تکمیل پرداخت نمایشی
                          </button>
                        </>
                      ) : (
                        <>
                          <a className="button button-primary" href={ftStarsResult.invoiceLink} target="_blank" rel="noreferrer">
                            باز کردن پرداخت در تلگرام
                          </a>
                          <button className="button button-secondary" type="button" onClick={handleFastTrackRefresh} disabled={ftWorking}>
                            بررسی وضعیت پرداخت
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {ftMethod === 'stripe' && paymentModes?.stripeEnabled && (
                <div className="payment-box">
                  <h3>پرداخت با کارت بانکی</h3>
                  <p>
                    مبلغ: <strong dir="ltr">{formatEur(fastTrackOffer.eurAmount)}</strong>
                    {' '}— پرداخت امن از طریق Stripe انجام می‌شود و اطلاعات کارت شما نزد مینی‌بازار ذخیره نمی‌شود.
                  </p>
                  {!ftStripeResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackStripe} disabled={ftWorking}>
                      {ftWorking ? 'در حال ساخت صفحه پرداخت…' : 'ادامه به پرداخت کارت'}
                    </button>
                  )}
                  {ftStripeResult && (
                    <div className="payment-result">
                      <p>شماره پرداخت: <strong>{formatFaNumber(ftStripeResult.payment.id)}</strong></p>
                      <a className="button button-primary" href={ftStripeResult.checkoutUrl} target="_blank" rel="noreferrer">
                        باز کردن صفحه پرداخت Stripe
                      </a>
                      <button className="button button-secondary" type="button" onClick={handleFastTrackRefresh} disabled={ftWorking}>
                        بررسی وضعیت پرداخت
                      </button>
                    </div>
                  )}
                </div>
              )}

              {ftMethod === 'ton' && (
                <div className="payment-box">
                  <h3>پرداخت با TON</h3>
                  {!ftTonResult && (
                    <button className="button button-primary" type="button" onClick={handleFastTrackTon} disabled={ftWorking}>
                      {ftWorking ? 'در حال ساخت درخواست…' : 'ساخت درخواست پرداخت TON'}
                    </button>
                  )}
                  {ftTonResult && (
                    <div className="payment-result">
                      <div className="payment-field">
                        <span>آدرس کیف پول</span>
                        <code dir="ltr">{ftTonResult.walletAddress}</code>
                        <button type="button" onClick={() => copyText(ftTonResult.walletAddress, 'address')}>کپی</button>
                      </div>
                      <div className="payment-field">
                        <span>مبلغ دقیق</span>
                        <code dir="ltr">{ftTonResult.amountTon} TON ({ftTonResult.amountNano} nanoTON)</code>
                        <button type="button" onClick={() => copyText(String(ftTonResult.amountTon), 'amount')}>کپی</button>
                      </div>
                      <div className="payment-field">
                        <span>یادداشت پرداخت (memo)</span>
                        <code dir="ltr">{ftTonResult.memo}</code>
                        <button type="button" onClick={() => copyText(ftTonResult.memo, 'memo')}>کپی</button>
                      </div>
                      {copied && <p className="copy-note">کپی شد.</p>}
                      <div className="ton-actions">
                        {ftTonResult.demo ? (
                          <button className="button button-primary" type="button" onClick={handleFastTrackDemoConfirm} disabled={ftWorking}>
                            تأیید نمایشی پرداخت
                          </button>
                        ) : (
                          <button className="button button-primary" type="button" onClick={handleFastTrackVerifyTon} disabled={ftWorking}>
                            پرداخت کردم؛ بررسی کن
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
            <span className="section-kicker">{paymentModes?.stripeEnabled ? 'درآمدزایی با استارز، TON و کارت' : 'درآمدزایی با استارز و TON'}</span>
            <h2 id="pricing-title">پکیج‌های ارتقای اپ</h2>
          </div>
          <Link to="/promote">رفتن به صفحه ارتقا ←</Link>
        </div>
        <p className="pricing-intro">
          {paymentModes?.stripeEnabled
            ? 'ثبت استاندارد رایگان است. برای دیده‌شدن بیشتر می‌توانید پکیج ویژه یا نشان تأییدشده را با Telegram Stars، ‏TON یا کارت بانکی (یورو) بخرید.'
            : 'ثبت استاندارد رایگان است. برای دیده‌شدن بیشتر می‌توانید پکیج ویژه یا نشان تأییدشده را با Telegram Stars یا TON بخرید؛ بدون ریال و بدون کارت بانکی.'}
        </p>
        {packages.length > 0 && <PricingCards packages={packages} paymentModes={paymentModes} compact />}
      </section>
    </main>
  );
}
