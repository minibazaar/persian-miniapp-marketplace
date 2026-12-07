import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { fetchApps, fetchCategories } from '../lib/api';
import { formatFaNumber } from '../lib/format';
import type { CategorySummary, MarketplaceApp, SortMode } from '../types';

function parseSort(value: string | null): SortMode {
  return value === 'new' || value === 'users' ? value : 'top';
}

export function BrowsePage() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.get('q') ?? '';
  const sort = parseSort(searchParams.get('sort'));
  const persianOnly = searchParams.get('persian') !== '0';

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
        if (!cancelled) setError(err instanceof Error ? err.message : 'فهرست اپ‌ها بارگذاری نشد.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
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

  const title = activeCategory ? activeCategory.name : query ? `نتایج جستجو برای «${query}»` : 'همه اپ‌ها';
  const subtitle = activeCategory
    ? activeCategory.descriptionFa
    : 'مینی‌اپ‌ها و ربات‌های فارسی را بر اساس امتیاز، تازگی یا تعداد کاربر مرتب کن.';

  return (
    <main className="container page-main browse-page">
      <div className="page-heading">
        <span className="section-kicker">{activeCategory ? 'دسته‌بندی' : 'کشف اپ'}</span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>

      <form className="browse-search" onSubmit={handleSearch} role="search">
        <label className="sr-only" htmlFor="browse-search">جستجو در مینی‌بازار</label>
        <input
          id="browse-search"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="نام اپ، ربات، توسعه‌دهنده یا یک قابلیت را جستجو کن…"
        />
        <button type="submit">جستجو</button>
      </form>

      <div className="category-chips" aria-label="دسته‌بندی‌ها">
        <button
          type="button"
          className={!slug ? 'category-chip active' : 'category-chip'}
          onClick={() => navigate(`/search?sort=${sort}${query ? `&q=${encodeURIComponent(query)}` : ''}${persianOnly ? '' : '&persian=0'}`)}
        >
          همه
        </button>
        {categories.map((category) => (
          <Link
            key={category.slug}
            className={category.slug === slug ? 'category-chip active' : 'category-chip'}
            to={`/category/${category.slug}?sort=${sort}${query ? `&q=${encodeURIComponent(query)}` : ''}${persianOnly ? '' : '&persian=0'}`}
          >
            <span aria-hidden="true">{category.icon}</span> {category.name}
          </Link>
        ))}
      </div>

      <div className="browse-toolbar">
        <p>{loading ? 'در حال جستجو…' : `${formatFaNumber(apps.length)} نتیجه پیدا شد`}</p>
        <div className="browse-controls">
          <button
            type="button"
            className={persianOnly ? 'persian-toggle dark active' : 'persian-toggle dark'}
            onClick={handlePersianToggle}
            aria-pressed={persianOnly}
          >
            <span className="toggle-track" aria-hidden="true"><span /></span>
            فقط پشتیبانی فارسی
          </button>
          <label>
            مرتب‌سازی
            <select value={sort} onChange={(event) => handleSort(event.target.value as SortMode)}>
              <option value="top">برترین امتیاز</option>
              <option value="users">بیشترین کاربر</option>
              <option value="new">تازه‌ترین</option>
            </select>
          </label>
        </div>
      </div>

      {loading && <LoadingState message="در حال پیدا کردن اپ‌های مناسب…" />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && apps.length === 0 && (
        <EmptyState
          title="اپی پیدا نشد"
          message="عبارت دیگری را امتحان کن یا دسته‌بندی را تغییر بده. اگر اپ فارسی خوبی می‌شناسی، آن را در مینی‌بازار ثبت کن."
        />
      )}
      {!loading && !error && apps.length > 0 && (
        <div className="app-grid">
          {apps.map((app) => <AppCard key={app.id} app={app} />)}
        </div>
      )}
    </main>
  );
}
