import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { Logo } from '../components/Logo';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps, fetchCategories, fetchStats } from '../lib/api';
import { formatCompactUsersLocale, formatMonthlyUsersLocale, formatNumber } from '../lib/format';
import seoFaq from '../lib/seo-faq.json';
import type { CategorySummary, MarketplaceApp, MarketplaceStats } from '../types';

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
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [stats, setStats] = useState<MarketplaceStats | null>(null);
  const [search, setSearch] = useState('');
  const [persianOnly, setPersianOnly] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persianOnly, reloadKey]);

  const featured = useMemo(
    () => apps.filter((app) => app.featured && (!app.featuredUntil || Date.parse(app.featuredUntil) > Date.now())),
    [apps],
  );
  const heroSlotApps = useMemo(
    () => apps.filter((app) => app.heroUntil && Date.parse(app.heroUntil) > Date.now()),
    [apps],
  );
  const topRated = useMemo(() => [...apps].sort((a, b) => b.rating - a.rating || b.upvotes - a.upvotes).slice(0, 6), [apps]);
  const latest = useMemo(
    () => [...apps].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).slice(0, 6),
    [apps],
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

            <section className="section-block" aria-labelledby="top-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">{t('home.kickerTop')}</span>
                  <h2 id="top-title">{t('home.topTitle')}</h2>
                </div>
                <Link to={lp('/search?sort=top')}>{t('home.fullRanking')}</Link>
              </div>
              <div className="app-grid">
                {topRated.map((app) => <AppCard key={app.id} app={app} />)}
              </div>
            </section>

            <section className="trust-panel">
              <div>
                <span className="section-kicker light">{t('home.kickerTrust')}</span>
                <h2>{t('home.trustTitle')}</h2>
                <p>{t('home.trustText')}</p>
              </div>
              <Link className="button button-light" to={lp('/scam-check')}>{t('home.trustCta')}</Link>
            </section>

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
          </>
        )}
      </main>
    </>
  );
}
