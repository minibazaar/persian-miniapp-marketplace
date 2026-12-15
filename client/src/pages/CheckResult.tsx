import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GreenCheckBadge } from '../components/AppCard';
import { ScamMiniWidget } from '../components/ScamMiniWidget';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { useNoIndex } from '../lib/auth';
import type { MessageKey } from '../i18n/fa';
import { ApiError, fetchApp, fetchCheckBySlug, postScamCheck } from '../lib/api';
import { localizedName } from '../lib/lang';
import { formatDateLocale, formatNumber } from '../lib/format';
import type { CheckFactorSeverity, CheckVerdict, ScamCheckV2 } from '../types';

// Three-state verdicts: 'no-known-reports' is deliberately neutral
// (slate, "i") — it is not a safety claim, so it never gets a green
// checkmark. Only confirmed reports are red.
const VERDICT_META: Record<CheckVerdict, { color: string; icon: string; labelKey: MessageKey; descKey: MessageKey }> = {
  'no-known-reports': { color: '#64748b', icon: 'i', labelKey: 'check.verdict.no-known-reports', descKey: 'check.verdictDesc.no-known-reports' },
  'risk-indicators': { color: '#d97706', icon: '!', labelKey: 'check.verdict.risk-indicators', descKey: 'check.verdictDesc.risk-indicators' },
  'confirmed-scam': { color: '#dc2626', icon: '✕', labelKey: 'check.verdict.confirmed-scam', descKey: 'check.verdictDesc.confirmed-scam' },
};

const SEVERITY_ICON: Record<CheckFactorSeverity, string> = { info: 'ℹ', warn: '!', danger: '✕' };

function factorLabel(id: string, detail: string, t: (key: MessageKey) => string, has: (key: MessageKey) => boolean): string {
  const key = `check.factor.${id}` as MessageKey;
  return has(key) ? t(key) : detail;
}

function RiskMeter({ score, color }: { score: number; color: string }) {
  const { locale, t } = useI18n();
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div className="risk-meter" role="img" aria-label={t('check.riskScoreAria', { score: formatNumber(locale, clamped) })}>
      <div className="risk-meter-track" aria-hidden="true">
        <span className="risk-meter-fill" style={{ width: `${clamped}%`, background: color }} />
        <span className="risk-meter-marker" style={{ insetInlineStart: `calc(${clamped}% - 9px)`, borderColor: color }} />
      </div>
      <div className="risk-meter-scale" aria-hidden="true">
        <span>{formatNumber(locale, 0)}</span>
        <span>{t('check.riskScore')}</span>
        <span>{formatNumber(locale, 100)}</span>
      </div>
    </div>
  );
}

export function CheckResultPage() {
  const { locale, t, lp, errorMessage, has } = useI18n();
  const { slug = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const inputParam = searchParams.get('input') ?? '';

  const [result, setResult] = useState<ScamCheckV2 | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'notfound' | 'running' | 'error'>('loading');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [catalogName, setCatalogName] = useState('');
  // Unknown-username soft-404 shell must never be indexed (audit 13 Dec).
  useNoIndex(state === 'notfound');

  const load = useCallback(async () => {
    setState('loading');
    setError('');
    try {
      const check = await fetchCheckBySlug(slug);
      setResult(check);
      setState('ready');
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setState('notfound');
      } else {
        setError(errorMessage(err, 'check.error'));
        setState('error');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  // catalogMatch.name is the Persian catalog name; on EN/AR pages
  // resolve the app's localized name instead of showing Persian.
  const catalogSlug = result?.catalogMatch?.slug;
  useEffect(() => {
    setCatalogName('');
    if (!catalogSlug || locale === 'fa') return;
    let cancelled = false;
    fetchApp(catalogSlug)
      .then((app) => {
        if (!cancelled) setCatalogName(localizedName(app, locale));
      })
      .catch(() => {
        /* fall back to the catalog name below */
      });
    return () => {
      cancelled = true;
    };
  }, [catalogSlug, locale]);

  async function runCheck() {
    setState('running');
    setError('');
    try {
      const check = await postScamCheck(inputParam || slug);
      if (check.slug && check.slug !== slug) {
        navigate(lp(`/check/${encodeURIComponent(check.slug)}`), { replace: true });
        return;
      }
      setResult(check);
      setState('ready');
    } catch (err) {
      setError(errorMessage(err, 'check.error'));
      setState('error');
    }
  }

  async function shareResult() {
    const url = `${window.location.origin}${lp(`/check/${encodeURIComponent(slug)}`)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: t('check.shareTitle'), url });
        return;
      } catch {
        /* user dismissed the sheet — fall through to copy */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (state === 'loading') {
    return (
      <main className="container page-main">
        <LoadingState message={t('check.loading')} />
      </main>
    );
  }

  if (state === 'notfound') {
    return (
      <main className="container page-main check-page">
        <div className="page-heading narrow">
          <span className="section-kicker">{t('check.kicker')}</span>
          <h1>{t('check.notFoundTitle')}</h1>
          <p>{t('check.notFoundText', { slug: inputParam || slug })}</p>
          <p>
            <button type="button" className="button button-primary" onClick={() => void runCheck()}>
              {t('check.runNow')}
            </button>
          </p>
          <p>
            <Link to={lp('/scam-check')}>{t('check.anotherCta')}</Link>
          </p>
        </div>
      </main>
    );
  }

  if (state === 'running') {
    return (
      <main className="container page-main">
        <LoadingState message={t('check.running')} />
      </main>
    );
  }

  if (state === 'error' || !result) {
    return (
      <main className="container page-main">
        <ErrorState message={error || t('check.error')} onRetry={() => void runCheck()} />
      </main>
    );
  }

  const verdict = VERDICT_META[result.verdict] ?? VERDICT_META['no-known-reports'];
  const checkedTime = new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : locale === 'ar' ? 'ar-EG-u-ca-gregory-nu-latn' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(result.checkedAt));

  return (
    <main className="container page-main check-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('check.kicker')}</span>
        <h1>{t('check.title')}</h1>
        <p className="check-subject" dir="ltr">
          {result.normalized}
        </p>
        <p>
          {t('check.inputTypeLabel')}: {t(`check.inputType.${result.inputType}` as MessageKey)} ·{' '}
          {t('check.checkedAt', { date: formatDateLocale(locale, result.checkedAt), time: checkedTime })}
        </p>
      </div>

      <section className={`verdict-banner verdict-${result.verdict}`} style={{ borderColor: verdict.color }} role="status">
        <span className="verdict-icon" style={{ background: verdict.color }} aria-hidden="true">
          {verdict.icon}
        </span>
        <div className="verdict-copy">
          <h2 style={{ color: verdict.color }}>{t(verdict.labelKey)}</h2>
          <p>{t(verdict.descKey)}</p>
          <p className="verdict-score">
            {t('check.riskScore')}: <strong style={{ color: verdict.color }}>{formatNumber(locale, result.score)}</strong>
            /{formatNumber(locale, 100)}
          </p>
        </div>
      </section>

      <RiskMeter score={result.score} color={verdict.color} />

      {result.impersonation && (
        <div className="scam-impersonation" role="alert">
          <strong>{t('check.impersonationTitle')}</strong>
          <p>
            {t('check.impersonationText', {
              target: result.impersonation.similarTo,
              similarity: formatNumber(locale, Math.round(result.impersonation.similarity)),
            })}
          </p>
          <p>{t('check.impersonationKind', { kind: result.impersonation.kind })}</p>
        </div>
      )}

      {result.catalogMatch && (
        <section className="check-catalog-card" aria-labelledby="check-catalog-title">
          <h2 id="check-catalog-title">{t('check.catalogTitle')}</h2>
          <p>
            {t('check.catalogText', { name: catalogName || result.catalogMatch.name })}{' '}
            {result.catalogMatch.greenCheck && <GreenCheckBadge />}
          </p>
          <Link className="button button-primary" to={lp(`/app/${result.catalogMatch.slug}`)}>
            {t('scam.viewApp', { name: catalogName || result.catalogMatch.name })}
          </Link>
        </section>
      )}

      <section aria-labelledby="check-factors-title">
        <h2 id="check-factors-title">{t('scam.factorsTitle')}</h2>
        {result.factors.length === 0 ? (
          <p>{t('check.noFactors')}</p>
        ) : (
          <ul className="check-factors">
            {result.factors.map((factor, index) => (
              <li key={`${factor.id}-${index}`} className={`check-factor factor-${factor.severity}`}>
                <span className="check-factor-icon" aria-hidden="true">
                  {SEVERITY_ICON[factor.severity] ?? 'ℹ'}
                </span>
                <span className="check-factor-copy">
                  <strong>{factorLabel(factor.id, factor.detail, t, has)}</strong>
                  {factorLabel(factor.id, factor.detail, t, has) !== factor.detail && <small>{factor.detail}</small>}
                </span>
                <span className="check-factor-severity">{t(`check.severity.${factor.severity}` as MessageKey)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="scam-actions">
        <button type="button" className="button button-ghost" onClick={() => void shareResult()}>
          {copied ? t('scam.copied') : t('check.share')}
        </button>
        <Link
          className="button button-danger-ghost"
          to={lp(`/scam-check?report=${encodeURIComponent(result.normalized)}`)}
        >
          {t('check.report')}
        </Link>
        <Link className="button button-ghost" to={lp('/guides/stay-safe')}>
          {t('detail.safetyGuideLink')}
        </Link>
      </div>

      {result.relatedChecks && result.relatedChecks.length > 0 && (
        <section className="check-related" aria-labelledby="check-related-title">
          <h2 id="check-related-title">{t('check.relatedTitle')}</h2>
          <ul className="check-related-list">
            {result.relatedChecks.map((rel) => (
              <li key={rel.slug}>
                <Link to={lp(`/check/${rel.slug}`)}>
                  <span>{rel.label}</span>
                  <span className={`check-related-verdict verdict-${rel.verdict}`}>
                    {t(`check.verdict.${rel.verdict}` as MessageKey)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="check-another" aria-labelledby="check-another-title">
        <h2 id="check-another-title">{t('check.another')}</h2>
        <p>{t('scam.anyInputHint')}</p>
        <ScamMiniWidget compact />
      </section>
    </main>
  );
}
