import type React from 'react';
import { Link, NavLink } from 'react-router-dom';
import { AccountMenu } from './AccountMenu';
import { HamburgerMenu } from './HamburgerMenu';
import { Logo } from './Logo';
import { useI18n, type Locale } from '../i18n';
import type { MessageKey } from '../i18n/fa';

// Mobile bottom bar carries five destinations only: nine items
// clipped labels and shrank tap targets below usable size. The
// rest stay reachable via the hamburger drawer, footer and home
// sections; desktop nav keeps every link.
const heartIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 20.5C7 16.5 3.5 13.3 3.5 9.6 3.5 7 5.5 5 8 5c1.7 0 3.2.9 4 2.2C12.8 5.9 14.3 5 16 5c2.5 0 4.5 2 4.5 4.6 0 3.7-3.5 6.9-8.5 10.9Z" /></svg>
);
const starIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8L12 3Z" /></svg>
);
const links: Array<{ to: string; labelKey: MessageKey; icon: React.ReactNode; mobile?: boolean }> = [
  { to: '/', labelKey: 'nav.home', icon: '⌂' },
  { to: '/search', labelKey: 'nav.discover', icon: '⌕' },
  { to: '/charts', labelKey: 'nav.charts', icon: '🏆' },
  { to: '/trending', labelKey: 'nav.trending', icon: '🔥', mobile: false },
  { to: '/rankings', labelKey: 'nav.rankings', icon: '📊', mobile: false },
  { to: '/wishlist', labelKey: 'nav.wishlist', icon: heartIcon },
  { to: '/submit', labelKey: 'nav.submit', icon: '＋', mobile: false },
  { to: '/my-apps', labelKey: 'nav.myApps', icon: '✎', mobile: false },
  { to: '/promote', labelKey: 'nav.promote', icon: starIcon, mobile: false },
  { to: '/scam-check', labelKey: 'nav.scamCheck', icon: '🛡️' },
  { to: '/about', labelKey: 'nav.about', icon: '؟', mobile: false },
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
  const { t, lp, locale } = useI18n();
  const shortLabels: Record<string, Record<string, string>> = {
    en: { '/': 'Home', '/search': 'Find', '/charts': 'Charts', '/wishlist': 'Saved', '/submit': 'Submit', '/my-apps': 'My apps', '/promote': 'Promote', '/scam-check': 'Scam', '/about': 'About' },
    fa: { '/': 'خانه', '/search': 'کشف', '/charts': 'برترین', '/wishlist': 'علاقه', '/submit': 'ثبت', '/my-apps': 'اپ‌هایم', '/promote': 'ارتقا', '/scam-check': 'بررسی', '/about': 'درباره' },
    ar: { '/': 'الرئيسية', '/search': 'اكتشف', '/charts': 'الأفضل', '/wishlist': 'المفضلة', '/submit': 'أضف', '/my-apps': 'تطبيقاتي', '/promote': 'رقِّ', '/scam-check': 'الفحص', '/about': 'حول' },
  };
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <HamburgerMenu />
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
            aria-label={t(link.labelKey)}
          >
            <span aria-hidden="true">{link.icon}</span>
            <small>{shortLabels[locale]?.[link.to] ?? t(link.labelKey)}</small>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
