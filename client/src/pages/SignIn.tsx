import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ProviderButtons } from '../components/ProviderButtons';
import { useI18n } from '../i18n';
import { useAuth, useNoIndex } from '../lib/auth';
import { ApiError, verifyMagicLink } from '../lib/api';

/** Play-style sign-in page. Handles ?magic= links and ?next= returns. */
export function SignInPage() {
  const { t, lp } = useI18n();
  const { user, loading, applySession } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [magicError, setMagicError] = useState('');
  useNoIndex();

  const next = params.get('next');
  const destination = next && next.startsWith('/') && !next.startsWith('//') ? next : lp('/account');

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
          setMagicError(err instanceof ApiError ? err.message : t('account.magicInvalid'));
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
