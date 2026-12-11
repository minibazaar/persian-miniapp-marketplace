import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuditOrderForm } from '../components/AuditOrderForm';
import { capturePayPalOrder } from '../lib/api';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';

const CHECKS: { titleKey: MessageKey; textKey: MessageKey }[] = [
  { titleKey: 'audit.check1Title', textKey: 'audit.check1Text' },
  { titleKey: 'audit.check2Title', textKey: 'audit.check2Text' },
  { titleKey: 'audit.check3Title', textKey: 'audit.check3Text' },
  { titleKey: 'audit.check4Title', textKey: 'audit.check4Text' },
  { titleKey: 'audit.check5Title', textKey: 'audit.check5Text' },
  { titleKey: 'audit.check6Title', textKey: 'audit.check6Text' },
];

const STEPS: { titleKey: MessageKey; textKey: MessageKey }[] = [
  { titleKey: 'audit.step1Title', textKey: 'audit.step1Text' },
  { titleKey: 'audit.step2Title', textKey: 'audit.step2Text' },
  { titleKey: 'audit.step3Title', textKey: 'audit.step3Text' },
];

const FAQS: { qKey: MessageKey; aKey: MessageKey }[] = [
  { qKey: 'audit.faq1Q', aKey: 'audit.faq1A' },
  { qKey: 'audit.faq2Q', aKey: 'audit.faq2A' },
  { qKey: 'audit.faq3Q', aKey: 'audit.faq3A' },
  { qKey: 'audit.faq4Q', aKey: 'audit.faq4A' },
  { qKey: 'audit.faq5Q', aKey: 'audit.faq5A' },
];

export function AuditPage() {
  const { t } = useI18n();
  return (
    <main className="container page-main audit-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('audit.kicker')}</span>
        <h1>{t('audit.title')}</h1>
        <p>{t('audit.subtitle')}</p>
      </div>

      <section className="audit-hero-card">
        <div className="audit-price">
          <strong>{t('audit.price')}</strong>
          <span>{t('audit.priceNote')}</span>
        </div>
        <ul className="audit-facts">
          <li>{t('audit.delivery')}</li>
          <li>{t('audit.languages')}</li>
        </ul>
        <AuditOrderForm />
        <p>{t('audit.ctaNote')}</p>
      </section>

      <section className="audit-section" aria-labelledby="audit-checks-title">
        <h2 id="audit-checks-title">{t('audit.checksTitle')}</h2>
        <div className="audit-checks">
          {CHECKS.map((check) => (
            <article className="audit-check-card" key={check.titleKey}>
              <h3>{t(check.titleKey)}</h3>
              <p>{t(check.textKey)}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="audit-section" aria-labelledby="audit-how-title">
        <h2 id="audit-how-title">{t('audit.howTitle')}</h2>
        <ol className="audit-steps">
          {STEPS.map((step, i) => (
            <li key={step.titleKey}>
              <span className="audit-step-num" aria-hidden="true">{i + 1}</span>
              <div>
                <h3>{t(step.titleKey)}</h3>
                <p>{t(step.textKey)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="audit-section audit-badge-card" aria-labelledby="audit-badge-title">
        <h2 id="audit-badge-title">{t('audit.badgeTitle')}</h2>
        <p>{t('audit.badgeText')}</p>
      </section>

      <section className="audit-section seo-faq" aria-labelledby="audit-faq-title">
        <h2 id="audit-faq-title">{t('audit.faqTitle')}</h2>
        {FAQS.map((faq) => (
          <details className="faq-item" key={faq.qKey}>
            <summary>{t(faq.qKey)}</summary>
            <p>{t(faq.aKey)}</p>
          </details>
        ))}
      </section>

      <section className="audit-hero-card audit-final-cta">
        <h2>{t('audit.finalCtaTitle')}</h2>
        <p>{t('audit.finalCtaText')}</p>
        <a className="button button-primary" href="#audit-order">
          {t('audit.orderTitle')}
        </a>
      </section>
    </main>
  );
}

export function AuditThanksPage() {
  const { t, lp } = useI18n();
  const [params] = useSearchParams();
  // PayPal redirect-return flow: the buyer approved on PayPal's site,
  // but the money only moves when the server captures the order. Run
  // that capture here (idempotent server-side) instead of claiming
  // payment before it settles. The webhook is the backstop.
  const paypalToken =
    params.get('paypal') === 'return' ? params.get('token') : null;
  const [captureState, setCaptureState] = useState<
    'idle' | 'confirming' | 'paid' | 'failed'
  >(paypalToken ? 'confirming' : 'idle');
  const captureStarted = useRef(false);

  useEffect(() => {
    if (!paypalToken || captureStarted.current) return;
    captureStarted.current = true;
    capturePayPalOrder({ orderId: paypalToken })
      .then((result) => {
        setCaptureState(result.payment?.status === 'paid' ? 'paid' : 'failed');
      })
      .catch(() => setCaptureState('failed'));
  }, [paypalToken]);

  return (
    <main className="container page-main audit-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('audit.kicker')}</span>
        <h1>{t('audit.thanksTitle')}</h1>
        {captureState === 'confirming' ? (
          <p role="status">{t('audit.confirmingPayment')}</p>
        ) : captureState === 'failed' ? (
          <p role="alert">{t('audit.confirmFailed')}</p>
        ) : (
          <p>{t('audit.thanksText')}</p>
        )}
      </div>

      <section className="audit-hero-card">
        <ol className="audit-steps">
          <li>
            <span className="audit-step-num" aria-hidden="true">1</span>
            <p>{t('audit.thanksNext1')}</p>
          </li>
          <li>
            <span className="audit-step-num" aria-hidden="true">2</span>
            <p>{t('audit.thanksNext2')}</p>
          </li>
          <li>
            <span className="audit-step-num" aria-hidden="true">3</span>
            <p>{t('audit.thanksNext3')}</p>
          </li>
        </ol>
        <p>
          {t('audit.thanksContact').split('founder@minibazaar.app')[0]}
          <a href="mailto:founder@minibazaar.app" dir="ltr">founder@minibazaar.app</a>
          {t('audit.thanksContact').split('founder@minibazaar.app')[1] ?? ''}
        </p>
        <Link className="button button-secondary" to={lp('/')}>
          {t('audit.thanksBack')}
        </Link>
      </section>
    </main>
  );
}
