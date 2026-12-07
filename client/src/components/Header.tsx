import { Link, NavLink } from 'react-router-dom';

const links = [
  { to: '/', label: 'خانه', icon: '⌂' },
  { to: '/search', label: 'کشف اپ', icon: '⌕' },
  { to: '/submit', label: 'ثبت اپ', icon: '＋' },
  { to: '/my-apps', label: 'اپ‌های من', icon: '✎' },
  { to: '/promote', label: 'ارتقای اپ', icon: '★' },
  { to: '/scam-check', label: 'بررسی کلاهبرداری', icon: '🛡️' },
  { to: '/about', label: 'درباره', icon: '؟' },
];

export function Header() {
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <Link className="brand" to="/" aria-label="مینی‌بازار — خانه">
            <span className="brand-mark" aria-hidden="true">م</span>
            <span className="brand-text">
              <strong>مینی‌بازار</strong>
              <small>بازار مینی‌اپ‌های فارسی تلگرام</small>
            </span>
          </Link>

          <nav className="desktop-nav" aria-label="ناوبری اصلی">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.to === '/'}
                className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
              >
                {link.label}
              </NavLink>
            ))}
          </nav>

          <Link className="header-cta" to="/submit">
            اپت را ثبت کن
          </Link>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="ناوبری موبایل">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.to === '/'}
            className={({ isActive }) => (isActive ? 'mobile-nav-link active' : 'mobile-nav-link')}
          >
            <span aria-hidden="true">{link.icon}</span>
            <small>{link.label}</small>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
