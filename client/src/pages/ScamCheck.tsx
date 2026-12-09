import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { checkScam } from '../lib/api';
import type { ScamCheckResult } from '../types';

const statusCopy: Record<ScamCheckResult['status'], { icon: string; titleKey: MessageKey }> = {
  verified: { icon: '✓', titleKey: 'scam.verifiedTitle' },
  warning: { icon: '⚠', titleKey: 'scam.warningTitle' },
  unknown: { icon: '?', titleKey: 'scam.unknownTitle' },
};

export function ScamCheckPage() {
  const { t, lp, errorMessage } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialUsername = searchParams.get('username') ?? '';
  const [username, setUsername] = useState(initialUsername);
  const [result, setResult] = useState<ScamCheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runCheck(value: string) {
    const clean = value.trim();
    if (!clean) {
      setError(t('scam.errUsername'));
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const check = await checkScam(clean);
      setResult(check);
      setSearchParams({ username: check.username });
    } catch (err) {
      setError(errorMessage(err, 'scam.errCheck'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialUsername) void runCheck(initialUsername);
    // Run once for a username supplied in the URL (for example from an app page).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The API returns a Persian verdict message; rebuild it from the
  // structured result so Arabic users see a localized equivalent.
  function scamMessage(check: ScamCheckResult): string {
    if (check.status === 'warning') {
      const reason = check.messageFa.replace(/^برای @\S+ گزارش هشدار ثبت شده است: /, '').replace(/ پیش از پرداخت یا وارد کردن اطلاعات حساس، با احتیاط کامل بررسی کنید\.$/, '');
      return t('scam.msgWarning', { username: check.username, reason });
    }
    if (check.app?.verified) {
      return t('scam.msgVerified', { username: check.username, name: check.app.nameFa });
    }
    if (check.app) {
      return t('scam.msgListed', { username: check.username, name: check.app.nameFa });
    }
    return t('scam.msgUnknown', { username: check.username });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void runCheck(username);
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('scam.kicker')}</span>
        <h1>{t('nav.scamCheck')}</h1>
        <p>{t('scam.subtitle')}</p>
      </div>

      <div className="scam-layout">
        <section className="scam-card">
          <form className="scam-form" onSubmit={handleSubmit}>
            <label htmlFor="scam-username">{t('scam.usernameLabel')}</label>
            <div className="scam-input-row">
              <input
                id="scam-username"
                dir="ltr"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="@username"
              />
              <button className="button button-primary" type="submit" disabled={loading}>
                {loading ? t('scam.checking') : t('scam.check')}
              </button>
            </div>
          </form>

          {error && <div className="notice error" role="alert">{error}</div>}

          {result && (
            <div className={`scam-result ${result.status}`} role="status">
              <span className="scam-result-icon" aria-hidden="true">{statusCopy[result.status].icon}</span>
              <div>
                <h2>{t(statusCopy[result.status].titleKey)}</h2>
                <p dir="ltr">@{result.username}</p>
                <p>{scamMessage(result)}</p>
                {result.app && (
                  <Link to={lp(`/app/${result.app.slug}`)}>{t('scam.viewApp', { name: result.app.nameFa })}</Link>
                )}
              </div>
            </div>
          )}

          <div className="sample-checks">
            <span>{t('scam.tryLabel')}</span>
            <button type="button" onClick={() => { setUsername('grouptoolkitbot'); void runCheck('grouptoolkitbot'); }}>@grouptoolkitbot</button>
            <button type="button" onClick={() => { setUsername('example_scam_bot'); void runCheck('example_scam_bot'); }}>@example_scam_bot</button>
          </div>
        </section>

        <aside className="form-side">
          <h2>{t('scam.tipsTitle')}</h2>
          <ul>
            <li>{t('scam.tip1')}</li>
            <li>{t('scam.tip2')}</li>
            <li>{t('scam.tip3')}</li>
            <li>{t('scam.tip4')}</li>
            <li>{t('scam.tip5')}</li>
          </ul>
          <p>{t('scam.unknownNote')}</p>
          <div className="scam-audit-promo">
            <h3>{t('audit.scamTitle')}</h3>
            <p>{t('audit.scamText')}</p>
            <Link to={lp('/audit')}>{t('audit.scamCta')}</Link>
          </div>
        </aside>
      </div>
    </main>
  );
}
