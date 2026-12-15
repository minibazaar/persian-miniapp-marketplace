import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import {
  ApiError,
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
  const { t, locale } = useI18n();
  const { config, loading, applySession } = useAuth();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [emailMode, setEmailMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const googleRef = useRef<HTMLDivElement>(null);
  const [telegramWidgetReady, setTelegramWidgetReady] = useState(false);
  const [telegramWidgetFailed, setTelegramWidgetFailed] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const telegramRef = useRef<HTMLDivElement>(null);
  const inTelegram = getTelegramInitData() !== null;

  const finish = async (run: () => Promise<{ user: Parameters<typeof applySession>[0] }>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await run();
      await applySession(result.user);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('account.errorGeneric'));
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
    telegramRef.current.replaceChildren(script);
    // The widget script injects an iframe; if it never lands
    // (blocked script, BotFather domain not set), swap the empty
    // box for a direct bot link instead of leaving a blank frame.
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (telegramRef.current?.querySelector('iframe')) {
        setTelegramWidgetReady(true);
        window.clearInterval(timer);
      } else if (Date.now() - started > 6000) {
        setTelegramWidgetFailed(true);
        window.clearInterval(timer);
      }
    }, 300);
    return () => {
      window.onTelegramAuth = undefined;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, inTelegram, locale]);

  // Google Identity Services button (lazy: the script loads only here).
  useEffect(() => {
    if (!config?.googleClientId || !googleRef.current) return;
    let cancelled = false;
    loadScript('https://accounts.google.com/gsi/client')
      .then(() => {
        if (cancelled || !window.google || !googleRef.current) return;
        window.google.accounts.id.initialize({
          client_id: config.googleClientId,
          callback: (response: { credential?: string }) => {
            if (response.credential) {
              void finish(() => loginWithGoogle(response.credential as string));
            }
          },
        });
        setGoogleReady(true);
        window.google.accounts.id.renderButton(googleRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          // Never wider than the slot (a fixed 320px clips inside the
          // sign-in card on narrow phones).
          width: Math.min(320, googleRef.current.clientWidth || 320),
          locale: locale === 'fa' ? 'fa' : locale,
        });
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
      setError(err instanceof ApiError ? err.message : t('account.errorGeneric'));
      setBusy(false);
    }
  };

  const submitEmail = (event: React.FormEvent) => {
    event.preventDefault();
    void finish(() =>
      emailMode === 'register'
        ? registerWithEmail(email, password, displayName)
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
      setError(err instanceof ApiError ? err.message : t('account.errorGeneric'));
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
            ref={telegramRef}
            aria-label={t('account.withTelegram')}
            aria-busy={!telegramWidgetReady}
          >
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
            required
            dir="ltr"
          />
        </label>
        <label>
          <span>{t('account.password')}</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'}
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
