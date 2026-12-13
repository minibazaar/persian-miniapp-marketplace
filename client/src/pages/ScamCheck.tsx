import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { ApiError, fetchScamStats, fetchScamWarnings, postScamCheck, submitScamReport } from '../lib/api';
import { formatDateLocale, formatNumber } from '../lib/format';
import type { CheckVerdict, ScamReportCategory, ScamStats, ScamWarning } from '../types';

const CATEGORIES: Array<{ value: ScamReportCategory; labelKey: MessageKey }> = [
  { value: 'drainer', labelKey: 'scam.cat.drainer' },
  { value: 'seed-ask', labelKey: 'scam.cat.seedAsk' },
  { value: 'fake-support', labelKey: 'scam.cat.fakeSupport' },
  { value: 'fake-giveaway', labelKey: 'scam.cat.fakeGiveaway' },
  { value: 'impersonation', labelKey: 'scam.cat.impersonation' },
  { value: 'other', labelKey: 'scam.cat.other' },
];

const CATEGORY_LABEL_KEYS: Record<string, MessageKey> = {
  drainer: 'scam.cat.drainer',
  'seed-ask': 'scam.cat.seedAsk',
  'fake-support': 'scam.cat.fakeSupport',
  'fake-giveaway': 'scam.cat.fakeGiveaway',
  impersonation: 'scam.cat.impersonation',
  other: 'scam.cat.other',
};

const VERDICT_KEYS: Record<CheckVerdict, MessageKey> = {
  'no-known-reports': 'check.verdict.no-known-reports',
  'risk-indicators': 'check.verdict.risk-indicators',
  'confirmed-scam': 'check.verdict.confirmed-scam',
};

/** Report API keys on a Telegram username; derive one from any input. */
function reportUsernameFrom(input: string): string {
  const value = input.trim();
  const tme = value.match(/t\.me\/([A-Za-z0-9_]+)/i);
  if (tme) return tme[1];
  return value.replace(/^@/, '');
}

export function ScamCheckPage() {
  const { t, lp, locale, errorMessage } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const legacyUsername = searchParams.get('username') ?? '';
  const reportParam = searchParams.get('report') ?? '';
  const [input, setInput] = useState(legacyUsername);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<ScamWarning[] | null>(null);
  const [stats, setStats] = useState<ScamStats | null>(null);

  const [reportOpen, setReportOpen] = useState(Boolean(reportParam));
  const [reportTarget, setReportTarget] = useState(reportParam);
  const [reportCategory, setReportCategory] = useState<ScamReportCategory>('drainer');
  const [reportDesc, setReportDesc] = useState('');
  const [reportEvidence, setReportEvidence] = useState('');
  const [reportContact, setReportContact] = useState('');
  const [reportState, setReportState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const reportRef = useRef<HTMLFormElement | null>(null);

  async function runCheck(value: string) {
    const clean = value.trim();
    if (!clean) {
      setError(t('scam.errUsername'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await postScamCheck(clean);
      navigate(lp(`/check/${encodeURIComponent(result.slug)}`));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_telegram_link') {
        setError(t('scam.errNotTelegram'));
      } else if (err instanceof ApiError && err.code === 'invalid_username') {
        setError(t('scam.errInvalid'));
      } else {
        setError(errorMessage(err, 'scam.errCheck'));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (legacyUsername) void runCheck(legacyUsername);
    // Run once for a username supplied in the URL (legacy links).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (reportParam) {
      setReportOpen(true);
      setReportTarget(reportParam);
      reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [reportParam]);

  useEffect(() => {
    let cancelled = false;
    fetchScamWarnings()
      .then((list) => {
        if (!cancelled) setWarnings(list);
      })
      .catch(() => {
        if (!cancelled) setWarnings([]);
      });
    fetchScamStats()
      .then((data) => {
        if (!cancelled) setStats(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void runCheck(input);
  }

  function openReport(target: string) {
    setReportTarget(target);
    setReportOpen(true);
    setReportState('idle');
    window.setTimeout(() => reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async function handleReportSubmit(event: FormEvent) {
    event.preventDefault();
    const username = reportUsernameFrom(reportTarget);
    if (!username) {
      setReportState('error');
      return;
    }
    setReportState('sending');
    try {
      await submitScamReport({
        username,
        category: reportCategory,
        description: reportDesc.trim(),
        evidenceUrl: reportEvidence.trim() || undefined,
        reporterContact: reportContact.trim() || undefined,
      });
      setReportState('done');
      setReportDesc('');
      setReportEvidence('');
      setReportContact('');
    } catch {
      setReportState('error');
    }
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('scam.kicker')}</span>
        <h1>{t('nav.scamCheck')}</h1>
        <p>{t('scam.subtitle')}</p>
      </div>

      {stats && (
        <section className="scam-stats-strip" aria-label={t('scam.statsAria')}>
          <div>
            <strong>{formatNumber(locale, stats.checksRun)}</strong>
            <span>{t('scam.statsChecks')}</span>
          </div>
          <div>
            <strong>{formatNumber(locale, stats.scamsFlagged)}</strong>
            <span>{t('scam.statsFlagged')}</span>
          </div>
          <div>
            <strong>{formatNumber(locale, stats.reportsReceived)}</strong>
            <span>{t('scam.statsReports')}</span>
          </div>
        </section>
      )}

      <div className="scam-layout">
        <section className="scam-card">
          <form className="scam-form" onSubmit={handleSubmit}>
            <label htmlFor="scam-input">{t('scam.anyInputLabel')}</label>
            <div className="scam-input-row">
              <input
                id="scam-input"
                dir="ltr"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={t('scam.anyInputPlaceholder')}
              />
              <button className="button button-primary" type="submit" disabled={loading}>
                {loading ? t('scam.checking') : t('scam.check')}
              </button>
            </div>
            <p className="scam-input-hint">{t('scam.anyInputHint')}</p>
          </form>

          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}

          <div className="sample-checks">
            <span>{t('scam.tryLabel')}</span>
            {['grouptoolkitbot', 'grouptoolkitb0t', 'example_scam_bot'].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setInput(sample);
                  void runCheck(sample);
                }}
              >
                @{sample}
              </button>
            ))}
          </div>

          {stats && stats.recentlyFlagged.length > 0 && (
            <section className="recently-flagged" aria-labelledby="recently-flagged-title">
              <h2 id="recently-flagged-title">{t('scam.recentFlaggedTitle')}</h2>
              <p>{t('scam.recentFlaggedNote')}</p>
              <ul>
                {stats.recentlyFlagged.map((item) => (
                  <li key={`${item.slug}-${item.checkedAt}`}>
                    <Link className="flagged-row" to={lp(`/check/${encodeURIComponent(item.slug)}`)}>
                      <span className="flagged-label" dir="ltr">{item.label}</span>
                      <span className={`flagged-verdict verdict-${item.verdict}`}>
                        {t(VERDICT_KEYS[item.verdict] ?? 'check.verdict.no-known-reports')}
                      </span>
                      <small>{formatDateLocale(locale, item.checkedAt)}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="scam-warnings">
            <h2>{t('scam.warningsTitle')}</h2>
            {warnings !== null && warnings.length === 0 && <p>{t('scam.warningsEmpty')}</p>}
            {warnings !== null && warnings.length > 0 && (
              <ul>
                {warnings.map((warning) => (
                  <li key={warning.username}>
                    <div className="scam-warning-head">
                      <span dir="ltr">@{warning.username}</span>
                      <span className="scam-warning-cat">
                        {t(CATEGORY_LABEL_KEYS[warning.category] ?? 'scam.cat.other')}
                      </span>
                    </div>
                    <p>{warning.reason}</p>
                    <small>
                      {formatDateLocale(locale, warning.createdAt)} ·{' '}
                      {t('scam.warningReports', { count: warning.reportCount })}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            <p className="scam-warnings-note">{t('scam.warningsNote')}</p>
          </section>

          <div className="scam-actions">
            <button type="button" className="button button-danger-ghost" onClick={() => openReport(input)}>
              {t('scam.reportBtn')}
            </button>
          </div>

          <p className="appeal-note">
            {t('scam.appealText')}{' '}
            <a
              className="appeal-link"
              href={`mailto:founder@minibazaar.app?subject=${encodeURIComponent(t('scam.appealCta'))}`}
            >
              {t('scam.appealCta')}
            </a>
          </p>

          {reportOpen && (
            <form className="scam-report-form" onSubmit={handleReportSubmit} ref={reportRef}>
              <h3>{t('scam.reportTitle')}</h3>
              <p>{t('scam.reportIntro')}</p>
              <label htmlFor="report-target">{t('scam.reportTarget')}</label>
              <input
                id="report-target"
                dir="ltr"
                required
                value={reportTarget}
                onChange={(event) => setReportTarget(event.target.value)}
                placeholder={t('scam.anyInputPlaceholder')}
              />
              <label htmlFor="report-category">{t('scam.reportCategory')}</label>
              <select
                id="report-category"
                value={reportCategory}
                onChange={(event) => setReportCategory(event.target.value as ScamReportCategory)}
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {t(cat.labelKey)}
                  </option>
                ))}
              </select>
              <label htmlFor="report-desc">{t('scam.reportDesc')}</label>
              <textarea
                id="report-desc"
                rows={4}
                required
                minLength={10}
                maxLength={1000}
                value={reportDesc}
                onChange={(event) => setReportDesc(event.target.value)}
                placeholder={t('scam.reportDescPh')}
              />
              <label htmlFor="report-evidence">{t('scam.reportEvidence')}</label>
              <input
                id="report-evidence"
                dir="ltr"
                type="url"
                value={reportEvidence}
                onChange={(event) => setReportEvidence(event.target.value)}
                placeholder={t('scam.reportEvidencePh')}
              />
              <label htmlFor="report-contact">{t('scam.reportContact')}</label>
              <input
                id="report-contact"
                value={reportContact}
                onChange={(event) => setReportContact(event.target.value)}
                placeholder={t('scam.reportContactPh')}
              />
              {reportState === 'done' && (
                <div className="notice success" role="status">
                  {t('scam.reportSuccess')}
                </div>
              )}
              {reportState === 'error' && (
                <div className="notice error" role="alert">
                  {t('scam.reportErr')}
                </div>
              )}
              <div className="scam-actions">
                <button className="button button-primary" type="submit" disabled={reportState === 'sending'}>
                  {reportState === 'sending' ? t('scam.reportSubmitting') : t('scam.reportSubmit')}
                </button>
                <button type="button" className="button button-ghost" onClick={() => setReportOpen(false)}>
                  {t('scam.reportCancel')}
                </button>
              </div>
            </form>
          )}

          <section className="scam-how">
            <h2>{t('scam.howTitle')}</h2>
            <ul>
              <li>{t('scam.how1')}</li>
              <li>{t('scam.how2')}</li>
              <li>{t('scam.how3')}</li>
              <li>{t('scam.how4')}</li>
            </ul>
            <p>
              <Link to={lp('/trust')}>{t('trust.linkText')}</Link>
            </p>
          </section>

          <section className="scam-faq">
            <h2>{t('scam.faqTitle')}</h2>
            {[1, 2, 3, 4].map((n) => (
              <div key={n}>
                <h3>{t(`scam.faq${n}Q` as MessageKey)}</h3>
                <p>{t(`scam.faq${n}A` as MessageKey)}</p>
              </div>
            ))}
          </section>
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
