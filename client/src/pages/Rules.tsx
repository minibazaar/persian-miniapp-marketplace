import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

export function RulesPage() {
  const { t, lp } = useI18n();
  return (
    <main className="container page-main rules-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('rules.kicker')}</span>
        <h1>{t('footer.rules')}</h1>
        <p>{t('rules.intro')}</p>
        <p>
          <Link to={`${lp('/trust')}#promise`}>{t('footer.promise')}</Link>
        </p>
      </div>

      <div className="rules-sections">
        <section>
          <h2>{t('rules.operatorTitle')}</h2>
          <p>
            {t('rules.operatorA')}{' '}
            <a href="https://t.me/minibazaar_bot" target="_blank" rel="noreferrer" dir="ltr">@minibazaar_bot</a>{' '}
            {t('rules.operatorB')}
          </p>
        </section>

        <section>
          <h2>{t('rules.listingTitle')}</h2>
          <ul>
            <li>{t('rules.listing1')}</li>
            <li>{t('rules.listing2')}</li>
            <li>{t('rules.listing3')}</li>
            <li>{t('rules.listing4')}</li>
            <li>{t('rules.listing5')}</li>
            <li>{t('rules.listing6')}</li>
          </ul>
        </section>

        <section>
          <h2>{t('rules.greenCheckTitle')}</h2>
          <p>{t('rules.greenCheckBody')}</p>
          <ul>
            <li>{t('security.step.link_valid')}</li>
            <li>{t('security.step.scan_clean')}</li>
            <li>{t('security.step.bot_verified')}</li>
            <li>{t('security.step.no_reports')}</li>
            <li>{t('security.step.no_impersonation')}</li>
            <li>{t('security.step.screenshots_valid')}</li>
          </ul>
          <p>{t('rules.greenCheckNote')}</p>
        </section>

        <section>
          <h2>{t('rules.removalTitle')}</h2>
          <p>
            {t('rules.removalA')} <Link to={lp('/scam-check')}>{t('rules.removalLink')}</Link>{' '}
            {t('rules.removalB')} <span dir="ltr">@minibazaar_bot</span> {t('rules.removalC')}
          </p>
        </section>

        <section>
          <h2>{t('rules.reviewsTitle')}</h2>
          <p>{t('rules.reviewsText')}</p>
        </section>

        <section id="privacy">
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
          <h2>{t('rules.paymentTitle')}</h2>
          <p>{t('rules.paymentText')}</p>
        </section>

        <section id="refunds">
          <h2>{t('rules.refundTitle')}</h2>
          <p>{t('rules.refundIntro')}</p>
          <ul>
            <li>{t('rules.refundDigital')}</li>
            <li>{t('rules.refundAudit')}</li>
            <li>{t('rules.refundPromo')}</li>
          </ul>
          <p>{t('rules.refundHow')}</p>
          <p>{t('rules.refundEu')}</p>
          <p>
            <Link to={lp('/pricing')}>{t('footer.pricing')}</Link>
          </p>
        </section>

        <section>
          <h2>{t('rules.responsibilityTitle')}</h2>
          <p>{t('rules.responsibilityText')}</p>
        </section>
      </div>
    </main>
  );
}
