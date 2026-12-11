import { useEffect, useMemo, useState } from 'react';
import { AppRow } from '../components/AppRow';
import { LazyMount } from '../components/LazyMount';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { byTrustScore, isPaidPlacement } from '../lib/catalog';
import { filterAppsByLang } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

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
  // Organic ranking is trust-weighted (green check + real
  // engagement + real reviews) and paid placements are excluded:
  // sponsored apps never buy a chart position.
  const apps = useMemo(
    () => filterAppsByLang(allApps, locale).filter((app) => !isPaidPlacement(app)),
    [allApps, locale],
  );
  const topTrusted = useMemo(() => [...apps].sort(byTrustScore(locale)).slice(0, 10), [apps, locale]);
  const mostReviewed = useMemo(
    () =>
      apps
        .filter((app) => app.reviewCount > 0)
        .sort((a, b) => b.reviewCount - a.reviewCount || byTrustScore(locale)(a, b))
        .slice(0, 10),
    [apps, locale],
  );
  const verified = useMemo(
    () => apps.filter((app) => app.security?.greenCheck).sort(byTrustScore(locale)).slice(0, 10),
    [apps, locale],
  );

  const lists = [
    { id: 'top-trusted', title: t('catalog.topTrusted'), text: t('catalog.topTrustedText'), rows: topTrusted, emptyText: t('charts.empty') },
    { id: 'most-reviewed', title: t('charts.mostReviewed'), text: t('charts.mostReviewedText'), rows: mostReviewed, emptyText: t('catalog.mostReviewedEmpty') },
    { id: 'verified', title: t('charts.verified'), text: t('charts.verifiedText'), rows: verified, emptyText: t('charts.empty') },
  ];

  return (
    <main className="container page-main charts-page">
      <div className="page-heading">
        <span className="section-kicker">{t('charts.kicker')}</span>
        <h1>{t('charts.title')}</h1>
        <p>{t('charts.subtitle')}</p>
        <p className="charts-transparency">{t('charts.transparencyNote')}</p>
        <div className="catalog-methodology">
          <strong>{t('trust.scoreTitle')}</strong>
          <p>{t('trust.gateText')}</p>
          <p>{t('trust.scoreText')}</p>
          <p>{t('trust.completenessText')}</p>
          <p>{t('trust.freshnessText')}</p>
          <p>{t('trust.sponsoredExcluded')}</p>
          <p>{t('catalog.mergedNote')}</p>
        </div>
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
              <p>{list.emptyText}</p>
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
