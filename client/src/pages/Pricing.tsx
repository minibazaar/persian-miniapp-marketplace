import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuditOrderForm } from '../components/AuditOrderForm';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchAuditPricing, fetchPackages } from '../lib/api';
import { formatEurLocale, formatNumber } from '../lib/format';
import type { AuditPricing, PromotionPackage } from '../types';

const KIT_STRIPE_LINK = 'https://buy.stripe.com/cNi3cu6kQ5aQ8cL6sp3cc00';
const KIT_GUMROAD_LINK = 'https://luckyflop.gumroad.com/l/qoxnb';

const COURSE_LINKS: Record<string, { full: string; free: string }> = {
  fa: { full: 'https://luckyflop.gumroad.com/l/drofn', free: 'https://luckyflop.gumroad.com/l/gxpebt' },
  ar: { full: 'https://luckyflop.gumroad.com/l/aknmtj', free: 'https://luckyflop.gumroad.com/l/atzebo' },
  en: { full: 'https://luckyflop.gumroad.com/l/drofn', free: 'https://luckyflop.gumroad.com/l/gxpebt' },
};

const KIT_FEATURES: MessageKey[] = ['pricing.kitF1', 'pricing.kitF2', 'pricing.kitF3', 'pricing.kitF4'];
const COURSE_FEATURES: MessageKey[] = ['pricing.courseF1', 'pricing.courseF2', 'pricing.courseF3'];
const AUDIT_FEATURES: MessageKey[] = ['pricing.auditF1', 'pricing.auditF2', 'pricing.auditF3'];

/** Static fallback mirroring server/src/packages.ts, used until the live
 * /api/packages response lands (and if it is unreachable). */
const FALLBACK_PACKAGES: PromotionPackage[] = [
  { id: 'featured', nameFa: 'ویژه', descriptionFa: '', starsAmount: 250, tonAmount: 1.5, eurAmount: 500, monthlyEurAmount: 400, durationDays: 7, featuresFa: [] },
  { id: 'hero', nameFa: 'اسلات صفحه اصلی', descriptionFa: '', starsAmount: 1000, tonAmount: 6, eurAmount: 1900, monthlyEurAmount: 1500, durationDays: 7, featuresFa: [] },
  { id: 'category-top', nameFa: 'اسلات بالای دسته‌بندی', descriptionFa: '', starsAmount: 600, tonAmount: 3.5, eurAmount: 1100, monthlyEurAmount: 900, durationDays: 7, featuresFa: [] },
  { id: 'fast-track', nameFa: 'بررسی اولویت‌دار', descriptionFa: '', starsAmount: 100, tonAmount: 0.6, eurAmount: 200, monthlyEurAmount: 0, durationDays: null, featuresFa: [] },
];

const PACKAGE_LABEL_KEYS: Record<string, MessageKey> = {
  featured: 'pricing.promoFeatured',
  hero: 'pricing.promoHero',
  'category-top': 'pricing.promoCategoryTop',
  'fast-track': 'pricing.promoFastTrack',
};

export function PricingPage() {
  const { locale, t, lp } = useI18n();
  const [packages, setPackages] = useState<PromotionPackage[]>(FALLBACK_PACKAGES);
  const [auditPricing, setAuditPricing] = useState<AuditPricing | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAuditPricing()
      .then((data) => {
        if (!cancelled) setAuditPricing(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPackages()
      .then((data) => {
        if (cancelled) return;
        const paid = data.packages.filter((pkg) => pkg.id !== 'free');
        const fastTrack = FALLBACK_PACKAGES.find((pkg) => pkg.id === 'fast-track');
        const fastTrackLive: PromotionPackage | undefined = data.fastTrack
          ? {
              id: 'fast-track',
              nameFa: fastTrack?.nameFa ?? 'بررسی اولویت‌دار',
              descriptionFa: '',
              starsAmount: data.fastTrack.starsAmount,
              tonAmount: data.fastTrack.tonAmount,
              eurAmount: data.fastTrack.eurAmount,
              monthlyEurAmount: 0,
              durationDays: null,
              featuresFa: [],
            }
          : fastTrack;
        setPackages(fastTrackLive ? [...paid, fastTrackLive] : paid);
      })
      .catch(() => {
        /* Keep the static fallback prices. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const eur = (cents: number) => formatEurLocale(locale, cents, '€0');

  return (
    <main className="container page-main pricing-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('pricing.kicker')}</span>
        <h1>{t('pricing.title')}</h1>
        <p>{t('pricing.subtitle')}</p>
      </div>

      <section className="audit-hero-card" aria-labelledby="pricing-kit-title">
        <h2 id="pricing-kit-title">{t('pricing.kitTitle')}</h2>
        <div className="audit-price">
          <strong dir="ltr">{t('pricing.kitPrice')}</strong>
          <span>{t('pricing.kitNote')}</span>
        </div>
        <p>{t('pricing.kitText')}</p>
        <ul className="audit-facts">
          {KIT_FEATURES.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
        <p>{t('pricing.kitLicense')}</p>
        <div className="audit-cta-row pricing-cta-row">
          <a className="button button-primary" href={KIT_STRIPE_LINK}>
            {t('pricing.buyStripe')}
          </a>
          <a className="button button-secondary" href={KIT_GUMROAD_LINK} target="_blank" rel="noopener noreferrer">
            {t('pricing.buyGumroad')}
          </a>
        </div>
      </section>

      <section className="audit-hero-card" aria-labelledby="pricing-course-title">
        <h2 id="pricing-course-title">{t('pricing.courseTitle')}</h2>
        <div className="audit-price">
          <strong dir="ltr">{t('pricing.coursePrice')}</strong>
          <span>{t('pricing.courseNote')}</span>
        </div>
        <p>{t('pricing.courseText')}</p>
        <ul className="audit-facts">
          {COURSE_FEATURES.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
        <div className="audit-cta-row pricing-cta-row">
          <a className="button button-primary" href={(COURSE_LINKS[locale] ?? COURSE_LINKS.fa).full} target="_blank" rel="noopener noreferrer">
            {t('pricing.courseCta')}
          </a>
          <a className="button button-secondary" href={(COURSE_LINKS[locale] ?? COURSE_LINKS.fa).free} target="_blank" rel="noopener noreferrer">
            {t('pricing.courseFreeCta')}
          </a>
        </div>
      </section>

      <section className="audit-hero-card" aria-labelledby="pricing-audit-title">
        <h2 id="pricing-audit-title">{t('pricing.auditTitle')}</h2>
        <div className="audit-price">
          <strong dir="ltr">{t('pricing.auditPrice')}</strong>
          <span>{t('pricing.auditNote')}</span>
        </div>
        <p>{t('pricing.auditText')}</p>
        <ul className="audit-facts">
          {AUDIT_FEATURES.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
        {auditPricing?.tiers && (
          <div className="audit-tier-cards">
            {(['standard', 'advanced'] as const).map((tier) => {
              const tierPricing = auditPricing.tiers?.[tier];
              if (!tierPricing) return null;
              return (
                <article className="audit-tier-card" key={tier}>
                  <h3>{t(tier === 'advanced' ? 'audit.tierAdvanced' : 'audit.tierStandard')}</h3>
                  <p className="audit-tier-price">
                    <strong dir="ltr">{eur(tierPricing.eurAmount)}</strong>
                    <span dir="ltr">
                      {' '}
                      · {formatNumber(locale, tierPricing.starsAmount)} ⭐ ·{' '}
                      {formatNumber(locale, tierPricing.tonAmount)} TON
                    </span>
                  </p>
                  <p>{t(tier === 'advanced' ? 'audit.tierAdvancedText' : 'audit.tierStandardText')}</p>
                </article>
              );
            })}
          </div>
        )}
        <AuditOrderForm />
        <div className="audit-cta-row pricing-cta-row">
          <Link className="button button-secondary" to={lp('/audit')}>
            {t('pricing.auditDetails')}
          </Link>
        </div>
      </section>

      <section className="audit-hero-card" aria-labelledby="pricing-devpro-title">
        <h2 id="pricing-devpro-title">{t('pricing.devProTitle')}</h2>
        <div className="audit-price">
          <strong dir="ltr">€9</strong>
          <span>{t('pricing.devProMonthly')}</span>
        </div>
        <p>{t('pricing.devProText')}</p>
        <ul className="audit-facts">
          <li>
            <span dir="ltr">€9</span> — {t('pricing.devProMonthly')}
          </li>
          <li>
            <span dir="ltr">475 ⭐ · 3 TON</span> — {t('pricing.devProPass')}
          </li>
        </ul>
        <p>{t('pricing.devProPassNote')}</p>
        <p>{t('pricing.devProStripeUnavailable')}</p>
        <div className="audit-cta-row pricing-cta-row">
          <Link className="button button-primary" to={lp('/my-apps')}>
            {t('pricing.devProCta')}
          </Link>
        </div>
      </section>

      <section className="audit-section" aria-labelledby="pricing-promo-title">
        <h2 id="pricing-promo-title">{t('pricing.promoTitle')}</h2>
        <p className="pricing-intro">{t('pricing.promoText')}</p>
        <div className="pricing-table-wrap">
          <table className="pricing-table">
            <thead>
              <tr>
                <th scope="col">{t('pricing.promoTitle')}</th>
                <th scope="col">{t('pricing.promoMonthly')}</th>
                <th scope="col">{t('pricing.promoOneOff')}</th>
              </tr>
            </thead>
            <tbody>
              {packages.map((pkg) => (
                <tr key={pkg.id}>
                  <th scope="row">
                    {t(PACKAGE_LABEL_KEYS[pkg.id] ?? 'pricing.promoFeatured')}
                    {pkg.durationDays ? <span className="pricing-table-days"> · {t('pricing.promoDays')}</span> : null}
                  </th>
                  <td dir="ltr">
                    {(pkg.monthlyEurAmount ?? 0) > 0 ? `${eur(pkg.monthlyEurAmount ?? 0)}${t('pricing.promoPerMonth')}` : '—'}
                  </td>
                  <td dir="ltr">{eur(pkg.eurAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="pricing-priority-note">{t('pricing.priorityReviewNote')}</p>
        <div className="audit-cta-row pricing-cta-row">
          <Link className="button button-primary" to={lp('/promote')}>
            {t('pricing.promoCta')}
          </Link>
        </div>
      </section>

      <section className="audit-section" aria-labelledby="pricing-framework-title">
        <h2 id="pricing-framework-title">{t('pricing.frameworkTitle')}</h2>
        <p className="pricing-intro">{t('pricing.frameworkText')}</p>
      </section>

      <section className="audit-section" aria-labelledby="pricing-notes-title">
        <h2 id="pricing-notes-title">{t('pricing.noteTitle')}</h2>
        <p>{t('pricing.noteVat')}</p>
        <p>{t('pricing.noteDelivery')}</p>
        <p>
          <Link to={`${lp('/rules')}#refunds`}>{t('pricing.refundLink')}</Link>
        </p>
      </section>
    </main>
  );
}
