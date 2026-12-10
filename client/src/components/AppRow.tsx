import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { formatCompactUsersLocale, formatNumber, formatRatingLocale } from '../lib/format';
import { localizedName } from '../lib/lang';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp } from '../types';
import { AppIcon, DeveloperBadge, GreenCheckBadge, Stars } from './AppCard';
import { WishlistButton } from './WishlistButton';

/**
 * Play-style ranked list row: rank number, icon, name, rating, users.
 * Ranked rows carry a transparent "Why this rank" explanation built
 * from the same signals the ranking uses (rating, reviews, checks).
 */
export function AppRow({ app, rank }: { app: MarketplaceApp; rank?: number }) {
  const { locale, t, lp, categoryNameByFa } = useI18n();
  const [whyOpen, setWhyOpen] = useState(false);
  const name = localizedName(app, locale);
  const developer = resolveDeveloper(app);
  const whyParts = [
    t('charts.whyRating', { rating: formatRatingLocale(locale, app.rating) }),
    t('charts.whyReviews', { count: formatNumber(locale, app.reviewCount) }),
    app.security?.greenCheck ? t('charts.whyGreenCheck') : t('charts.whyNoGreenCheck'),
    developer.verified ? t('charts.whyVerifiedDev') : t('charts.whyCommunityDev'),
  ];
  return (
    <div className="app-row-wrap">
      <div className="app-row">
        {typeof rank === 'number' && (
          <span className="app-row-rank" aria-label={t('charts.rankAria', { rank: formatNumber(locale, rank) })}>
            {formatNumber(locale, rank)}
          </span>
        )}
        <Link className="app-row-main" to={lp(`/app/${app.slug}`)}>
          <AppIcon app={app} size="md" />
          <span className="app-row-copy">
            <span className="app-row-name">
              {name}
              {app.security?.greenCheck && <GreenCheckBadge compact />}
              <DeveloperBadge app={app} compact />
            </span>
            <span className="app-row-meta">
              {categoryNameByFa(app.category)} · 👥 {formatCompactUsersLocale(locale, app.monthlyUsers)}
            </span>
            <span className="app-row-rating">
              <Stars rating={app.rating} />
              {app.reviewCount > 0 && (
                <span className="app-row-reviews">
                  ({t('detail.reviewsCount', { count: formatNumber(locale, app.reviewCount) })})
                </span>
              )}
            </span>
          </span>
        </Link>
        {typeof rank === 'number' && (
          <button
            type="button"
            className="why-rank-button"
            aria-expanded={whyOpen}
            onClick={() => setWhyOpen((open) => !open)}
          >
            {t('charts.whyRank')}
          </button>
        )}
        <WishlistButton slug={app.slug} />
      </div>
      {whyOpen && (
        <div className="why-rank-panel" role="note">
          <strong>{t('charts.whyRankTitle', { rank: formatNumber(locale, rank ?? 0) })}</strong>
          <ul>
            {whyParts.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
          <p>{t('charts.whyRankNote')}</p>
        </div>
      )}
    </div>
  );
}
