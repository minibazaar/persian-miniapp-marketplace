import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard, AppIcon, GreenCheckBadge, OriginBadge, PersianBadge, Stars, VerifiedBadge } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApp, fetchReviews, postReview, upvoteApp } from '../lib/api';
import { formatDateLocale, formatMonthlyUsersLocale, formatNumber, formatRatingLocale, languageLabelLocale } from '../lib/format';
import { getTelegramDisplayName, isTelegramMiniApp } from '../lib/telegram';
import type { AppDetail as AppDetailType, AppReview } from '../types';

function ReviewStars({ value }: { value: number }) {
  const { locale, t } = useI18n();
  return (
    <span className="review-stars" aria-label={t('common.ratingOf', { rating: formatRatingLocale(locale, value) })}>
      <span aria-hidden="true">{'★'.repeat(value)}{'☆'.repeat(Math.max(0, 5 - value))}</span>
    </span>
  );
}

export function AppDetailPage() {
  const { locale, t, lp, categoryNameByFa, categorySlugByFa, serverMessage, errorMessage } = useI18n();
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
        if (!cancelled) setError(errorMessage(err, 'detail.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      setReviewError(t('detail.reviewFields'));
      return;
    }
    setReviewSubmitting(true);
    try {
      const result = await postReview(app.slug, {
        authorName: reviewName.trim(),
        rating: reviewRating,
        text: reviewText.trim(),
      });
      setReviewNotice(serverMessage(result.messageFa));
      setReviewText('');
      if (result.review.status === 'approved') {
        setReviews((current) => [result.review, ...current]);
        setReloadKey((key) => key + 1);
      }
    } catch (err) {
      setReviewError(errorMessage(err, 'detail.reviewError'));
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
      setError(errorMessage(err, 'detail.voteError'));
    } finally {
      setVoting(false);
    }
  }

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message={t('detail.loading')} />
      </main>
    );
  }

  if (error || !app) {
    return (
      <main className="container page-main">
        <ErrorState message={error || t('detail.notFound')} onRetry={() => setReloadKey((key) => key + 1)} />
      </main>
    );
  }

  return (
    <main className="container page-main detail-page">
      <Link className="back-link" to={lp('/search')}>{t('detail.back')}</Link>

      <section className="detail-hero">
        <AppIcon app={app} size="xl" />
        <div className="detail-title">
          <div className="detail-badges">
            <span className="chip">{categoryNameByFa(app.category)}</span>
            <span className="chip chip-soft">{app.isMiniApp ? t('detail.miniAppTelegram') : t('detail.botTelegram')}</span>
            {app.supportsPersian && <PersianBadge />}
            <OriginBadge origin={app.origin} />
            {app.security?.greenCheck && <GreenCheckBadge />}
            {app.verified && <VerifiedBadge />}
          </div>
          <h1>{locale === 'en' ? app.nameEn || app.nameFa : app.nameFa}</h1>
          <p className="detail-english" dir="ltr">{locale === 'en' ? app.nameFa : app.nameEn} · @{app.username}</p>
          <p className="detail-short">{app.shortFa}</p>
          <div className="detail-metrics">
            <Stars rating={app.rating} />
            {app.reviewCount > 0 && <span>{t('detail.reviewsCount', { count: formatNumber(locale, app.reviewCount) })}</span>}
            <span>👥 {formatMonthlyUsersLocale(locale, app.monthlyUsers, { million: t('common.monthlyUsersMillion'), thousand: t('common.monthlyUsersThousand'), plain: t('common.monthlyUsers') })}</span>
            <span>{t('detail.votes', { count: formatNumber(locale, app.upvotes) })}</span>
          </div>
        </div>
      </section>

      {app.screenshots.length > 0 && (
        <section className="screenshot-gallery" aria-label={t('detail.screenshotsAria')}>
          {app.screenshots.map((src, index) => (
            <a
              key={src}
              className="screenshot-item"
              href={src}
              target="_blank"
              rel="noreferrer"
              aria-label={t('detail.screenshotAria', { index: formatNumber(locale, index + 1), name: app.nameFa })}
            >
              <img src={src} alt={t('detail.screenshotAlt', { name: app.nameFa })} loading="lazy" />
            </a>
          ))}
        </section>
      )}

      <div className="detail-layout">
        <article className="detail-content">
          <section>
            <h2>{t('detail.aboutApp')}</h2>
            {locale === 'en' ? (
              <p>{app.descriptionEn || app.descriptionFa}</p>
            ) : (
              <>
                <p>{app.descriptionFa}</p>
                {app.descriptionEn && (
                  <p className="detail-english-desc" dir="ltr">{app.descriptionEn}</p>
                )}
              </>
            )}
          </section>

          <section>
            <h2>{t('detail.features')}</h2>
            <ul className="feature-list">
              {app.featuresFa.map((feature) => (
                <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>
              ))}
            </ul>
          </section>

          <section className="safety-note">
            <h2>{t('detail.safetyTitle')}</h2>
            <p>{t('detail.safetyText')}</p>
            <Link to={lp(`/scam-check?username=${encodeURIComponent(app.username)}`)}>{t('detail.scamCheckLink')}</Link>
            {' · '}
            <Link to={lp('/guides/stay-safe')}>{t('detail.safetyGuideLink')}</Link>
          </section>

          {app.security && (
            <section className="security-section" aria-labelledby="security-title">
              <h2 id="security-title">{t('security.title')}</h2>
              <p>{t('security.intro')}</p>
              <ul className="security-steps">
                {app.security.steps.map((step) => (
                  <li key={step.key} className={step.passed ? 'passed' : 'failed'}>
                    <span className="step-mark" aria-hidden="true">{step.passed ? '✓' : '—'}</span>
                    <span>{t(`security.step.${step.key}`)}</span>
                    <span className="sr-only">{step.passed ? t('security.passed') : t('security.failed')}</span>
                  </li>
                ))}
              </ul>
              {app.security.greenCheck ? (
                <p className="security-status earned">
                  <GreenCheckBadge /> {t('security.earnedText')}
                </p>
              ) : (
                <p className="security-status">{t('security.notEarnedText')}</p>
              )}
            </section>
          )}

          <section className="reviews-section" aria-labelledby="reviews-title">
            <h2 id="reviews-title">{t('detail.reviews')}</h2>
            {reviewsLoaded && reviewAverage !== null ? (
              <p className="reviews-summary">
                <Stars rating={reviewAverage} /> {t('detail.reviewAverage', { count: formatNumber(locale, reviews.length) })}
              </p>
            ) : (
              <p className="reviews-summary">{t('detail.noReviews')}</p>
            )}

            {reviews.length > 0 && (
              <ul className="review-list">
                {reviews.map((review) => (
                  <li key={review.id} className="review-item">
                    <div className="review-head">
                      <strong>{review.authorName}</strong>
                      <ReviewStars value={review.rating} />
                      <small>{formatDateLocale(locale, review.createdAt)}</small>
                    </div>
                    <p>{review.text}</p>
                  </li>
                ))}
              </ul>
            )}

            <form className="review-form" onSubmit={handleReviewSubmit}>
              <h3>{t('detail.writeReview')}</h3>
              {reviewError && <div className="notice error" role="alert">{reviewError}</div>}
              {reviewNotice && <div className="notice success" role="status">✓ {reviewNotice}</div>}
              <label>
                {t('detail.yourName')}
                <input
                  value={reviewName}
                  onChange={(e) => setReviewName(e.target.value)}
                  placeholder={t('detail.namePlaceholder')}
                  maxLength={60}
                  required
                />
              </label>
              <div className="star-picker" role="radiogroup" aria-label={t('detail.yourRating')}>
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
                <span>{t('detail.ratingOfFive', { rating: formatRatingLocale(locale, reviewRating) })}</span>
              </div>
              <label>
                {t('detail.yourReview')}
                <textarea
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder={t('detail.reviewPlaceholder')}
                  rows={4}
                  maxLength={500}
                  required
                />
              </label>
              <button className="button button-primary" type="submit" disabled={reviewSubmitting}>
                {reviewSubmitting ? t('detail.reviewSending') : t('detail.writeReview')}
              </button>
              <p className="form-note">
                {t('detail.reviewNote')}
                {isTelegramMiniApp() ? t('detail.reviewNoteTelegram') : t('detail.reviewNoteWeb')}
              </p>
            </form>
          </section>
        </article>

        <aside className="detail-actions">
          <a className="button button-primary button-block" href={app.link} target="_blank" rel="noreferrer">
            {t('detail.openTelegram')}
          </a>
          <button
            className="button button-secondary button-block"
            type="button"
            onClick={handleUpvote}
            disabled={voted || voting}
          >
            {voted ? t('detail.voted') : voting ? t('detail.voting') : t('detail.vote', { count: formatNumber(locale, app.upvotes) })}
          </button>
          <Link className="button button-outline button-block" to={lp(`/promote?app=${app.slug}`)}>
            {t('detail.promoteThis')}
          </Link>

          <dl className="info-table">
            <div><dt>{t('detail.infoDeveloper')}</dt><dd>{app.developer}</dd></div>
            <div><dt>{t('detail.infoUsername')}</dt><dd dir="ltr">@{app.username}</dd></div>
            <div><dt>{t('detail.infoType')}</dt><dd>{app.isMiniApp ? t('common.miniApp') : t('common.bot')}</dd></div>
            <div><dt>{t('detail.infoPersian')}</dt><dd>{app.supportsPersian ? t('detail.yes') : t('detail.no')}</dd></div>
            <div><dt>{t('detail.infoOrigin')}</dt><dd>{t(app.origin === 'iran' ? 'common.originIran' : 'common.originGlobal')}</dd></div>
            <div><dt>{t('detail.infoLanguages')}</dt><dd>{languageLabelLocale(locale, app.languages)}</dd></div>
            <div><dt>{t('detail.infoCategory')}</dt><dd>{categorySlugByFa(app.category) ? <Link to={lp(`/category/${categorySlugByFa(app.category)}`)}>{categoryNameByFa(app.category)}</Link> : categoryNameByFa(app.category)}</dd></div>
            <div><dt>{t('detail.infoListedSince')}</dt><dd>{formatDateLocale(locale, app.createdAt)}</dd></div>
            <div><dt>{t('common.lastUpdated')}</dt><dd>{formatDateLocale(locale, app.updatedAt)}</dd></div>
            <div><dt>{t('detail.infoVerification')}</dt><dd>{app.verified ? t('common.verified') : t('detail.pendingVerification')}</dd></div>
          </dl>
        </aside>
      </div>

      {app.similar.length > 0 && (
        <section className="section-block similar-section">
          <div className="section-heading">
            <div>
              <span className="section-kicker">{t('detail.similarKicker')}</span>
              <h2>{t('detail.similarTitle')}</h2>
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
