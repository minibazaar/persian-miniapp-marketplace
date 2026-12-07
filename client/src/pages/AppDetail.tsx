import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard, AppIcon, OriginBadge, PersianBadge, Stars, VerifiedBadge } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { fetchApp, fetchReviews, postReview, upvoteApp } from '../lib/api';
import { formatDateFa, formatFaNumber, formatMonthlyUsers, formatRating, languageLabel, originLabel } from '../lib/format';
import { getTelegramDisplayName, isTelegramMiniApp } from '../lib/telegram';
import type { AppDetail as AppDetailType, AppReview } from '../types';

function ReviewStars({ value }: { value: number }) {
  return (
    <span className="review-stars" aria-label={`امتیاز ${formatRating(value)} از ۵`}>
      <span aria-hidden="true">{'★'.repeat(value)}{'☆'.repeat(Math.max(0, 5 - value))}</span>
    </span>
  );
}

export function AppDetailPage() {
  const { slug = '' } = useParams();
  const [app, setApp] = useState<AppDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [voting, setVoting] = useState(false);
  const [voted, setVoted] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [reviews, setReviews] = useState<AppReview[]>([]);
  const [reviewAverage, setReviewAverage] = useState<number | null>(null);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [reviewName, setReviewName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewNotice, setReviewNotice] = useState('');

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

  useEffect(() => {
    let cancelled = false;
    setReviewsLoaded(false);
    fetchReviews(slug)
      .then((result) => {
        if (cancelled) return;
        setReviews(result.reviews);
        setReviewAverage(result.average);
      })
      .catch(() => {
        if (!cancelled) {
          setReviews([]);
          setReviewAverage(null);
        }
      })
      .finally(() => {
        if (!cancelled) setReviewsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, slug]);

  useEffect(() => {
    const displayName = getTelegramDisplayName();
    if (displayName) setReviewName((current) => current || displayName);
  }, []);

  async function handleReviewSubmit(event: FormEvent) {
    event.preventDefault();
    if (!app || reviewSubmitting) return;
    setReviewError('');
    setReviewNotice('');
    if (!reviewName.trim() || !reviewText.trim()) {
      setReviewError('نام و متن نظر را کامل کنید.');
      return;
    }
    setReviewSubmitting(true);
    try {
      const result = await postReview(app.slug, {
        authorName: reviewName.trim(),
        rating: reviewRating,
        text: reviewText.trim(),
      });
      setReviewNotice(result.messageFa);
      setReviewText('');
      if (result.review.status === 'approved') {
        setReviews((current) => [result.review, ...current]);
        setReloadKey((key) => key + 1);
      }
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'ثبت نظر انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setReviewSubmitting(false);
    }
  }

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
            {app.reviewCount > 0 && <span>({formatFaNumber(app.reviewCount)} نظر)</span>}
            <span>👥 {formatMonthlyUsers(app.monthlyUsers)}</span>
            <span>♥ {formatFaNumber(app.upvotes)} رأی</span>
          </div>
        </div>
      </section>

      {app.screenshots.length > 0 && (
        <section className="screenshot-gallery" aria-label="تصاویر اپ">
          {app.screenshots.map((src, index) => (
            <a
              key={src}
              className="screenshot-item"
              href={src}
              target="_blank"
              rel="noreferrer"
              aria-label={`تصویر ${formatFaNumber(index + 1)} از اپ ${app.nameFa}`}
            >
              <img src={src} alt={`اسکرین‌شات ${app.nameFa}`} loading="lazy" />
            </a>
          ))}
        </section>
      )}

      <div className="detail-layout">
        <article className="detail-content">
          <section>
            <h2>درباره این اپ</h2>
            <p>{app.descriptionFa}</p>
            {app.descriptionEn && (
              <p className="detail-english-desc" dir="ltr">{app.descriptionEn}</p>
            )}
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

          <section className="reviews-section" aria-labelledby="reviews-title">
            <h2 id="reviews-title">نظر کاربران</h2>
            {reviewsLoaded && reviewAverage !== null ? (
              <p className="reviews-summary">
                <Stars rating={reviewAverage} /> میانگین امتیاز از {formatFaNumber(reviews.length)} نظر
              </p>
            ) : (
              <p className="reviews-summary">هنوز نظری برای این اپ ثبت نشده است؛ اولین نظر را شما بنویسید.</p>
            )}

            {reviews.length > 0 && (
              <ul className="review-list">
                {reviews.map((review) => (
                  <li key={review.id} className="review-item">
                    <div className="review-head">
                      <strong>{review.authorName}</strong>
                      <ReviewStars value={review.rating} />
                      <small>{formatDateFa(review.createdAt)}</small>
                    </div>
                    <p>{review.text}</p>
                  </li>
                ))}
              </ul>
            )}

            <form className="review-form" onSubmit={handleReviewSubmit}>
              <h3>ثبت نظر</h3>
              {reviewError && <div className="notice error" role="alert">{reviewError}</div>}
              {reviewNotice && <div className="notice success" role="status">✓ {reviewNotice}</div>}
              <label>
                نام شما *
                <input
                  value={reviewName}
                  onChange={(e) => setReviewName(e.target.value)}
                  placeholder="نام یا نام مستعار"
                  maxLength={60}
                  required
                />
              </label>
              <div className="star-picker" role="radiogroup" aria-label="امتیاز شما">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={reviewRating === value}
                    className={value <= reviewRating ? 'star-button active' : 'star-button'}
                    onClick={() => setReviewRating(value)}
                  >
                    ★
                  </button>
                ))}
                <span>{formatRating(reviewRating)} از ۵</span>
              </div>
              <label>
                نظر شما *
                <textarea
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder="تجربه‌تان از این اپ را بنویسید…"
                  rows={4}
                  maxLength={500}
                  required
                />
              </label>
              <button className="button button-primary" type="submit" disabled={reviewSubmitting}>
                {reviewSubmitting ? 'در حال ثبت…' : 'ثبت نظر'}
              </button>
              <p className="form-note">
                نظرهای دارای نشانه‌های تبلیغاتی یا مشکوک پیش از انتشار بررسی می‌شوند.
                {isTelegramMiniApp()
                  ? ' نظر شما با حساب تلگرامتان ثبت می‌شود.'
                  : ' برای ثبت نظر با حساب تلگرام، مینی‌بازار را از ربات @minibazaar_bot باز کنید.'}
              </p>
            </form>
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
            <div><dt>آخرین به‌روزرسانی</dt><dd>{formatDateFa(app.updatedAt)}</dd></div>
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
