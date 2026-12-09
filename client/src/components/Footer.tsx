import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { SocialLinks } from './SocialLinks';
import { useI18n } from '../i18n';

export function Footer() {
  const { t, lp } = useI18n();
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <Link className="brand footer-brand" to={lp('/')}>
            <Logo className="brand-logo" />
            <span className="brand-text">
              <strong className="brand-names"><span>{t('brand.name')}</span><span className="brand-name-alt" aria-hidden="true">{t('brand.nameAlt')}</span></strong>
              <small>{t('footer.tagline')}</small>
            </span>
          </Link>
          <p>{t('footer.about')}</p>
          <SocialLinks />
        </div>

        <div>
          <h3>{t('footer.quickAccess')}</h3>
          <Link to={lp('/search')}>{t('footer.discoverAll')}</Link>
          <Link to={lp('/submit')}>{t('footer.submitNew')}</Link>
          <Link to={lp('/my-apps')}>{t('nav.myApps')}</Link>
          <Link to={lp('/promote')}>{t('footer.promote')}</Link>
          <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          <Link to={lp('/audit')}>{t('audit.footerLink')}</Link>
          <Link to={lp('/pricing')}>{t('footer.pricing')}</Link>
          <Link to={`${lp('/rules')}#refunds`}>{t('rules.refundTitle')}</Link>
          <Link to={lp('/guides')}>{t('footer.guides')}</Link>
          <Link to={lp('/guides/build-mini-app')}>{t('guides.build.short')}</Link>
          <Link to={lp('/guides/stars-payments')}>{t('guides.stars.short')}</Link>
          <Link to={lp('/guides/stay-safe')}>{t('guides.safe.short')}</Link>
          <Link to={lp('/guides/best-mini-apps')}>{t('guides.best.short')}</Link>
          <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
          <Link to={lp('/rules')}>{t('footer.rules')}</Link>
          <a href="https://ko-fi.com/madirax" target="_blank" rel="noopener noreferrer">{t('footer.kofi')}</a>
          <Link to={`${lp('/about')}#supporters`}>{t('footer.supporters')}</Link>
        </div>

        <div>
          <h3>{t('footer.forDevs')}</h3>
          <p>{t('footer.forDevsText')}</p>
          <Link className="footer-action" to={lp('/submit')}>{t('footer.startSubmit')}</Link>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>{t('footer.madeFor')}</span>
        <span>{t('footer.safety')}</span>
        <a href="https://enzonic.com" target="_blank" rel="noopener noreferrer">Powered by Enzonic</a>
      </div>
    </footer>
  );
}
