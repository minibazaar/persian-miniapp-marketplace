import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ProviderButtons } from '../components/ProviderButtons';
import { useI18n } from '../i18n';
import { useAuth, useNoIndex } from '../lib/auth';
import { verifyMagicLink } from '../lib/api';

/**
 * Strict ?next= validation: same-site absolute paths only. Rejects
 * protocol-relative (//host), backslash tricks (/\host, which
 * browsers normalize to //host), schemes, whitespace/control
 * characters, and sign-in loops. Anything else falls back to the
 * account page — never an open redirect after authentication.
 */
export function safeNextPath(next: string | null): string | null {
  if (!next || next.length > 512) return null;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(next)) return null;
  if (/^\/(ar\/|en\/)?signin(\/|\?|#|$)/.test(next)) return null;
  try {
    const url = new URL(next, 'https://minibazaar.app');
    if (url.origin !== 'https://minibazaar.app') return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** Play-style sign-in page. Handles ?magic= links and ?next= returns. */
export function SignInPage() {
  const { t, lp, errorMessage } = useI18n();
  const { user, loading, applySession } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [magicError, setMagicError] = useState('');
  useNoIndex();

  const next = params.get('next');
  const destination = safeNextPath(next) ?? lp('/account');

  useEffect(() => {
    const token = params.get('magic');
    if (!token) return;
    let cancelled = false;
    verifyMagicLink(token)
      .then(async (result) => {
        if (cancelled) return;
        await applySession(result.user);
        navigate(destination, { replace: true });
      })
      .catch((err) => {
        if (!cancelled) {
          setMagicError(errorMessage(err, 'account.magicInvalid'));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loading && user && !params.get('magic')) {
      navigate(destination, { replace: true });
    }
  }, [loading, user, destination, navigate, params]);

  return (
    <main className="container page-main">
      <section className="signin-card">
        <h1>{t('account.signInTitle')}</h1>
        <p className="signin-subtitle">{t('account.signInSubtitle')}</p>
        {magicError ? <p className="form-error" role="alert">{magicError}</p> : null}
        <ProviderButtons onDone={() => navigate(destination, { replace: true })} />
        <p className="signin-terms">
          {t('account.termsNote')}{' '}
          <Link to={lp('/rules')}>{t('footer.rules')}</Link>
        </p>
      </section>
    </main>
  );
}
