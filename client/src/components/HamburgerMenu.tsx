import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n, type Locale } from '../i18n';

/**
 * Site-wide hamburger menu (user order 13 Dec 2026): button pinned to
 * the top-LEFT corner in every locale (including RTL), opening a
 * drawer with grouped, expandable (کشویی) submenus covering the main
 * sections. The static AI Tools pages load the twin implementation in
 * public/hamburger-menu.js — keep labels/links in sync.
 */

type MenuLink = { href: string; label: string };
type MenuGroup = { title: string; links: MenuLink[] };

const AI_HUB: Record<Locale, string> = {
  fa: '/ai-tools/fa/',
  ar: '/ar/ai-tools/',
  en: '/ai-tools/',
};

function buildGroups(locale: Locale, lp: (path: string) => string): MenuGroup[] {
  const ai = AI_HUB[locale];
  const labels: Record<Locale, Record<string, string>> = {
    fa: {
      menu: 'منو', close: 'بستن منو',
      miniApps: 'مینی‌اپ‌ها', home: 'خانه', discover: 'کشف اپ‌ها', categories: 'دسته‌بندی‌ها',
      charts: 'جدول برترین‌ها', trending: 'پرطرفدارها', rankings: 'رتبه‌بندی‌ها', guides: 'راهنماها', finder: 'پیدا کن', trustPage: 'چارچوب اعتماد',
      aiTools: 'ابزارهای هوش مصنوعی', aiHub: 'همه ابزارهای AI', aiWriting: 'نوشتن', aiImage: 'تصویر',
      aiVideo: 'ویدیو', aiAudio: 'صدا', aiCoding: 'کدنویسی', aiProductivity: 'بهره‌وری', aiGuides: 'راهنماهای AI',
      trust: 'اعتماد و امنیت', scamCheck: 'بررسی کلاهبرداری', about: 'درباره مینی‌بازار',
      privacy: 'حریم خصوصی', contact: 'تماس با ما', rules: 'قوانین',
      developers: 'توسعه‌دهندگان', submit: 'ثبت اپ', myApps: 'اپ‌های من', promote: 'ارتقای اپ', audit: 'بررسی امنیتی اپ',
      account: 'حساب کاربری', wishlist: 'علاقه‌مندی‌ها', profile: 'پروفایل / ورود',
    },
    ar: {
      menu: 'القائمة', close: 'إغلاق القائمة',
      miniApps: 'التطبيقات المصغرة', home: 'الرئيسية', discover: 'اكتشاف التطبيقات', categories: 'التصنيفات',
      charts: 'جدول الأفضل', trending: 'الرائج', rankings: 'الترتيبات', guides: 'الأدلة', finder: 'الباحث', trustPage: 'إطار الثقة',
      aiTools: 'أدوات الذكاء الاصطناعي', aiHub: 'كل أدوات الذكاء الاصطناعي', aiWriting: 'الكتابة', aiImage: 'الصور',
      aiVideo: 'الفيديو', aiAudio: 'الصوت', aiCoding: 'البرمجة', aiProductivity: 'الإنتاجية', aiGuides: 'أدلة الذكاء الاصطناعي',
      trust: 'الثقة والأمان', scamCheck: 'فحص الاحتيال', about: 'حول ميني بازار',
      privacy: 'الخصوصية', contact: 'اتصل بنا', rules: 'القواعد',
      developers: 'المطورون', submit: 'إضافة تطبيق', myApps: 'تطبيقاتي', promote: 'ترقية التطبيق', audit: 'تدقيق أمن التطبيق',
      account: 'الحساب', wishlist: 'المفضلة', profile: 'الملف الشخصي / تسجيل الدخول',
    },
    en: {
      menu: 'Menu', close: 'Close menu',
      miniApps: 'Mini Apps', home: 'Home', discover: 'Discover apps', categories: 'Categories',
      charts: 'Top charts', trending: 'Trending', rankings: 'Rankings', guides: 'Guides', finder: 'Finder', trustPage: 'Trust Framework',
      aiTools: 'AI Tools', aiHub: 'All AI tools', aiWriting: 'Writing', aiImage: 'Image',
      aiVideo: 'Video', aiAudio: 'Audio', aiCoding: 'Coding', aiProductivity: 'Productivity', aiGuides: 'AI guides',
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
      title: L.aiTools,
      links: [
        { href: ai, label: L.aiHub },
        { href: `${ai}#writing`, label: L.aiWriting },
        { href: `${ai}#image`, label: L.aiImage },
        { href: `${ai}#video`, label: L.aiVideo },
        { href: `${ai}#audio`, label: L.aiAudio },
        { href: `${ai}#coding`, label: L.aiCoding },
        { href: `${ai}#productivity`, label: L.aiProductivity },
        { href: `${ai}guides/free-ai-tools-no-credit-card/`, label: L.aiGuides },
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
  const groups = buildGroups(locale, lp);
  const menuLabel = locale === 'fa' ? 'منو' : locale === 'ar' ? 'القائمة' : 'Menu';
  const closeLabel = locale === 'fa' ? 'بستن منو' : locale === 'ar' ? 'إغلاق القائمة' : 'Close menu';

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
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

      {open && (
        <>
          <div className="hamburger-overlay" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside id="hamburger-drawer" className="hamburger-drawer" aria-label={menuLabel}>
            <div className="hamburger-drawer-head">
              <strong>{menuLabel}</strong>
              <button
                ref={closeRef}
                type="button"
                className="hamburger-close"
                aria-label={closeLabel}
                onClick={() => {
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
                      onClick={() => setExpanded(isOpen ? -1 : index)}
                    >
                      <span>{group.title}</span>
                      <span className={isOpen ? 'hamburger-chevron open' : 'hamburger-chevron'} aria-hidden="true">▾</span>
                    </button>
                    {isOpen && (
                      <ul className="hamburger-submenu">
                        {group.links.map((link) => (
                          <li key={link.href + link.label}>
                            {link.href.startsWith('/ai-tools') || link.href.startsWith('/ar/ai-tools') ? (
                              <a href={link.href} onClick={() => setOpen(false)}>{link.label}</a>
                            ) : (
                              <Link to={link.href} onClick={() => setOpen(false)}>{link.label}</Link>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </nav>
          </aside>
        </>
      )}
    </>
  );
}
