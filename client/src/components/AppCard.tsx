import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { MarketplaceApp } from '../types';
import { formatDateLocale, formatNumber, formatRatingLocale } from '../lib/format';
import { isEditorialPick, isPaidPlacement, reviewRating, verificationDate } from '../lib/catalog';
import { LANGUAGE_AUTONYMS, localizedName, localizedShort, siteLanguagesOf } from '../lib/lang';
import { resolveDeveloper, securitySteps } from '../lib/safety';
import { trustStatus } from '../lib/trust-status';
import type { MessageKey } from '../i18n/fa';
import { WishlistButton } from './WishlistButton';
import appIconSlugs from '../lib/app-icons.json';

const APP_ICON_SLUGS = new Set<string>(appIconSlugs as string[]);

export function Stars({ rating }: { rating: number }) {
  const { locale, t } = useI18n();
  const full = Math.round(rating);
  return (
    <span className="stars" aria-label={t('common.ratingOf', { rating: formatRatingLocale(locale, rating) })}>
      <span aria-hidden="true">{'★'.repeat(full)}{'☆'.repeat(Math.max(0, 5 - full))}</span>
      <strong>{formatRatingLocale(locale, rating)}</strong>
    </span>
  );
}

export function VerifiedBadge() {
  const { t } = useI18n();
  return (
    <span className="verified-badge" title={t('common.verifiedTitle')}>
      <span aria-hidden="true">✓</span> {t('common.verified')}
    </span>
  );
}

/**
 * Green check (تیک سبز امنیتی): the app passed every MiniBazaar
 * security step. Distinct from the paid "verified" badge — it is
 * earned by checks, never bought.
 */
export function GreenCheckBadge({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <span className={compact ? 'green-check-badge compact' : 'green-check-badge'} title={t('security.greenCheckTitle')}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M12 2.5 20 5.8v5.4c0 5-3.4 8.6-8 10.3C7.4 19.8 4 16.2 4 11.2V5.8L12 2.5Z"
          fill="currentColor"
          opacity="0.16"
        />
        <path
          d="M12 2.5 20 5.8v5.4c0 5-3.4 8.6-8 10.3C7.4 19.8 4 16.2 4 11.2V5.8L12 2.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="m8.6 12.1 2.3 2.3 4.5-4.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {!compact && t('security.greenCheck')}
    </span>
  );
}

/**
 * Security tri-state badge: Verified (green check passed),
 * Unverified (checks not passed/run), or Reported — under review
 * (open user reports; overrides the other two, never a guilt
 * finding). Distinct from the paid "verified" badge.
 */
export function SecurityStatusBadge({ app }: { app: MarketplaceApp }) {
  const { t } = useI18n();
  const status = trustStatus(app);
  return (
    <span
      className={`security-status-badge ${status}`}
      title={t(`trust.status.${status}Def` as MessageKey)}
    >
      <span aria-hidden="true">{status === 'security' || status === 'identity' ? '✓' : status === 'warning' ? '!' : '—'}</span>
      {t(`trust.status.${status}` as MessageKey)}
    </span>
  );
}

export function PersianBadge() {
  const { t } = useI18n();
  return <span className="persian-badge">{t('common.persianSupport')}</span>;
}

/** Autonym chips for the site languages the app's UI supports. */
export function LanguageBadges({ app }: { app: MarketplaceApp }) {
  const codes = siteLanguagesOf(app);
  if (codes.length === 0) return null;
  return (
    <>
      {codes.map((code) => (
        <span key={code} className="language-badge">
          {LANGUAGE_AUTONYMS[code]}
        </span>
      ))}
    </>
  );
}

export function OriginBadge({ origin }: { origin: MarketplaceApp['origin'] }) {
  const { t } = useI18n();
  void origin;
  return <span className="origin-badge global">{t('common.originGlobalShort')}</span>;
}

function isSlotActive(until: string | null | undefined): boolean {
  return !!until && Date.parse(until) > Date.now();
}

/** Premium-slot badge: paid placement, always labelled "Sponsored". */
export function SlotBadge({ app }: { app: MarketplaceApp }) {
  const { t } = useI18n();
  if (isSlotActive(app.heroUntil)) {
    return (
      <span className="slot-badge hero-slot">
        {t('common.sponsored')} · {t('common.heroSlot')}
      </span>
    );
  }
  if (isSlotActive(app.categoryTopUntil)) {
    return (
      <span className="slot-badge category-slot">
        {t('common.sponsored')} · {t('common.categorySlot')}
      </span>
    );
  }
  if (app.featured && isSlotActive(app.featuredUntil)) {
    return (
      <span className="slot-badge featured-slot">
        {t('common.sponsored')} · {t('common.featured')}
      </span>
    );
  }
  return null;
}

/**
 * Trust line shown next to the green check: when the checks last
 * ran, a link to the methodology, and the not-a-guarantee note.
 * The date is per-app when the server sends one; otherwise it is
 * the catalog-wide verification run and labelled as such.
 */
export function GreenCheckTrustLine({ app }: { app: MarketplaceApp }) {
  const { locale, t, lp } = useI18n();
  if (!app.security?.greenCheck) return null;
  const { date, perApp } = verificationDate(app);
  return (
    <span className="green-check-trust">
      <GreenCheckBadge />
      <span className="green-check-date">
        {t(perApp ? 'trust.checkedOn' : 'trust.checkedCatalog', { date: formatDateLocale(locale, date) })}
      </span>
      <Link className="green-check-method" to={lp('/trust')}>
        {t('trust.methodology')}
      </Link>
      <span className="green-check-note">{t('trust.notGuarantee')}</span>
    </span>
  );
}

/**
 * Honest review summary: real average + real count, or an explicit
 * "no reviews yet". The curated display rating is never shown as
 * if it came from user reviews.
 */
export function ReviewSummary({ app, compact = false }: { app: MarketplaceApp; compact?: boolean }) {
  const { locale, t } = useI18n();
  const rating = reviewRating(app);
  if (rating === null) {
    return <span className="no-reviews">{t('trust.noReviewsYet')}</span>;
  }
  return (
    <span className="review-summary">
      <Stars rating={rating} />
      <span className="review-count">
        ({compact ? formatNumber(locale, app.reviewCount) : t('detail.reviewsCount', { count: formatNumber(locale, app.reviewCount) })})
      </span>
    </span>
  );
}

/** Verified developer, or a subtle community-submitted label. */
export function DeveloperBadge({ app, compact = false }: { app: MarketplaceApp; compact?: boolean }) {
  const { t } = useI18n();
  const developer = resolveDeveloper(app);
  if (developer.verified) {
    return (
      <span className="developer-badge verified" title={t('developer.verifiedTitle')}>
        <span aria-hidden="true">✓</span> {compact ? t('developer.verifiedShort') : t('developer.verified')}
      </span>
    );
  }
  return <span className="developer-badge community">{t('developer.community')}</span>;
}

/**
 * App logo: the real Telegram profile photo, self-hosted under
 * /app-icons/<slug>.jpg (backfilled by scripts/fetch-app-icons.py).
 * Apps without a retrievable photo get a designed initial-letter
 * avatar in the app's brand color — never the generic robot.
 */
export function AppIcon({
  app,
  size = 'md',
  className = '',
}: {
  app: MarketplaceApp;
  size?: 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const { locale } = useI18n();
  if (APP_ICON_SLUGS.has(app.slug)) {
    return (
      <span className={`app-icon app-icon-${size} app-icon-photo ${className}`} aria-hidden="true">
        <img src={`/app-icons/${app.slug}.jpg`} alt="" loading="lazy" width={192} height={192} />
      </span>
    );
  }
  const name = localizedName(app, locale).trim();
  const initial = [...name][0]?.toUpperCase() ?? '?';
  return (
    <span
      className={`app-icon app-icon-${size} app-icon-initial ${className}`}
      style={{ background: `linear-gradient(145deg, ${app.iconColor}, ${app.iconColor}bb)` }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

export function AppCard({ app, featured = false, displayLocale }: { app: MarketplaceApp; featured?: boolean; displayLocale?: 'fa' | 'ar' | 'en' }) {
  const { locale: uiLocale, t, lp, categoryNameByFa } = useI18n();
  // Under an explicit language filter, card title/summary follow
  // that language (existing localized fields only), not the UI
  // language — English-filter cards must not show Persian titles.
  const locale = displayLocale ?? uiLocale;
  const paid = isPaidPlacement(app);
  const editorial = featured && isEditorialPick(app);
  // Non-green explanation on the card: name the check step(s) not
  // passed yet (neutral wording; absence of the badge is not an
  // accusation). Skipped when the payload carries no step data —
  // the app page explains that case in full.
  const failedSteps = app.security?.greenCheck
    ? []
    : securitySteps(app).filter((step) => !step.passed);
  // Stretched-link pattern: the title link covers the card via
  // ::after, and the wishlist button is a sibling above it. The
  // old shape nested a <button> inside an <a> — invalid HTML that
  // breaks keyboard/screen-reader interaction.
  return (
    <article className={featured ? 'app-card featured-card' : 'app-card'}>
      <div className="app-card-top">
        <AppIcon app={app} size={featured ? 'lg' : 'md'} />
        <div className="app-card-heading">
          <div className="app-name-row">
            <h3>
              <Link className="app-card-link" to={lp(`/app/${app.slug}`)}>
                <bdi>{localizedName(app, locale)}</bdi>
              </Link>
            </h3>
            {app.security?.greenCheck && <GreenCheckBadge compact />}
            {app.verified && (
              <span className="verified-dot" title={t('common.verified')} aria-label={t('common.verified')}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
            )}
          </div>
          <span className="app-username" dir="ltr">@{app.username}</span>
        </div>
        {featured && paid && (
          <span className="featured-label">
            {t('common.sponsored')} · {t('common.featured')}
          </span>
        )}
        {editorial && <span className="featured-label editorial-label">{t('sponsored.editorialPick')}</span>}
        <WishlistButton slug={app.slug} className="app-card-wishlist" />
      </div>

      <p className="app-short">{localizedShort(app, locale) || (locale === 'en' ? 'Summary not available in English yet.' : locale === 'ar' ? 'الملخص غير متاح بالعربية بعد.' : 'خلاصه فارسی هنوز در دسترس نیست.')}</p>

      <div className="app-card-meta">
        <SecurityStatusBadge app={app} />
        <DeveloperBadge app={app} compact />
        <SlotBadge app={app} />
        {/* Hide the category chip when it repeats the app title
            verbatim (Admin Tools app in the Admin Tools category). */}
        {categoryNameByFa(app.category).trim().toLowerCase() !== localizedName(app, locale).trim().toLowerCase() && (
          <span className="chip">{categoryNameByFa(app.category)}</span>
        )}
        <span className="chip chip-soft">{app.isMiniApp ? t('common.miniApp') : t('common.bot')}</span>
        <LanguageBadges app={app} />
        <OriginBadge origin={app.origin} />
      </div>

      {app.security?.greenCheck && (
        <p className="app-card-trust">
          {t(
            verificationDate(app).perApp ? 'trust.checkedOn' : 'trust.checkedCatalog',
            { date: formatDateLocale(locale, verificationDate(app).date) },
          )}
          {(app.securityScanCount ?? app.security?.scanCount ?? 0) > 0 && (
            <>
              {' · '}
              {t('trust.scanCount', {
                count: formatNumber(locale, app.securityScanCount ?? app.security?.scanCount ?? 0),
              })}
            </>
          )}{' '}
          · {t('trust.notGuarantee')}
        </p>
      )}

      {failedSteps.length > 0 && (
        <p className="app-card-trust">
          {t('security.cardNotPassed', {
            steps: failedSteps
              .map((step) => t(`trust.step.${step.key}.title` as MessageKey))
              .join(locale === 'en' ? ', ' : '، '),
          })}
        </p>
      )}

      <div className="app-card-footer">
        <ReviewSummary app={app} compact />
        <span className="app-updated" title={t('common.lastUpdated')}>{formatDateLocale(locale, app.updatedAt)}</span>
      </div>
    </article>
  );
}
