import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PricingCards } from '../components/PricingCards';
import { fetchCategories, fetchPackages, submitApp } from '../lib/api';
import type { AppOrigin, CategorySummary, PaymentModes, PromotionPackage, SubmitPayload } from '../types';

const initialForm: SubmitPayload = {
  name: '',
  username: '',
  link: '',
  category: 'بازی',
  description: '',
  contact: '',
  origin: 'iran',
  supportsPersian: true,
};

export function SubmitPage() {
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [packages, setPackages] = useState<PromotionPackage[]>([]);
  const [paymentModes, setPaymentModes] = useState<PaymentModes | undefined>();
  const [form, setForm] = useState<SubmitPayload>(initialForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    fetchPackages()
      .then((data) => {
        setPackages(data.packages);
        setPaymentModes(data.paymentModes);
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
      setForm(initialForm);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت اپ انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setSubmitting(false);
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

          <button className="button button-primary button-block" type="submit" disabled={submitting}>
            {submitting ? 'در حال ارسال…' : 'ارسال درخواست ثبت'}
          </button>
          <p className="form-note">با ارسال فرم، درخواست شما با وضعیت «در انتظار بررسی» ذخیره می‌شود. انتشار نهایی پس از بررسی لینک، توضیحات و امنیت اپ انجام می‌شود.</p>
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

      <section className="pricing-section" aria-labelledby="pricing-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">درآمدزایی با استارز و TON</span>
            <h2 id="pricing-title">پکیج‌های ارتقای اپ</h2>
          </div>
          <Link to="/promote">رفتن به صفحه ارتقا ←</Link>
        </div>
        <p className="pricing-intro">
          ثبت استاندارد رایگان است. برای دیده‌شدن بیشتر می‌توانید پکیج ویژه یا نشان تأییدشده را با
          Telegram Stars یا TON بخرید؛ بدون ریال و بدون کارت بانکی.
        </p>
        {packages.length > 0 && <PricingCards packages={packages} paymentModes={paymentModes} compact />}
      </section>
    </main>
  );
}
