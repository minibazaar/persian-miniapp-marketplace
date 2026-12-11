import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { formatEurLocale, formatNumber, formatStarsLocale, formatTonLocale } from '../lib/format';
import type { PackageId, PaymentModes, PromotionPackage } from '../types';

export interface SlotNote {
  remaining: number;
  limit: number;
}

const PACKAGE_ICONS: Record<PackageId, string> = {
  free: '○',
  featured: '★',
  verified: '✓',
  hero: '👑',
  'category-top': '▲',
  'fast-track': '⚡',
};

export function PricingCards({
  packages,
  paymentModes,
  selectedPackage,
  onSelect,
  compact = false,
  slotNotes,
  billing = 'one_off',
}: {
  packages: PromotionPackage[];
  paymentModes?: PaymentModes;
  selectedPackage?: string;
  onSelect?: (id: PromotionPackage['id']) => void;
  compact?: boolean;
  /** Remaining premium-slot inventory per package, when known. */
  slotNotes?: Partial<Record<PackageId, SlotNote>>;
  /** 'monthly' shows Stripe subscription prices (card only). */
  billing?: 'one_off' | 'monthly';
}) {
  const { locale, t, lp, packageName, packageDesc, packageFeatures } = useI18n();
  return (
    <div className={compact ? 'pricing-grid compact' : 'pricing-grid'}>
      {packages.map((pkg) => {
        const selected = selectedPackage === pkg.id;
        const slot = slotNotes?.[pkg.id];
        const slotFull = !!slot && slot.remaining <= 0;
        const content = (
          <>
            <div className="pricing-head">
              <span className="pricing-icon" aria-hidden="true">{PACKAGE_ICONS[pkg.id]}</span>
              <div>
                <h3>{packageName(pkg.id, pkg.nameFa)}</h3>
                <p>{packageDesc(pkg.id, pkg.descriptionFa)}</p>
              </div>
              {pkg.id === 'featured' && <span className="pricing-popular">{t('pkg.recommended')}</span>}
              {pkg.id === 'hero' && <span className="pricing-popular hero-popular">{t('pkg.heroBadge')}</span>}
            </div>
            {billing === 'monthly' && paymentModes?.stripeSubscriptions && (pkg.monthlyEurAmount ?? 0) > 0 ? (
              <>
                <div className="pricing-prices">
                  <strong dir="ltr">
                    {formatEurLocale(locale, pkg.monthlyEurAmount ?? 0, t('common.free'))}
                    {t('pkg.perMonth')}
                  </strong>
                </div>
                <p className="pricing-duration">{t('pkg.monthlyNote')}</p>
              </>
            ) : (
              <>
                <div className="pricing-prices">
                  <strong>{formatStarsLocale(locale, pkg.starsAmount, t('common.free'))}</strong>
                  <span>{t('common.or')}</span>
                  <strong dir="ltr">{formatTonLocale(locale, pkg.tonAmount, t('common.free'))}</strong>
                  {(paymentModes?.stripeEnabled || paymentModes?.paypalEnabled) && pkg.eurAmount > 0 && (
                    <>
                      <span>{t('common.or')}</span>
                      <strong dir="ltr">{formatEurLocale(locale, pkg.eurAmount, t('common.free'))}</strong>
                    </>
                  )}
                </div>
                {pkg.durationDays && <p className="pricing-duration">{t('pkg.duration', { days: pkg.durationDays })}</p>}
              </>
            )}
            {slot && (
              <p className={slotFull ? 'pricing-slots full' : 'pricing-slots'}>
                {slotFull
                  ? t('pkg.slotFull')
                  : t('pkg.slotRemaining', { remaining: formatNumber(locale, slot.remaining), limit: formatNumber(locale, slot.limit) })}
              </p>
            )}
            <ul>
              {packageFeatures(pkg.id, pkg.featuresFa).map((feature) => <li key={feature}>✓ {feature}</li>)}
            </ul>
          </>
        );

        return onSelect ? (
          <button
            key={pkg.id}
            type="button"
            className={selected ? 'pricing-card selected' : 'pricing-card'}
            onClick={() => onSelect(pkg.id)}
            aria-pressed={selected}
            disabled={slotFull && !selected}
          >
            {content}
          </button>
        ) : (
          <article key={pkg.id} className="pricing-card">
            {content}
            <Link className="button button-secondary button-block" to={lp(`/promote?package=${pkg.id}`)}>
              {pkg.id === 'free' ? t('pkg.freeSubmit') : t('pkg.promoteWith')}
            </Link>
          </article>
        );
      })}
      {paymentModes && (paymentModes.starsDemo || paymentModes.tonDemo) && (
        <p className="pricing-demo-note">{t('pkg.demoNote')}</p>
      )}
    </div>
  );
}
