import { Link } from 'react-router-dom';
import { formatStars, formatTon } from '../lib/format';
import type { PaymentModes, PromotionPackage } from '../types';

export function PricingCards({
  packages,
  paymentModes,
  selectedPackage,
  onSelect,
  compact = false,
}: {
  packages: PromotionPackage[];
  paymentModes?: PaymentModes;
  selectedPackage?: string;
  onSelect?: (id: PromotionPackage['id']) => void;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'pricing-grid compact' : 'pricing-grid'}>
      {packages.map((pkg) => {
        const selected = selectedPackage === pkg.id;
        const content = (
          <>
            <div className="pricing-head">
              <span className="pricing-icon" aria-hidden="true">{pkg.id === 'free' ? '○' : pkg.id === 'featured' ? '★' : '✓'}</span>
              <div>
                <h3>{pkg.nameFa}</h3>
                <p>{pkg.descriptionFa}</p>
              </div>
              {pkg.id === 'featured' && <span className="pricing-popular">پیشنهادی</span>}
            </div>
            <div className="pricing-prices">
              <strong>{formatStars(pkg.starsAmount)}</strong>
              <span>یا</span>
              <strong dir="ltr">{formatTon(pkg.tonAmount)}</strong>
            </div>
            {pkg.durationDays && <p className="pricing-duration">مدت نمایش: {pkg.durationDays} روز</p>}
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
