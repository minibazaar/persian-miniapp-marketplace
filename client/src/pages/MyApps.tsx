import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AppIcon } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { ApiError, fetchCategories, fetchDevApps, patchDevApp } from '../lib/api';
import { formatDateFa } from '../lib/format';
import { isTelegramMiniApp } from '../lib/telegram';
import type { CategorySummary, DevApp } from '../types';

interface EditFormState {
  descriptionFa: string;
  descriptionEn: string;
  category: string;
  screenshots: string[];
}

function formFromApp(app: DevApp): EditFormState {
  const screenshots = [...app.screenshots];
  while (screenshots.length < 5) screenshots.push('');
  return {
    descriptionFa: app.descriptionFa,
    descriptionEn: app.descriptionEn,
    category: app.category,
    screenshots: screenshots.slice(0, 5),
  };
}

function DevAppEditor({
  app,
  categories,
  onSaved,
}: {
  app: DevApp;
  categories: CategorySummary[];
  onSaved: (updated: DevApp) => void;
}) {
  const [form, setForm] = useState<EditFormState>(() => formFromApp(app));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setForm(formFromApp(app));
  }, [app]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!form.descriptionFa.trim()) {
      setError('توضیح فارسی اپ نمی‌تواند خالی باشد.');
      return;
    }
    setSaving(true);
    try {
      const result = await patchDevApp(app.slug, {
        descriptionFa: form.descriptionFa.trim(),
        descriptionEn: form.descriptionEn.trim(),
        category: form.category,
        screenshots: form.screenshots.map((url) => url.trim()).filter(Boolean),
      });
      onSaved(result.app);
      setNotice(result.messageFa);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ذخیره تغییرات انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dev-app-card">
      <div className="dev-app-head">
        <AppIcon app={app} size="lg" />
        <div>
          <h2>
            <Link to={`/app/${app.slug}`}>{app.nameFa}</Link>
          </h2>
          <p className="detail-english" dir="ltr">@{app.username}</p>
          <p className="dev-app-meta">
            آخرین به‌روزرسانی: {formatDateFa(app.updatedAt)}
            {app.verified ? ' · تأییدشده' : ' · در انتظار تأیید'}
          </p>
        </div>
      </div>

      {app.pendingEdit && (
        <div className="notice pending" role="status">
          ⏳ یک ویرایش شما در انتظار بررسی مدیریت است (ارسال: {formatDateFa(app.pendingEdit.submittedAt)}).
          تا زمان تأیید، نسخه فعلی اپ نمایش داده می‌شود.
        </div>
      )}

      <form className="market-form dev-edit-form" onSubmit={handleSave}>
        {error && <div className="notice error" role="alert">{error}</div>}
        {notice && <div className="notice success" role="status">✓ {notice}</div>}

        <label>
          توضیح فارسی اپ *
          <textarea
            value={form.descriptionFa}
            onChange={(e) => setForm((current) => ({ ...current, descriptionFa: e.target.value }))}
            rows={5}
            maxLength={1200}
            required
          />
        </label>

        <label>
          توضیح انگلیسی (اختیاری)
          <textarea
            dir="ltr"
            value={form.descriptionEn}
            onChange={(e) => setForm((current) => ({ ...current, descriptionEn: e.target.value }))}
            rows={3}
            maxLength={1200}
            placeholder="English description (optional)"
          />
        </label>

        <label>
          دسته‌بندی
          <select
            value={form.category}
            onChange={(e) => setForm((current) => ({ ...current, category: e.target.value }))}
          >
            {(categories.length ? categories : [{ name: app.category } as CategorySummary]).map((category) => (
              <option key={category.name} value={category.name}>{category.name}</option>
            ))}
          </select>
        </label>

        <fieldset className="screenshot-fields">
          <legend>لینک اسکرین‌شات‌ها (حداکثر ۵ لینک https)</legend>
          {form.screenshots.map((url, index) => (
            <input
              key={index}
              dir="ltr"
              value={url}
              onChange={(e) =>
                setForm((current) => ({
                  ...current,
                  screenshots: current.screenshots.map((item, i) => (i === index ? e.target.value : item)),
                }))
              }
              placeholder={`https://example.com/screenshot-${index + 1}.png`}
            />
          ))}
        </fieldset>

        <button className="button button-primary" type="submit" disabled={saving}>
          {saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
        </button>
        <p className="form-note">
          نام کاربری و لینک تلگرام قابل تغییر نیستند. ویرایش‌های دارای نشانه‌های تبلیغاتی یا مشکوک پیش از انتشار بررسی می‌شوند.
        </p>
      </form>
    </section>
  );
}

export function MyAppsPage() {
  const inTelegram = isTelegramMiniApp();
  const [apps, setApps] = useState<DevApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(inTelegram);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!inTelegram) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchDevApps(), fetchCategories().catch(() => [] as CategorySummary[])])
      .then(([devApps, cats]) => {
        if (cancelled) return;
        setApps(devApps);
        setCategories(cats);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError && err.status === 401
              ? 'هویت تلگرام شما تأیید نشد. لطفاً مینی‌بازار را از ربات @minibazaar_bot دوباره باز کنید.'
              : err instanceof Error
                ? err.message
                : 'فهرست اپ‌های شما بارگذاری نشد.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inTelegram, reloadKey]);

  if (!inTelegram) {
    return (
      <main className="container page-main form-page">
        <div className="page-heading narrow">
          <span className="section-kicker">برای توسعه‌دهندگان</span>
          <h1>اپ‌های من</h1>
          <p>
            مدیریت اپ‌ها با حساب تلگرام انجام می‌شود تا فقط صاحب هر اپ بتواند آن را ویرایش کند.
            برای دیدن و ویرایش اپ‌هایتان، مینی‌بازار را از داخل تلگرام باز کنید:
          </p>
          <p>
            <a className="button button-primary" href="https://t.me/minibazaar_bot/minibazaar" target="_blank" rel="noreferrer">
              باز کردن مینی‌بازار در تلگرام
            </a>
          </p>
          <p className="form-note">
            اپی که از داخل تلگرام ثبت کنید به حساب شما متصل می‌شود و بعد از تأیید، از همین بخش قابل ویرایش است.
          </p>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message="در حال بارگذاری اپ‌های شما…" />
      </main>
    );
  }

  if (error) {
    return (
      <main className="container page-main">
        <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      </main>
    );
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">برای توسعه‌دهندگان</span>
        <h1>اپ‌های من</h1>
        <p>اپ‌هایی که با حساب تلگرام شما ثبت و تأیید شده‌اند این‌جا قابل ویرایش‌اند.</p>
      </div>

      {apps.length === 0 ? (
        <section className="empty-dev-apps">
          <p>هنوز اپی به حساب تلگرام شما متصل نیست.</p>
          <p>
            اگر اپی ثبت کرده‌اید و تأیید شده، مطمئن شوید ثبت آن از داخل تلگرام (همین مینی‌اپ) انجام شده باشد؛
            ثبت‌های وب به حساب تلگرام متصل نمی‌شوند.
          </p>
          <Link className="button button-primary" to="/submit">ثبت اپ جدید</Link>
        </section>
      ) : (
        <div className="dev-apps-list">
          {apps.map((app) => (
            <DevAppEditor
              key={app.id}
              app={app}
              categories={categories}
              onSaved={(updated) =>
                setApps((current) => current.map((item) => (item.id === updated.id ? updated : item)))
              }
            />
          ))}
        </div>
      )}
    </main>
  );
}
