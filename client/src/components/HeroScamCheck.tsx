import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { ApiError, postScamCheck } from '../lib/api';
import { formatNumber } from '../lib/format';
import type { CheckVerdict, ScamCheckV2 } from '../types';

const VERDICT_COLOR: Record<CheckVerdict, string> = {
  'no-known-reports': '#64748b',
  'risk-indicators': '#d97706',
  'confirmed-scam': '#dc2626',
};

/**
 * Above-the-fold scam check on the home hero (workstream A): paste a
 * Telegram username or t.me link, get the verdict inline — risk
 * score, green-check status and impersonation signals — with a link
 * to the full /check/<slug> result. Uses the same POST /api/scam-check
 * as the dedicated page; no navigation needed for the first answer.
 */
export function HeroScamCheck() {
  const { t, lp, locale, has, errorMessage } = useI18n();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScamCheckV2 | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) {
      setError(t('scam.errUsername'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      setResult(await postScamCheck(value));
    } catch (err) {
      setResult(null);
      if (err instanceof ApiError && err.code === 'not_telegram_link') {
        setError(t('scam.errNotTelegram'));
      } else if (err instanceof ApiError && err.code === 'invalid_username') {
        setError(t('scam.errInvalid'));
      } else {
        setError(errorMessage(err, 'scam.errCheck'));
      }
    } finally {
      setBusy(false);
    }
  }

  const verdictColor = result ? VERDICT_COLOR[result.verdict] ?? VERDICT_COLOR['no-known-reports'] : '';
  const topFactors = result
    ? [...result.factors]
        .sort((a, b) => ({ danger: 0, warn: 1, info: 2 })[a.severity] - ({ danger: 0, warn: 1, info: 2 })[b.severity])
        .slice(0, 2)
    : [];

  return (
    <section className="hero-scam" aria-labelledby="hero-scam-title">
      <h2 id="hero-scam-title" className="hero-scam-title">
        <span aria-hidden="true">🛡️</span> {t('home.scamTitle')}
      </h2>
      <p className="hero-scam-text">{t('home.scamText')}</p>
      {!result && <p className="hero-scam-sample">{t('home.scamSample')}</p>}
      <form className="hero-scam-form" onSubmit={handleSubmit} role="search">
        <label className="sr-only" htmlFor="hero-scam-input">
          {t('scam.anyInputLabel')}
        </label>
        <input
          id="hero-scam-input"
          dir="ltr"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t('home.scamPlaceholder')}
          autoComplete="off"
        />
        <button type="submit" disabled={busy}>
          {busy ? t('scam.checking') : t('scam.check')}
        </button>
      </form>

      {error && (
        <p className="hero-scam-error" role="alert">
          {error}
        </p>
      )}

      {result && (
        <div className="hero-scam-result" role="status" style={{ borderColor: verdictColor }}>
          <div className="hero-scam-verdict">
            <strong style={{ color: verdictColor }}>{t(`check.verdict.${result.verdict}` as MessageKey)}</strong>
            <span>
              {t('check.riskScore')}: <strong style={{ color: verdictColor }}>{formatNumber(locale, result.score)}</strong>
              /100
            </span>
          </div>
          <ul className="hero-scam-signals">
            <li>
              {result.catalogMatch
                ? result.catalogMatch.greenCheck
                  ? `✅ ${t('home.scamGreenYes')}`
                  : `⚠️ ${t('home.scamGreenNo')}`
                : `ℹ️ ${t('home.scamNotListed')}`}
            </li>
            {result.impersonation && (
              <li>⚠️ {t('home.scamImpersonation', { target: `@${result.impersonation.similarTo}` })}</li>
            )}
            {topFactors.map((factor, index) => {
              const key = `check.factor.${factor.id}` as MessageKey;
              return <li key={`${factor.id}-${index}`}>{has(key) ? t(key) : factor.detail}</li>;
            })}
          </ul>
          <Link className="hero-scam-full" to={lp(`/check/${encodeURIComponent(result.slug)}`)}>
            {t('home.scamFullResult')} ←
          </Link>
        </div>
      )}
    </section>
  );
}
