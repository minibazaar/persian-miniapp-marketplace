import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { HeroScamCheck } from '../components/HeroScamCheck';
import { LazyMount } from '../components/LazyMount';
import { Logo } from '../components/Logo';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { clearServerRecent, fetchApps, fetchCategories, fetchScamStats, fetchStats } from '../lib/api';
import { isPaidPlacement } from '../lib/catalog';
import { formatCompactUsersLocale, formatMonthlyUsersLocale, formatNumber } from '../lib/format';
import { filterAppsByLang, localizedName, localizedShort, nativeTier } from '../lib/lang';
import { clearRecent, useRecent, useWishlist } from '../lib/library';
import { getPrerenderData } from '../lib/prerender';
import type { CategorySummary, MarketplaceApp, MarketplaceStats, ScamStats } from '../types';

// Below-the-fold sections (charts, rails, safety card, guides, FAQ)
// load as a separate chunk so first paint only pays for the hero.
const HomeSections = lazy(() =>
  import('./HomeSections').then((m) => ({ default: m.HomeSections })),
);

/** Static hero tiles used only if the catalog fails to load, so the hero never breaks. */
const FALLBACK_PHONE_TILES = [
  { emoji: '🎮', color: '#2563eb' },
  { emoji: '👛', color: '#0ea5e9' },
  { emoji: '🔤', color: '#16a34a' },
  { emoji: '🛠️', color: '#7c3aed' },
  { emoji: '💹', color: '#15803d' },
  { emoji: '🃏', color: '#f59e0b' },
  { emoji: '🖼️', color: '#db2777' },
  { emoji: '🎵', color: '#be185d' },
];

/**
 * Vision hero chips (Games, AI, Finance, Social, Tools) mapped to the
 * catalog's existing category slugs. There is no dedicated AI or Social
 * category yet, so AI points at Assistants and Social at Entertainment —
 * the closest live categories — and chips are labeled with the real
 * category name. A chip renders only when its category has at least
 * one app in the active locale (visibleCategories already filters).
 */
const VISION_CHIP_SLUGS = ['games', 'assistants', 'finance', 'entertainment', 'tools'];

export function HomePage() {
  const navigate = useNavigate();
  const { locale, t, lp, categoryName, categoryDesc, errorMessage } = useI18n();
  // First paint from the prerender snapshot embedded in the shell;
  // the API refresh below replaces it in the background.
  const embedded = useMemo(() => getPrerenderData(), []);
  const [allApps, setAllApps] = useState<MarketplaceApp[]>(() => embedded?.apps ?? []);
  const [categories, setCategories] = useState<CategorySummary[]>(() => embedded?.categories ?? []);
  const [stats, setStats] = useState<MarketplaceStats | null>(() => embedded?.stats ?? null);
  const [scamStats, setScamStats] = useState<ScamStats | null>(() => embedded?.scamStats ?? null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(() => !embedded?.apps?.length);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const recentSlugs = useRecent();
  const wishlistSlugs = useWishlist();

  // Per-language catalog: discovery surfaces show only apps that
  // support the active UI language. The full list stays available
  // for the personal recent/wishlist rails.
  const apps = useMemo(() => filterAppsByLang(allApps, locale), [allApps, locale]);
  const visibleCategories = useMemo(
    () =>
      categories
        .map((category) => ({
          ...category,
          count: apps.filter((app) => app.category === category.name).length,
        }))
        .filter((category) => category.count >= 5),
    [categories, apps],
  );
  const heroChips = useMemo(
    () =>
      VISION_CHIP_SLUGS.map((slug) => visibleCategories.find((category) => category.slug === slug)).filter(
        (category): category is CategorySummary & { count: number } => category !== undefined,
      ),
    [visibleCategories],
  );
  const localeStats = useMemo(
    () => ({
      apps: apps.length,
      greenChecked: apps.filter((app) => app.security?.greenCheck).length,
      persianApps: apps.filter((app) => app.supportsPersian).length,
      totalUsers: apps.reduce((sum, app) => sum + app.monthlyUsers, 0),
    }),
    [apps],
  );

  useEffect(() => {
    let cancelled = false;
    if (!embedded?.apps?.length) {
      setLoading(true);
    }
    setError('');
    Promise.all([
      fetchApps({ sort: 'top' }),
      fetchCategories(false),
      fetchStats(),
    ])
      .then(([appRows, categoryRows, statRows]) => {
        if (cancelled) return;
        setAllApps(appRows);
        setCategories(categoryRows);
        setStats(statRows);
      })
      .catch((err: unknown) => {
        // With an embedded snapshot the page stays useful offline /
        // while the API wakes; only surface the error when we have
        // nothing to show.
        if (!cancelled && !embedded?.apps?.length) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    fetchScamStats()
      .then((data) => {
        if (!cancelled) setScamStats(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const bySlug = useMemo(() => new Map(allApps.map((app) => [app.slug, app])), [allApps]);
  const recentApps = useMemo(
    () => recentSlugs.map((slug) => bySlug.get(slug)).filter((app): app is MarketplaceApp => app !== undefined),
    [recentSlugs, bySlug],
  );
  const wishlistApps = useMemo(
    () => wishlistSlugs.map((slug) => bySlug.get(slug)).filter((app): app is MarketplaceApp => app !== undefined),
    [wishlistSlugs, bySlug],
  );
  // Hero phone mockup: most-used apps first (monthlyUsers is the catalog's
  // popularity signal; upvotes/reviews break ties). Paid placements are
  // excluded — the mock has no room for a Sponsored label, so paid
  // hero-slot apps never appear here unlabeled (CDE flag).
  const heroTopApps = useMemo(
    () =>
      apps
        .filter((app) => !isPaidPlacement(app))
        .sort(
          (a, b) =>
            // Language-native featured: apps built for the UI
            // language first (fa/ar/en alike), then usage. Global
            // multilingual apps fill only if native apps run out.
            nativeTier(a, locale) - nativeTier(b, locale) ||
            Number(b.editorChoice ?? false) - Number(a.editorChoice ?? false) ||
            b.monthlyUsers - a.monthlyUsers ||
            b.upvotes - a.upvotes ||
            b.reviewCount - a.reviewCount,
        )
        .slice(0, 8),
    [apps, locale],
  );
  const heroFeaturedApp = heroTopApps[0];

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const query = search.trim();
    navigate(lp(query ? `/search?q=${encodeURIComponent(query)}` : '/search'));
  }

  return (
    <>
      <section className="hero">
        <div className="container hero-grid">
          <div className="hero-copy">
            <span className="eyebrow">{t('home.eyebrow')}</span>
            <h1>{t('home.title')}</h1>
            <p>{t('home.subtitle')}</p>

            <form className="hero-search" onSubmit={handleSearch} role="search">
              <label className="sr-only" htmlFor="home-search">{t('home.searchLabel')}</label>
              <input
                id="home-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={
                  localeStats.apps > 0
                    ? t('home.searchPlaceholderCount', { count: formatNumber(locale, localeStats.apps) })
                    : t('home.searchPlaceholder')
                }
              />
              <button type="submit">{t('common.search')}</button>
            </form>

            {heroChips.length > 0 && (
              <div className="hero-chips" aria-label={t('home.chipsAria')}>
                {heroChips.map((category) => (
                  <Link key={category.slug} className="hero-chip" to={lp(`/category/${category.slug}`)}>
                    <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
                  </Link>
                ))}
              </div>
            )}

            <HeroScamCheck />

            <div className="hero-actions">
              <Link className="button button-light" to={lp('/search')}>{t('home.seeAllApps')}</Link>
              <Link className="button button-ghost-light" to={lp('/charts')}>{t('charts.title')}</Link>
              <Link className="button button-ghost-light" to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
            </div>

            {stats && (
              <div className="hero-stats" aria-label={t('home.statsAria')}>
                <span><strong>{formatNumber(locale, localeStats.apps)}</strong> {t('home.statApps')}</span>
                <span><strong>{formatNumber(locale, localeStats.greenChecked)}</strong> {t('security.greenCheck')}</span>
                <span><strong>{formatNumber(locale, localeStats.persianApps)}</strong> {t('home.statIran')}</span>
                <span><strong>{formatMonthlyUsersLocale(locale, localeStats.totalUsers, { million: t('common.monthlyUsersMillion'), thousand: t('common.monthlyUsersThousand'), plain: t('common.monthlyUsers') })}</strong></span>
              </div>
            )}
          </div>

          <div className="hero-visual">
            <div className="hero-phone">
              <div className="phone-top" aria-hidden="true"><span /> <span /> <span /></div>
              <div className="phone-brand"><Logo size={38} className="phone-logo" /><span>{t('brand.name')} <span className="phone-brand-alt">{t('brand.nameAlt')}</span></span></div>
              <div className="phone-search">{t('home.phoneSearch')}</div>
              <div className="phone-top-apps-label">{t('home.heroTopApps')}</div>
              <div className="phone-icons">
                {loading &&
                  Array.from({ length: 8 }, (_, index) => (
                    <span className="phone-app-tile phone-skeleton" key={index} aria-hidden="true">
                      <span className="phone-app-icon skeleton-block" />
                      <span className="phone-app-name skeleton-block" />
                    </span>
                  ))}
                {!loading &&
                  heroTopApps.map((app) => (
                    <Link key={app.id} className="phone-app-tile" to={lp(`/app/${app.slug}`)} aria-label={localizedName(app, locale)}>
                      <span
                        className="phone-app-icon"
                        style={{ background: `linear-gradient(145deg, ${app.iconColor}, ${app.iconColor}bb)` }}
                        aria-hidden="true"
                      >
                        {app.iconEmoji}
                      </span>
                      <span className="phone-app-name">{localizedName(app, locale)}</span>
                    </Link>
                  ))}
                {!loading &&
                  heroTopApps.length === 0 &&
                  FALLBACK_PHONE_TILES.map((tile) => (
                    <span key={tile.emoji} className="phone-static-tile" style={{ background: tile.color }} aria-hidden="true">
                      {tile.emoji}
                    </span>
                  ))}
              </div>
              {loading ? (
                <div className="phone-card phone-featured phone-skeleton" aria-hidden="true">
                  <span className="phone-app-icon phone-featured-icon skeleton-block" />
                  <span className="phone-featured-copy">
                    <span className="phone-app-name skeleton-block" />
                    <span className="phone-app-name skeleton-block" />
                  </span>
                </div>
              ) : heroFeaturedApp ? (
                <Link className="phone-card phone-featured" to={lp(`/app/${heroFeaturedApp.slug}`)}>
                  <span
                    className="phone-app-icon phone-featured-icon"
                    style={{ background: `linear-gradient(145deg, ${heroFeaturedApp.iconColor}, ${heroFeaturedApp.iconColor}bb)` }}
                    aria-hidden="true"
                  >
                    {heroFeaturedApp.iconEmoji}
                  </span>
                  <span className="phone-featured-copy">
                    <strong>{localizedName(heroFeaturedApp, locale)}</strong>
                    <small>{localizedShort(heroFeaturedApp, locale)}</small>
                  </span>
                  <span className="phone-featured-users">👥 {formatCompactUsersLocale(locale, heroFeaturedApp.monthlyUsers)}</span>
                </Link>
              ) : (
                <>
                  <div className="phone-card"><strong>{t('home.phoneCard1Title')}</strong><small>{t('home.phoneCard1Sub')}</small></div>
                  <div className="phone-card"><strong>{t('home.phoneCard2Title')}</strong><small>{t('home.phoneCard2Sub')}</small></div>
                </>
              )}
            </div>
            <span className="hero-orb orb-one" aria-hidden="true">🎮</span>
            <span className="hero-orb orb-two" aria-hidden="true">🛡️</span>
            <span className="hero-orb orb-three" aria-hidden="true">📚</span>
          </div>
        </div>

        <div className="container vision-pillars">
          <Link className="vision-pillar" to={lp('/search')}>
            <span className="vision-pillar-icon" aria-hidden="true">🧭</span>
            <span className="vision-pillar-for">{t('home.pillarDiscoverFor')}</span>
            <strong>{t('home.pillarDiscoverTitle')}</strong>
            <span className="vision-pillar-text">{t('home.pillarDiscoverText')}</span>
            <span className="vision-pillar-cta">{t('home.pillarDiscoverCta')} <span className="cta-arrow" aria-hidden="true">→</span></span>
          </Link>
          <Link className="vision-pillar" to={lp('/submit')}>
            <span className="vision-pillar-icon" aria-hidden="true">🚀</span>
            <span className="vision-pillar-for">{t('home.pillarPublishFor')}</span>
            <strong>{t('home.pillarPublishTitle')}</strong>
            <span className="vision-pillar-text">{t('home.pillarPublishText')}</span>
            <span className="vision-pillar-cta">{t('home.pillarPublishCta')} <span className="cta-arrow" aria-hidden="true">→</span></span>
          </Link>
          <Link className="vision-pillar" to={lp('/developers#packages')}>
            <span className="vision-pillar-icon" aria-hidden="true">📈</span>
            <span className="vision-pillar-for">{t('home.pillarGrowFor')}</span>
            <strong>{t('home.pillarGrowTitle')}</strong>
            <span className="vision-pillar-text">{t('home.pillarGrowText')}</span>
            <span className="vision-pillar-cta">{t('home.pillarGrowCta')} <span className="cta-arrow" aria-hidden="true">→</span></span>
          </Link>
        </div>
      </section>

      <main className="container page-main">
        {loading && <LoadingState message={t('home.loading')} />}
        {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

        {!loading && !error && (
          <>
            {recentApps.length > 0 && (
              <section className="section-block recent-strip" aria-labelledby="recent-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">{t('home.recentKicker')}</span>
                    <h2 id="recent-title">{t('home.recentTitle')}</h2>
                  </div>
                  <button
                    type="button"
                    className="recent-clear"
                    onClick={() => {
                      clearRecent();
                      void clearServerRecent().catch(() => undefined);
                    }}
                  >
                    {t('home.recentClear')}
                  </button>
                </div>
                <div className="app-rail">
                  {recentApps.map((app) => (
                    <AppCard key={app.id} app={app} />
                  ))}
                </div>
              </section>
            )}

            <section className="section-block" aria-labelledby="categories-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerDiscover')}</span>
                  <h2 id="categories-title">{t('common.categories')}</h2>
                </div>
                <Link to={lp('/search')}>{t('common.viewAll')}</Link>
              </div>
              <div className="category-chips home-chips" aria-label={t('common.categories')}>
                {visibleCategories.map((category) => (
                  <Link key={category.slug} className="category-chip" to={lp(`/category/${category.slug}`)}>
                    <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
                  </Link>
                ))}
              </div>
              <div className="category-grid">
                {visibleCategories.map((category) => (
                  <Link className="category-card" key={category.slug} to={lp(`/category/${category.slug}`)}>
                    <span className="category-icon" aria-hidden="true">{category.icon}</span>
                    <span className="category-copy">
                      <strong>{categoryName(category.slug, category.name)}</strong>
                      <small>{categoryDesc(category.slug, category.descriptionFa)}</small>
                    </span>
                    <span className="category-count">{t('common.appsCount', { count: formatNumber(locale, category.count) })}</span>
                  </Link>
                ))}
              </div>
            </section>


            <section className="section-block" aria-label="AI Tools">
              <p>
                <a href="/ai-tools/">AI Tools — curated, honest pricing &amp; trust notes →</a>
              </p>
            </section>

            <LazyMount minHeight={1800} rootMargin="120px 0px">
              <Suspense fallback={<div className="sections-placeholder" aria-hidden="true" />}>
                <HomeSections
                  apps={apps}
                  categories={visibleCategories}
                  scamStats={scamStats}
                  recentApps={recentApps}
                  wishlistApps={wishlistApps}
                />
              </Suspense>
            </LazyMount>
          </>
        )}
      </main>
    </>
  );
}
