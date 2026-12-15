import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useI18n, type Locale } from '../i18n';

/**
 * Site-wide hamburger menu (user order 13 Dec 2026): button pinned to
 * the top-LEFT corner in every locale (including RTL), opening a
 * drawer with grouped, expandable (کشویی) submenus covering the main
 * sections. (AI Tools section removed 13 Dec 2026 — separate site later.)
 */

type MenuLink = { href: string; label: string };
type MenuGroup = { title: string; links: MenuLink[] };

function buildGroups(locale: Locale, lp: (path: string) => string): MenuGroup[] {
  const labels: Record<Locale, Record<string, string>> = {
    fa: {
      menu: 'منو', close: 'بستن منو',
      miniApps: 'مینی‌اپ‌ها', home: 'خانه', discover: 'کشف اپ‌ها', categories: 'دسته‌بندی‌ها',
      charts: 'جدول برترین‌ها', trending: 'پرطرفدارها', rankings: 'رتبه‌بندی‌ها', guides: 'راهنماها', finder: 'پیدا کن', trustPage: 'چارچوب اعتماد',
      trust: 'اعتماد و امنیت', scamCheck: 'بررسی کلاهبرداری', about: 'درباره مینی‌بازار',
      privacy: 'حریم خصوصی', contact: 'تماس با ما', rules: 'قوانین',
      developers: 'توسعه‌دهندگان', submit: 'ثبت اپ', myApps: 'اپ‌های من', promote: 'ارتقای اپ', audit: 'بررسی امنیتی اپ',
      account: 'حساب کاربری', wishlist: 'علاقه‌مندی‌ها', profile: 'پروفایل / ورود',
    },
    ar: {
      menu: 'القائمة', close: 'إغلاق القائمة',
      miniApps: 'التطبيقات المصغرة', home: 'الرئيسية', discover: 'اكتشاف التطبيقات', categories: 'التصنيفات',
      charts: 'جدول الأفضل', trending: 'الرائج', rankings: 'الترتيبات', guides: 'الأدلة', finder: 'الباحث', trustPage: 'إطار الثقة',
      trust: 'الثقة والأمان', scamCheck: 'فحص الاحتيال', about: 'حول ميني بازار',
      privacy: 'الخصوصية', contact: 'اتصل بنا', rules: 'القواعد',
      developers: 'المطورون', submit: 'إضافة تطبيق', myApps: 'تطبيقاتي', promote: 'ترقية التطبيق', audit: 'تدقيق أمن التطبيق',
      account: 'الحساب', wishlist: 'المفضلة', profile: 'الملف الشخصي / تسجيل الدخول',
    },
    en: {
      menu: 'Menu', close: 'Close menu',
      miniApps: 'Mini Apps', home: 'Home', discover: 'Discover apps', categories: 'Categories',
      charts: 'Top charts', trending: 'Trending', rankings: 'Rankings', guides: 'Guides', finder: 'Finder', trustPage: 'Trust Framework',
      trust: 'Trust & Safety', scamCheck: 'Scam Check', about: 'About MiniBazaar',
      privacy: 'Privacy', contact: 'Contact us', rules: 'Rules',
      developers: 'Developers', submit: 'Submit app', myApps: 'My apps', promote: 'Promote app', audit: 'App security audit',
      account: 'Account', wishlist: 'Wishlist', profile: 'Profile / Sign in',
    },
  };
  const L = labels[locale];
  return [
    {
      title: L.miniApps,
      links: [
        { href: lp('/'), label: L.home },
        { href: lp('/search'), label: L.discover },
        { href: lp('/browse'), label: L.categories },
        { href: lp('/charts'), label: L.charts },
        { href: lp('/trending'), label: L.trending },
        { href: lp('/rankings'), label: L.rankings },
        { href: lp('/guides'), label: L.guides },
        { href: lp('/finder'), label: L.finder },
      ],
    },
    {
      title: L.trust,
      links: [
        { href: lp('/trust'), label: L.trustPage },
        { href: lp('/scam-check'), label: L.scamCheck },
        { href: lp('/about'), label: L.about },
        { href: lp('/privacy'), label: L.privacy },
        { href: lp('/contact'), label: L.contact },
        { href: lp('/rules'), label: L.rules },
      ],
    },
    {
      title: L.developers,
      links: [
        { href: lp('/submit'), label: L.submit },
        { href: lp('/my-apps'), label: L.myApps },
        { href: lp('/promote'), label: L.promote },
        { href: lp('/audit'), label: L.audit },
      ],
    },
    {
      title: L.account,
      links: [
        { href: lp('/wishlist'), label: L.wishlist },
        { href: lp('/account'), label: L.profile },
      ],
    },
  ];
}

export function HamburgerMenu() {
  const { locale, lp } = useI18n();
  const [open, setOpen] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('menu') === 'open',
  );
  const [expanded, setExpanded] = useState<number>(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const groups = buildGroups(locale, lp);
  const menuLabel = locale === 'fa' ? 'منو' : locale === 'ar' ? 'القائمة' : 'Menu';
  const closeLabel = locale === 'fa' ? 'بستن منو' : locale === 'ar' ? 'إغلاق القائمة' : 'Close menu';

  // ?menu=open is a one-shot deep link (share/screenshot), not
  // state: strip it from the URL so refresh/back do not reopen the
  // drawer and the param never leaks into copied links.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('menu')) {
      url.searchParams.delete('menu');
      window.history.replaceState(window.history.state, '', url);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    // Background is inert while the modal drawer is open: keyboard
    // and assistive tech cannot reach the page behind it (the Tab
    // trap below remains as a fallback for older engines).
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    const previousOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Lift inert first or the refocus target is still inert.
        document.getElementById('root')?.removeAttribute('inert');
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      root?.removeAttribute('inert');
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="hamburger-btn"
        aria-label={menuLabel}
        aria-expanded={open}
        aria-controls="hamburger-drawer"
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
      </button>

      {open && createPortal(
        <>
          <div className="hamburger-overlay" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside ref={drawerRef} id="hamburger-drawer" className="hamburger-drawer" role="dialog" aria-modal="true" aria-label={menuLabel}>
            <div className="hamburger-drawer-head">
              <strong>{menuLabel}</strong>
              <button
                ref={closeRef}
                type="button"
                className="hamburger-close"
                aria-label={closeLabel}
                onClick={() => {
                  document.getElementById('root')?.removeAttribute('inert');
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
              >
                ×
              </button>
            </div>
            <nav className="hamburger-nav">
              {groups.map((group, index) => {
                const isOpen = expanded === index;
                return (
                  <div className="hamburger-group" key={group.title}>
                    <button
                      type="button"
                      className="hamburger-group-btn"
                      aria-expanded={isOpen}
                      aria-controls={`hamburger-submenu-${index}`}
                      onClick={() => setExpanded(isOpen ? -1 : index)}
                    >
                      <span>{group.title}</span>
                      <span className={isOpen ? 'hamburger-chevron open' : 'hamburger-chevron'} aria-hidden="true">▾</span>
                    </button>
                    {isOpen && (
                      <ul className="hamburger-submenu" id={`hamburger-submenu-${index}`}>
                        {group.links.map((link) => (
                          <li key={link.href + link.label}>
                            <Link to={link.href} onClick={() => setOpen(false)}>{link.label}</Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </nav>
          </aside>
        </>,
        document.body,
      )}
    </>
  );
}
