import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GreenCheckBadge } from '../components/AppCard';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { ApiError, checkScam, fetchScamWarnings, submitScamReport } from '../lib/api';
import { formatDateLocale, formatNumber } from '../lib/format';
import type { ScamCheckResult, ScamReportCategory, ScamRiskLevel, ScamWarning } from '../types';

const LEVEL_META: Record<
  ScamRiskLevel,
  { color: string; labelKey: MessageKey; descKey: MessageKey; nextKey: MessageKey }
> = {
  safe: { color: '#16a34a', labelKey: 'scam.level.safe', descKey: 'scam.levelDesc.safe', nextKey: 'scam.next.safe' },
  low: { color: '#65a30d', labelKey: 'scam.level.low', descKey: 'scam.levelDesc.low', nextKey: 'scam.next.low' },
  medium: { color: '#d97706', labelKey: 'scam.level.medium', descKey: 'scam.levelDesc.medium', nextKey: 'scam.next.medium' },
  high: { color: '#ea580c', labelKey: 'scam.level.high', descKey: 'scam.levelDesc.high', nextKey: 'scam.next.high' },
  'confirmed-scam': {
    color: '#dc2626',
    labelKey: 'scam.level.confirmed',
    descKey: 'scam.levelDesc.confirmed',
    nextKey: 'scam.next.confirmed',
  },
};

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

/** 240° arc gauge: stroke-dasharray over a semicircle-ish path. */
function ScoreGauge({ score, color }: { score: number; color: string }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const arcFraction = 240 / 360;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * arcFraction * circumference;
  return (
    <svg className="scam-gauge" viewBox="0 0 128 128" role="img" aria-label={`${score}/100`}>
      <circle
        cx="64"
        cy="64"
        r={radius}
        fill="none"
        stroke="#e2e8f0"
        strokeWidth="12"
        strokeLinecap="round"
        strokeDasharray={`${arcFraction * circumference} ${circumference}`}
        transform="rotate(150 64 64)"
      />
      <circle
        cx="64"
        cy="64"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="12"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
        transform="rotate(150 64 64)"
      />
      <text x="64" y="66" textAnchor="middle" className="scam-gauge-score" fill={color}>
        {score}
      </text>
      <text x="64" y="84" textAnchor="middle" className="scam-gauge-max">
        /100
      </text>
    </svg>
  );
}

export function ScamCheckPage() {
  const { t, lp, locale, errorMessage } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialUsername = searchParams.get('username') ?? '';
  const [username, setUsername] = useState(initialUsername);
  const [result, setResult] = useState<ScamCheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [warnings, setWarnings] = useState<ScamWarning[] | null>(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<ScamReportCategory>('drainer');
  const [reportDesc, setReportDesc] = useState('');
  const [reportEvidence, setReportEvidence] = useState('');
  const [reportContact, setReportContact] = useState('');
  const [reportState, setReportState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');

  async function runCheck(value: string) {
    const clean = value.trim();
    if (!clean) {
      setError(t('scam.errUsername'));
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    setCopied(false);
    try {
      const check = await checkScam(clean);
      // Tolerate an older API build without the risk fields (brief
      // window while the server redeploys): synthesize a coarse score.
      if (typeof check.score !== 'number' || !Array.isArray(check.factors)) {
        check.score = check.status === 'verified' ? 10 : check.status === 'warning' ? 70 : 55;
        check.level =
          check.status === 'verified' ? 'safe' : check.status === 'warning' ? 'high' : 'medium';
        check.factors = [];
        check.reportCount = check.reportCount ?? 0;
      }
      setResult(check);
      setSearchParams({ username: check.username });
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
    if (initialUsername) void runCheck(initialUsername);
    // Run once for a username supplied in the URL (for example from an app page).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchScamWarnings()
      .then((list) => {
        if (!cancelled) setWarnings(list);
      })
      .catch(() => {
        if (!cancelled) setWarnings([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The API returns a Persian verdict message; rebuild it from the
  // structured result so Arabic/English users see a localized equivalent.
  function scamMessage(check: ScamCheckResult): string {
    if (check.status === 'warning' && check.reportCount > 0) {
      const reason = check.messageFa
        .replace(/^برای @\S+ گزارش هشدار ثبت شده است: /, '')
        .replace(/ پیش از پرداخت یا وارد کردن اطلاعات حساس، با احتیاط کامل بررسی کنید\.$/, '');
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

  async function copyResultLink() {
    if (!result) return;
    const url = `${window.location.origin}${lp('/scam-check')}?username=${encodeURIComponent(result.username)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function openReport() {
    setReportOpen(true);
    setReportState('idle');
  }

  async function handleReportSubmit(event: FormEvent) {
    event.preventDefault();
    if (!result) return;
    setReportState('sending');
    try {
      await submitScamReport({
        username: result.username,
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

  const level = result ? LEVEL_META[result.level] : null;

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
                placeholder="@username / t.me/username"
              />
              <button className="button button-primary" type="submit" disabled={loading}>
                {loading ? t('scam.checking') : t('scam.check')}
              </button>
            </div>
            <p className="scam-input-hint">{t('scam.inputHint')}</p>
          </form>

          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}

          {result && level && (
            <div className="scam-result-v2" role="status">
              <div className="scam-score-row">
                <ScoreGauge score={result.score} color={level.color} />
                <div className="scam-score-meta">
                  <span className="scam-score-label">{t('scam.scoreLabel')}</span>
                  <h2 style={{ color: level.color }}>{t(level.labelKey)}</h2>
                  <p dir="ltr" className="scam-username-line">
                    @{result.username}
                  </p>
                  <p>{t(level.descKey)}</p>
                  <p>{scamMessage(result)}</p>
                  {result.app?.greenCheck && (
                    <p>
                      <GreenCheckBadge /> {t('security.earnedText')}
                    </p>
                  )}
                  {result.app && (
                    <Link to={lp(`/app/${result.app.slug}`)}>
                      {t('scam.viewApp', { name: result.app.nameFa })}
                    </Link>
                  )}
                </div>
              </div>

              {result.impersonation && (
                <div className="scam-impersonation" role="alert">
                  <strong>{t('scam.impersonationTitle')}</strong>
                  <p>{t('scam.impersonationText', { target: result.impersonation.target })}</p>
                </div>
              )}

              <h3>{t('scam.factorsTitle')}</h3>
              <ul className="scam-factors">
                {result.factors.map((factor, index) => {
                  const key = `scam.factor.${factor.key}` as MessageKey;
                  const params: Record<string, string | number> = { ...(factor.data ?? {}) };
                  if (typeof params.users === 'number') params.users = formatNumber(locale, params.users);
                  return (
                    <li key={`${factor.key}-${index}`}>
                      <span
                        className={`scam-factor-points ${factor.points > 0 ? 'risk' : factor.points < 0 ? 'safe' : 'neutral'}`}
                        dir="ltr"
                      >
                        {factor.points > 0 ? `+${factor.points}` : factor.points}
                      </span>
                      <span>{t(key, params)}</span>
                    </li>
                  );
                })}
              </ul>

              <div className="scam-next">
                <h3>{t('scam.nextTitle')}</h3>
                <p>{t(level.nextKey)}</p>
              </div>

              <div className="scam-actions">
                <button type="button" className="button button-ghost" onClick={() => void copyResultLink()}>
                  {copied ? t('scam.copied') : t('scam.share')}
                </button>
                <button type="button" className="button button-danger-ghost" onClick={openReport}>
                  {t('scam.reportBtn')}
                </button>
              </div>

              {reportOpen && (
                <form className="scam-report-form" onSubmit={handleReportSubmit}>
                  <h3>{t('scam.reportTitle')}</h3>
                  <p>{t('scam.reportIntro')}</p>
                  <p dir="ltr" className="scam-username-line">
                    @{result.username}
                  </p>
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
            </div>
          )}

          <div className="sample-checks">
            <span>{t('scam.tryLabel')}</span>
            <button
              type="button"
              onClick={() => {
                setUsername('grouptoolkitbot');
                void runCheck('grouptoolkitbot');
              }}
            >
              @grouptoolkitbot
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('grouptoolkitb0t');
                void runCheck('grouptoolkitb0t');
              }}
            >
              @grouptoolkitb0t
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('example_scam_bot');
                void runCheck('example_scam_bot');
              }}
            >
              @example_scam_bot
            </button>
          </div>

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

          <section className="scam-how">
            <h2>{t('scam.howTitle')}</h2>
            <ul>
              <li>{t('scam.how1')}</li>
              <li>{t('scam.how2')}</li>
              <li>{t('scam.how3')}</li>
              <li>{t('scam.how4')}</li>
            </ul>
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
