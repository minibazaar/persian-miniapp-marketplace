import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { formatNumber } from '../lib/format';
import { useWishlist } from '../lib/library';
import type { MarketplaceApp } from '../types';

export function WishlistPage() {
  const { locale, t, lp, errorMessage } = useI18n();
  const wishlist = useWishlist();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchApps({ sort: 'top' })
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'wishlist.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const saved = useMemo(() => {
    const bySlug = new Map(apps.map((app) => [app.slug, app]));
    return wishlist
      .map((slug) => bySlug.get(slug))
      .filter((app): app is MarketplaceApp => app !== undefined);
  }, [apps, wishlist]);

  return (
    <main className="container page-main wishlist-page">
      <div className="page-heading">
        <span className="section-kicker">{t('wishlist.kicker')}</span>
        <h1>{t('wishlist.title')}</h1>
        <p>{t('wishlist.subtitle')}</p>
        {saved.length > 0 && <p>{t('wishlist.savedCount', { count: formatNumber(locale, saved.length) })}</p>}
      </div>

      {loading && <LoadingState message={t('wishlist.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && saved.length === 0 && (
        <>
          <EmptyState title={t('wishlist.emptyTitle')} message={t('wishlist.emptyText')} />
          <p className="wishlist-cta">
            <Link className="button button-primary" to={lp('/search')}>
              {t('wishlist.browseCta')}
            </Link>
          </p>
        </>
      )}
      {!loading && !error && saved.length > 0 && (
        <div className="app-grid">
          {saved.map((app) => (
            <AppCard key={app.id} app={app} />
          ))}
        </div>
      )}
    </main>
  );
}
