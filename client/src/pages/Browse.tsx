import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps, fetchCategories, fetchSearchSlugs } from '../lib/api';
import {
  MIN_VISIBLE_CATEGORY_APPS,
  MERGED_CATEGORY_SLUGS,
  byTrustScore,
  hasPurchases,
  isPaidPlacement,
  reviewRating,
  walletState,
} from '../lib/catalog';
import { appSupportsLang, localizedName } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import { formatNumber } from '../lib/format';
import { matchesQuery } from '../lib/search';
import { trackDiscovery } from '../lib/discovery';
import { trackEvent } from '../lib/analytics';
import { NotFoundPage } from './NotFound';
import type { CategorySummary, MarketplaceApp } from '../types';

/** Category slugs with landing intro copy (`categoryIntro.<slug>.*`). */
const CATEGORY_INTRO_SLUGS = new Set([
  'games', 'tools', 'education', 'admin-tools', 'entertainment',
  'assistants', 'music', 'news', 'finance', 'ai', 'web3-defi',
]);

type BrowseSort = 'popular' | 'rating' | 'new' | 'name';
type LangFilter = '' | 'any' | 'fa' | 'ar' | 'en';
type PriceFilter = 'all' | 'free' | 'purchases';
type WalletFilter = 'all' | 'none' | 'required';
type NetworkFilter = 'all' | 'ton' | 'crypto' | 'none';
type MinRatingFilter = '' | '3' | '4' | '4.5';
type UpdatedFilter = '' | '30' | '90';
type ActivityFilter = 'all' | 'active';

function parseSort(value: string | null): BrowseSort {
  // Back-compat: old links used top/users.
  if (value === 'top') return 'rating';
  if (value === 'users') return 'popular';
  return value === 'rating' || value === 'new' || value === 'name' ? value : 'popular';
}

function parseLang(value: string | null): LangFilter {
  return value === 'any' || value === 'fa' || value === 'ar' || value === 'en' ? value : '';
}

function parsePrice(value: string | null): PriceFilter {
  return value === 'free' || value === 'purchases' ? value : 'all';
}

function parseWallet(value: string | null): WalletFilter {
  return value === 'none' || value === 'required' ? value : 'all';
}

function parseNetwork(value: string | null): NetworkFilter {
  return value === 'ton' || value === 'crypto' || value === 'none' ? value : 'all';
}

function parseMinRating(value: string | null): MinRatingFilter {
  return value === '3' || value === '4' || value === '4.5' ? value : '';
}

function parseUpdated(value: string | null): UpdatedFilter {
  return value === '30' || value === '90' ? value : '';
}

function parseActivity(value: string | null): ActivityFilter {
  return value === 'active' ? 'active' : 'all';
}

/** Last listing update (server field, falls back to updatedAt). */
function lastUpdatedMs(app: MarketplaceApp): number {
  const parsed = Date.parse(app.lastUpdatedAt ?? app.updatedAt);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function updatedWithinDays(app: MarketplaceApp, days: number): boolean {
  const ms = lastUpdatedMs(app);
  return Number.isFinite(ms) && Date.now() - ms <= days * 86_400_000;
}

/** "Active": listing updated within 180 days, or real 30-day activity. */
function isActiveApp(app: MarketplaceApp): boolean {
  return updatedWithinDays(app, 180) || (app.views30d ?? 0) + (app.clicks30d ?? 0) > 0;
}

export function BrowsePage() {
  const { locale, t, lp, categoryName, categoryDesc, errorMessage } = useI18n();
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.get('q') ?? '';
  const sort = parseSort(searchParams.get('sort'));
  const greenCheckOnly = searchParams.get('green') === '1';
  const collectionUseful = searchParams.get('collection') === 'useful';
  const collectionFreeNoPay = searchParams.get('collection') === 'free-no-payments';
  const collectionBeginner = searchParams.get('collection') === 'beginner';
  const langFilter = parseLang(searchParams.get('applang'));
  const priceFilter = parsePrice(searchParams.get('price'));
  const walletFilter = parseWallet(searchParams.get('wallet'));
  const networkFilter = parseNetwork(searchParams.get('network'));
  const minRatingFilter = parseMinRating(searchParams.get('rating'));
  const updatedFilter = parseUpdated(searchParams.get('updated'));
  const activityFilter = parseActivity(searchParams.get('activity'));

  const embedded = useMemo(() => getPrerenderData(), []);
  const [categories, setCategories] = useState<CategorySummary[]>(() => embedded?.categories ?? []);
  const [apps, setApps] = useState<MarketplaceApp[]>(() => embedded?.apps ?? []);
  const [searchInput, setSearchInput] = useState(query);
  const [loading, setLoading] = useState(() => !embedded?.apps?.length);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  // Server hybrid-search slugs for the URL query. Null = not loaded
  // or unavailable; instant lexical matching below still applies.
  const [semanticOrder, setSemanticOrder] = useState<{ query: string; slugs: string[] } | null>(null);
  const [semanticPending, setSemanticPending] = useState(() => query.trim().length >= 2);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => setSearchInput(query), [query]);
  // TDR funnel: a real search (query in URL) starts a discovery session.
  useEffect(() => {
    if (query.trim()) {
      trackDiscovery({ eventType: 'discovery', source: 'search' }, locale);
      // Aggregate only: the search text itself is never sent.
      trackEvent('search', { language: locale, category: slug });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    const clean = query.trim();
    if (clean.length < 2) {
      setSemanticOrder(null);
      setSemanticPending(false);
      return;
    }
    // Abort the superseded request itself (not just a cancelled
    // flag): a stale hybrid response must never land late and
    // mutate the result count/order for a newer query.
    const controller = new AbortController();
    setSemanticPending(true);
    fetchSearchSlugs(clean, controller.signal, langFilter === 'any' ? undefined : langFilter || locale)
      .then((slugs) => {
        if (!controller.signal.aborted) setSemanticOrder({ query: clean, slugs });
      })
      .catch(() => {
        // Aborted or failed: keep instant lexical results. Only a
        // real failure for the current query clears semantic order.
        if (!controller.signal.aborted) setSemanticOrder(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSemanticPending(false);
      });
    return () => controller.abort();
  }, [query, langFilter, locale]);

  useEffect(() => {
    let cancelled = false;
    fetchCategories(false)
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setCategories(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const activeCategory = useMemo(
    () => (Array.isArray(categories) ? categories : []).find((category) => category.slug === slug),
    [categories, slug],
  );

  // The whole (small) catalog is fetched once; search, filters and
  // sorting all run client-side so counts stay exact and typing
  // never waits on the network.
  useEffect(() => {
    let cancelled = false;
    if (!embedded?.apps?.length) setLoading(true);
    setError('');
    fetchApps({ sort: 'top' })
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setApps(rows);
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
  }, [reloadKey]);

  // Functional updates: a debounced sync must merge into the
  // CURRENT params, never resurrect the snapshot from when the
  // keystroke happened (which silently dropped filter changes
  // made inside the 300ms window).
  function updateParams(mutator: (next: URLSearchParams) => void) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      mutator(next);
      return next;
    });
  }

  function syncQuery(value: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value.trim()) next.set('q', value.trim());
        else next.delete('q');
        return next;
      },
      { replace: true },
    );
  }

  // A pending debounce must not fire after unmount and rewrite the
  // URL of whatever page the reader moved to.
  useEffect(
    () => () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    },
    [],
  );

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
    updateParams((next) => next.set('sort', nextSort));
  }

  function handleGreenCheckToggle() {
    updateParams((next) => {
      if (greenCheckOnly) next.delete('green');
      else next.set('green', '1');
    });
  }

  function handleCollectionToggle() {
    updateParams((next) => {
      if (collectionUseful) next.delete('collection');
      else next.set('collection', 'useful');
    });
  }

  function handleFreeNoPayToggle() {
    updateParams((next) => {
      if (collectionFreeNoPay) next.delete('collection');
      else next.set('collection', 'free-no-payments');
    });
  }

  function handleBeginnerToggle() {
    updateParams((next) => {
      if (collectionBeginner) next.delete('collection');
      else next.set('collection', 'beginner');
    });
  }

  function clearFilters() {
    updateParams((next) => {
      next.delete('applang');
      next.delete('price');
      next.delete('wallet');
      next.delete('green');
      next.delete('network');
      next.delete('rating');
      next.delete('updated');
      next.delete('activity');
      next.delete('collection');
    });
  }

  const activeFilterCount =
    (langFilter ? 1 : 0) +
    (priceFilter !== 'all' ? 1 : 0) +
    (walletFilter !== 'all' ? 1 : 0) +
    (greenCheckOnly ? 1 : 0) +
    (networkFilter !== 'all' ? 1 : 0) +
    (minRatingFilter ? 1 : 0) +
    (updatedFilter ? 1 : 0) +
    (activityFilter !== 'all' ? 1 : 0) +
    (collectionUseful || collectionFreeNoPay || collectionBeginner ? 1 : 0);

  // Catalog-wide category counts drive small-category handling:
  // a category below the visibility threshold is hidden from
  // browsing and folded into its broader merge target.
  const catalogCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of apps) counts.set(app.category, (counts.get(app.category) ?? 0) + 1);
    return counts;
  }, [apps]);

  const categoryBySlug = useMemo(() => new Map(categories.map((c) => [c.slug, c])), [categories]);

  /** True when this category is currently folded into a broader one. */
  function isMergedAway(category: CategorySummary): boolean {
    const target = MERGED_CATEGORY_SLUGS[category.slug];
    return !!target && (catalogCounts.get(category.name) ?? 0) < MIN_VISIBLE_CATEGORY_APPS;
  }

  /** Category names whose apps belong on this category page. */
  const activeCategoryNames = useMemo(() => {
    if (!activeCategory) return null;
    const names = new Set<string>([activeCategory.name]);
    for (const [sourceSlug, targetSlug] of Object.entries(MERGED_CATEGORY_SLUGS)) {
      if (targetSlug !== activeCategory.slug) continue;
      const source = categoryBySlug.get(sourceSlug);
      if (source && (catalogCounts.get(source.name) ?? 0) < MIN_VISIBLE_CATEGORY_APPS) {
        names.add(source.name);
      }
    }
    return names;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, categoryBySlug, catalogCounts]);

  const mergedTargetOfActive = useMemo(() => {
    if (!activeCategory) return null;
    const targetSlug = MERGED_CATEGORY_SLUGS[activeCategory.slug];
    if (!targetSlug) return null;
    return (catalogCounts.get(activeCategory.name) ?? 0) < MIN_VISIBLE_CATEGORY_APPS
      ? categoryBySlug.get(targetSlug) ?? null
      : null;
  }, [activeCategory, categoryBySlug, catalogCounts]);

  // Language pool: default is the UI language (per-language
  // catalog); the language filter can widen or switch it.
  const poolApps = useMemo(() => {
    if (langFilter === 'any') return apps;
    if (langFilter) return apps.filter((app) => appSupportsLang(app, langFilter));
    return apps.filter((app) => appSupportsLang(app, locale));
  }, [apps, langFilter, locale]);

  // Semantic order binds to the committed URL query, not the
  // in-flight input text, so typing never half-applies a previous
  // query's ranking/count while the debounce is pending.
  const semanticSlugs = useMemo(
    () =>
      semanticOrder && semanticOrder.query === query.trim()
        ? new Set(semanticOrder.slugs)
        : null,
    [semanticOrder, query],
  );

  const filteredApps = useMemo(
    () =>
      poolApps.filter(
        (app) =>
          (!activeCategoryNames || activeCategoryNames.has(app.category)) &&
          (matchesQuery(app, searchInput) || semanticSlugs?.has(app.slug)) &&
          (!greenCheckOnly || app.security?.greenCheck) &&
          (!collectionUseful || app.usefulPick === true) &&
          (!collectionFreeNoPay || app.hasPayments === 'no') &&
          (!collectionBeginner || app.beginnerFriendly === true) &&
          // price=free means "no KNOWN in-app purchases" (labelled
          // as such): absence of a payment signal, not verified
          // free. The verified-no-payments set is the separate
          // free-no-payments collection above (hasPayments === 'no').
          (priceFilter === 'all' || (priceFilter === 'purchases' ? hasPurchases(app) : !hasPurchases(app))) &&
          (walletFilter === 'all' || walletState(app) === walletFilter) &&
          (networkFilter === 'all' || (app.network ?? 'none') === networkFilter) &&
          (!minRatingFilter ||
            (app.reviewCount > 0 &&
              app.reviewAverage != null &&
              app.reviewAverage >= Number(minRatingFilter))) &&
          (!updatedFilter || updatedWithinDays(app, Number(updatedFilter))) &&
          (activityFilter === 'all' || isActiveApp(app)),
      ),
    [
      poolApps,
      activeCategoryNames,
      searchInput,
      semanticSlugs,
      greenCheckOnly,
      collectionUseful,
      collectionFreeNoPay,
      collectionBeginner,
      priceFilter,
      walletFilter,
      networkFilter,
      minRatingFilter,
      updatedFilter,
      activityFilter,
    ],
  );

  // Paid category-top placements are shown in their own labelled
  // section on category pages and kept out of the organic grid.
  const sponsoredApps = useMemo(
    () =>
      activeCategory
        ? filteredApps.filter(
            (app) => app.categoryTopUntil && Date.parse(app.categoryTopUntil) > Date.now(),
          )
        : [],
    [activeCategory, filteredApps],
  );
  const sponsoredIds = useMemo(() => new Set(sponsoredApps.map((app) => app.id)), [sponsoredApps]);

  const visibleApps = useMemo(() => {
    const organic = filteredApps.filter((app) => !sponsoredIds.has(app.id));
    const sorted = [...organic];
    if (sort === 'rating') {
      sorted.sort(
        (a, b) =>
          (reviewRating(b) ?? -1) - (reviewRating(a) ?? -1) ||
          b.reviewCount - a.reviewCount ||
          byTrustScore(locale)(a, b),
      );
    } else if (sort === 'new') {
      sorted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || byTrustScore(locale)(a, b));
    } else if (sort === 'name') {
      const nameOf = (app: MarketplaceApp) => localizedName(app, locale);
      sorted.sort((a, b) => nameOf(a).localeCompare(nameOf(b), locale === 'en' ? 'en' : locale));
    } else if (semanticOrder && semanticOrder.query === query.trim()) {
      // Default sort + active query: server hybrid order (lexical
      // first, semantic-only after); unranked lexical hits keep
      // trust order behind ranked results.
      const rank = new Map(semanticOrder.slugs.map((slug, index) => [slug, index]));
      sorted.sort(
        (a, b) =>
          (rank.get(a.slug) ?? Number.MAX_SAFE_INTEGER) -
            (rank.get(b.slug) ?? Number.MAX_SAFE_INTEGER) ||
          byTrustScore(locale)(a, b),
      );
    } else {
      sorted.sort(byTrustScore(locale));
    }
    return sorted;
  }, [filteredApps, sponsoredIds, sort, locale, semanticOrder, query]);

  const visibleCategories = useMemo(
    () =>
      categories
        .map((category) => {
          const own = poolApps.filter((app) => app.category === category.name).length;
          const merged = Object.entries(MERGED_CATEGORY_SLUGS)
            .filter(([, target]) => target === category.slug)
            .reduce((sum, [sourceSlug]) => {
              const source = categoryBySlug.get(sourceSlug);
              if (!source || (catalogCounts.get(source.name) ?? 0) >= MIN_VISIBLE_CATEGORY_APPS) return sum;
              return sum + poolApps.filter((app) => app.category === source.name).length;
            }, 0);
          return { ...category, count: own + merged };
        })
        .filter(
          (category) =>
            category.slug === slug ||
            ((catalogCounts.get(category.name) ?? 0) >= MIN_VISIBLE_CATEGORY_APPS && !isMergedAway(category)),
        )
        .filter((category) => category.count > 0 || category.slug === slug),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [categories, poolApps, catalogCounts, categoryBySlug, slug],
  );

  const popularCategories = useMemo(
    () => [...visibleCategories].sort((a, b) => b.count - a.count).slice(0, 4),
    [visibleCategories],
  );
  const suggestedApps = useMemo(
    () => [...poolApps].filter((app) => !isPaidPlacement(app)).sort(byTrustScore(locale)).slice(0, 4),
    [poolApps, locale],
  );


  function browseQueryString(): string {
    const params = new URLSearchParams();
    params.set('sort', sort);
    if (query) params.set('q', query);
    if (langFilter) params.set('applang', langFilter);
    if (priceFilter !== 'all') params.set('price', priceFilter);
    if (walletFilter !== 'all') params.set('wallet', walletFilter);
    if (greenCheckOnly) params.set('green', '1');
    if (networkFilter !== 'all') params.set('network', networkFilter);
    if (minRatingFilter) params.set('rating', minRatingFilter);
    if (updatedFilter) params.set('updated', updatedFilter);
    if (activityFilter !== 'all') params.set('activity', activityFilter);
    const collection = searchParams.get('collection');
    if (collection) params.set('collection', collection);
    return params.toString();
  }

  function categoryGuidePath(categorySlug: string): string {
    if (categorySlug === 'games') return '/guides/best-telegram-games';
    if (categorySlug === 'finance' || categorySlug === 'web3-defi') return '/guides/best-telegram-finance-apps';
    if (categorySlug === 'ai') return '/guides/best-ai-telegram-mini-apps';
    if (categorySlug === 'admin-tools') return '/guides/telegram-group-admin-bots';
    if (categorySlug === 'tools' || categorySlug === 'assistants') return '/guides/best-telegram-utility-bots';
    return '/guides/stay-safe';
  }

  function categoryGuideLabel(categorySlug: string) {
    if (categorySlug === 'games') return 'guides.games.short' as const;
    if (categorySlug === 'finance' || categorySlug === 'web3-defi') return 'guides.finance.short' as const;
    if (categorySlug === 'ai') return 'guides.ai.short' as const;
    if (categorySlug === 'admin-tools') return 'guides.adminbots.short' as const;
    if (categorySlug === 'tools' || categorySlug === 'assistants') return 'guides.utility.short' as const;
    return 'guides.safe.short' as const;
  }

  // Unknown category slug is a real 404, not an empty catalog page
  // with a generic title (soft-404). Wait for the category list so
  // a valid slug never flashes NotFound while it loads.
  if (slug && categories.length > 0 && !activeCategory) {
    return <NotFoundPage />;
  }

  const title = activeCategory
    ? categoryName(activeCategory.slug, activeCategory.name)
    : searchInput.trim()
      ? t('browse.searchTitle', { query: searchInput.trim() })
      : t('browse.title');
  // A committed/typed search is pending until hybrid results settle
  // (semanticPending is seeded true for deep links, before the
  // effect runs). While pending, show a skeleton — never a
  // provisional unfiltered/lexical list that then mutates.
  const searchPending =
    searchInput.trim().length >= 2 &&
    (loading || semanticPending || searchInput.trim() !== query.trim());
  const cardLocale = langFilter === 'fa' || langFilter === 'ar' || langFilter === 'en' ? langFilter : locale;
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
            {mergedTargetOfActive && (
              <p className="catalog-merged-note">
                {t('catalog.smallCategoryNote', {
                  category: categoryName(mergedTargetOfActive.slug, mergedTargetOfActive.name),
                })}{' '}
                <Link to={lp(`/category/${mergedTargetOfActive.slug}`)}>
                  {categoryName(mergedTargetOfActive.slug, mergedTargetOfActive.name)}
                </Link>
              </p>
            )}
            <p>
              {t('browse.categoryGuideText')}{' '}
              <Link to={lp(categoryGuidePath(activeCategory.slug))}>{t(categoryGuideLabel(activeCategory.slug))}</Link>
              {' · '}
              <Link to={lp('/charts')}>{t('charts.title')}</Link>
              {' · '}
              <Link to={lp('/trending')}>{t('nav.trending')}</Link>
              {' · '}
              <Link to={lp('/rankings')}>{t('nav.rankings')}</Link>
            </p>
          </>
        )}
      </div>

      <form className="browse-search" onSubmit={handleSearch} role="search">
        <label className="sr-only" htmlFor="browse-search">{t('browse.searchLabel')}</label>
        <input
          id="browse-search"
          type="search"
          name="q"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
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
          onClick={() => navigate(lp(`/search?${browseQueryString()}`))}
        >
          {t('browse.all')}
        </button>
        {visibleCategories.map((category) => (
          <Link
            key={category.slug}
            className={category.slug === slug ? 'category-chip active' : 'category-chip'}
            to={lp(`/category/${category.slug}?${browseQueryString()}`)}
          >
            <span aria-hidden="true">{category.icon}</span> {categoryName(category.slug, category.name)}
          </Link>
        ))}
      </div>
      <p className="catalog-merged-note">{t('catalog.mergedNote')}</p>

      <div className="browse-filters" aria-label={t('filter.title')}>
        <label>
          {t('filter.language')}
          <select
            value={langFilter === locale ? '' : langFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value) next.set('applang', value);
                else next.delete('applang');
              })
            }
          >
            {/* Default already means "site language" — listing that
                language again as an explicit option duplicated it. */}
            <option value="">
              {t('filter.langDefault', { language: t(`lang.${locale}` as MessageKey) })}
            </option>
            <option value="any">{t('filter.langAny')}</option>
            {(['fa', 'ar', 'en'] as const)
              .filter((code) => code !== locale)
              .map((code) => (
                <option key={code} value={code}>
                  {t(`lang.${code}` as MessageKey)}
                </option>
              ))}
          </select>
        </label>
        <label>
          {t('filter.price')}
          <select
            value={priceFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value === 'all') next.delete('price');
                else next.set('price', value);
              })
            }
          >
            <option value="all">{t('filter.priceAll')}</option>
            <option value="free">{t('filter.priceFree')}</option>
            <option value="purchases">{t('filter.pricePurchases')}</option>
          </select>
        </label>
        <label>
          {t('filter.wallet')}
          <select
            value={walletFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value === 'all') next.delete('wallet');
                else next.set('wallet', value);
              })
            }
          >
            <option value="all">{t('filter.walletAll')}</option>
            <option value="none">{t('filter.walletNone')}</option>
            <option value="required">{t('filter.walletRequired')}</option>
          </select>
        </label>
        <label>
          {t('filter.network')}
          <select
            value={networkFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value === 'all') next.delete('network');
                else next.set('network', value);
              })
            }
          >
            <option value="all">{t('filter.networkAll')}</option>
            <option value="ton">{t('filter.networkTon')}</option>
            <option value="crypto">{t('filter.networkCrypto')}</option>
            <option value="none">{t('filter.networkNone')}</option>
          </select>
        </label>
        <label>
          {t('filter.minRating')}
          <select
            value={minRatingFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value) next.set('rating', value);
                else next.delete('rating');
              })
            }
          >
            <option value="">{t('filter.minRatingAny')}</option>
            <option value="3">{t('filter.minRating3')}</option>
            <option value="4">{t('filter.minRating4')}</option>
            <option value="4.5">{t('filter.minRating45')}</option>
          </select>
        </label>
        <label>
          {t('filter.updated')}
          <select
            value={updatedFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value) next.set('updated', value);
                else next.delete('updated');
              })
            }
          >
            <option value="">{t('filter.updatedAny')}</option>
            <option value="30">{t('filter.updated30')}</option>
            <option value="90">{t('filter.updated90')}</option>
          </select>
        </label>
        <label>
          {t('filter.activity')}
          <select
            value={activityFilter}
            onChange={(event) =>
              updateParams((next) => {
                const value = event.target.value;
                if (value === 'all') next.delete('activity');
                else next.set('activity', value);
              })
            }
          >
            <option value="all">{t('filter.activityAll')}</option>
            <option value="active">{t('filter.activityActive')}</option>
          </select>
        </label>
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
          className={collectionUseful ? 'persian-toggle dark active' : 'persian-toggle dark'}
          onClick={handleCollectionToggle}
          aria-pressed={collectionUseful}
        >
          <span className="toggle-track" aria-hidden="true"><span /></span>
          {t('browse.collectionUseful')}
        </button>
        <button
          type="button"
          className={collectionFreeNoPay ? 'persian-toggle dark active' : 'persian-toggle dark'}
          onClick={handleFreeNoPayToggle}
          aria-pressed={collectionFreeNoPay}
        >
          <span className="toggle-track" aria-hidden="true"><span /></span>
          {t('browse.collectionFreeNoPay')}
        </button>
        <button
          type="button"
          className={collectionBeginner ? 'persian-toggle dark active' : 'persian-toggle dark'}
          onClick={handleBeginnerToggle}
          aria-pressed={collectionBeginner}
        >
          <span className="toggle-track" aria-hidden="true"><span /></span>
          {t('browse.collectionBeginner')}
        </button>
        {activeFilterCount > 0 && (
          <span className="browse-filters-active">
            {t('filter.activeCount', { count: formatNumber(locale, activeFilterCount) })}{' '}
            <button type="button" className="button button-ghost" onClick={clearFilters}>
              {t('filter.clear')}
            </button>
          </span>
        )}
      </div>
      <p className="browse-filter-notes">
        {collectionUseful ? `${t('browse.collectionUsefulNote')} ` : ''}
        {collectionFreeNoPay ? `${t('browse.collectionFreeNoPayNote')} ` : ''}
        {collectionBeginner ? `${t('browse.collectionBeginnerNote')} ` : ''}
        {t('filter.priceNote')} {t('filter.walletNote')} {t('filter.networkNote')}{' '}
        {t('filter.minRatingNote')} {t('filter.activityNote')}
      </p>

      <div className="browse-toolbar" aria-busy={loading || searchPending}>
        {/* While the hybrid search is still in flight the lexical
            count is provisional (it can jump, e.g. 3 -> 33, when the
            semantic slugs land). Show "searching" instead of
            asserting a count that is about to mutate; the lexical
            results below stay visible in the meantime. */}
        <p aria-live="polite">
          {loading || searchPending
            ? t('browse.searching')
            : t('browse.results', { count: formatNumber(locale, visibleApps.length + sponsoredApps.length) })}
        </p>
        <div className="browse-controls">
          <label>
            {t('browse.sortLabel')}
            <select value={sort} onChange={(event) => handleSort(event.target.value as BrowseSort)}>
              <option value="popular">{t('filter.sortPopular')}</option>
              <option value="rating">{t('filter.sortRating')}</option>
              <option value="new">{t('browse.sort.new')}</option>
              <option value="name">{t('browse.sort.name')}</option>
            </select>
          </label>
        </div>
      </div>

      {(loading || searchPending) && (
        <div className="browse-search-skeleton" role="status" aria-label={t('browse.searching')}>
          <LoadingState message={t('browse.searching')} />
          <div className="app-grid" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="app-card skeleton-card">
                <span className="skeleton-block" style={{ width: '55%', height: '1rem' }} />
                <span className="skeleton-block" style={{ width: '90%', height: '0.8rem' }} />
                <span className="skeleton-block" style={{ width: '75%', height: '0.8rem' }} />
              </div>
            ))}
          </div>
        </div>
      )}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !searchPending && !error && visibleApps.length === 0 && sponsoredApps.length === 0 && (
        <div className="browse-empty">
          <h2>{t('browse.emptyTitle')}</h2>
          <p>{t('browse.empty')}</p>
          <p>
            {searchInput.trim() && (
              <button type="button" className="button button-ghost" onClick={() => handleSearchInput('')}>
                {t('browse.clearSearch')}
              </button>
            )}{' '}
            {activeFilterCount > 0 && (
              <button type="button" className="button button-ghost" onClick={clearFilters}>
                {t('filter.clear')}
              </button>
            )}{' '}
            <Link className="button button-ghost" to={lp('/finder')}>
              {t('browse.emptyFinder')}
            </Link>
          </p>
          {/^@?[A-Za-z0-9_]{4,}$/.test(searchInput.trim()) && (
            <p>
              <Link to={`${lp('/scam-check')}?username=${encodeURIComponent(searchInput.trim().replace(/^@/, ''))}`}>
                {t('browse.emptyScamCheck')}
              </Link>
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
                  <AppCard key={app.id} app={app} displayLocale={cardLocale} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!loading && !searchPending && !error && sponsoredApps.length > 0 && (
        <section className="sponsored-section" aria-labelledby="sponsored-category-title">
          <h2 id="sponsored-category-title">{t('sponsored.sectionTitle')}</h2>
          <p>{t('sponsored.sectionNote')}</p>
          <div className="app-grid">
            {sponsoredApps.map((app) => <AppCard key={app.id} app={app} featured displayLocale={cardLocale} />)}
          </div>
        </section>
      )}
      {!loading && !searchPending && !error && visibleApps.length > 0 && (
        <div className="app-grid">
          {visibleApps.map((app) => <AppCard key={app.id} app={app} displayLocale={cardLocale} />)}
        </div>
      )}

      {activeCategory && CATEGORY_INTRO_SLUGS.has(activeCategory.slug) && (
        <section className="category-intro seo-content" aria-labelledby="category-intro-title">
          <h2 id="category-intro-title">
            {t('categoryIntro.aboutTitle', {
              category: categoryName(activeCategory.slug, activeCategory.name),
            })}
          </h2>
          <p>{t(`categoryIntro.${activeCategory.slug}.p1` as MessageKey)}</p>
          <p>{t(`categoryIntro.${activeCategory.slug}.p2` as MessageKey)}</p>
          <p>{t(`categoryIntro.${activeCategory.slug}.p3` as MessageKey)}</p>
          <div className="seo-faq">
            <h2>{t('categoryIntro.faqTitle')}</h2>
            {[1, 2, 3, 4].map((n) => (
              <details className="faq-item" key={n}>
                <summary>{t(`categoryIntro.${activeCategory.slug}.faq${n}q` as MessageKey)}</summary>
                <p>{t(`categoryIntro.${activeCategory.slug}.faq${n}a` as MessageKey)}</p>
              </details>
            ))}
          </div>
          <p>
            <Link to={lp(categoryGuidePath(activeCategory.slug))}>
              {t(categoryGuideLabel(activeCategory.slug))}
            </Link>
            {' · '}
            <Link to={lp('/trending')}>{t('nav.trending')}</Link>
            {' · '}
            <Link to={lp('/rankings')}>{t('nav.rankings')}</Link>
            {' · '}
            <Link to={lp('/trust')}>{t('trust.title')}</Link>
            {' · '}
            <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          </p>
        </section>
      )}
    </main>
  );
}
