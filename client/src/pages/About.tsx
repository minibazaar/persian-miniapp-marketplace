import { Link } from 'react-router-dom';
import { SocialLinks } from '../components/SocialLinks';
import { useI18n } from '../i18n';

export function AboutPage() {
  const { t, lp } = useI18n();
  return (
    <main className="container page-main about-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('about.kicker')}</span>
        <h1>{t('about.title')}</h1>
        <p>{t('about.intro')}</p>
      </div>

      <div className="about-grid">
        <section>
          <span className="about-icon" aria-hidden="true">⌕</span>
          <h2>{t('about.card1Title')}</h2>
          <p>{t('about.card1Text')}</p>
        </section>
        <section>
          <span className="about-icon" aria-hidden="true">✓</span>
          <h2>{t('about.card2Title')}</h2>
          <p>{t('about.card2Text')}</p>
        </section>
        <section>
          <span className="about-icon" aria-hidden="true">＋</span>
          <h2>{t('about.card3Title')}</h2>
          <p>{t('about.card3Text')}</p>
        </section>
      </div>

      <section className="about-story">
        <h2>{t('about.whyTitle')}</h2>
        <p>{t('about.whyP1')}</p>
        <p>
          {t('about.whyP2a')} <Link to={lp('/rules')}>{t('footer.rules')}</Link> {t('about.whyP2b')}
        </p>
      </section>

      <section className="about-story">
        <h2>{t('about.operatorTitle')}</h2>
        <p>
          {t('about.operatorText')}{' '}
          <a href="mailto:founder@minibazaar.app" dir="ltr">founder@minibazaar.app</a>
          {' · '}
          <Link to={lp('/contact')}>{t('footer.contact')}</Link>
        </p>
      </section>

      <section className="about-story">
        <h2>{t('about.trustTitle')}</h2>
        <ul>
          <li>{t('about.trust1')}</li>
          <li>{t('about.trust2')}</li>
          <li>{t('about.trust3')}</li>
          <li>{t('about.trust4')}</li>
          <li>
            {t('about.trust5')}{' '}
            <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          </li>
          <li>
            {t('about.trust6')}{' '}
            <Link to={lp('/privacy')}>{t('footer.privacy')}</Link>
            {' · '}
            <Link to={lp('/rules')}>{t('footer.rules')}</Link>
            {' · '}
            <Link to={lp('/trust')}>{t('trust.title')}</Link>
          </li>
        </ul>
      </section>

      <section className="about-story about-social">
        <h2>{t('social.follow')}</h2>
        <p>{t('social.followText')}</p>
        <SocialLinks variant="about" />
      </section>

      <section className="about-story" id="supporters">
        <h2>{t('about.supportersTitle')}</h2>
        <p>
          {t('about.supportersA')}{' '}
          <a href="https://ko-fi.com/madirax" target="_blank" rel="noopener noreferrer">Ko-fi</a>{' '}
          {t('about.supportersB')}
        </p>
        <p>{t('about.supportersEmpty')}</p>
      </section>

      <section className="developer-panel">
        <div>
          <span className="section-kicker">{t('about.ctaKicker')}</span>
          <h2>{t('about.ctaTitle')}</h2>
          <p>{t('about.ctaText')}</p>
        </div>
        <Link className="button button-primary" to={lp('/submit')}>{t('nav.submit')}</Link>
      </section>
    </main>
  );
}
