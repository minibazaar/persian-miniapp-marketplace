import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps, fetchCategories } from '../lib/api';
import { formatNumber } from '../lib/format';
import type { CategorySummary, MarketplaceApp, SortMode } from '../types';

function parseSort(value: string | null): SortMode {
  return value === 'new' || value === 'users' ? value : 'top';
}

export function BrowsePage() {
  const { locale, t, lp, categoryName, categoryDesc, errorMessage } = useI18n();
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.get('q') ?? '';
  const sort = parseSort(searchParams.get('sort'));
  const persianOnly = searchParams.get('persian') !== '0';
  const greenCheckOnly = searchParams.get('green') === '1';

  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [searchInput, setSearchInput] = useState(query);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => setSearchInput(query), [query]);

  useEffect(() => {
    let cancelled = false;
    fetchCategories(persianOnly)
      .then((rows) => {
        if (!cancelled) setCategories(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [persianOnly]);

  const activeCategory = useMemo(
    () => categories.find((category) => category.slug === slug),
    [categories, slug],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchApps({ search: query || undefined, category: activeCategory?.name, sort, supportsPersian: persianOnly })
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'browse.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory?.name, persianOnly, query, reloadKey, sort]);

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(searchParams);
    if (searchInput.trim()) next.set('q', searchInput.trim());
    else next.delete('q');
    setSearchParams(next);
  }

  function handleSort(nextSort: SortMode) {
    const next = new URLSearchParams(searchParams);
    next.set('sort', nextSort);
    setSearchParams(next);
  }

  function handlePersianToggle() {
    const next = new URLSearchParams(searchParams);
    if (persianOnly) next.set('persian', '0');
    else next.delete('persian');
    setSearchParams(next);
  }

  function handleGreenCheckToggle() {
    const next = new URLSearchParams(searchParams);
    if (greenCheckOnly) next.delete('green');
    else next.set('green', '1');
    setSearchParams(next);
  }

  const visibleApps = greenCheckOnly ? apps.filter((app) => app.security?.greenCheck) : apps;

  function categoryGuidePath(categorySlug: string): string {
    if (categorySlug === 'games') return '/guides/best-mini-apps';
    if (categorySlug === 'finance') return '/guides/stars-payments';
    if (categorySlug === 'admin-tools') return '/guides/build-mini-app';
    return '/guides/stay-safe';
  }

  function categoryGuideLabel(categorySlug: string) {
    if (categorySlug === 'games') return 'guides.best.short' as const;
    if (categorySlug === 'finance') return 'guides.stars.short' as const;
    if (categorySlug === 'admin-tools') return 'guides.build.short' as const;
    return 'guides.safe.short' as const;
  }

  const title = activeCategory
    ? categoryName(activeCategory.slug, activeCategory.name)
    : query
      ? t('browse.searchTitle', { query })
      : t('browse.title');
  const subtitle = activeCategory
    ? categoryDesc(activeCategory.slug, activeCategory.descriptionFa)
    : t('browse.subtitle');

  return (
    <main className="container page-main browse-page">
      <div className="page-heading">
        <span className="section-kicker">{activeCategory ? t('browse.kickerCategory') : t('nav.discover')}</span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
        {activeCategory && (
          <p>
            {t('browse.categoryGuideText')}{' '}
            <Link to={lp(categoryGuidePath(activeCategory.slug))}>{t(categoryGuideLabel(activeCategory.slug))}</Link>
          </p>
        )}
      </div>

      <form className="browse-search" onSubmit={handleSearch} role="search">
        <label className="sr-only" htmlFor="browse-search">{t('browse.searchLabel')}</label>
        <input
          id="browse-search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder={t('browse.searchPlaceholder')}
        />
        <button type="submit">{t('common.search')}</button>
      </form>

      <div className="category-chips" aria-label={t('common.categories')}>
        <button
          type="button"
          className={!slug ? 'category-chip active' : 'category-chip'}
          onClick={() => navigate(lp(`/search?sort=${sort}${query ? `&q=${encodeURIComponent(query)}` : ''}${persianOnly ? '' : '&persian=0'}`))}
        >
          {t('browse.all')}
        </button>
        {categories.map((category) => (
          <Link
            key={category.slug}
            className={category.slug === slug ? 'category-chip active' : 'category-chip'}
            to={lp(`/category/${category.slug}?sort=${sort}${query ? `&q=${encodeURIComponent(query)}` : ''}${persianOnly ? '' : '&persian=0'}`)}
          >
            <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
          </Link>
        ))}
      </div>

      <div className="browse-toolbar">
        <p>{loading ? t('browse.searching') : t('browse.results', { count: formatNumber(locale, visibleApps.length) })}</p>
        <div className="browse-controls">
          <button
            type="button"
            className={greenCheckOnly ? 'persian-toggle dark active' : 'persian-toggle dark'}
            onClick={handleGreenCheckToggle}
            aria-pressed={greenCheckOnly}
          >
            <span className="toggle-track" aria-hidden="true"><span /></span>
            {t('browse.greenCheckOnly')}
          </button>
          <button
            type="button"
            className={persianOnly ? 'persian-toggle dark active' : 'persian-toggle dark'}
            onClick={handlePersianToggle}
            aria-pressed={persianOnly}
          >
            <span className="toggle-track" aria-hidden="true"><span /></span>
            {t('home.persianSupportToggle')}
          </button>
          <label>
            {t('browse.sortLabel')}
            <select value={sort} onChange={(event) => handleSort(event.target.value as SortMode)}>
              <option value="top">{t('browse.sort.top')}</option>
              <option value="users">{t('browse.sort.users')}</option>
              <option value="new">{t('browse.sort.new')}</option>
            </select>
          </label>
        </div>
      </div>

      {loading && <LoadingState message={t('browse.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && visibleApps.length === 0 && (
        <EmptyState title={t('browse.emptyTitle')} message={t('browse.empty')} />
      )}
      {!loading && !error && visibleApps.length > 0 && (
        <div className="app-grid">
          {visibleApps.map((app) => <AppCard key={app.id} app={app} />)}
        </div>
      )}
    </main>
  );
}
