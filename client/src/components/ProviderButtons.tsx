import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import {
  loginWithApple,
  loginWithEmail,
  loginWithGoogle,
  loginWithTelegramWidget,
  registerWithEmail,
  requestMagicLink,
} from '../lib/api';
import { getTelegramInitData } from '../lib/telegram';
import { loginWithTelegramInitData } from '../lib/api';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: Record<string, unknown>) => void;
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
    AppleID?: {
      auth: {
        init: (options: Record<string, unknown>) => void;
        signIn: () => Promise<{
          authorization: { id_token: string };
          user?: { name?: { firstName?: string; lastName?: string } };
        }>;
      };
    };
    onTelegramAuth?: (user: Record<string, unknown>) => void;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`script load failed: ${src}`));
    document.head.appendChild(script);
  });
}

/**
 * Play-style provider sign-in block: Telegram (widget / in-app),
 * Google (GIS, lazy-loaded), Apple (when configured), email
 * (password + optional magic link). Used on the sign-in page and
 * for account linking on the account page; the server links the
 * identity when a session already exists.
 */
export function ProviderButtons({ onDone }: { onDone: () => void }) {
  const { t, locale, errorMessage } = useI18n();
  const { config, loading, applySession, user } = useAuth();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [emailMode, setEmailMode] = useState<'login' | 'register'>('login');
  // Prefill the account email when linking/rotating from the
  // account page: the server refuses a different email for an
  // account that already has one.
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const googleRef = useRef<HTMLDivElement>(null);
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const [telegramWidgetReady, setTelegramWidgetReady] = useState(false);
  const [telegramWidgetFailed, setTelegramWidgetFailed] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const telegramRef = useRef<HTMLDivElement>(null);
  const inTelegram = getTelegramInitData() !== null;
  // Signed in with an existing password: the register form is a
  // password rotation, and the server requires the current
  // password (current_password_required) before replacing it.
  const rotatingPassword = Boolean(user?.hasPassword);

  const finish = async (run: () => Promise<{ user: Parameters<typeof applySession>[0] }>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await run();
      await applySession(result.user);
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'account.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  // Telegram Login Widget (web only; inside Telegram the button below
  // uses the verified initData instead).
  useEffect(() => {
    if (inTelegram || !config?.telegramLoginEnabled || !telegramRef.current) return;
    window.onTelegramAuth = (user) => {
      void finish(() => loginWithTelegramWidget(user));
    };
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.async = true;
    script.setAttribute('data-telegram-login', config.telegramBotUsername);
    script.setAttribute('data-size', 'large');
    script.setAttribute('data-radius', '12');
    script.setAttribute('data-lang', locale);
    script.setAttribute('data-onauth', 'onTelegramAuth(user)');
    script.setAttribute('data-request-access', 'write');
    setTelegramWidgetReady(false);
    setTelegramWidgetFailed(false);
    telegramRef.current.replaceChildren(script);
    // The widget script injects an iframe; if it never lands
    // (blocked script, BotFather domain not set), swap the empty
    // box for a direct bot link instead of leaving a blank frame.
    const started = Date.now();
    const timer = window.setInterval(() => {
      const frame = telegramRef.current?.querySelector('iframe');
      const rect = frame?.getBoundingClientRect();
      // An iframe element alone is not success: the fa widget can
      // land as a zero-size/blank frame. Only a visibly sized frame
      // clears the labelled loading placeholder; otherwise the
      // direct bot-link fallback replaces the empty box.
      if (frame && rect && rect.width >= 120 && rect.height >= 30) {
        setTelegramWidgetReady(true);
        window.clearInterval(timer);
      } else if (Date.now() - started > 5000) {
        setTelegramWidgetFailed(true);
        window.clearInterval(timer);
      }
    }, 250);
    return () => {
      window.onTelegramAuth = undefined;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, inTelegram, locale]);

  // Google Identity Services button (lazy: the script loads only here).
  useEffect(() => {
    if (!config?.googleClientId || !googleRef.current || !googleButtonRef.current) return;
    let cancelled = false;
    setGoogleReady(false);
    loadScript('https://accounts.google.com/gsi/client')
      .then(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
      .then(() => {
        if (cancelled || !window.google || !googleRef.current || !googleButtonRef.current) return;
        window.google.accounts.id.initialize({
          client_id: config.googleClientId,
          callback: (response: { credential?: string }) => {
            if (response.credential) {
              void finish(() => loginWithGoogle(response.credential as string));
            }
          },
        });
        googleButtonRef.current.replaceChildren();
        window.google.accounts.id.renderButton(googleButtonRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          // Never wider than the slot (a fixed 320px clips inside the
          // sign-in card on narrow phones).
          width: Math.max(200, Math.min(320, Math.floor(googleRef.current.clientWidth || 320))),
          locale: locale === 'fa' ? 'fa' : locale,
        });
        // Clear the spinner only after GIS has actually inserted
        // its iframe; setting ready before renderButton overlapped
        // the placeholder and the button.
        const started = Date.now();
        const timer = window.setInterval(() => {
          if (cancelled || googleButtonRef.current?.querySelector('iframe')) {
            if (!cancelled) setGoogleReady(true);
            window.clearInterval(timer);
          } else if (Date.now() - started > 5000) {
            window.clearInterval(timer);
          }
        }, 150);
      })
      .catch(() => {
        /* Google button simply stays absent */
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, locale]);

  const appleSignIn = async () => {
    if (!config?.appleClientId) return;
    setBusy(true);
    setError('');
    try {
      await loadScript(
        'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js',
      );
      window.AppleID?.auth.init({
        clientId: config.appleClientId,
        scope: 'name email',
        redirectURI: `${window.location.origin}/signin`,
        usePopup: true,
      });
      const result = await window.AppleID?.auth.signIn();
      if (!result) throw new Error('apple sign-in failed');
      const name = [result.user?.name?.firstName, result.user?.name?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim();
      await finish(() => loginWithApple(result.authorization.id_token, name || undefined));
    } catch (err) {
      setError(errorMessage(err, 'account.errorGeneric'));
      setBusy(false);
    }
  };

  const submitEmail = (event: React.FormEvent) => {
    event.preventDefault();
    void finish(() =>
      emailMode === 'register'
        ? registerWithEmail(
            email,
            password,
            displayName,
            rotatingPassword ? currentPassword : undefined,
          )
        : loginWithEmail(email, password),
    );
  };

  const sendMagic = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await requestMagicLink(email, locale);
      setNotice(t('account.magicSent'));
    } catch (err) {
      setError(errorMessage(err, 'account.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const telegramUnavailable = !inTelegram && !loading && !config?.telegramLoginEnabled;

  return (
    <div className="provider-buttons">
      {/* Errors surface at the top, next to the provider buttons that
          produced them — not below the email form. */}
      {notice ? <p className="form-notice" role="status">{notice}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}

      {/* Telegram is the primary sign-in path: first, framed, and
          labelled as the fastest option. */}
      <div className="telegram-primary">
        <p className="telegram-primary-title">{t('account.telegramFastest')}</p>
        {inTelegram ? (
          <button
            type="button"
            className="button button-telegram button-block"
            disabled={busy}
            onClick={() => {
              const initData = getTelegramInitData();
              if (initData) void finish(() => loginWithTelegramInitData(initData));
            }}
          >
            {t('account.withTelegram')}
          </button>
        ) : telegramUnavailable ? (
          <p className="provider-note">{t('account.telegramUnavailable')}</p>
        ) : telegramWidgetFailed && config?.telegramBotUsername ? (
          <a
            className="provider-slot-fallback"
            href={`https://t.me/${config.telegramBotUsername}`}
            target="_blank"
            rel="noreferrer"
          >
            {t('account.withTelegram')}
          </a>
        ) : (
          <div
            className="telegram-widget-slot"
            aria-label={t('account.withTelegram')}
            aria-busy={!telegramWidgetReady}
          >
            <div className="provider-widget-inner" ref={telegramRef} />
            {!telegramWidgetReady ? (
              <span className="provider-slot-loading" role="status">
                <span className="spinner spinner-small" aria-hidden="true" />
                {t('account.withTelegram')}
              </span>
            ) : null}
          </div>
        )}
      </div>

      {/* Reserve the Google slot while the auth config is still
          loading: swapping the "coming soon" note for the button
          when config lands shifted the whole form. */}
      {!config ? (
        <div className="google-button-slot" aria-busy="true">
          <span className="provider-slot-loading" role="status">
            <span className="spinner spinner-small" aria-hidden="true" />
            {t('account.withGoogle')}
          </span>
        </div>
      ) : config.googleClientId ? (
        <div className="google-button-slot" ref={googleRef} aria-busy={!googleReady}>
          <div className="provider-widget-inner" ref={googleButtonRef} />
          {!googleReady ? (
            <span className="provider-slot-loading" role="status">
              <span className="spinner spinner-small" aria-hidden="true" />
              {t('account.withGoogle')}
            </span>
          ) : null}
        </div>
      ) : (
        <p className="provider-note">{t('account.googleSoon')}</p>
      )}

      {config?.appleClientId ? (
        <button type="button" className="button button-apple button-block" disabled={busy} onClick={() => void appleSignIn()}>
          {t('account.withApple')}
        </button>
      ) : null}

      <div className="signin-divider" role="separator">
        <span>{t('account.orEmail')}</span>
      </div>

      <form className="email-auth-form" onSubmit={submitEmail}>
        {emailMode === 'register' ? (
          <label>
            <span>{t('account.displayName')}</span>
            <input
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoComplete="name"
              placeholder={t('account.displayNamePlaceholder')}
              maxLength={120}
            />
          </label>
        ) : null}
        <label>
          <span>{t('account.email')}</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            placeholder={t('account.emailPlaceholder')}
            required
            dir="ltr"
          />
        </label>
        {emailMode === 'register' && rotatingPassword ? (
          <label>
            <span>{t('account.currentPassword')}</span>
            <input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
              placeholder={t('account.currentPasswordPlaceholder')}
              required
              dir="ltr"
            />
          </label>
        ) : null}
        <label>
          <span>
            {emailMode === 'register' && rotatingPassword
              ? t('account.newPassword')
              : t('account.password')}
          </span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'}
            placeholder={
              emailMode === 'register' && rotatingPassword
                ? t('account.newPasswordPlaceholder')
                : t('account.passwordPlaceholder')
            }
            required
            minLength={8}
            dir="ltr"
          />
        </label>
        <button type="submit" className="button button-secondary button-block" disabled={busy}>
          {emailMode === 'register' ? t('account.register') : t('account.signIn')}
        </button>
        <div className="email-auth-links">
          <button
            type="button"
            className="link-button"
            onClick={() => setEmailMode(emailMode === 'register' ? 'login' : 'register')}
          >
            {emailMode === 'register' ? t('account.haveAccount') : t('account.noAccount')}
          </button>
          {config?.magicLinkEnabled ? (
            <button type="button" className="link-button" disabled={busy || !email} onClick={() => void sendMagic()}>
              {t('account.magicLink')}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
