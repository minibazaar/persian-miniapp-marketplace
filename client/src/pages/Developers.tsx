import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { formatNumber } from '../lib/format';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp } from '../types';

interface DeveloperSummary {
  slug: string;
  name: string;
  verified: boolean;
  apps: MarketplaceApp[];
}

/** Index of catalog developers (matches the prerendered /developers shell). */
export function DevelopersPage() {
  const { locale, t, lp, errorMessage } = useI18n();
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
        if (!cancelled) setError(errorMessage(err, 'developers.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const developers = useMemo<DeveloperSummary[]>(() => {
    const bySlug = new Map<string, DeveloperSummary>();
    for (const app of apps) {
      const developer = resolveDeveloper(app);
      const existing = bySlug.get(developer.slug);
      if (existing) {
        existing.apps.push(app);
        existing.verified = existing.verified || developer.verified;
      } else {
        bySlug.set(developer.slug, { slug: developer.slug, name: developer.name, verified: developer.verified, apps: [app] });
      }
    }
    return [...bySlug.values()].sort((a, b) => b.apps.length - a.apps.length || a.name.localeCompare(b.name));
  }, [apps]);

  return (
    <main className="container page-main developers-page">
      <div className="page-heading">
        <span className="section-kicker">{t('developer.kicker')}</span>
        <h1>{t('developers.title')}</h1>
        <p>{t('developers.subtitle', { count: formatNumber(locale, developers.length) })}</p>
      </div>

      {loading && <LoadingState message={t('developers.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {!loading && !error && developers.length === 0 && (
        <EmptyState title={t('developers.emptyTitle')} message={t('developers.emptyText')} />
      )}
      {!loading && !error && developers.length > 0 && (
        <div className="developer-grid">
          {developers.map((developer) => (
            <Link key={developer.slug} className="developer-card" to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}>
              <strong>{developer.name}</strong>
              {developer.verified ? (
                <span className="developer-badge verified">
                  <span aria-hidden="true">✓</span> {t('developer.verified')}
                </span>
              ) : (
                <span className="developer-badge community">{t('developer.community')}</span>
              )}
              <small>{t('developer.appsCount', { count: formatNumber(locale, developer.apps.length) })}</small>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
