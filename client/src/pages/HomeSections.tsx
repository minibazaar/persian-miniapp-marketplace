import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { AppRow } from '../components/AppRow';
import { FollowStrip } from '../components/FollowStrip';
import { ScamMiniWidget } from '../components/ScamMiniWidget';
import { useI18n } from '../i18n';
import { fetchRecommendations } from '../lib/api';
import {
  beginnerApps,
  byTrustScore,
  editorChoiceApps,
  freeNoPaymentApps,
  isPaidPlacement,
  mostUsedApps,
  topRatedApps,
  trendingApps,
  usefulApps,
  verifiedApps,
} from '../lib/catalog';
import { appSupportsLang, localizedEditorNote, localizedName } from '../lib/lang';
import { HONEST_REVIEWS, honestReviewText } from '../lib/honest-reviews';
import { rankForYouLocal } from '../lib/recommend';
import { formatNumber } from '../lib/format';
import seoFaq from '../lib/seo-faq.json';
import type { CategorySummary, MarketplaceApp, ScamStats } from '../types';

type ChartTab = 'rated' | 'reviewed' | 'newest' | 'verified';

const CHART_TABS: Array<{ id: ChartTab; labelKey: 'home.tabTopRated' | 'home.tabMostReviewed' | 'home.tabNewest' | 'home.tabVerified' }> = [
  { id: 'rated', labelKey: 'home.tabTopRated' },
  { id: 'reviewed', labelKey: 'home.tabMostReviewed' },
  { id: 'newest', labelKey: 'home.tabNewest' },
  { id: 'verified', labelKey: 'home.tabVerified' },
];

/** Organic home charts: trust-weighted, paid placements excluded. */
function organicByTrust(apps: MarketplaceApp[], locale: 'fa' | 'ar' | 'en'): MarketplaceApp[] {
  return apps.filter((app) => !isPaidPlacement(app)).sort(byTrustScore(locale));
}

export interface HomeSectionsProps {
  apps: MarketplaceApp[];
  categories: CategorySummary[];
  scamStats: ScamStats | null;
  recentApps: MarketplaceApp[];
  wishlistApps: MarketplaceApp[];
}

/**
 * Below-the-fold home sections, code-split out of the first paint:
 * charts, rails, safety card, guides and SEO copy. Renders a
 * height-reserving placeholder until the full dictionary arrives
 * (some section strings live in the lazy fa-rest chunk).
 */
export function HomeSections({ apps, categories, scamStats, recentApps, wishlistApps }: HomeSectionsProps) {
  const { locale, t, lp, categoryName, categoryDesc } = useI18n();
  const [chartTab, setChartTab] = useState<ChartTab>('rated');

  const featured = useMemo(
    () => apps.filter((app) => app.featured && (!app.featuredUntil || Date.parse(app.featuredUntil) > Date.now())),
    [apps],
  );
  const heroSlotApps = useMemo(
    () => apps.filter((app) => app.heroUntil && Date.parse(app.heroUntil) > Date.now()),
    [apps],
  );
  const greenChecked = useMemo(() => apps.filter((app) => app.security?.greenCheck), [apps]);
  const chartRows = useMemo(() => {
    switch (chartTab) {
      case 'reviewed':
        return organicByTrust(apps, locale)
          .filter((app) => app.reviewCount > 0)
          .sort((a, b) => b.reviewCount - a.reviewCount || byTrustScore(locale)(a, b))
          .slice(0, 5);
      case 'newest':
        return [...apps].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).slice(0, 5);
      case 'verified':
        return organicByTrust(greenChecked, locale).slice(0, 5);
      default:
        return organicByTrust(apps, locale).slice(0, 5);
    }
  }, [apps, chartTab, greenChecked]);
  // Discovery strips (pass 2): every list is data-driven and
  // organic — paid placements never appear. Sections hide
  // themselves when their real data is empty.
  const trending = useMemo(() => trendingApps(apps, locale).slice(0, 6), [apps, locale]);
  const mostUsed = useMemo(() => mostUsedApps(apps, locale).slice(0, 6), [apps, locale]);
  const topRated = useMemo(() => topRatedApps(apps, locale).slice(0, 6), [apps, locale]);
  const verifiedStrip = useMemo(() => verifiedApps(apps, locale).slice(0, 6), [apps, locale]);
  // Editor's Choice is the admin-set editorChoice flag (reported
  // and currently-paid apps excluded) — not a derived ranking.
  const editorsPicks = useMemo(() => editorChoiceApps(apps, locale).slice(0, 6), [apps, locale]);
  // "Useful Mini Apps" editorial collection (admin usefulPick flag).
  const usefulPicks = useMemo(() => usefulApps(apps, locale).slice(0, 6), [apps, locale]);
  // "Free, no in-app payments": only apps editors explicitly
  // marked hasPayments='no' — unknown status never appears.
  const freeNoPay = useMemo(() => freeNoPaymentApps(apps, locale).slice(0, 6), [apps, locale]);
  // Beginner-friendly: editorial flag, labelled as such.
  const beginnerPicks = useMemo(() => beginnerApps(apps, locale).slice(0, 6), [apps, locale]);
  // Honest Reviews preview: editorial reviews whose app is in
  // this language's catalog slice.
  const honestPreview = useMemo(
    () =>
      HONEST_REVIEWS.map((review) => ({
        review,
        app: apps.find((candidate) => candidate.slug === review.slug),
      }))
        .filter((entry): entry is { review: (typeof HONEST_REVIEWS)[number]; app: MarketplaceApp } =>
          Boolean(entry.app),
        )
        .slice(0, 3),
    [apps],
  );
  const newVerified = useMemo(
    () =>
      [...greenChecked]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
        .slice(0, 6),
    [greenChecked],
  );
  const topCategories = useMemo(() => [...categories].sort((a, b) => b.count - a.count).slice(0, 3), [categories]);

  // "For you" (workstream 4): ranked server-side from the user's
  // favorites + recently-viewed history (account history when
  // signed in, localStorage slugs for guests), with an identical
  // local ranking as fallback while the API wakes. Rendered only
  // when truly personalized — otherwise the existing popular
  // charts below keep their honest labeling.
  const [forYou, setForYou] = useState<MarketplaceApp[]>([]);
  const historyKey = `${wishlistApps.map((app) => app.slug).join(',')}|${recentApps.map((app) => app.slug).join(',')}`;
  useEffect(() => {
    if (wishlistApps.length === 0 && recentApps.length === 0) {
      setForYou([]);
      return;
    }
    let cancelled = false;
    const history = {
      favorites: wishlistApps.map((app) => app.slug),
      recent: recentApps.map((app) => app.slug),
    };
    fetchRecommendations(locale, history)
      .then((result) => {
        if (cancelled) return;
        setForYou(
          result.personalized
            ? result.apps.filter((app) => appSupportsLang(app, locale)).slice(0, 8)
            : [],
        );
      })
      .catch(() => {
        if (cancelled) return;
        const local = rankForYouLocal(apps, history, locale);
        setForYou(local.personalized ? local.apps : []);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyKey, locale]);
  const latest = useMemo(
    () => [...apps].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).slice(0, 6),
    [apps],
  );

  return (
    <div className="home-sections">
            {forYou.length > 0 && (
              <section className="section-block" aria-labelledby="for-you-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.forYouKicker')}</span>
                    <h2 id="for-you-title">{t('home.forYouTitle')}</h2>
                  </div>
                </div>
                <p>{t('home.forYouText')}</p>
                <div className="app-rail">
                  {forYou.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {/* pass2: follows strip */}
            <FollowStrip apps={apps} />

            <section className="section-block" aria-labelledby="charts-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.chartsKicker')}</span>
                  <h2 id="charts-title">{t('home.chartsTitle')}</h2>
                </div>
                <Link to={lp('/charts')}>{t('home.viewCharts')}</Link>
              </div>
              <div className="chart-tabs" role="tablist" aria-label={t('home.chartsTitle')}>
                {CHART_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={chartTab === tab.id}
                    className={chartTab === tab.id ? 'chart-tab active' : 'chart-tab'}
                    onClick={() => setChartTab(tab.id)}
                  >
                    {t(tab.labelKey)}
                  </button>
                ))}
              </div>
              <div className="app-row-list">
                {chartRows.map((app, index) => (
                  <AppRow key={app.id} app={app} rank={index + 1} />
                ))}
              </div>
            </section>

            {trending.length > 0 && (
              <section className="section-block" aria-labelledby="trending-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.trendingKicker')}</span>
                    <h2 id="trending-title">{t('home.trendingTitle')}</h2>
                  </div>
                  <Link to={lp('/trending')}>{t('home.trendingCta')}</Link>
                </div>
                <p>{t('home.trendingText')}</p>
                <div className="app-row-list">
                  {trending.map((app, index) => (
                    <AppRow
                      key={app.id}
                      app={app}
                      rank={index + 1}
                      metric={t('trending.metric7d', {
                        views: formatNumber(locale, app.views7d ?? 0),
                        clicks: formatNumber(locale, app.clicks7d ?? 0),
                      })}
                    />
                  ))}
                </div>
              </section>
            )}

            {editorsPicks.length > 0 && (
              <section className="section-block" aria-labelledby="editors-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.editorsKicker')}</span>
                    <h2 id="editors-title">{t('home.editorsTitle')}</h2>
                  </div>
                  <Link to={`${lp('/rankings')}#editors`}>{t('home.editorsCta')}</Link>
                </div>
                <p>{t('home.editorsText')}</p>
                <div className="editor-picks-grid">
                  {editorsPicks.map((app) => {
                    const note = localizedEditorNote(app, locale);
                    return (
                      <div className="editor-pick" key={app.id}>
                        <AppCard app={app} />
                        {note && (
                          <p className="editor-note">
                            <strong>{t('home.editorNoteLabel')}</strong> {note}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {usefulPicks.length > 0 && (
              <section className="section-block" aria-labelledby="useful-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.usefulKicker')}</span>
                    <h2 id="useful-title">{t('home.usefulTitle')}</h2>
                  </div>
                  <Link to={`${lp('/search')}?collection=useful`}>{t('home.usefulCta')}</Link>
                </div>
                <p>{t('home.usefulText')}</p>
                <div className="app-rail">
                  {usefulPicks.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {freeNoPay.length > 0 && (
              <section className="section-block" aria-labelledby="free-nopay-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.freeNoPayKicker')}</span>
                    <h2 id="free-nopay-title">{t('home.freeNoPayTitle')}</h2>
                  </div>
                  <Link to={`${lp('/search')}?collection=free-no-payments`}>{t('home.freeNoPayCta')}</Link>
                </div>
                <p>{t('home.freeNoPayText')}</p>
                <div className="app-rail">
                  {freeNoPay.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {beginnerPicks.length > 0 && (
              <section className="section-block" aria-labelledby="beginner-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.beginnerKicker')}</span>
                    <h2 id="beginner-title">{t('home.beginnerTitle')}</h2>
                  </div>
                  <Link to={`${lp('/search')}?collection=beginner`}>{t('home.beginnerCta')}</Link>
                </div>
                <p>{t('home.beginnerText')}</p>
                <div className="app-rail">
                  {beginnerPicks.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {honestPreview.length > 0 && (
              <section className="section-block" aria-labelledby="honest-reviews-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.honestReviewsKicker')}</span>
                    <h2 id="honest-reviews-title">{t('home.honestReviewsTitle')}</h2>
                  </div>
                  <Link to={lp('/reviews')}>{t('home.honestReviewsCta')}</Link>
                </div>
                <p>{t('home.honestReviewsText')}</p>
                <div className="honest-review-grid">
                  {honestPreview.map(({ review, app }) => {
                    const text = honestReviewText(review, locale);
                    return (
                      <article className="honest-review-card" key={review.slug}>
                        <h3>
                          <Link to={lp(`/app/${app.slug}`)}>{localizedName(app, locale)}</Link>
                        </h3>
                        <p className="honest-review-verdict">{text.verdict}</p>
                        <p className="honest-review-meta">
                          {t('reviews.editorialNote')}
                        </p>
                        <Link to={`${lp('/reviews')}#${review.slug}`}>{t('home.honestReviewsCta')}</Link>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {mostUsed.length > 0 && (
              <section className="section-block" aria-labelledby="most-used-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.mostUsedKicker')}</span>
                    <h2 id="most-used-title">{t('home.mostUsedTitle')}</h2>
                  </div>
                  <Link to={`${lp('/rankings')}#most-used`}>{t('home.mostUsedCta')}</Link>
                </div>
                <p>{t('home.mostUsedText')}</p>
                <div className="app-row-list">
                  {mostUsed.map((app, index) => (
                    <AppRow
                      key={app.id}
                      app={app}
                      rank={index + 1}
                      metric={t('rankings.metricClicks', { count: formatNumber(locale, app.clickCount ?? 0) })}
                    />
                  ))}
                </div>
              </section>
            )}

            {topRated.length > 0 && (
              <section className="section-block" aria-labelledby="top-rated-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.topRatedKicker')}</span>
                    <h2 id="top-rated-title">{t('home.topRatedTitle')}</h2>
                  </div>
                  <Link to={`${lp('/rankings')}#top-rated`}>{t('home.topRatedCta')}</Link>
                </div>
                <p>{t('home.topRatedText')}</p>
                <div className="app-rail">
                  {topRated.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {verifiedStrip.length > 0 && (
              <section className="section-block" aria-labelledby="verified-apps-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.verifiedAppsKicker')}</span>
                    <h2 id="verified-apps-title">{t('home.verifiedAppsTitle')}</h2>
                  </div>
                  <Link to={`${lp('/rankings')}#trust`}>{t('home.verifiedAppsCta')}</Link>
                </div>
                <p>{t('home.verifiedAppsText')}</p>
                <div className="app-rail">
                  {verifiedStrip.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {newVerified.length > 0 && (
              <section className="section-block" aria-labelledby="new-verified-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.newVerifiedKicker')}</span>
                    <h2 id="new-verified-title">{t('home.newVerifiedTitle')}</h2>
                  </div>
                </div>
                <div className="app-rail">
                  {newVerified.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            {heroSlotApps.length > 0 && (
              <section className="section-block hero-slot-section" aria-labelledby="hero-slot-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.kickerHeroSlot')}</span>
                    <h2 id="hero-slot-title">{t('home.heroSlotTitle')}</h2>
                  </div>
                  <Link to={lp('/promote?package=hero')}>{t('home.reserveSlot')}</Link>
                </div>
                <div className="featured-grid">
                  {heroSlotApps.map((app) => <AppCard key={app.id} app={app} featured />)}
                </div>
              </section>
            )}

            {featured.length > 0 && (
              <section className="section-block featured-section" aria-labelledby="featured-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.kickerFeatured')}</span>
                    <h2 id="featured-title">{t('home.featuredTitle')}</h2>
                  </div>
                </div>
                <div className="featured-grid">
                  {featured.map((app) => <AppCard key={app.id} app={app} featured />)}
                </div>
              </section>
            )}

            {topCategories.map((category) => {
              const inCategory = apps.filter((app) => app.category === category.name);
              const sponsoredRows = inCategory.filter(
                (app) => app.categoryTopUntil && Date.parse(app.categoryTopUntil) > Date.now(),
              );
              const rows = organicByTrust(
                inCategory.filter((app) => !sponsoredRows.some((s) => s.id === app.id)),
                locale,
              ).slice(0, 5);
              if (rows.length === 0 && sponsoredRows.length === 0) return null;
              return (
                <section key={category.slug} className="section-block" aria-labelledby={`cat-top-${category.slug}`}>
                  <div className="section-heading">
                    <div>
                      <span className="section-kicker">{t('home.categoryTopKicker')}</span>
                      <h2 id={`cat-top-${category.slug}`}>
                        {t('home.categoryTopTitle', { category: categoryName(category.slug, category.name) })}
                      </h2>
                    </div>
                    <Link to={lp(`/category/${category.slug}`)}>{t('common.viewAll')}</Link>
                  </div>
                  {sponsoredRows.length > 0 && (
                    <div className="app-row-list sponsored-rows">
                      <p className="sponsored-rows-label">{t('sponsored.sectionTitle')}</p>
                      {sponsoredRows.map((app) => (
                        <AppRow key={app.id} app={app} />
                      ))}
                    </div>
                  )}
                  <div className="app-row-list">
                    {rows.map((app, index) => (
                      <AppRow key={app.id} app={app} rank={index + 1} />
                    ))}
                  </div>
                </section>
              );
            })}

            <section className="safety-card" aria-labelledby="safety-card-title">
              <div className="safety-card-copy">
                <span className="section-kicker light">{t('home.safetyKicker')}</span>
                <h2 id="safety-card-title">{t('home.safetyCardTitle')}</h2>
                <p>{t('home.safetyCardText')}</p>
                {scamStats && (
                  <div className="safety-stats">
                    <span><strong>{formatNumber(locale, scamStats.checksRun)}</strong> {t('home.statChecks')}</span>
                    <span><strong>{formatNumber(locale, scamStats.scamsFlagged)}</strong> {t('home.statFlagged')}</span>
                    <span><strong>{formatNumber(locale, scamStats.reportsReceived)}</strong> {t('home.statReports')}</span>
                  </div>
                )}
                <ScamMiniWidget />
                <p className="safety-card-links">
                  <Link to={lp('/scam-check')}>{t('home.safetyCta')}</Link>
                  {' · '}
                  <Link to={lp('/trust')}>{t('trust.linkText')}</Link>
                </p>
              </div>
            </section>

            {wishlistApps.length > 0 && (
              <section className="section-block" aria-labelledby="wishlist-rail-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.wishlistKicker')}</span>
                    <h2 id="wishlist-rail-title">{t('home.wishlistTitle')}</h2>
                  </div>
                  <Link to={lp('/wishlist')}>{t('home.wishlistCta')}</Link>
                </div>
                <div className="app-rail">
                  {wishlistApps.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            <section className="section-block" aria-labelledby="latest-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerLatest')}</span>
                  <h2 id="latest-title">{t('home.latestTitle')}</h2>
                </div>
                <Link to={lp('/search?sort=new')}>{t('home.newest')}</Link>
              </div>
              <div className="app-grid">
                {latest.map((app) => <AppCard key={app.id} app={app} />)}
              </div>
            </section>

            <section className="trust-panel">
              <div>
                <span className="section-kicker light">{t('home.kickerTrust')}</span>
                <h2>{t('home.trustTitle')}</h2>
                <p>{t('home.trustText')}</p>
              </div>
              <div className="trust-panel-actions">
                <Link className="button button-light" to={lp('/trust')}>{t('trust.linkText')}</Link>
                <Link className="button button-ghost-light" to={lp('/scam-check')}>{t('home.trustCta')}</Link>
              </div>
            </section>

            <section className="developer-panel">
              <div>
                <span className="section-kicker">{t('home.kickerDevs')}</span>
                <h2>{t('home.devTitle')}</h2>
                <p>{t('home.devText')}</p>
              </div>
              <div className="developer-panel-actions">
                <Link className="button button-primary" to={lp('/submit')}>{t('home.devCta')}</Link>
                <Link className="button button-secondary" to={lp('/audit')}>{t('audit.homeLink')}</Link>
              </div>
            </section>

            <section className="section-block" aria-labelledby="guides-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.guidesKicker')}</span>
                  <h2 id="guides-title">{t('home.guidesTitle')}</h2>
                </div>
                <Link to={lp('/guides')}>{t('home.guidesCta')}</Link>
              </div>
              <p>{t('home.guidesText')}</p>
              <div className="guide-cards home-guide-cards">
                <Link className="guide-card" to={lp('/guides/what-is-telegram-mini-app')}>
                  <strong>{t('guides.whatis.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/persian-mini-apps')}>
                  <strong>{t('hub.persian.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/build-mini-app')}>
                  <strong>{t('guides.build.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/stars-payments')}>
                  <strong>{t('guides.stars.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/stay-safe')}>
                  <strong>{t('guides.safe.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/best-mini-apps')}>
                  <strong>{t('guides.best.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/best-telegram-games')}>
                  <strong>{t('guides.games.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/best-telegram-finance-apps')}>
                  <strong>{t('guides.finance.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
                <Link className="guide-card" to={lp('/guides/best-ai-telegram-mini-apps')}>
                  <strong>{t('guides.ai.title')}</strong>
                  <span>{t('guides.index.cardCta')}</span>
                </Link>
              </div>
            </section>

            <section className="section-block seo-content" aria-labelledby="about-minibazaar-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerAbout')}</span>
                  <h2 id="about-minibazaar-title">{t('home.seoTitle')}</h2>
                </div>
              </div>
              <p>{t('home.seoP1')}</p>
              <p>
                <Link to={lp('/browse')}>{t('home.seoExploreLink')}</Link>
                {' · '}
                <Link to={lp('/trending')}>{t('home.seoTrendingLink')}</Link>
                {' · '}
                <Link to={lp('/developers')}>{t('home.seoDevelopersLink')}</Link>
              </p>
              <p>{t('home.seoP2')}</p>
              <p>{t('home.seoP4')}</p>
              <ul className="seo-category-links">
                {categories.map((category) => (
                  <li key={category.slug}>
                    <Link to={lp(`/category/${category.slug}`)}>
                      {t('home.seoCategoryLink', { category: categoryName(category.slug, category.name) })}
                    </Link>
                    {' — '}
                    {categoryDesc(category.slug, category.descriptionFa)} ({t('common.appsCount', { count: formatNumber(locale, category.count) })})
                  </li>
                ))}
              </ul>
              <p>
                {t('home.seoP3a')}{' '}
                <Link to={lp('/scam-check')}>{t('home.seoP3b')}</Link> {t('home.seoP3c')}{' '}
                <Link to={lp('/submit')}>{t('home.seoP3d')}</Link> {t('home.seoP3e')}{' '}
                <Link to={lp('/promote')}>{t('home.seoP3f')}</Link> {t('home.seoP3g')}
              </p>
            </section>

            <section className="section-block seo-faq" aria-labelledby="faq-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerFaq')}</span>
                  <h2 id="faq-title">{t('home.faqTitle')}</h2>
                </div>
              </div>
              {(locale === 'ar' ? seoFaq.faqsAr : locale === 'en' ? seoFaq.faqsEn : seoFaq.faqs).map((item) => (
                <details className="faq-item" key={item.q}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </section>
    </div>
  );
}
