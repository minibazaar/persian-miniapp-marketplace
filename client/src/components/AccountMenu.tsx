import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { Avatar, useAuth } from '../lib/auth';

/**
 * Play-style account control in the header (logical end): a Sign in
 * button when signed out; the profile avatar opening an account menu
 * (name/email header, My account, My apps, Wishlist, Settings,
 * Sign out) when signed in.
 */
export function AccountMenu() {
  const { t, lp } = useI18n();
  const { user, loading, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (loading) {
    // Reserve the exact box the resolved control will occupy so the
    // sign-in button / avatar does not pop in and shift the header.
    // A local hint from the last session picks avatar-sized vs
    // sign-in-sized; the placeholder itself is inert and hidden
    // from assistive tech.
    let wasSignedIn = false;
    try {
      wasSignedIn = window.localStorage.getItem('minibazaar-signed-in') === '1';
    } catch {
      /* storage unavailable */
    }
    if (wasSignedIn) {
      return <span className="account-menu-loading account-menu-loading-avatar" aria-hidden="true" />;
    }
    return (
      <span className="header-signin account-menu-loading" aria-hidden="true">
        <svg className="header-signin-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="8" r="3.6" />
          <path d="M4.5 20c1.2-3.4 4-5 7.5-5s6.3 1.6 7.5 5" />
        </svg>
        <span className="header-signin-label">{t('nav.signIn')}</span>
      </span>
    );
  }

  if (!user) {
    return (
      <Link className="header-signin" to={lp('/signin')} aria-label={t('nav.signIn')}>
        <svg className="header-signin-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="8" r="3.6" />
          <path d="M4.5 20c1.2-3.4 4-5 7.5-5s6.3 1.6 7.5 5" />
        </svg>
        <span className="header-signin-label">{t('nav.signIn')}</span>
      </Link>
    );
  }

  const displayName = user.displayName || user.username || user.email || t('nav.account');
  const close = () => setOpen(false);

  return (
    <div className="account-menu" ref={rootRef}>
      <button
        type="button"
        className="account-avatar-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.accountMenu')}
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar user={user} size={38} />
      </button>
      {open ? (
        <div className="account-dropdown" role="menu">
          <div className="account-dropdown-head">
            <Avatar user={user} size={48} />
            <div className="account-dropdown-id">
              <strong>{displayName}</strong>
              {user.email ? <small dir="ltr">{user.email}</small> : null}
              {user.username ? <small dir="ltr">@{user.username}</small> : null}
            </div>
          </div>
          <Link role="menuitem" className="account-menu-item" to={lp('/account')} onClick={close}>
            {t('nav.myAccount')}
          </Link>
          <Link role="menuitem" className="account-menu-item" to={lp('/my-apps')} onClick={close}>
            {t('nav.myApps')}
          </Link>
          <Link role="menuitem" className="account-menu-item" to={lp('/wishlist')} onClick={close}>
            {t('nav.wishlist')}
          </Link>
          <Link role="menuitem" className="account-menu-item" to={lp('/settings')} onClick={close}>
            {t('nav.settings')}
          </Link>
          <button
            type="button"
            role="menuitem"
            className="account-menu-item account-menu-signout"
            onClick={() => {
              close();
              void signOut().then(() => navigate(lp('/')));
            }}
          >
            {t('nav.signOut')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
