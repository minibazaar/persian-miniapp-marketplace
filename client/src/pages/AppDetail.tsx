import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard, AppIcon, DeveloperBadge, GreenCheckBadge, LanguageBadges, OriginBadge, Stars, VerifiedBadge } from '../components/AppCard';
import { BeforeYouOpen, DataSafetySection } from '../components/DataSafety';
import { ScamMiniWidget } from '../components/ScamMiniWidget';
import { ErrorState, LoadingState } from '../components/States';
import { WishlistButton } from '../components/WishlistButton';
import { useI18n } from '../i18n';
import { fetchApp, fetchReviews, postReview, postReviewHelpful, upvoteApp } from '../lib/api';
import { getPrerenderData } from '../lib/prerender';
import { formatDateLocale, formatMonthlyUsersLocale, formatNumber, formatRatingLocale, languageLabelLocale } from '../lib/format';
import { appSupportsLang, localizedDescription, localizedFeatures, localizedName, localizedShort } from '../lib/lang';
import { recordRecent } from '../lib/library';
import { asksWalletConnect, resolveDeveloper, securitySteps } from '../lib/safety';
import { getTelegramDisplayName, isTelegramMiniApp } from '../lib/telegram';
import type { AppDetail as AppDetailType, AppReview } from '../types';

const HELPFUL_KEY = 'mb_helpful_voted';

function readHelpfulVoted(): number[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(HELPFUL_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is number => typeof id === 'number') : [];
  } catch {
    return [];
  }
}

function ReviewStars({ value }: { value: number }) {
  const { locale, t } = useI18n();
  return (
    <span className="review-stars" aria-label={t('common.ratingOf', { rating: formatRatingLocale(locale, value) })}>
      <span aria-hidden="true">{'★'.repeat(value)}{'☆'.repeat(Math.max(0, 5 - value))}</span>
    </span>
  );
}

function RatingHistogram({ reviews }: { reviews: AppReview[] }) {
  const { locale, t } = useI18n();
  const total = reviews.length;
  if (total === 0) return null;
  const average = reviews.reduce((sum, review) => sum + review.rating, 0) / total;
  return (
    <div className="rating-histogram" aria-label={t('detail.histogramAria')}>
      <div className="histogram-summary">
        <strong>{formatRatingLocale(locale, average)}</strong>
        <Stars rating={average} />
        <small>{t('detail.basedOnReviews', { count: formatNumber(locale, total) })}</small>
      </div>
      <div className="histogram-bars">
        {[5, 4, 3, 2, 1].map((star) => {
          const count = reviews.filter((review) => review.rating === star).length;
          const pct = Math.round((count / total) * 100);
          return (
            <div className="histogram-row" key={star}>
              <span className="histogram-star">{formatNumber(locale, star)} ★</span>
              <span className="histogram-track" aria-hidden="true">
                <span className="histogram-fill" style={{ width: `${pct}%` }} />
              </span>
              <span className="histogram-count">{formatNumber(locale, count)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AppDetailPage() {
  const { locale, t, lp, categoryNameByFa, categorySlugByFa, serverMessage, errorMessage } = useI18n();
  const { slug = '' } = useParams();
  // First paint from the prerender snapshot embedded in the shell;
  // the API refresh below replaces it in the background.
  const embeddedApp = useMemo(() => {
    const embedded = getPrerenderData()?.app;
    return embedded && embedded.slug === slug ? embedded : null;
  }, [slug]);
  const [app, setApp] = useState<AppDetailType | null>(() => embeddedApp);
  const [loading, setLoading] = useState(() => !embeddedApp);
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
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [shared, setShared] = useState(false);
  const [helpfulVoted, setHelpfulVoted] = useState<number[]>(() => readHelpfulVoted());
  const [helpfulCounts, setHelpfulCounts] = useState<Record<number, number>>({});

  useEffect(() => {
    let cancelled = false;
    if (embeddedApp) {
      setApp(embeddedApp);
      setVoted(window.localStorage.getItem(`minibazaar-voted-${embeddedApp.slug}`) === '1');
      recordRecent(embeddedApp.slug);
    } else {
      setLoading(true);
    }
    setError('');
    fetchApp(slug)
      .then((detail) => {
        if (cancelled) return;
        setApp(detail);
        setVoted(window.localStorage.getItem(`minibazaar-voted-${detail.slug}`) === '1');
        recordRecent(detail.slug);
      })
      .catch((err: unknown) => {
        if (!cancelled && !embeddedApp) setError(errorMessage(err, 'detail.loadError'));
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

  useEffect(() => {
    if (lightbox === null) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setLightbox(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  // Similar apps: same category from the API, re-ranked by shared
  // tags when the catalog provides them.
  const similarApps = useMemo(() => {
    if (!app) return [];
    const ownTags = new Set(app.tags ?? []);
    return [...app.similar]
      .filter((similar) => similar.slug !== app.slug && appSupportsLang(similar, locale))
      .sort((a, b) => {
        const sharedA = (a.tags ?? []).filter((tag) => ownTags.has(tag)).length;
        const sharedB = (b.tags ?? []).filter((tag) => ownTags.has(tag)).length;
        return sharedB - sharedA || b.rating - a.rating;
      });
  }, [app]);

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

  async function handleShare() {
    if (!app) return;
    const url = `${window.location.origin}${lp(`/app/${app.slug}`)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: localizedName(app, locale), url });
        return;
      } catch {
        /* dismissed — fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setShared(true);
    } catch {
      setShared(false);
    }
  }

  async function handleHelpful(review: AppReview) {
    if (helpfulVoted.includes(review.id)) return;
    const nextVoted = [...helpfulVoted, review.id];
    setHelpfulVoted(nextVoted);
    try {
      window.localStorage.setItem(HELPFUL_KEY, JSON.stringify(nextVoted));
    } catch {
      /* storage unavailable */
    }
    setHelpfulCounts((current) => ({
      ...current,
      [review.id]: (current[review.id] ?? review.helpful ?? review.helpfulCount ?? 0) + 1,
    }));
    try {
      const count = await postReviewHelpful(review.id);
      setHelpfulCounts((current) => ({ ...current, [review.id]: count }));
    } catch {
      /* optimistic count stands; the vote is recorded locally */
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

  const developer = resolveDeveloper(app);
  const walletWarning = asksWalletConnect(app);
  const appName = localizedName(app, locale);

  return (
    <main className="container page-main detail-page">
      <Link className="back-link" to={lp('/search')}>{t('detail.back')}</Link>

      <section className="detail-hero">
        <AppIcon app={app} size="xl" />
        <div className="detail-title">
          <div className="detail-badges">
            <span className="chip">{categoryNameByFa(app.category)}</span>
            <span className="chip chip-soft">{app.isMiniApp ? t('detail.miniAppTelegram') : t('detail.botTelegram')}</span>
            <LanguageBadges app={app} />
            <OriginBadge origin={app.origin} />
            {app.security?.greenCheck && <GreenCheckBadge />}
            {app.verified && <VerifiedBadge />}
            <DeveloperBadge app={app} />
          </div>
          <h1>{appName}</h1>
          <p className="detail-english" dir="ltr">{app.nameEn || app.nameFa} · @{app.username}</p>
          <p className="detail-developer-line">
            {t('detail.infoDeveloper')}:{' '}
            <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}>{developer.name}</Link>
          </p>
          <p className="detail-short">{localizedShort(app, locale)}</p>
          <div className="detail-metrics">
            <Stars rating={app.rating} />
            {app.reviewCount > 0 && <span>{t('detail.reviewsCount', { count: formatNumber(locale, app.reviewCount) })}</span>}
            <span>👥 {formatMonthlyUsersLocale(locale, app.monthlyUsers, { million: t('common.monthlyUsersMillion'), thousand: t('common.monthlyUsersThousand'), plain: t('common.monthlyUsers') })}</span>
            <span>{t('detail.votes', { count: formatNumber(locale, app.upvotes) })}</span>
          </div>
          <div className="detail-hero-actions">
            <WishlistButton slug={app.slug} className="detail-wishlist" />
            <button type="button" className="button button-ghost" onClick={() => void handleShare()}>
              {shared ? t('detail.linkCopied') : t('detail.share')}
            </button>
            <Link className="button button-ghost" to={lp(`/check/${encodeURIComponent(app.slug)}`)}>
              {t('detail.viewCheck')}
            </Link>
            <Link className="button button-danger-ghost" to={lp(`/scam-check?report=${encodeURIComponent(app.username)}`)}>
              {t('detail.reportApp')}
            </Link>
          </div>
        </div>
      </section>

      {walletWarning && (
        <div className="wallet-warning" role="alert">
          <strong>{t('detail.walletWarningTitle')}</strong>
          <p>{t('detail.walletWarningText')}</p>
          <Link to={lp('/guides/stay-safe')}>{t('detail.safetyGuideLink')}</Link>
        </div>
      )}

      {app.screenshots.length > 0 && (
        <section className="screenshot-gallery" aria-label={t('detail.screenshotsAria')}>
          {app.screenshots.map((src, index) => (
            <button
              key={src}
              type="button"
              className="screenshot-item"
              onClick={() => setLightbox(index)}
              aria-label={t('detail.enlargeScreenshot', { index: formatNumber(locale, index + 1) })}
            >
              <img
                src={src}
                alt={t('detail.screenshotAlt', { name: appName })}
                loading="lazy"
                decoding="async"
                width={270}
                height={480}
              />
            </button>
          ))}
        </section>
      )}

      {lightbox !== null && app.screenshots[lightbox] && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={t('detail.screenshotsAria')} onClick={() => setLightbox(null)}>
          <img src={app.screenshots[lightbox]} alt={t('detail.screenshotAlt', { name: appName })} />
          <div className="lightbox-controls" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className="button button-ghost"
              disabled={lightbox === 0}
              onClick={() => setLightbox(lightbox - 1)}
            >
              {t('detail.prevScreenshot')}
            </button>
            <span>
              {formatNumber(locale, lightbox + 1)} / {formatNumber(locale, app.screenshots.length)}
            </span>
            <button
              type="button"
              className="button button-ghost"
              disabled={lightbox >= app.screenshots.length - 1}
              onClick={() => setLightbox(lightbox + 1)}
            >
              {t('detail.nextScreenshot')}
            </button>
            <button type="button" className="button button-primary" onClick={() => setLightbox(null)}>
              {t('detail.closeScreenshot')}
            </button>
          </div>
        </div>
      )}

      <div className="detail-layout">
        <article className="detail-content">
          <section>
            <h2>{t('detail.aboutApp')}</h2>
            <p>{localizedDescription(app, locale)}</p>
            {locale !== 'en' && app.descriptionEn && localizedDescription(app, locale) !== app.descriptionEn && (
              <p className="detail-english-desc" dir="ltr">{app.descriptionEn}</p>
            )}
            {(app.tags ?? []).length > 0 && (
              <div className="detail-tags" aria-label={t('detail.tagsLabel')}>
                {(app.tags ?? []).map((tag) => (
                  <Link key={tag} className="chip chip-soft" to={lp(`/search?q=${encodeURIComponent(tag)}`)}>
                    {tag}
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2>{t('detail.features')}</h2>
            <ul className="feature-list">
              {localizedFeatures(app, locale).map((feature) => (
                <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>
              ))}
            </ul>
          </section>

                      <DataSafetySection app={app} />

          <section className="safety-note">
            <h2>{t('detail.safetyTitle')}</h2>
            <p>{t('detail.safetyText')}</p>
            <Link to={lp(`/check/${encodeURIComponent(app.slug)}`)}>{t('detail.viewCheck')}</Link>
            {' · '}
            <Link to={lp('/guides/stay-safe')}>{t('detail.safetyGuideLink')}</Link>
          </section>

          {securitySteps(app).length > 0 && (
            <section className="security-section" aria-labelledby="security-title">
              <h2 id="security-title">{t('security.title')}</h2>
              <p>{t('security.intro')}</p>
              <ul className="security-steps">
                {securitySteps(app).map((step) => (
                  <li key={step.key} className={step.passed ? 'passed' : 'failed'}>
                    <span className="step-mark" aria-hidden="true">{step.passed ? '✓' : '—'}</span>
                    <span>{t(`security.step.${step.key}`)}</span>
                    <span className="sr-only">{step.passed ? t('security.passed') : t('security.failed')}</span>
                  </li>
                ))}
              </ul>
              {app.security?.greenCheck ? (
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
            <RatingHistogram reviews={reviews} />

            {reviews.length > 0 && (
              <ul className="review-list">
                {reviews.map((review) => {
                  const helpfulCount = helpfulCounts[review.id] ?? review.helpful ?? review.helpfulCount ?? 0;
                  const hasVoted = helpfulVoted.includes(review.id);
                  return (
                    <li key={review.id} className="review-item">
                      <div className="review-head">
                        <strong>{review.authorName}</strong>
                        <ReviewStars value={review.rating} />
                        <small>{formatDateLocale(locale, review.createdAt)}</small>
                      </div>
                      <p>{review.text}</p>
                      <button
                        type="button"
                        className={hasVoted ? 'helpful-button voted' : 'helpful-button'}
                        disabled={hasVoted}
                        aria-pressed={hasVoted}
                        onClick={() => void handleHelpful(review)}
                      >
                        {hasVoted ? t('detail.helpfulVoted') : t('detail.helpful')}
                        {helpfulCount > 0 && ` (${formatNumber(locale, helpfulCount)})`}
                      </button>
                    </li>
                  );
                })}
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
          <BeforeYouOpen app={app} />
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
            <div>
              <dt>{t('detail.infoDeveloper')}</dt>
              <dd>
                <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}>{developer.name}</Link>{' '}
                <DeveloperBadge app={app} compact />
              </dd>
            </div>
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

            {similarApps.length > 0 && (
        <section className="section-block similar-section">
          <div className="section-heading">
            <div>
              <span className="section-kicker">{t('detail.similarKicker')}</span>
              <h2>{t('detail.similarTitle')}</h2>
            </div>
          </div>
          <div className="app-rail">
            {similarApps.map((similar) => <AppCard key={similar.id} app={similar} />)}
          </div>
        </section>
      )}

      <section className="detail-scam-widget" aria-labelledby="detail-scam-widget-title">
        <h2 id="detail-scam-widget-title">{t('detail.checkAnotherTitle')}</h2>
        <p>{t('scam.anyInputHint')}</p>
        <ScamMiniWidget compact />
      </section>

      <div className="sticky-install-bar">
        <span className="sticky-install-meta">
          <strong>{appName}</strong>
          <small>
            {app.security?.greenCheck ? t('security.greenCheck') : t('detail.beforeTitle')} · ★ {formatRatingLocale(locale, app.rating)}
          </small>
        </span>
        <a className="button button-primary" href={app.link} target="_blank" rel="noreferrer">
          {t('detail.openTelegram')}
        </a>
      </div>
    </main>
  );
}
