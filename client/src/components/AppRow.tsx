import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { formatNumber, formatRatingLocale } from '../lib/format';
import { localizedName } from '../lib/lang';
import { isPaidPlacement, reviewRating, trustScore } from '../lib/catalog';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp } from '../types';
import { AppIcon, DeveloperBadge, GreenCheckBadge, ReviewSummary, SlotBadge } from './AppCard';
import { WishlistButton } from './WishlistButton';

/**
 * Play-style ranked list row: rank number, icon, name, rating.
 * Ranked rows carry a transparent "Why this rank" explanation built
 * from the same signals the ranking uses (rating, reviews, checks).
 */
export function AppRow({ app, rank, metric }: { app: MarketplaceApp; rank?: number; metric?: string }) {
  const { locale, t, lp, categoryNameByFa } = useI18n();
  const [whyOpen, setWhyOpen] = useState(false);
  const name = localizedName(app, locale);
  const developer = resolveDeveloper(app);
  const rating = reviewRating(app);
  const whyParts = [
    t('trust.whyScore', { score: formatRatingLocale(locale, trustScore(app, locale)) }),
    rating !== null
      ? t('charts.whyRating', { rating: formatRatingLocale(locale, rating) })
      : t('trust.whyNoReviews'),
    t('charts.whyReviews', { count: formatNumber(locale, app.reviewCount) }),
    app.security?.greenCheck ? t('charts.whyGreenCheck') : t('charts.whyNoGreenCheck'),
    developer.verified ? t('charts.whyVerifiedDev') : t('charts.whyCommunityDev'),
    ...(isPaidPlacement(app) ? [t('catalog.sponsoredRow')] : []),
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
              <bdi>{name}</bdi>
              {app.security?.greenCheck && <GreenCheckBadge compact />}
              <DeveloperBadge app={app} compact />
              <SlotBadge app={app} />
            </span>
            <span className="app-row-meta">
              {categoryNameByFa(app.category).trim().toLowerCase() !== name.trim().toLowerCase()
                ? categoryNameByFa(app.category)
                : null}
              {metric ? <> · {metric}</> : null}
            </span>
            <span className="app-row-rating">
              <ReviewSummary app={app} />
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
