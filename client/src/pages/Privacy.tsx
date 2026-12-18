import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isAnalyticsOptedOut, setAnalyticsOptOut } from '../lib/analytics';
import { useI18n } from '../i18n';

export function PrivacyPage() {
  const { t, lp } = useI18n();
  const [optedOut, setOptedOut] = useState(() => isAnalyticsOptedOut());
  return (
    <main className="container page-main rules-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('privacy.kicker')}</span>
        <h1>{t('privacy.title')}</h1>
        <p>{t('privacy.intro')}</p>
      </div>

      <div className="rules-sections">
        <section>
          <h2>{t('privacy.accountsTitle')}</h2>
          <p>{t('privacy.accountsText')}</p>
        </section>

        <section>
          <h2>{t('privacy.analyticsTitle')}</h2>
          <p>{t('privacy.analyticsText')}</p>
          <label>
            <input
              type="checkbox"
              checked={optedOut}
              onChange={(event) => {
                setAnalyticsOptOut(event.target.checked);
                setOptedOut(event.target.checked);
              }}
            />{' '}
            {t('privacy.analyticsOptOut')}
          </label>
        </section>

        <section>
          <h2>{t('privacy.paymentsTitle')}</h2>
          <p>{t('privacy.paymentsText')}</p>
        </section>

        <section>
          <h2>{t('rules.privacyTitle')}</h2>
          <ul>
            <li>{t('rules.privacy1')}</li>
            <li>{t('rules.privacy2')}</li>
            <li>{t('rules.privacy3')}</li>
            <li>{t('rules.privacy4')}</li>
            <li>{t('rules.privacy5')}</li>
            <li>{t('rules.privacy6')}</li>
          </ul>
        </section>

        <section>
          <h2>{t('privacy.rightsTitle')}</h2>
          <p>
            {t('privacy.rightsText')}{' '}
            <a href="mailto:founder@minibazaar.app" dir="ltr">founder@minibazaar.app</a>
          </p>
          <p>
            <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
            {' · '}
            <Link to={lp('/contact')}>{t('footer.contact')}</Link>
            {' · '}
            <Link to={lp('/rules')}>{t('footer.rules')}</Link>
          </p>
        </section>
      </div>
    </main>
  );
}
