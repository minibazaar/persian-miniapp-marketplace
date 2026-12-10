import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps, fetchCategories } from '../lib/api';
import { getPrerenderData } from '../lib/prerender';
import { formatNumber } from '../lib/format';
import { matchesQuery } from '../lib/search';
import type { CategorySummary, MarketplaceApp } from '../types';

type BrowseSort = 'top' | 'new' | 'users' | 'name';

function parseSort(value: string | null): BrowseSort {
  return value === 'new' || value === 'users' || value === 'name' ? value : 'top';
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

  const embedded = useMemo(() => getPrerenderData(), []);
  const [categories, setCategories] = useState<CategorySummary[]>(() => embedded?.categories ?? []);
  const [apps, setApps] = useState<MarketplaceApp[]>(() => embedded?.apps ?? []);
  const [searchInput, setSearchInput] = useState(query);
  const [loading, setLoading] = useState(() => !embedded?.apps?.length);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const debounceRef = useRef<number | null>(null);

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

  // Load the category pool once; text filtering is instant and
  // client-side (Persian/Arabic-normalized), so typing never waits
  // on the network.
  useEffect(() => {
    let cancelled = false;
    if (!embedded?.apps?.length) setLoading(true);
    setError('');
    fetchApps({
      category: activeCategory?.name,
      sort: sort === 'name' ? 'top' : sort,
      supportsPersian: persianOnly,
    })
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled && !embedded?.apps?.length) setError(errorMessage(err, 'browse.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory?.name, persianOnly, reloadKey, sort]);

  function syncQuery(value: string) {
    const next = new URLSearchParams(searchParams);
    if (value.trim()) next.set('q', value.trim());
    else next.delete('q');
    setSearchParams(next, { replace: true });
  }

  function handleSearchInput(value: string) {
    setSearchInput(value);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => syncQuery(value), 300);
  }

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    syncQuery(searchInput);
  }

  function handleSort(nextSort: BrowseSort) {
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

  const visibleApps = useMemo(() => {
    const filtered = apps.filter(
      (app) => matchesQuery(app, searchInput) && (!greenCheckOnly || app.security?.greenCheck),
    );
    if (sort === 'name') {
      const nameOf = (app: MarketplaceApp) => (locale === 'en' ? app.nameEn || app.nameFa : app.nameFa);
      return [...filtered].sort((a, b) => nameOf(a).localeCompare(nameOf(b), locale === 'fa' ? 'fa' : 'en'));
    }
    return filtered;
  }, [apps, searchInput, greenCheckOnly, sort, locale]);

  const popularCategories = useMemo(
    () => [...categories].sort((a, b) => b.count - a.count).slice(0, 4),
    [categories],
  );
  const suggestedApps = useMemo(
    () => [...apps].sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount).slice(0, 4),
    [apps],
  );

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
    ? t(`cat.${activeCategory.slug}.intro` as MessageKey)
    : t('browse.subtitle');

  return (
    <main className="container page-main browse-page">
      <div className="page-heading">
        <span className="section-kicker">{activeCategory ? t('browse.kickerCategory') : t('nav.discover')}</span>
        <h1>
          {activeCategory && <span aria-hidden="true">{activeCategory.icon} </span>}
          {title}
        </h1>
        <p>{subtitle}</p>
        {activeCategory && (
          <>
            <p>{categoryDesc(activeCategory.slug, activeCategory.descriptionFa)}</p>
            <p>
              {t('browse.categoryGuideText')}{' '}
              <Link to={lp(categoryGuidePath(activeCategory.slug))}>{t(categoryGuideLabel(activeCategory.slug))}</Link>
              {' · '}
              <Link to={lp('/charts')}>{t('charts.title')}</Link>
            </p>
          </>
        )}
      </div>

      <form className="browse-search" onSubmit={handleSearch} role="search">
        <label className="sr-only" htmlFor="browse-search">{t('browse.searchLabel')}</label>
        <input
          id="browse-search"
          value={searchInput}
          onChange={(event) => handleSearchInput(event.target.value)}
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
            <select value={sort} onChange={(event) => handleSort(event.target.value as BrowseSort)}>
              <option value="top">{t('browse.sort.top')}</option>
              <option value="users">{t('browse.sort.users')}</option>
              <option value="new">{t('browse.sort.new')}</option>
              <option value="name">{t('browse.sort.name')}</option>
            </select>
          </label>
        </div>
      </div>

      {loading && <LoadingState message={t('browse.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && visibleApps.length === 0 && (
        <div className="browse-empty">
          <h2>{t('browse.emptyTitle')}</h2>
          <p>{t('browse.empty')}</p>
          {searchInput.trim() && (
            <p>
              <button type="button" className="button button-ghost" onClick={() => handleSearchInput('')}>
                {t('browse.clearSearch')}
              </button>
            </p>
          )}
          <h3>{t('browse.popularCategories')}</h3>
          <div className="category-chips">
            {popularCategories.map((category) => (
              <Link key={category.slug} className="category-chip" to={lp(`/category/${category.slug}`)}>
                <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
              </Link>
            ))}
          </div>
          {suggestedApps.length > 0 && (
            <>
              <h3>{t('browse.topApps')}</h3>
              <div className="app-grid">
                {suggestedApps.map((app) => (
                  <AppCard key={app.id} app={app} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!loading && !error && visibleApps.length > 0 && (
        <div className="app-grid">
          {visibleApps.map((app) => <AppCard key={app.id} app={app} />)}
        </div>
      )}
    </main>
  );
}
