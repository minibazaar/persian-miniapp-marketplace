import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppRow } from '../components/AppRow';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { trendingApps } from '../lib/catalog';
import { formatNumber } from '../lib/format';
import { filterAppsByLang } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

/**
 * Trending: real 7-day activity recorded by MiniBazaar itself
 * (page views + "Open in Telegram" clicks). Paid placements are
 * excluded entirely — a paid slot never buys a trending position.
 */
export function TrendingPage() {
  const { t, locale, lp, errorMessage } = useI18n();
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
        if (!cancelled && embeddedApps.length === 0) setError(errorMessage(err, 'trending.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const trending = useMemo(
    () => trendingApps(filterAppsByLang(allApps, locale), locale),
    [allApps, locale],
  );

  return (
    <main className="container page-main trending-page">
      <div className="page-heading">
        <span className="section-kicker">{t('trending.kicker')}</span>
        <h1>{t('trending.title')}</h1>
        <p>{t('trending.subtitle')}</p>
        <div className="catalog-methodology">
          <strong>{t('trending.methodologyTitle')}</strong>
          <p>{t('trending.methodology')}</p>
          <p>{t('trending.paidNote')}</p>
          <p>
            <Link to={lp('/rankings')}>{t('rankings.title')}</Link>
            {' · '}
            <Link to={lp('/trust')}>{t('trust.linkText')}</Link>
          </p>
        </div>
      </div>

      {loading && <LoadingState message={t('trending.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && trending.length === 0 && (
        <EmptyState title={t('trending.emptyTitle')} message={t('trending.emptyText')} />
      )}

      {!loading && !error && trending.length > 0 && (
        <section className="section-block" aria-labelledby="trending-list-title">
          <div className="section-heading">
            <div>
              <h2 id="trending-list-title">{t('trending.listTitle')}</h2>
              <p className="chart-list-text">{t('trending.listText')}</p>
            </div>
          </div>
          <div className="app-row-list">
            {trending.map((app, index) => (
              <AppRow
                key={app.id}
                app={app}
                rank={index + 1}
                metric={t('trending.metric7d', {
                  views: formatNumber(locale, app.views7d ?? 0),
                  clicks: formatNumber(locale, app.clicks7d ?? 0),
                })}
              />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
