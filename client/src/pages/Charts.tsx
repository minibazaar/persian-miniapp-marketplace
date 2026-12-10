import { useEffect, useMemo, useState } from 'react';
import { AppRow } from '../components/AppRow';
import { LazyMount } from '../components/LazyMount';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { filterAppsByLang } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

function byRating(a: MarketplaceApp, b: MarketplaceApp): number {
  return b.rating - a.rating || b.reviewCount - a.reviewCount || b.upvotes - a.upvotes;
}

export function ChartsPage() {
  const { t, locale, errorMessage } = useI18n();
  const embeddedApps = useMemo(() => getPrerenderData()?.apps ?? [], []);
  const [allApps, setAllApps] = useState<MarketplaceApp[]>(() => embeddedApps);
  const [loading, setLoading] = useState(() => embeddedApps.length === 0);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (embeddedApps.length === 0) setLoading(true);
    setError('');
    fetchApps({ sort: 'top' })
      .then((rows) => {
        if (!cancelled) setAllApps(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled && embeddedApps.length === 0) setError(errorMessage(err, 'charts.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  // Charts rank only apps that support the active UI language.
  const apps = useMemo(() => filterAppsByLang(allApps, locale), [allApps, locale]);
  const topRated = useMemo(() => [...apps].sort(byRating).slice(0, 10), [apps]);
  const mostReviewed = useMemo(
    () => [...apps].sort((a, b) => b.reviewCount - a.reviewCount || byRating(a, b)).slice(0, 10),
    [apps],
  );
  const verified = useMemo(
    () => apps.filter((app) => app.security?.greenCheck).sort(byRating).slice(0, 10),
    [apps],
  );

  const lists = [
    { id: 'top-rated', title: t('charts.topRated'), text: t('charts.topRatedText'), rows: topRated },
    { id: 'most-reviewed', title: t('charts.mostReviewed'), text: t('charts.mostReviewedText'), rows: mostReviewed },
    { id: 'verified', title: t('charts.verified'), text: t('charts.verifiedText'), rows: verified },
  ];

  return (
    <main className="container page-main charts-page">
      <div className="page-heading">
        <span className="section-kicker">{t('charts.kicker')}</span>
        <h1>{t('charts.title')}</h1>
        <p>{t('charts.subtitle')}</p>
        <p className="charts-transparency">{t('charts.transparencyNote')}</p>
      </div>

      {loading && <LoadingState message={t('charts.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && apps.length === 0 && <EmptyState title={t('charts.emptyTitle')} message={t('charts.empty')} />}

      {!loading &&
        !error &&
        lists.map((list, listIndex) => {
          const section = (
          <section key={list.id} className="section-block chart-list" aria-labelledby={`chart-${list.id}`}>
            <div className="section-heading">
              <div>
                <h2 id={`chart-${list.id}`}>{list.title}</h2>
                <p className="chart-list-text">{list.text}</p>
              </div>
            </div>
            {list.rows.length === 0 ? (
              <p>{t('charts.empty')}</p>
            ) : (
              <div className="app-row-list">
                {list.rows.map((app, index) => (
                  <AppRow key={app.id} app={app} rank={index + 1} />
                ))}
              </div>
            )}
          </section>
          );
          // First list paints immediately; later lists mount on
          // scroll-approach so their rows stay out of the
          // first-paint main-thread budget.
          return listIndex === 0 ? section : <LazyMount key={list.id} minHeight={2100}>{section}</LazyMount>;
        })}
    </main>
  );
}
