import { useMemo } from 'react';
import { AppCard } from './AppCard';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { byTrustScore } from '../lib/catalog';
import { useFollowedDevelopers } from '../lib/follows';
import { appSupportsLang } from '../lib/lang';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp } from '../types';

/**
 * "From developers you follow" home strip (pass 2): apps whose
 * developer the signed-in user follows, in trust order, top 6.
 * Hidden entirely when signed out, when nobody is followed, or
 * when no followed developer has an app in this language.
 */
export function FollowStrip({ apps }: { apps: MarketplaceApp[] }) {
  const { locale, t } = useI18n();
  const { user } = useAuth();
  const follows = useFollowedDevelopers();

  const followedApps = useMemo(() => {
    if (!user || follows.length === 0) return [];
    const followed = new Set(follows);
    return apps
      .filter(
        (app) =>
          appSupportsLang(app, locale) &&
          followed.has(app.developerSlug ?? resolveDeveloper(app).slug),
      )
      .sort(byTrustScore(locale))
      .slice(0, 6);
  }, [apps, follows, locale, user]);

  if (followedApps.length === 0) return null;

  return (
    <section className="section-block" aria-labelledby="follow-strip-title">
      <div className="section-heading">
        <div>
          <span className="section-kicker">{t('follow.stripKicker')}</span>
          <h2 id="follow-strip-title">{t('follow.stripTitle')}</h2>
        </div>
      </div>
      <p>{t('follow.stripText')}</p>
      <div className="app-rail">
        {followedApps.map((app) => (
          <AppCard key={app.id} app={app} />
        ))}
      </div>
    </section>
  );
}
