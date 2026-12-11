import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppRow } from '../components/AppRow';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import {
  editorChoiceApps,
  mostUsedApps,
  topRatedApps,
  trustRankingApps,
  trustScore,
} from '../lib/catalog';
import { formatNumber, formatRatingLocale } from '../lib/format';
import { filterAppsByLang } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

const LIST_LIMIT = 20;

/**
 * Rankings: four organic ranked lists built only from real
 * catalog data — trust score, recorded clicks, real user
 * reviews, and the editorial flag. Paid placements never appear.
 */
export function RankingsPage() {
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
        if (!cancelled && embeddedApps.length === 0) setError(errorMessage(err, 'rankings.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const apps = useMemo(() => filterAppsByLang(allApps, locale), [allApps, locale]);
  const trustList = useMemo(() => trustRankingApps(apps, locale).slice(0, LIST_LIMIT), [apps, locale]);
  const mostUsed = useMemo(() => mostUsedApps(apps, locale).slice(0, LIST_LIMIT), [apps, locale]);
  const topRated = useMemo(() => topRatedApps(apps, locale).slice(0, LIST_LIMIT), [apps, locale]);
  const editors = useMemo(() => editorChoiceApps(apps, locale).slice(0, LIST_LIMIT), [apps, locale]);

  const lists = [
    {
      id: 'trust',
      title: t('rankings.trustTitle'),
      text: t('rankings.trustText'),
      rows: trustList,
      emptyText: t('rankings.emptyTrust'),
      metric: (app: MarketplaceApp) =>
        t('rankings.metricTrust', { score: formatRatingLocale(locale, trustScore(app, locale)) }),
    },
    {
      id: 'most-used',
      title: t('rankings.mostUsedTitle'),
      text: t('rankings.mostUsedText'),
      rows: mostUsed,
      emptyText: t('rankings.emptyMostUsed'),
      metric: (app: MarketplaceApp) =>
        t('rankings.metricClicks', { count: formatNumber(locale, app.clickCount ?? 0) }),
    },
    {
      id: 'top-rated',
      title: t('rankings.topRatedTitle'),
      text: t('rankings.topRatedText'),
      rows: topRated,
      emptyText: t('rankings.emptyTopRated'),
      metric: (app: MarketplaceApp) =>
        t('rankings.metricRating', {
          rating: formatRatingLocale(locale, app.reviewAverage ?? 0),
          count: formatNumber(locale, app.reviewCount),
        }),
    },
    {
      id: 'editors',
      title: t('rankings.editorsTitle'),
      text: t('rankings.editorsText'),
      rows: editors,
      emptyText: t('rankings.emptyEditors'),
      metric: (app: MarketplaceApp) =>
        t('rankings.metricTrust', { score: formatRatingLocale(locale, trustScore(app, locale)) }),
    },
  ];

  return (
    <main className="container page-main rankings-page">
      <div className="page-heading">
        <span className="section-kicker">{t('rankings.kicker')}</span>
        <h1>{t('rankings.title')}</h1>
        <p>{t('rankings.subtitle')}</p>
        <div className="catalog-methodology">
          <strong>{t('rankings.methodologyTitle')}</strong>
          <p>{t('rankings.methodology')}</p>
          <p>{t('rankings.paidNote')}</p>
          <p>
            <Link to={lp('/trust')}>{t('trust.linkText')}</Link>
            {' · '}
            <Link to={lp('/trending')}>{t('trending.title')}</Link>
          </p>
        </div>
        <nav className="category-chips" aria-label={t('rankings.title')}>
          {lists.map((list) => (
            <a key={list.id} className="category-chip" href={`#${list.id}`}>
              {list.title}
            </a>
          ))}
        </nav>
      </div>

      {loading && <LoadingState message={t('rankings.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && apps.length === 0 && (
        <EmptyState title={t('rankings.emptyTitle')} message={t('rankings.emptyTrust')} />
      )}

      {!loading &&
        !error &&
        apps.length > 0 &&
        lists.map((list) => (
          <section key={list.id} id={list.id} className="section-block" aria-labelledby={`rankings-${list.id}`}>
            <div className="section-heading">
              <div>
                <h2 id={`rankings-${list.id}`}>{list.title}</h2>
                <p className="chart-list-text">{list.text}</p>
              </div>
            </div>
            {list.rows.length === 0 ? (
              <p>{list.emptyText}</p>
            ) : (
              <div className="app-row-list">
                {list.rows.map((app, index) => (
                  <AppRow key={app.id} app={app} rank={index + 1} metric={list.metric(app)} />
                ))}
              </div>
            )}
          </section>
        ))}
    </main>
  );
}
