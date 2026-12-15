import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { FollowDeveloperButton } from '../components/FollowDeveloperButton';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps, fetchDeveloper } from '../lib/api';
import { useNoIndex } from '../lib/auth';
import { formatDateLocale, formatNumber } from '../lib/format';
import { localizedDeveloperName, resolveDeveloper, safeExternalUrl } from '../lib/safety';
import type { DeveloperProfile, MarketplaceApp } from '../types';

export function DeveloperPage() {
  const { locale, t, lp, errorMessage } = useI18n();
  const { slug = '' } = useParams();
  const [profile, setProfile] = useState<DeveloperProfile | null>(null);
  const [fullApps, setFullApps] = useState<MarketplaceApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  // Unknown-developer soft-404 shell must never be indexed (same
  // guard AppDetail/CheckResult already had; Developer lacked it).
  useNoIndex(!loading && (Boolean(error) || !profile));

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchDeveloper(slug)
      .then(async (data) => {
        if (cancelled) return;
        setProfile(data);
        // The profile carries app summaries; enrich with full catalog
        // rows so cards show icons, badges and wishlist hearts.
        try {
          const apps = await fetchApps({ sort: 'top' });
          if (!cancelled) setFullApps(apps);
        } catch {
          /* summary rows still render below */
        }
      })
      .catch(async () => {
        // Endpoint may still be landing server-side: derive the profile
        // from the catalog so developer links never dead-end.
        try {
          const apps = await fetchApps({ sort: 'top' });
          const mine = apps.filter((app) => resolveDeveloper(app).slug === slug);
          if (cancelled) return;
          if (mine.length === 0) {
            setError(t('developer.notFound'));
          } else {
            const developer = resolveDeveloper(mine[0]);
            setFullApps(apps);
            setProfile({
              slug,
              name: developer.name,
              verified: developer.verified,
              apps: mine.map((app) => ({
                slug: app.slug,
                nameFa: app.nameFa,
                nameEn: app.nameEn,
                username: app.username,
                category: app.category,
                verified: app.verified,
                greenCheck: app.security?.greenCheck ?? false,
                rating: app.reviewAverage ?? 0,
                createdAt: app.createdAt,
              })),
            });
          }
        } catch (err) {
          if (!cancelled) setError(errorMessage(err, 'developer.loadError'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, reloadKey]);

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message={t('developer.loading')} />
      </main>
    );
  }

  if (error || !profile) {
    return (
      <main className="container page-main">
        <ErrorState message={error || t('developer.notFound')} onRetry={() => setReloadKey((key) => key + 1)} />
      </main>
    );
  }

  return (
    <main className="container page-main developer-page">
      <Link className="back-link" to={lp('/search')}>
        {t('detail.back')}
      </Link>
      <div className="page-heading">
        <span className="section-kicker">{t('developer.kicker')}</span>
        <h1><bdi>{localizedDeveloperName(profile.name, locale)}</bdi></h1>
        <p>
          {profile.verified ? (
            <span className="developer-badge verified" title={t('developer.verifiedTitle')}>
              <span aria-hidden="true">✓</span> {t('developer.verified')}
            </span>
          ) : (
            <span className="developer-badge community">{t('developer.community')}</span>
          )}{' '}
          · {t('developer.appsCount', { count: formatNumber(locale, profile.apps.length) })}
        </p>
        <p className="developer-follow-row">
          <FollowDeveloperButton slug={profile.slug} followerCount={profile.followerCount} />
        </p>
        <p>{profile.verified ? t('developer.verifiedText') : t('developer.communityText')}</p>
        {(profile.telegram || profile.website) && (
          <p className="developer-links">
            {profile.telegram && /^[A-Za-z0-9_]{5,64}$/.test(profile.telegram.replace(/^@/, '')) && (
              <a href={`https://t.me/${profile.telegram.replace(/^@/, '')}`} target="_blank" rel="noreferrer">
                {t('developer.telegram')}
              </a>
            )}
            {safeExternalUrl(profile.website) && (
              <>
                {' · '}
                <a href={safeExternalUrl(profile.website) ?? '#'} target="_blank" rel="noreferrer">
                  {t('developer.website')}
                </a>
              </>
            )}
          </p>
        )}
      </div>

      {profile.joinedAt && (
        <p>{t('developer.joinedAt', { date: formatDateLocale(locale, profile.joinedAt) })}</p>
      )}
      {profile.apps.length === 0 ? (
        <EmptyState title={t('developer.emptyTitle')} message={t('developer.emptyText')} />
      ) : (
        <div className="app-grid">
          {profile.apps.map((summary) => {
            const full = fullApps.find((app) => app.slug === summary.slug);
            if (full) return <AppCard key={full.id} app={full} />;
            return (
              <Link key={summary.slug} className="app-card" to={lp(`/app/${summary.slug}`)}>
                <div className="app-card-heading">
                  <h3><bdi>{locale === 'en' ? summary.nameEn || summary.nameFa : summary.nameFa}</bdi></h3>
                  <span className="app-username" dir="ltr">@{summary.username}</span>
                </div>
                <p className="app-short">{summary.category}</p>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
