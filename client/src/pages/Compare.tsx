import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppIcon, ReviewSummary, SecurityStatusBadge } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps, fetchCompare } from '../lib/api';
import { hasPurchases, securityStatus, verificationDate, walletState } from '../lib/catalog';
import { formatDateLocale, formatMonthlyUsersLocale, formatNumber, languageLabelLocale } from '../lib/format';
import { localizedName } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import { resolveDeveloper, resolvePricing } from '../lib/safety';
import type { AppDetail, MarketplaceApp } from '../types';

export const COMPARE_MAX = 3;

function parseAppsParam(raw: string | null): string[] {
  if (!raw) return [];
  const slugs: string[] = [];
  for (const part of raw.split(',')) {
    const slug = part.trim();
    if (slug && !slugs.includes(slug)) slugs.push(slug);
    if (slugs.length >= COMPARE_MAX) break;
  }
  return slugs;
}

/**
 * Side-by-side app comparison (workstream 2). Selection lives in
 * the URL (?apps=slug1,slug2) so a comparison is shareable; the
 * picker searches the full catalog. Rows show only real catalog
 * facts — view/click counts come from MiniBazaar's own event
 * tracking and stay hidden while zero/absent.
 */
export function ComparePage() {
  const { locale, t, lp, categoryNameByFa, errorMessage } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = useMemo(() => parseAppsParam(searchParams.get('apps')), [searchParams]);

  const embedded = useMemo(() => getPrerenderData(), []);
  const [catalog, setCatalog] = useState<MarketplaceApp[]>(() => embedded?.apps ?? []);
  const [details, setDetails] = useState<AppDetail[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchApps({ sort: 'top' })
      .then((apps) => {
        if (!cancelled) setCatalog(apps);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selected.length === 0) {
      setDetails([]);
      setMissing([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchCompare(selected)
      .then((result) => {
        if (cancelled) return;
        setDetails(result.apps);
        setMissing(result.missing);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Offline/API-waking fallback: compare from the catalog
        // snapshot (view/click counts simply stay hidden).
        const bySlug = new Map(catalog.map((app) => [app.slug, app]));
        const fallback = selected
          .map((slug) => bySlug.get(slug))
          .filter((app): app is MarketplaceApp => app !== undefined)
          .map((app) => ({ ...app, similar: [] }));
        if (fallback.length > 0) {
          setDetails(fallback);
          setMissing(selected.filter((slug) => !bySlug.has(slug)));
        } else {
          setError(errorMessage(err, 'compare.loadError'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.join(',')]);

  function setSelected(slugs: string[]) {
    const next = slugs.slice(0, COMPARE_MAX);
    setSearchParams(next.length ? { apps: next.join(',') } : {}, { replace: true });
  }

  function toggle(slug: string) {
    if (selected.includes(slug)) setSelected(selected.filter((s) => s !== slug));
    else if (selected.length < COMPARE_MAX) setSelected([...selected, slug]);
  }

  const pickerResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = catalog.filter((app) => !selected.includes(app.slug));
    const filtered = q
      ? pool.filter((app) =>
          [app.nameFa, app.nameEn, app.nameAr ?? '', app.username, app.category]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : pool;
    return filtered.slice(0, 8);
  }, [catalog, query, selected]);

  const bySlug = useMemo(() => new Map(catalog.map((app) => [app.slug, app])), [catalog]);

  function purchasesLabel(app: MarketplaceApp): string {
    if (!hasPurchases(app)) return t('compare.freeNoPurchases');
    const pricing = resolvePricing(app);
    const parts = [
      ...(pricing.stars !== null ? [t('detail.priceStars', { stars: pricing.stars })] : []),
      ...(pricing.ton !== null ? [t('detail.priceTon', { ton: pricing.ton })] : []),
    ];
    return parts.length
      ? `${t('compare.freeWithPurchases')} · ${parts.join(' · ')}`
      : t('compare.freeWithPurchases');
  }

  function walletLabel(app: MarketplaceApp): string {
    const state = walletState(app);
    if (state === 'required') return t('compare.walletRequired');
    if (state === 'none') return t('compare.walletNone');
    return t('compare.walletUnknown');
  }

  function securityLabel(app: MarketplaceApp): string {
    const status = securityStatus(app);
    const base =
      status === 'reported'
        ? t('security.status.reported')
        : status === 'verified'
          ? t('security.status.verified')
          : t('security.status.unverified');
    const checked = verificationDate(app);
    return `${base} · ${t(checked.perApp ? 'trust.checkedOn' : 'trust.checkedCatalog', {
      date: formatDateLocale(locale, checked.date),
    })}`;
  }

  const rows: Array<{ key: string; label: string; render: (app: AppDetail) => React.ReactNode }> = [
    {
      key: 'category',
      label: t('detail.infoCategory'),
      render: (app) => categoryNameByFa(app.category),
    },
    {
      key: 'languages',
      label: t('detail.infoLanguages'),
      render: (app) => languageLabelLocale(locale, app.languages),
    },
    {
      key: 'security',
      label: t('compare.rowSecurity'),
      render: (app) => (
        <span className="compare-security">
          <SecurityStatusBadge app={app} /> {securityLabel(app)}
        </span>
      ),
    },
    {
      key: 'rating',
      label: t('compare.rowRating'),
      render: (app) => <ReviewSummary app={app} compact />,
    },
    {
      key: 'users',
      label: t('compare.rowUsers'),
      render: (app) =>
        formatMonthlyUsersLocale(locale, app.monthlyUsers, {
          million: t('common.monthlyUsersMillion'),
          thousand: t('common.monthlyUsersThousand'),
          plain: t('common.monthlyUsers'),
        }),
    },
    { key: 'wallet', label: t('compare.rowWallet'), render: walletLabel },
    { key: 'purchases', label: t('detail.priceTitle'), render: purchasesLabel },
    {
      key: 'screenshots',
      label: t('compare.rowScreenshots'),
      render: (app) => formatNumber(locale, app.screenshots.length),
    },
    {
      key: 'developer',
      label: t('detail.infoDeveloper'),
      render: (app) => {
        const developer = resolveDeveloper(app);
        return (
          <Link to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}>{developer.name}</Link>
        );
      },
    },
    {
      key: 'type',
      label: t('detail.infoType'),
      render: (app) => (app.isMiniApp ? t('common.miniApp') : t('common.bot')),
    },
    {
      key: 'listed',
      label: t('detail.infoListedSince'),
      render: (app) => formatDateLocale(locale, app.createdAt),
    },
    {
      key: 'views',
      label: t('compare.rowViews'),
      render: (app) =>
        (app.viewCount ?? 0) > 0 ? formatNumber(locale, app.viewCount ?? 0) : t('compare.noDataYet'),
    },
    {
      key: 'clicks',
      label: t('compare.rowClicks'),
      render: (app) =>
        (app.clickCount ?? 0) > 0 ? formatNumber(locale, app.clickCount ?? 0) : t('compare.noDataYet'),
    },
  ];

  return (
    <main className="container page-main compare-page">
      <span className="section-kicker">{t('compare.kicker')}</span>
      <h1>{t('compare.title')}</h1>
      <p className="compare-intro">{t('compare.intro', { max: formatNumber(locale, COMPARE_MAX) })}</p>

      <section className="compare-picker" aria-labelledby="compare-picker-title">
        <h2 id="compare-picker-title">{t('compare.pickerTitle')}</h2>
        {selected.length > 0 && (
          <ul className="compare-selected" aria-label={t('compare.selectedAria')}>
            {selected.map((slug) => {
              const app = bySlug.get(slug);
              return (
                <li key={slug}>
                  <span>{app ? localizedName(app, locale) : slug}</span>
                  <button
                    type="button"
                    className="compare-remove"
                    onClick={() => toggle(slug)}
                    aria-label={t('compare.remove', { name: app ? localizedName(app, locale) : slug })}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <label className="compare-search">
          <span className="sr-only">{t('compare.searchLabel')}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('compare.searchPlaceholder')}
            disabled={selected.length >= COMPARE_MAX}
          />
        </label>
        {selected.length >= COMPARE_MAX ? (
          <p className="compare-max-note">{t('compare.maxReached', { max: formatNumber(locale, COMPARE_MAX) })}</p>
        ) : pickerResults.length > 0 ? (
          <ul className="compare-results">
            {pickerResults.map((app) => (
              <li key={app.id}>
                <button type="button" className="compare-result" onClick={() => toggle(app.slug)}>
                  <AppIcon app={app} />
                  <span className="compare-result-copy">
                    <strong>{localizedName(app, locale)}</strong>
                    <small>
                      {categoryNameByFa(app.category)} · @{app.username}
                    </small>
                  </span>
                  <span className="compare-add" aria-hidden="true">+</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="compare-empty">{t('compare.noResults')}</p>
        )}
      </section>

      {missing.length > 0 && (
        <p className="notice error" role="status">
          {t('compare.missing', { slugs: missing.join(locale === 'en' ? ', ' : '، ') })}
        </p>
      )}

      {loading && details.length === 0 && <LoadingState message={t('compare.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setSelected([...selected])} />}

      {!loading && !error && details.length === 0 && (
        <section className="compare-empty-state">
          <h2>{t('compare.emptyTitle')}</h2>
          <p>{t('compare.emptyText')}</p>
          <Link className="button button-primary" to={lp('/search')}>
            {t('compare.emptyCta')}
          </Link>
        </section>
      )}

      {details.length > 0 && (
        <section className="compare-table-wrap" aria-labelledby="compare-table-title">
          <h2 id="compare-table-title" className="sr-only">
            {t('compare.tableTitle')}
          </h2>
          <div className="compare-table-scroll">
            <table className="compare-table">
              <thead>
                <tr>
                  <th scope="col" className="compare-row-label">
                    <span className="sr-only">{t('compare.rowLabel')}</span>
                  </th>
                  {details.map((app) => (
                    <th key={app.id} scope="col">
                      <Link className="compare-app-head" to={lp(`/app/${app.slug}`)}>
                        <AppIcon app={app} size="lg" />
                        <strong>{localizedName(app, locale)}</strong>
                        <small dir="ltr">@{app.username}</small>
                      </Link>
                      <span className="compare-app-actions">
                        <a
                          className="button button-primary compare-open"
                          href={app.link}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t('detail.openTelegram')}
                        </a>
                        <button type="button" className="button button-ghost compare-open" onClick={() => toggle(app.slug)}>
                          {t('compare.removeShort')}
                        </button>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row" className="compare-row-label">
                      {row.label}
                    </th>
                    {details.map((app) => (
                      <td key={app.id}>{row.render(app)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="compare-note">{t('compare.note')}</p>
        </section>
      )}
    </main>
  );
}
