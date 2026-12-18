import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard, AppIcon, DeveloperBadge, GreenCheckBadge, GreenCheckTrustLine, LanguageBadges, OriginBadge, ReviewSummary, SecurityStatusBadge, SlotBadge, Stars, VerifiedBadge } from '../components/AppCard';
import { BeforeYouOpen, DataSafetySection } from '../components/DataSafety';
import { FollowDeveloperButton } from '../components/FollowDeveloperButton';
import { ReportAppForm } from '../components/ReportAppForm';
import { ScamMiniWidget } from '../components/ScamMiniWidget';
import { TrustSignalsPanel } from '../components/TrustSignals';
import { ErrorState, LoadingState } from '../components/States';
import { WishlistButton } from '../components/WishlistButton';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApp, fetchDeveloper, fetchReviews, fetchSimilar, postReview, postReviewHelpful, recordAppClick, upvoteApp } from '../lib/api';
import { getPrerenderData } from '../lib/prerender';
import { formatDateLocale, formatNumber, formatRatingLocale, languageLabelLocale } from '../lib/format';
import { appSupportsLang, hasAnyFeatures, localizedDescription, localizedFeatures, localizedName, localizedShort } from '../lib/lang';
import { byTrustScore, securityStatus, trustTier, verificationDate } from '../lib/catalog';
import { nextReviewDate } from '../lib/trust-status';
import { recordRecent } from '../lib/library';
import { trackDiscovery } from '../lib/discovery';
import { trackEvent } from '../lib/analytics';
import { asksWalletConnect, resolveDataSafety, localizedDeveloperName, resolveDeveloper, resolvePricing, safeExternalUrl, securitySteps } from '../lib/safety';
import { canonicalUrl, setPageMeta } from '../lib/page-meta';
import { buildTelegramDeepLink, classifyIntroVideoUrl, websiteHost } from '../lib/app-profile';
import { getTelegramDisplayName, isTelegramMiniApp } from '../lib/telegram';
import type { AppDetail as AppDetailType, AppReview, DeveloperAppSummary, MarketplaceApp } from '../types';
import { useAuth, useNoIndex } from '../lib/auth';
import appIconSlugs from '../lib/app-icons.json';

const APP_ICON_SLUGS = new Set<string>(appIconSlugs as string[]);

/** Voted flag in localStorage; storage may throw (private mode). */
function readVoted(slug: string): boolean {
  try {
    return window.localStorage.getItem(`minibazaar-voted-${slug}`) === '1';
  } catch {
    return false;
  }
}
function writeVoted(slug: string): void {
  try {
    window.localStorage.setItem(`minibazaar-voted-${slug}`, '1');
  } catch {
    /* storage unavailable */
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
  const [reviewsState, setReviewsState] = useState<'loading' | 'loaded' | 'failed'>('loading'); // 'failed' ≠ zero reviews
  const [reviewName, setReviewName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewNotice, setReviewNotice] = useState('');
  const [lightbox, setLightbox] = useState<number | null>(null);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);
  const lightboxTriggerRef = useRef<HTMLElement | null>(null);
  const [shared, setShared] = useState(false);
  const [helpfulState, setHelpfulState] = useState<Record<number, { count: number; voted: boolean }>>({});
  const [helpfulSignInFor, setHelpfulSignInFor] = useState<number | null>(null);
  // Unknown-slug soft-404 shell must never be indexed (audit 13 Dec).
  useNoIndex(!loading && (Boolean(error) || !app));
  const { user: authUser } = useAuth();
  const [developerApps, setDeveloperApps] = useState<DeveloperAppSummary[]>([]);
  // Pass 2: the developer profile also carries the real follower count.
  const [developerFollowerCount, setDeveloperFollowerCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    if (embeddedApp) {
      setApp(embeddedApp);
      setVoted(readVoted(embeddedApp.slug));
    } else {
      setLoading(true);
    }
    setError('');
    fetchApp(slug)
      .then((detail) => {
        if (cancelled) return;
        setApp(detail);
        setVoted(readVoted(detail.slug));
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

  // Recently-viewed: record only after a short dwell on the page,
  // once per slug, so instant click-throughs do not prepopulate
  // the home rail with apps the user never actually looked at.
  useEffect(() => {
    if (!app?.slug) return;
    const timer = window.setTimeout(() => recordRecent(app.slug), 1500);
    return () => window.clearTimeout(timer);
  }, [app?.slug]);

  // TDR funnel: product view, then evidence section actually seen.
  useEffect(() => {
    if (!app) return;
    trackDiscovery(
      { eventType: 'product_view', productKind: 'mini-app', productSlug: app.slug },
      locale,
    );
    trackEvent('app_view', {
      language: locale,
      app_slug: app.slug,
      category: categorySlugByFa(app.category) ?? undefined,
    });
    const section = document.querySelector('.security-section');
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          trackDiscovery(
            { eventType: 'evidence_view', productKind: 'mini-app', productSlug: app.slug },
            locale,
          );
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(section);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.slug]);

  useEffect(() => {
    let cancelled = false;
    setReviewsState('loading');
    fetchReviews(slug)
      .then((result) => {
        if (cancelled) return;
        setReviews(result.reviews);
        setReviewAverage(result.average);
        setReviewsState('loaded');
      })
      .catch(() => {
        if (cancelled) return;
        setReviews([]);
        setReviewAverage(null);
        setReviewsState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, slug]);

  useEffect(() => {
    const displayName = getTelegramDisplayName();
    if (displayName) setReviewName((current) => current || displayName);
  }, []);

  // Lightbox focus management: move focus in on open, trap Tab
  // inside the dialog, Escape/arrows navigate, and focus returns
  // to the thumbnail that opened it on close.
  useEffect(() => {
    if (lightbox === null) return;
    lightboxCloseRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLightbox(null);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        // Direction-aware: in RTL, "next" is visually leftwards.
        const rtl = document.documentElement.dir === 'rtl';
        const delta = (event.key === 'ArrowRight') !== rtl ? 1 : -1;
        setLightbox((current) =>
          current === null
            ? current
            : Math.min(Math.max(current + delta, 0), (app?.screenshots.length ?? 1) - 1),
        );
        return;
      }
      if (event.key !== 'Tab' || !lightboxRef.current) return;
      const focusable = Array.from(
        lightboxRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      lightboxTriggerRef.current?.focus();
    };
    // app?.screenshots.length only bounds arrow navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightbox === null]);

  // Similar apps (workstream 4): ranked server-side (security
  // gate → same category → shared languages → trust score, paid
  // placements excluded, cap 6). The detail payload's embedded
  // list is the instant fallback; the dedicated endpoint re-ranks
  // per UI language. Client-side language filtering still applies
  // so discovery surfaces only show apps in the active locale.
  const [serverSimilar, setServerSimilar] = useState<MarketplaceApp[] | null>(null);
  useEffect(() => {
    if (!app) return;
    let cancelled = false;
    fetchSimilar(app.slug, locale)
      .then((apps) => {
        if (!cancelled) setServerSimilar(apps);
      })
      .catch(() => {
        if (!cancelled) setServerSimilar(null);
      });
    return () => {
      cancelled = true;
    };
  }, [app?.slug, locale]);

  const similarApps = useMemo(() => {
    if (!app) return [];
    const pool = serverSimilar ?? app.similar;
    const ownTags = new Set(app.tags ?? []);
    return [...pool]
      .filter((similar) => similar.slug !== app.slug && appSupportsLang(similar, locale))
      .sort((a, b) => {
        const sharedA = (a.tags ?? []).filter((tag) => ownTags.has(tag)).length;
        const sharedB = (b.tags ?? []).filter((tag) => ownTags.has(tag)).length;
        return trustTier(a) - trustTier(b) || sharedB - sharedA || byTrustScore(locale)(a, b);
      })
      .slice(0, 6);
  }, [app, locale, serverSimilar]);

  // "More by developer": the developer's other published apps.
  useEffect(() => {
    if (!app) return;
    let cancelled = false;
    const developerSlug = resolveDeveloper(app).slug;
    fetchDeveloper(developerSlug)
      .then((profile) => {
        if (!cancelled) {
          setDeveloperApps(profile.apps.filter((other) => other.slug !== app.slug));
          setDeveloperFollowerCount(profile.followerCount);
        }
      })
      .catch(() => {
        if (!cancelled) setDeveloperApps([]);
      });
    return () => {
      cancelled = true;
    };
  }, [app]);

  // Play-style page meta + structured data for SPA navigation: the
  // prerender shell already carries these on direct load; this keeps
  // title/meta/JSON-LD correct after in-app navigation. Ratings in
  // JSON-LD come only from real loaded reviews, never the curated
  // display rating.
  useEffect(() => {
    if (!app) return;
    const name = localizedName(app, locale);
    const categoryLabel = categoryNameByFa(app.category);
    const pageUrl = canonicalUrl(lp(`/app/${app.slug}`));
    const description = localizedShort(app, locale);
    const image = app.screenshots[0]
      ? app.screenshots[0].startsWith('http')
        ? app.screenshots[0]
        : `${window.location.origin}${app.screenshots[0]}`
      : APP_ICON_SLUGS.has(app.slug)
        ? `${window.location.origin}/app-icons/${app.slug}.jpg`
        : `${window.location.origin}/og-image.png`;

    const title =
      categoryLabel.trim().toLowerCase() === name.trim().toLowerCase()
        ? `${name} | ${t('brand.name')}`
        : `${name} — ${categoryLabel} | ${t('brand.name')}`;
    // Central meta stack: og/twitter mirror title/description,
    // canonical is trailing-slash, unmount restores the route
    // baseline exactly (no stale app title on the next page).
    const removeMeta = setPageMeta('app-detail', {
      title,
      description,
      canonical: pageUrl,
      ogImage: image,
    });

    const CATEGORY_SCHEMA: Record<string, string> = {
      'بازی': 'GameApplication',
      'مالی': 'FinanceApplication',
      'آموزش': 'EducationalApplication',
      'موسیقی': 'MultimediaApplication',
      'اخبار': 'CommunicationApplication',
      'سرگرمی': 'EntertainmentApplication',
      'ابزار مدیریت': 'BusinessApplication',
      'ابزار': 'UtilitiesApplication',
      'دستیار': 'UtilitiesApplication',
    };
    const payments = resolveDataSafety(app).payments;
    const pricing = resolvePricing(app);
    const iapParts = [
      ...(pricing.stars !== null ? [`${pricing.stars} Telegram Stars`] : []),
      ...(pricing.ton !== null ? [`${pricing.ton} TON`] : []),
      ...(pricing.stars === null && pricing.ton === null && payments
        ? [payments.stars ? 'Telegram Stars' : null, payments.ton ? 'TON' : null, payments.card ? 'bank card' : null].filter(
            (part): part is string => part !== null,
          )
        : []),
    ];
    const developer = resolveDeveloper(app);
    const schema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name,
      description: localizedDescription(app, locale).slice(0, 300),
      url: pageUrl,
      applicationCategory: CATEGORY_SCHEMA[app.category] || 'UtilitiesApplication',
      operatingSystem: 'Telegram',
      inLanguage: app.languages,
      offers: iapParts.length
        ? [
            { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
            {
              '@type': 'Offer',
              description: `Free to open; in-app purchases available (${iapParts.join(', ')})`,
              availability: 'https://schema.org/InStock',
              url: pageUrl,
            },
          ]
        : { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
      isAccessibleForFree: true,
      installUrl: buildTelegramDeepLink(app),
      potentialAction: { '@type': 'InstallAction', target: buildTelegramDeepLink(app) },
      author: {
        '@type': 'Organization',
        name: developer.name,
        url: `${window.location.origin}${lp(`/developer/${encodeURIComponent(developer.slug)}`)}`,
      },
    };
    const screenshotUrls = app.screenshots.map((src) => (src.startsWith('https://') ? src : src.startsWith('/') ? `${window.location.origin}${src}` : '')).filter(Boolean);
    if (screenshotUrls.length) {
      schema.image = screenshotUrls;
      schema.screenshot = screenshotUrls;
    }
    // datePublished is the developer-declared launch date when one
    // exists, else the MiniBazaar listing date.
    if (app.releaseDate) schema.datePublished = app.releaseDate;
    else if (app.createdAt) schema.datePublished = String(app.createdAt).slice(0, 10);
    const modified = app.lastUpdatedAt ?? app.updatedAt;
    if (modified) schema.dateModified = String(modified).slice(0, 10);
    if (reviewAverage !== null && reviews.length > 0) {
      schema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: String(reviewAverage),
        reviewCount: reviews.length,
        bestRating: '5',
        worstRating: '1',
      };
    }
    const categorySlug = categorySlugByFa(app.category);
    const breadcrumbs = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: t('brand.name'), item: `${window.location.origin}${lp('/')}` },
        ...(categorySlug
          ? [{ '@type': 'ListItem', position: 2, name: categoryLabel, item: `${window.location.origin}${lp(`/category/${categorySlug}`)}` }]
          : []),
        { '@type': 'ListItem', position: categorySlug ? 3 : 2, name, item: pageUrl },
      ],
    };
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'mb-app-jsonld';
    script.textContent = JSON.stringify([schema, breadcrumbs]);
    document.head.appendChild(script);

    return () => {
      removeMeta();
      script.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, locale, reviewAverage, reviews.length]);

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
      writeVoted(app.slug);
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
    // Helpful votes are signed-in-only, one per user, toggleable.
    if (!authUser) {
      setHelpfulSignInFor(review.id);
      return;
    }
    const currentCount = review.helpful ?? review.helpfulCount ?? 0;
    const currentVoted = review.votedByMe ?? false;
    const optimistic = helpfulState[review.id] ?? { count: currentCount, voted: currentVoted };
    setHelpfulState((current) => ({
      ...current,
      [review.id]: {
        count: Math.max(0, optimistic.count + (optimistic.voted ? -1 : 1)),
        voted: !optimistic.voted,
      },
    }));
    try {
      const result = await postReviewHelpful(review.id);
      setHelpfulState((current) => ({
        ...current,
        [review.id]: { count: result.helpful, voted: result.voted },
      }));
    } catch {
      // Revert the optimistic toggle; a 401 means the session
      // expired — prompt sign-in instead.
      setHelpfulState((current) => ({
        ...current,
        [review.id]: { count: currentCount, voted: currentVoted },
      }));
      setHelpfulSignInFor(review.id);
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
  // Non-green explanation: name not-yet-passed steps (≠ scam).
  const failedSecuritySteps = app.security?.greenCheck ? [] : securitySteps(app).filter((s) => !s.passed);
  const failedStepTitles = failedSecuritySteps.map((s) => t(`trust.step.${s.key}.title` as MessageKey)).join(locale === 'en' ? ', ' : '، ');
  const walletWarning = asksWalletConnect(app);
  const appName = localizedName(app, locale);
  const openHref = buildTelegramDeepLink(app);
  const introVideoUrl = safeExternalUrl(app.introVideoUrl);
  const introVideo = introVideoUrl ? classifyIntroVideoUrl(introVideoUrl) : null;
  const officialWebsite = safeExternalUrl(app.officialWebsite);

  return (
    <main className="container page-main detail-page">
      <Link className="back-link" to={lp('/search')}>{t('detail.back')}</Link>

      <section className="detail-hero">
        <AppIcon app={app} size="xl" />
        <div className="detail-title">
          <div className="detail-badges">
            {/* Hide the category chip when it repeats the app name
                verbatim (Admin Tools app, Admin Tools category). */}
            {categoryNameByFa(app.category).trim().toLowerCase() !== appName.trim().toLowerCase() &&
              (categorySlugByFa(app.category) ? (
                <Link className="chip" to={lp(`/category/${categorySlugByFa(app.category)}`)}>
                  {categoryNameByFa(app.category)}
                </Link>
              ) : (
                <span className="chip">{categoryNameByFa(app.category)}</span>
              ))}
            <span className="chip chip-soft">{app.isMiniApp ? t('detail.miniAppTelegram') : t('detail.botTelegram')}</span>
            <LanguageBadges app={app} />
            <OriginBadge origin={app.origin} />
            <SecurityStatusBadge app={app} />
            {app.verified && <VerifiedBadge />}
            <SlotBadge app={app} />
            <DeveloperBadge app={app} />
          </div>
          {securityStatus(app) === 'reported' && (
            <p className="security-status-note reported" role="note">
              {t('security.status.reportedNote')}
            </p>
          )}
          {app.security?.greenCheck ? (
            <p className="detail-trust-line"><GreenCheckTrustLine app={app} /></p>
          ) : (
            <p className="security-status-note" role="note">
              {failedSecuritySteps.length > 0 ? t('security.cardNotPassed', { steps: failedStepTitles }) : t('security.notEarnedText')}
            </p>
          )}
          <h1>{appName}</h1>
          <p className="detail-english" dir="ltr">{app.nameEn || app.nameFa} · @{app.username}</p>
          <p className="detail-developer-line">
            {t('detail.infoDeveloper')}:{' '}
            <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}><bdi>{localizedDeveloperName(developer.name, locale)}</bdi></Link>{' '}
            <FollowDeveloperButton slug={developer.slug} followerCount={developerFollowerCount} />
          </p>
          <p className="detail-short">{localizedShort(app, locale) || t('detail.summaryNotLocalized')}</p>
          <div className="detail-metrics">
            <ReviewSummary app={app} />
            {/* Real MiniBazaar-measured view/click counts. Hidden while
                zero (or absent from a prerender snapshot): a new listing
                shows nothing rather than a fake-looking "0 views" —
                absence means "no data yet", never an invented number. */}
            {(app.viewCount ?? 0) > 0 && (
              <span>{t('detail.viewsCount', { count: formatNumber(locale, app.viewCount ?? 0) })}</span>
            )}
            {(app.clickCount ?? 0) > 0 && (
              <span>{t('detail.clicksCount', { count: formatNumber(locale, app.clickCount ?? 0) })}</span>
            )}
          </div>
          <div className="detail-hero-actions">
            <WishlistButton slug={app.slug} className="detail-wishlist" />
            <button type="button" className="button button-ghost" onClick={() => void handleShare()}>
              {shared ? t('detail.linkCopied') : t('detail.share')}
            </button>
            <Link className="button button-ghost" to={lp(`/check/${encodeURIComponent(app.slug)}`)}>
              {t('detail.viewCheck')}
            </Link>
            <Link className="button button-ghost" to={lp(`/compare?apps=${encodeURIComponent(app.slug)}`)}>
              {t('detail.compare')}
            </Link>
            <ReportAppForm slug={app.slug} />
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

      {/* Screenshots are developer-supplied only (Submit/My Apps URL
          fields, admin-approved; 2/150 apps have them today). Never
          scrape or fabricate app imagery: apps without screenshots
          get this honest placeholder instead of a fake gallery. */}
      {app.screenshots.length === 0 && (
        <section className="screenshot-placeholder" aria-label={t('detail.screenshotsAria')}>
          <AppIcon app={app} className="screenshot-placeholder-icon" />
          <div>
            <h2>{t('detail.noScreenshotsTitle')}</h2>
            <p>{t('detail.noScreenshotsText')}</p>
          </div>
        </section>
      )}
      {app.screenshots.length > 0 && (
        <section className="screenshot-gallery" aria-label={t('detail.screenshotsAria')}>
          {app.screenshots.filter((s) => s.startsWith('https://') || s.startsWith('/')).map((src, index) => (
            <button
              key={src}
              type="button"
              className="screenshot-item"
              onClick={(event) => {
                lightboxTriggerRef.current = event.currentTarget;
                setLightbox(index);
              }}
              aria-label={t('detail.enlargeScreenshot', { index: formatNumber(locale, index + 1) })}
            >
              <img
                src={src}
                alt={t('detail.screenshotAlt', { name: appName })}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
              />
            </button>
          ))}
        </section>
      )}

      {introVideoUrl && introVideo && (
        <section className="intro-video-section" aria-labelledby="intro-video-title">
          <h2 id="intro-video-title">{t('detail.introVideo')}</h2>
          {introVideo.embedUrl ? (
            <div className="intro-video-frame">
              <iframe
                src={introVideo.embedUrl}
                title={t('detail.introVideoTitle', { name: appName })}
                loading="lazy"
                allow="accelerometer; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
          ) : introVideo.kind === 'mp4' ? (
            <div className="intro-video-frame">
              <video src={introVideoUrl} controls preload="none" playsInline />
            </div>
          ) : (
            <p>
              <a
                className="button button-outline"
                href={introVideoUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('detail.watchIntroVideo')} <span aria-hidden="true">↗</span>
              </a>
            </p>
          )}
        </section>
      )}

      {lightbox !== null && app.screenshots[lightbox] && (
        <div ref={lightboxRef} className="lightbox" role="dialog" aria-modal="true" aria-label={t('detail.screenshotsAria')} onClick={() => setLightbox(null)}>
          <img referrerPolicy="no-referrer" src={app.screenshots.filter((s) => s.startsWith('https://') || s.startsWith('/'))[lightbox] ?? ''} alt={t('detail.screenshotAlt', { name: appName })} />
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
            <button ref={lightboxCloseRef} type="button" className="button button-primary" onClick={() => setLightbox(null)}>
              {t('detail.closeScreenshot')}
            </button>
          </div>
        </div>
      )}

      <div className="detail-layout">
        <article className="detail-content">
          <section>
            <h2>{t('detail.aboutApp')}</h2>
            <p>{localizedDescription(app, locale) || t('detail.descriptionNotLocalized')}</p>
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

          {localizedFeatures(app, locale).length > 0 ? (
            <section>
              <h2>{t('detail.features')}</h2>
              <ul className="feature-list">
                {localizedFeatures(app, locale).map((feature) => (
                  <li key={feature}><span aria-hidden="true">✓</span>{feature}</li>
                ))}
              </ul>
            </section>
          ) : hasAnyFeatures(app) ? (
            <section>
              <h2>{t('detail.features')}</h2>
              <p className="features-not-localized">{t('detail.featuresNotLocalized')}</p>
            </section>
          ) : null}

                      <DataSafetySection app={app} />

          <section className="safety-note">
            <h2>{t('detail.safetyTitle')}</h2>
            <p>{t('detail.safetyText')}</p>
            <Link to={lp(`/check/${encodeURIComponent(app.slug)}`)}>{t('detail.viewCheck')}</Link>
            {' · '}
            <Link to={lp('/guides/stay-safe')}>{t('detail.safetyGuideLink')}</Link>
          </section>

          {(securitySteps(app).length > 0 || !app.security?.greenCheck) && (
            <section className="security-section" aria-labelledby="security-title">
              <h2 id="security-title">{t('security.title')}</h2>
              {securitySteps(app).length > 0 && (
                <>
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
                </>
              )}
              {app.security?.greenCheck ? (
                <>
                  <p className="security-status earned">
                    <GreenCheckBadge /> {t('security.earnedText')}
                  </p>
                </>
              ) : (
                <>
                  <p className="security-status">{t('security.notEarnedText')}</p>
                  <p className="security-status-note">
                    {failedSecuritySteps.length > 0
                      ? t('security.notEarnedSteps', { steps: failedStepTitles })
                      : securitySteps(app).length === 0
                        ? t('security.notEarnedNoData')
                        : t('security.status.unverifiedNote')}
                  </p>
                </>
              )}
              {securityStatus(app) === 'reported' ? (
                <p className="security-status-note reported">{t('security.status.reportedNote')}</p>
              ) : securityStatus(app) === 'unverified' && failedSecuritySteps.length === 0 && securitySteps(app).length > 0 ? (
                <p className="security-status-note">{t('security.status.unverifiedNote')}</p>
              ) : null}
              {(app.securityScanCount ?? app.security?.scanCount ?? 0) > 0 && (
                <p className="scan-history-line">
                  {t(
                    verificationDate(app).perApp ? 'trust.checkedOn' : 'trust.checkedCatalog',
                    { date: formatDateLocale(locale, verificationDate(app).date) },
                  )}
                  {' · '}
                  {t('trust.scanCount', {
                    count: formatNumber(locale, app.securityScanCount ?? app.security?.scanCount ?? 0),
                  })}
                </p>
              )}
              <p className="scan-history-line">
                {t('trust.nextReview', { date: formatDateLocale(locale, nextReviewDate(app)) })}
              </p>
              <div className="security-scope">
                <h4>{t('security.scopeTitle')}</h4>
                <p>{t('security.scopeChecked')}</p>
                <p>{t('security.scopeNotCheckedTitle')}</p>
                <ul>
                  <li>{t('security.scopeNotChecked1')}</li>
                  <li>{t('security.scopeNotChecked2')}</li>
                  <li>{t('security.scopeNotChecked3')}</li>
                </ul>
                {(app.securityScanCount ?? app.security?.scanCount ?? 0) > 0 && (
                  <p className="security-scope-valid">
                    {t('security.scopeValidUntil', {
                      date: formatDateLocale(
                        locale,
                        new Date(Date.parse(verificationDate(app).date) + 30 * 24 * 60 * 60 * 1000).toISOString(),
                      ),
                    })}
                  </p>
                )}
                <p>{t('security.scopeChangeNote')}</p>
              </div>
            </section>
          )}

          {/* Pass 2: per-factor trust breakdown, complementing the
              green-check steps above (no composite score). */}
          <TrustSignalsPanel
            app={app}
            reviewAverage={reviewAverage}
            reviewCount={reviewsState === 'loaded' ? reviews.length : app.reviewCount}
          />

                    <section className="reviews-section" aria-labelledby="reviews-title">
            <h2 id="reviews-title">{t('detail.reviews')}</h2>
            {reviewsState === 'loading' ? (
              <p className="reviews-summary">{t('common.loading')}</p>
            ) : reviewsState === 'failed' ? (
              <p className="reviews-summary" role="alert">{t('detail.reviewsLoadError')}</p>
            ) : reviews.length > 0 ? (
              reviewAverage !== null ? (
                <p className="reviews-summary">
                  <Stars rating={reviewAverage} /> {t('detail.reviewAverage', { count: formatNumber(locale, reviews.length) })}
                </p>
              ) : (
                <p className="reviews-summary">
                  {t('detail.reviewsCount', { count: formatNumber(locale, reviews.length) })}
                </p>
              )
            ) : (
              <>
                {/* Honest empty state: no stars, no average, and an
                    invitation for real testers — never fake reviews. */}
                <p className="reviews-summary">{t('detail.noReviews')}</p>
                <p className="reviews-empty-cta">
                  {t('detail.noReviewsInviteA')}{' '}
                  <a href="https://t.me/minibazaar_bot" target="_blank" rel="noreferrer" dir="ltr">
                    @minibazaar_bot
                  </a>{' '}
                  {t('detail.noReviewsInviteB')}
                </p>
              </>
            )}
            <RatingHistogram reviews={reviews} />

            {reviews.length > 0 && (
              <ul className="review-list">
                {reviews.map((review) => {
                  const state = helpfulState[review.id];
                  const helpfulCount = state?.count ?? review.helpful ?? review.helpfulCount ?? 0;
                  const hasVoted = state?.voted ?? review.votedByMe ?? false;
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
                        aria-pressed={hasVoted}
                        onClick={() => void handleHelpful(review)}
                      >
                        {hasVoted ? t('detail.helpfulVoted') : t('detail.helpful')}
                        {` (${formatNumber(locale, helpfulCount)})`}
                      </button>
                      {helpfulSignInFor === review.id && !authUser && (
                        <p className="helpful-signin">
                          <Link to={lp('/signin')}>{t('detail.helpfulSignIn')}</Link>
                        </p>
                      )}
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
          <a
            className="button button-primary button-block"
            href={openHref}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              recordAppClick(app.slug);
              trackDiscovery(
                { eventType: 'open_click', productKind: 'mini-app', productSlug: app.slug },
                locale,
              );
            }}
          >
            {t('detail.openTelegram')}
          </a>
          <button
            className="button button-secondary button-block"
            type="button"
            onClick={handleUpvote}
            disabled={voted || voting}
          >
            {voted ? t('detail.voted') : voting ? t('detail.voting') : t('detail.vote')}
          </button>
          <Link className="button button-outline button-block" to={lp(`/promote?app=${app.slug}`)}>
            {t('detail.promoteThis')}
          </Link>

          <dl className="info-table">
            <div>
              <dt>{t('detail.infoDeveloper')}</dt>
              <dd>
                <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}><bdi>{localizedDeveloperName(developer.name, locale)}</bdi></Link>{' '}
                <DeveloperBadge app={app} compact />
              </dd>
            </div>
            <div><dt>{t('detail.infoUsername')}</dt><dd dir="ltr">@{app.username}</dd></div>
            <div><dt>{t('detail.infoType')}</dt><dd>{app.isMiniApp ? t('common.miniApp') : t('common.bot')}</dd></div>
            <div><dt>{t('detail.infoPersian')}</dt><dd>{app.supportsPersian ? t('detail.yes') : t('detail.no')}</dd></div>
            <div><dt>{t('detail.infoLanguages')}</dt><dd>{languageLabelLocale(locale, app.languages)}</dd></div>
            <div><dt>{t('detail.infoCategory')}</dt><dd>{categorySlugByFa(app.category) ? <Link to={lp(`/category/${categorySlugByFa(app.category)}`)}>{categoryNameByFa(app.category)}</Link> : categoryNameByFa(app.category)}</dd></div>
            <div>
              <dt>{t('detail.priceTitle')}</dt>
              <dd>
                {(() => {
                  const pricing = resolvePricing(app);
                  const payments = resolveDataSafety(app).payments;
                  const priced = [
                    ...(pricing.stars !== null ? [t('detail.priceStars', { stars: pricing.stars })] : []),
                    ...(pricing.ton !== null ? [t('detail.priceTon', { ton: pricing.ton })] : []),
                  ];
                  if (priced.length) return `${t('common.free')} · ${priced.join(' · ')}`;
                  const names = payments
                    ? [payments.stars ? t('detail.dsPayStars') : null, payments.ton ? t('detail.dsPayTon') : null, payments.card ? t('detail.dsPayCard') : null].filter(
                        (part): part is string => part !== null,
                      )
                    : [];
                  return names.length ? `${t('common.free')} · ${names.join(locale === 'en' ? ', ' : '، ')}` : t('common.free');
                })()}
              </dd>
            </div>
            {app.releaseDate && (
              <div><dt>{t('detail.releaseDate')}</dt><dd>{formatDateLocale(locale, app.releaseDate)}</dd></div>
            )}
            <div><dt>{t('detail.infoListedSince')}</dt><dd>{formatDateLocale(locale, app.createdAt)}</dd></div>
            <div><dt>{t('common.lastUpdated')}</dt><dd>{formatDateLocale(locale, app.lastUpdatedAt ?? app.updatedAt)}</dd></div>
            {officialWebsite && (
              <div>
                <dt>{t('detail.officialWebsite')}</dt>
                <dd>
                  <a
                    className="official-website-link"
                    href={officialWebsite}
                    target="_blank"
                    rel="noopener noreferrer"
                    dir="ltr"
                  >
                    {websiteHost(officialWebsite)} <span aria-hidden="true">↗</span>
                  </a>
                </dd>
              </div>
            )}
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
            <Link
              to={lp(
                `/compare?apps=${[app.slug, ...similarApps.slice(0, 2).map((similar) => similar.slug)]
                  .map(encodeURIComponent)
                  .join(',')}`,
              )}
            >
              {t('detail.compareWithSimilar')}
            </Link>
          </div>
          <div className="app-rail">
            {similarApps.map((similar) => <AppCard key={similar.id} app={similar} />)}
          </div>
        </section>
      )}

      {developerApps.length > 0 && (
        <section className="section-block">
          <div className="section-heading">
            <div>
              <span className="section-kicker">{t('developer.kicker')}</span>
              <h2>
                <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}><bdi>{localizedDeveloperName(developer.name, locale)}</bdi></Link>
              </h2>
            </div>
          </div>
          <div className="app-rail">
            {developerApps.map((other) => {
              const otherName = locale === 'en' ? other.nameEn || other.nameFa : other.nameFa;
              const otherCategory = categoryNameByFa(other.category);
              return (
                <Link key={other.slug} className="chip chip-soft" to={lp(`/app/${other.slug}`)}>
                  {otherCategory.trim().toLowerCase() === otherName.trim().toLowerCase()
                    ? otherName
                    : `${otherName} · ${otherCategory}`}
                </Link>
              );
            })}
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
            {app.security?.greenCheck ? t('security.greenCheck') : t('detail.beforeTitle')} ·{' '}
            {reviewAverage !== null && reviews.length > 0
              ? `★ ${formatRatingLocale(locale, reviewAverage)} (${formatNumber(locale, reviews.length)})`
              : t('trust.noReviewsYet')}
          </small>
        </span>
        <a
          className="button button-primary"
          href={openHref}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
              recordAppClick(app.slug);
              trackDiscovery(
                { eventType: 'open_click', productKind: 'mini-app', productSlug: app.slug },
                locale,
              );
            }}
        >
          {t('detail.openTelegram')}
        </a>
      </div>
    </main>
  );
}
