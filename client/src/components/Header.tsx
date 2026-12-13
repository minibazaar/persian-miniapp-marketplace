import { Link, NavLink } from 'react-router-dom';
import { AccountMenu } from './AccountMenu';
import { HamburgerMenu } from './HamburgerMenu';
import { Logo } from './Logo';
import { useI18n, type Locale } from '../i18n';
import type { MessageKey } from '../i18n/fa';

// Trending/Rankings are desktop-nav only: the mobile bottom bar
// already carries 9 items and would clip labels at 11. Both pages
// stay reachable on mobile via the footer and home sections.
const links: Array<{ to: string; labelKey: MessageKey; icon: string; mobile?: boolean }> = [
  { to: '/', labelKey: 'nav.home', icon: '⌂' },
  { to: '/search', labelKey: 'nav.discover', icon: '⌕' },
  { to: '/charts', labelKey: 'nav.charts', icon: '🏆' },
  { to: '/trending', labelKey: 'nav.trending', icon: '🔥', mobile: false },
  { to: '/rankings', labelKey: 'nav.rankings', icon: '📊', mobile: false },
  { to: '/wishlist', labelKey: 'nav.wishlist', icon: '♥' },
  { to: '/submit', labelKey: 'nav.submit', icon: '＋' },
  { to: '/my-apps', labelKey: 'nav.myApps', icon: '✎' },
  { to: '/promote', labelKey: 'nav.promote', icon: '★' },
  { to: '/scam-check', labelKey: 'nav.scamCheck', icon: '🛡️' },
  { to: '/about', labelKey: 'nav.about', icon: '؟' },
];

function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();
  const options: Array<{ value: Locale; labelKey: MessageKey; short: string }> = [
    { value: 'fa', labelKey: 'lang.fa', short: 'FA' },
    { value: 'ar', labelKey: 'lang.ar', short: 'AR' },
    { value: 'en', labelKey: 'lang.en', short: 'EN' },
  ];
  return (
    <div className="lang-switcher" role="group" aria-label={t('lang.switcher')}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={locale === option.value ? 'lang-option active' : 'lang-option'}
          aria-pressed={locale === option.value}
          aria-label={t(option.labelKey)}
          onClick={() => setLocale(option.value)}
        >
          <span className="lang-label-full">{t(option.labelKey)}</span>
          <span className="lang-label-short" aria-hidden="true">{option.short}</span>
        </button>
      ))}
    </div>
  );
}

export function Header() {
  const { t, lp } = useI18n();
  return (
    <>
      <header className="site-header">
        <HamburgerMenu />
        <div className="container header-inner">
          <Link className="brand" to={lp('/')} aria-label={t('brand.homeAria')}>
            <Logo className="brand-logo" />
            <span className="brand-text">
              <strong className="brand-names"><span>{t('brand.name')}</span></strong>
              <small>{t('brand.tagline')}</small>
            </span>
          </Link>

          <nav className="desktop-nav" aria-label={t('nav.main')}>
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={lp(link.to)}
                end={link.to === '/'}
                className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
              >
                {t(link.labelKey)}
              </NavLink>
            ))}
          </nav>

          <LanguageSwitcher />

          <Link className="header-cta" to={lp('/submit')}>
            {t('nav.cta')}
          </Link>

          <AccountMenu />
        </div>
      </header>

      <nav className="mobile-nav" aria-label={t('nav.mobile')}>
        {links.filter((link) => link.mobile !== false).map((link) => (
          <NavLink
            key={link.to}
            to={lp(link.to)}
            end={link.to === '/'}
            className={({ isActive }) => (isActive ? 'mobile-nav-link active' : 'mobile-nav-link')}
          >
            <span aria-hidden="true">{link.icon}</span>
            <small>{t(link.labelKey)}</small>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
