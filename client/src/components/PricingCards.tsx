import { Link } from 'react-router-dom';
import { formatEur, formatFaNumber, formatStars, formatTon } from '../lib/format';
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
}: {
  packages: PromotionPackage[];
  paymentModes?: PaymentModes;
  selectedPackage?: string;
  onSelect?: (id: PromotionPackage['id']) => void;
  compact?: boolean;
  /** Remaining premium-slot inventory per package, when known. */
  slotNotes?: Partial<Record<PackageId, SlotNote>>;
}) {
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
                <h3>{pkg.nameFa}</h3>
                <p>{pkg.descriptionFa}</p>
              </div>
              {pkg.id === 'featured' && <span className="pricing-popular">پیشنهادی</span>}
              {pkg.id === 'hero' && <span className="pricing-popular hero-popular">ویترین</span>}
            </div>
            <div className="pricing-prices">
              <strong>{formatStars(pkg.starsAmount)}</strong>
              <span>یا</span>
              <strong dir="ltr">{formatTon(pkg.tonAmount)}</strong>
              {paymentModes?.stripeEnabled && pkg.eurAmount > 0 && (
                <>
                  <span>یا</span>
                  <strong dir="ltr">{formatEur(pkg.eurAmount)}</strong>
                </>
              )}
            </div>
            {pkg.durationDays && <p className="pricing-duration">مدت نمایش: {pkg.durationDays} روز</p>}
            {slot && (
              <p className={slotFull ? 'pricing-slots full' : 'pricing-slots'}>
                {slotFull
                  ? 'ظرفیت این اسلات تکمیل است'
                  : `ظرفیت باقی‌مانده: ${formatFaNumber(slot.remaining)} از ${formatFaNumber(slot.limit)}`}
              </p>
            )}
            <ul>
              {pkg.featuresFa.map((feature) => <li key={feature}>✓ {feature}</li>)}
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
            <Link className="button button-secondary button-block" to={`/promote?package=${pkg.id}`}>
              {pkg.id === 'free' ? 'ثبت رایگان' : 'ارتقا با این پکیج'}
            </Link>
          </article>
        );
      })}
      {paymentModes && (paymentModes.starsDemo || paymentModes.tonDemo) && (
        <p className="pricing-demo-note">
          حالت نمایشی فعال است: پرداخت‌های استارز/TON در دمو فقط intent ثبت می‌کنند و پول واقعی جابه‌جا نمی‌شود.
          تسویه واقعی با تنظیم BOT_TOKEN و TON_WALLET_ADDRESS فعال می‌شود.
        </p>
      )}
    </div>
  );
}
