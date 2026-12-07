import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard, AppIcon, OriginBadge, PersianBadge, Stars, VerifiedBadge } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { fetchApp, upvoteApp } from '../lib/api';
import { formatDateFa, formatFaNumber, formatMonthlyUsers, languageLabel, originLabel } from '../lib/format';
import type { AppDetail as AppDetailType } from '../types';

export function AppDetailPage() {
  const { slug = '' } = useParams();
  const [app, setApp] = useState<AppDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [voting, setVoting] = useState(false);
  const [voted, setVoted] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchApp(slug)
      .then((detail) => {
        if (cancelled) return;
        setApp(detail);
        setVoted(window.localStorage.getItem(`minibazaar-voted-${detail.slug}`) === '1');
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'صفحه اپ بارگذاری نشد.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, slug]);

  async function handleUpvote() {
    if (!app || voted || voting) return;
    setVoting(true);
    try {
      const upvotes = await upvoteApp(app.slug);
      setApp({ ...app, upvotes });
      setVoted(true);
      window.localStorage.setItem(`minibazaar-voted-${app.slug}`, '1');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت رأی انجام نشد.');
    } finally {
      setVoting(false);
    }
  }

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message="در حال بارگذاری صفحه اپ…" />
      </main>
    );
  }

  if (error || !app) {
    return (
      <main className="container page-main">
        <ErrorState message={error || 'این اپ پیدا نشد.'} onRetry={() => setReloadKey((key) => key + 1)} />
      </main>
    );
  }

  return (
    <main className="container page-main detail-page">
      <Link className="back-link" to="/search">← بازگشت به همه اپ‌ها</Link>

      <section className="detail-hero">
        <AppIcon app={app} size="xl" />
        <div className="detail-title">
          <div className="detail-badges">
            <span className="chip">{app.category}</span>
            <span className="chip chip-soft">{app.isMiniApp ? 'مینی‌اپ تلگرام' : 'ربات تلگرام'}</span>
            {app.supportsPersian && <PersianBadge />}
            <OriginBadge origin={app.origin} />
            {app.verified && <VerifiedBadge />}
          </div>
          <h1>{app.nameFa}</h1>
          <p className="detail-english" dir="ltr">{app.nameEn} · @{app.username}</p>
          <p className="detail-short">{app.shortFa}</p>
          <div className="detail-metrics">
            <Stars rating={app.rating} />
            <span>👥 {formatMonthlyUsers(app.monthlyUsers)}</span>
            <span>♥ {formatFaNumber(app.upvotes)} رأی</span>
          </div>
        </div>
      </section>

      <div className="detail-layout">
        <article className="detail-content">
          <section>
            <h2>درباره این اپ</h2>
            <p>{app.descriptionFa}</p>
          </section>

          <section>
            <h2>قابلیت‌ها</h2>
            <ul className="feature-list">
              {app.featuresFa.map((feature) => (
                <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>
              ))}
            </ul>
          </section>

          <section className="safety-note">
            <h2>نکته امنیتی</h2>
            <p>
              برای باز کردن این اپ فقط از دکمه رسمی همین صفحه استفاده کنید. هیچ‌وقت عبارت بازیابی کیف پول،
              رمز عبور یا کد ورود تلگرام را داخل یک مینی‌اپ یا ربات وارد نکنید.
            </p>
            <Link to={`/scam-check?username=${encodeURIComponent(app.username)}`}>بررسی نام کاربری در ابزار کلاهبرداری ←</Link>
          </section>
        </article>

        <aside className="detail-actions">
          <a className="button button-primary button-block" href={app.link} target="_blank" rel="noreferrer">
            باز کردن در تلگرام
          </a>
          <button
            className="button button-secondary button-block"
            type="button"
            onClick={handleUpvote}
            disabled={voted || voting}
          >
            {voted ? '✓ رأی شما ثبت شد' : voting ? 'در حال ثبت رأی…' : `♥ رأی بده (${formatFaNumber(app.upvotes)})`}
          </button>
          <Link className="button button-outline button-block" to={`/promote?app=${app.slug}`}>
            ارتقای این اپ
          </Link>

          <dl className="info-table">
            <div><dt>توسعه‌دهنده</dt><dd>{app.developer}</dd></div>
            <div><dt>نام کاربری</dt><dd dir="ltr">@{app.username}</dd></div>
            <div><dt>نوع</dt><dd>{app.isMiniApp ? 'مینی‌اپ' : 'ربات'}</dd></div>
            <div><dt>پشتیبانی فارسی</dt><dd>{app.supportsPersian ? 'دارد' : 'ندارد'}</dd></div>
            <div><dt>خاستگاه</dt><dd>{originLabel(app.origin)}</dd></div>
            <div><dt>زبان‌ها</dt><dd>{languageLabel(app.languages)}</dd></div>
            <div><dt>دسته‌بندی</dt><dd>{app.category}</dd></div>
            <div><dt>ثبت در مینی‌بازار</dt><dd>{formatDateFa(app.createdAt)}</dd></div>
            <div><dt>وضعیت تأیید</dt><dd>{app.verified ? 'تأییدشده' : 'در انتظار تأیید'}</dd></div>
          </dl>
        </aside>
      </div>

      {app.similar.length > 0 && (
        <section className="section-block similar-section">
          <div className="section-heading">
            <div>
              <span className="section-kicker">شاید این‌ها هم دوست داشته باشی</span>
              <h2>اپ‌های مشابه</h2>
            </div>
          </div>
          <div className="app-grid">
            {app.similar.map((similar) => <AppCard key={similar.id} app={similar} />)}
          </div>
        </section>
      )}
    </main>
  );
}
