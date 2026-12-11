import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { securityStatus } from '../lib/catalog';
import { formatDateLocale, formatNumber, formatRatingLocale } from '../lib/format';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp } from '../types';
import { Stars } from './AppCard';

/**
 * Profile-completeness items (pass 2): exactly the listing fields a
 * visitor can verify on this page. The percentage is a plain count
 * of present items — it is shown as its own signal and is never
 * merged with the others into a composite score.
 */
function profileCompleteness(app: MarketplaceApp): { done: number; total: number; pct: number } {
  const items: boolean[] = [
    // description (any shipped language)
    Boolean(app.descriptionFa?.trim() || app.descriptionEn?.trim() || app.descriptionAr?.trim()),
    // screenshots
    app.screenshots.length > 0,
    // official website
    Boolean(app.officialWebsite),
    // intro video
    Boolean(app.introVideoUrl),
    // release date
    Boolean(app.releaseDate),
    // developer name
    Boolean(app.developerName || app.developerInfo?.name || app.developer),
    // feature list
    app.featuresFa.length > 0 || (app.featuresAr?.length ?? 0) > 0 || (app.featuresEn?.length ?? 0) > 0,
    // Mini App short name (deep-link identity)
    Boolean(app.appShortName),
  ];
  const done = items.filter(Boolean).length;
  return { done, total: items.length, pct: Math.round((done / items.length) * 100) };
}

/**
 * "Trust signals" panel (pass 2): every real, checkable factor
 * behind this listing, listed one by one with its own label.
 * Deliberately NO composite score — the green-check steps above
 * stay the pass/fail security verdict; this panel complements
 * them with dates, counts and completeness. Absent server data
 * renders as "not recorded yet", never as an invented value.
 */
export function TrustSignalsPanel({
  app,
  reviewAverage,
  reviewCount,
}: {
  app: MarketplaceApp;
  /** Live review figures from the reviews endpoint (fall back to payload). */
  reviewAverage?: number | null;
  reviewCount?: number;
}) {
  const { locale, t, lp } = useI18n();
  const status = securityStatus(app);
  const scanCount = app.securityScanCount ?? app.security?.scanCount;
  const openReports = app.openReportCount ?? 0;
  const completeness = profileCompleteness(app);
  const ratingCount = reviewCount ?? app.reviewCount;
  const ratingAverage = reviewAverage ?? app.reviewAverage;
  const developer = resolveDeveloper(app);
  const network = app.network ?? 'none';

  return (
    <section className="trust-signals" aria-labelledby="trust-signals-title">
      <h2 id="trust-signals-title">{t('trustPanel.title')}</h2>
      <p>{t('trustPanel.intro')}</p>
      <dl className="info-table trust-signals-list">
        <div>
          <dt>{t('trustPanel.securityStatus')}</dt>
          <dd>
            <span className={`security-status-badge ${status}`}>{t(`security.status.${status}`)}</span>
          </dd>
        </div>
        <div>
          <dt>{t('trustPanel.lastScan')}</dt>
          <dd>
            {app.securityCheckedAt
              ? formatDateLocale(locale, app.securityCheckedAt)
              : t('trustPanel.noScanDate')}
          </dd>
        </div>
        <div>
          <dt>{t('trustPanel.scanHistory')}</dt>
          <dd>
            {scanCount !== undefined && scanCount > 0
              ? formatNumber(locale, scanCount)
              : t('trustPanel.scanHistoryNone')}
          </dd>
        </div>
        {openReports > 0 && (
          <div>
            <dt>{t('trustPanel.openReports')}</dt>
            <dd>{t('trustPanel.openReportsValue', { count: formatNumber(locale, openReports) })}</dd>
          </div>
        )}
        <div>
          <dt>{t('trustPanel.profileCompleteness')}</dt>
          <dd>
            {formatNumber(locale, completeness.pct)}% ·{' '}
            {t('trustPanel.profileItems', {
              done: formatNumber(locale, completeness.done),
              total: formatNumber(locale, completeness.total),
            })}
          </dd>
          <span
            className="completeness-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={completeness.pct}
            aria-label={t('trustPanel.profileCompleteness')}
          >
            <span className="completeness-fill" style={{ width: `${completeness.pct}%` }} />
          </span>
        </div>
        <div>
          <dt>{t('trustPanel.rating')}</dt>
          <dd>
            {ratingCount > 0 && ratingAverage !== null && ratingAverage !== undefined ? (
              <>
                <Stars rating={ratingAverage} />{' '}
                {t('trustPanel.ratingValue', {
                  rating: formatRatingLocale(locale, ratingAverage),
                  count: formatNumber(locale, ratingCount),
                })}
              </>
            ) : (
              t('trustPanel.noReviews')
            )}
          </dd>
        </div>
        <div>
          <dt>{t('common.lastUpdated')}</dt>
          <dd>{formatDateLocale(locale, app.lastUpdatedAt ?? app.updatedAt)}</dd>
        </div>
        {app.releaseDate && (
          <div>
            <dt>{t('detail.releaseDate')}</dt>
            <dd>{formatDateLocale(locale, app.releaseDate)}</dd>
          </div>
        )}
        {(app.viewCount ?? 0) > 0 && (
          <div>
            <dt>{t('trustPanel.views')}</dt>
            <dd>{formatNumber(locale, app.viewCount ?? 0)}</dd>
          </div>
        )}
        {(app.clickCount ?? 0) > 0 && (
          <div>
            <dt>{t('trustPanel.clicks')}</dt>
            <dd>{formatNumber(locale, app.clickCount ?? 0)}</dd>
          </div>
        )}
        <div>
          <dt>{t('trustPanel.network')}</dt>
          <dd>
            {network === 'ton'
              ? t('trustPanel.networkTon')
              : network === 'crypto'
                ? t('trustPanel.networkCrypto')
                : t('trustPanel.networkNone')}
          </dd>
        </div>
        {developer.verified && (
          <div>
            <dt>{t('trustPanel.developer')}</dt>
            <dd>{t('trustPanel.developerVerified')}</dd>
          </div>
        )}
      </dl>
      {openReports > 0 && <p className="security-status-note reported">{t('trustPanel.openReportsNote')}</p>}
      <p className="trust-signals-methodology">
        <Link to={lp('/trust')}>{t('trustPanel.methodologyLink')}</Link>
      </p>
    </section>
  );
}
