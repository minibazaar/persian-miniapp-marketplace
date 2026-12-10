import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LazyMount } from '../components/LazyMount';
import { Logo } from '../components/Logo';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps, fetchCategories, fetchScamStats, fetchStats } from '../lib/api';
import { formatCompactUsersLocale, formatMonthlyUsersLocale, formatNumber } from '../lib/format';
import { useRecent, useWishlist } from '../lib/library';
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

export function HomePage() {
  const navigate = useNavigate();
  const { locale, t, lp, categoryName, categoryDesc, errorMessage } = useI18n();
  // First paint from the prerender snapshot embedded in the shell;
  // the API refresh below replaces it in the background.
  const embedded = useMemo(() => getPrerenderData(), []);
  const [apps, setApps] = useState<MarketplaceApp[]>(() =>
    (embedded?.apps ?? []).filter((app) => app.supportsPersian),
  );
  const [categories, setCategories] = useState<CategorySummary[]>(() => embedded?.categories ?? []);
  const [stats, setStats] = useState<MarketplaceStats | null>(() => embedded?.stats ?? null);
  const [scamStats, setScamStats] = useState<ScamStats | null>(() => embedded?.scamStats ?? null);
  const [search, setSearch] = useState('');
  const [persianOnly, setPersianOnly] = useState(true);
  const [loading, setLoading] = useState(() => !embedded?.apps?.length);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const recentSlugs = useRecent();
  const wishlistSlugs = useWishlist();

  useEffect(() => {
    let cancelled = false;
    if (embedded?.apps?.length) {
      // Initial state already holds the persian-filtered snapshot;
      // only re-apply when the toggle flips away from the default.
      if (!persianOnly) setApps(embedded.apps);
    } else {
      setLoading(true);
    }
    setError('');
    Promise.all([
      fetchApps({ sort: 'top', supportsPersian: persianOnly }),
      fetchCategories(persianOnly),
      fetchStats(),
    ])
      .then(([appRows, categoryRows, statRows]) => {
        if (cancelled) return;
        setApps(appRows);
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
  }, [persianOnly, reloadKey]);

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

  const bySlug = useMemo(() => new Map(apps.map((app) => [app.slug, app])), [apps]);
  const recentApps = useMemo(
    () => recentSlugs.map((slug) => bySlug.get(slug)).filter((app): app is MarketplaceApp => app !== undefined),
    [recentSlugs, bySlug],
  );
  const wishlistApps = useMemo(
    () => wishlistSlugs.map((slug) => bySlug.get(slug)).filter((app): app is MarketplaceApp => app !== undefined),
    [wishlistSlugs, bySlug],
  );
  // Hero phone mockup: most-used apps first (monthlyUsers is the catalog's
  // popularity signal; upvotes/reviews break ties).
  const heroTopApps = useMemo(
    () =>
      [...apps]
        .sort((a, b) => b.monthlyUsers - a.monthlyUsers || b.upvotes - a.upvotes || b.reviewCount - a.reviewCount)
        .slice(0, 8),
    [apps],
  );
  const heroFeaturedApp = heroTopApps[0];

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const query = search.trim();
    const persianParam = persianOnly ? '' : '&persian=0';
    navigate(lp(query ? `/search?q=${encodeURIComponent(query)}${persianParam}` : `/search${persianOnly ? '' : '?persian=0'}`));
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
                placeholder={t('home.searchPlaceholder')}
              />
              <button type="submit">{t('common.search')}</button>
            </form>

            <div className="hero-actions">
              <Link className="button button-light" to={lp(persianOnly ? '/search' : '/search?persian=0')}>{t('home.seeAllApps')}</Link>
              <Link className="button button-ghost-light" to={lp('/charts')}>{t('charts.title')}</Link>
              <Link className="button button-ghost-light" to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
              <button
                type="button"
                className={persianOnly ? 'persian-toggle active' : 'persian-toggle'}
                onClick={() => setPersianOnly((value) => !value)}
                aria-pressed={persianOnly}
              >
                <span className="toggle-track" aria-hidden="true"><span /></span>
                {t('home.persianSupportToggle')}
              </button>
            </div>

            {stats && (
              <div className="hero-stats" aria-label={t('home.statsAria')}>
                <span><strong>{formatNumber(locale, stats.apps)}</strong> {t('home.statApps')}</span>
                <span><strong>{formatNumber(locale, stats.persianApps)}</strong> {t('home.statPersian')}</span>
                <span><strong>{formatNumber(locale, stats.iranApps)}</strong> {t('home.statIran')}</span>
                <span><strong>{formatNumber(locale, stats.globalApps)}</strong> {t('home.statGlobal')}</span>
                <span><strong>{formatMonthlyUsersLocale(locale, stats.totalUsers, { million: t('common.monthlyUsersMillion'), thousand: t('common.monthlyUsersThousand'), plain: t('common.monthlyUsers') })}</strong></span>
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
                    <Link key={app.id} className="phone-app-tile" to={lp(`/app/${app.slug}`)} aria-label={locale === 'en' ? app.nameEn || app.nameFa : app.nameFa}>
                      <span
                        className="phone-app-icon"
                        style={{ background: `linear-gradient(145deg, ${app.iconColor}, ${app.iconColor}bb)` }}
                        aria-hidden="true"
                      >
                        {app.iconEmoji}
                      </span>
                      <span className="phone-app-name">{locale === 'en' ? app.nameEn || app.nameFa : app.nameFa}</span>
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
                    <strong>{locale === 'en' ? heroFeaturedApp.nameEn || heroFeaturedApp.nameFa : heroFeaturedApp.nameFa}</strong>
                    <small>{heroFeaturedApp.shortFa}</small>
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
      </section>

      <main className="container page-main">
        {loading && <LoadingState message={t('home.loading')} />}
        {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

        {!loading && !error && (
          <>
            <section className="section-block" aria-labelledby="categories-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerDiscover')}</span>
                  <h2 id="categories-title">{t('common.categories')}</h2>
                </div>
                <Link to={lp(persianOnly ? '/search' : '/search?persian=0')}>{t('common.viewAll')}</Link>
              </div>
              <div className="category-chips home-chips" aria-label={t('common.categories')}>
                {categories.map((category) => (
                  <Link key={category.slug} className="category-chip" to={lp(`/category/${category.slug}`)}>
                    <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
                  </Link>
                ))}
              </div>
              <div className="category-grid">
                {categories.map((category) => (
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


            <LazyMount minHeight={1800} rootMargin="120px 0px">
              <Suspense fallback={<div className="sections-placeholder" aria-hidden="true" />}>
                <HomeSections
                  apps={apps}
                  categories={categories}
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
