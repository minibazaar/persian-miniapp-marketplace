import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

export function ContactPage() {
  const { t, lp } = useI18n();
  return (
    <main className="container page-main rules-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('contact.kicker')}</span>
        <h1>{t('contact.title')}</h1>
        <p>{t('contact.intro')}</p>
      </div>

      <div className="rules-sections">
        <section>
          <h2>{t('contact.emailTitle')}</h2>
          <p>
            {t('contact.emailText')}{' '}
            <a href="mailto:founder@minibazaar.app" dir="ltr">founder@minibazaar.app</a>
          </p>
        </section>

        <section>
          <h2>{t('contact.botTitle')}</h2>
          <p>
            {t('contact.botText')}{' '}
            <a href="https://t.me/minibazaar_bot" target="_blank" rel="noreferrer" dir="ltr">@minibazaar_bot</a>
          </p>
        </section>

        <section>
          <h2>{t('contact.scamTitle')}</h2>
          <p>
            {t('contact.scamText')}{' '}
            <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          </p>
        </section>

        <section>
          <h2>{t('contact.responseTitle')}</h2>
          <p>{t('contact.responseText')}</p>
          <p>
            <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
            {' · '}
            <Link to={lp('/privacy')}>{t('footer.privacy')}</Link>
            {' · '}
            <Link to={lp('/rules')}>{t('footer.rules')}</Link>
          </p>
        </section>
      </div>
    </main>
  );
}
