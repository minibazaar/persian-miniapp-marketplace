import { useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchAdminKpis, fetchPendingScamReports, reviewScamReport } from '../lib/api';
import { formatDateLocale, formatDecimal, formatNumber } from '../lib/format';
import type { AdminKpis, ScamReportSubmission } from '../types';

const CATEGORY_LABEL_KEYS: Record<string, MessageKey> = {
  drainer: 'scam.cat.drainer',
  'seed-ask': 'scam.cat.seedAsk',
  'fake-support': 'scam.cat.fakeSupport',
  'fake-giveaway': 'scam.cat.fakeGiveaway',
  impersonation: 'scam.cat.impersonation',
  other: 'scam.cat.other',
};

/**
 * Minimal admin surface: token-gated review queue for public scam
 * reports. Approving publishes the warning (blocklist + warnings
 * wall); rejecting discards it. The token lives only in component
 * state — never persisted.
 */
/** Marketplace KPI summary: real recorded traffic + review-queue SLA. */
function KpiBlock({ kpis }: { kpis: AdminKpis }) {
  const { t, locale } = useI18n();
  const pct = (value: number | null) =>
    value === null ? '—' : `${formatDecimal(locale, value)}%`;
  const cards: Array<{ label: string; value: string }> = [
    { label: t('admin.kpiViews7'), value: formatNumber(locale, kpis.views7d) },
    { label: t('admin.kpiViews30'), value: formatNumber(locale, kpis.views30d) },
    { label: t('admin.kpiClicks7'), value: formatNumber(locale, kpis.clicks7d) },
    { label: t('admin.kpiClicks30'), value: formatNumber(locale, kpis.clicks30d) },
    { label: t('admin.kpiConversion7'), value: pct(kpis.conversion7d) },
    { label: t('admin.kpiConversion30'), value: pct(kpis.conversion30d) },
    { label: t('admin.kpiDevelopers'), value: formatNumber(locale, kpis.activeDevelopers) },
    { label: t('admin.kpiApps'), value: formatNumber(locale, kpis.totalApps) },
    { label: t('admin.kpiPending'), value: formatNumber(locale, kpis.pendingSubmissions) },
    { label: t('admin.kpiPendingOver48'), value: formatNumber(locale, kpis.pendingOver48h) },
  ];
  return (
    <section className="kpi-block" aria-label={t('admin.kpiTitle')}>
      <h2>{t('admin.kpiTitle')}</h2>
      <div className="kpi-grid">
        {cards.map((card) => (
          <div className="kpi-card" key={card.label}>
            <span className="kpi-value">{card.value}</span>
            <span className="kpi-label">{card.label}</span>
          </div>
        ))}
      </div>
      <p className="kpi-sla">
        {kpis.oldestPendingAgeHours === null
          ? t('admin.kpiNoPending')
          : t('admin.kpiOldestPending', { hours: formatDecimal(locale, kpis.oldestPendingAgeHours) })}
      </p>
    </section>
  );
}

export function AdminPage() {
  const { t, locale } = useI18n();
  const [token, setToken] = useState('');
  const [kpis, setKpis] = useState<AdminKpis | null>(null);
  const [kpiError, setKpiError] = useState('');
  const [reports, setReports] = useState<ScamReportSubmission[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [doneId, setDoneId] = useState<number | null>(null);

  async function load(event?: FormEvent) {
    event?.preventDefault();
    setLoading(true);
    setError('');
    setKpiError('');
    try {
      setReports(await fetchPendingScamReports(token.trim()));
    } catch {
      setError(t('admin.errLoad'));
      setReports(null);
    }
    // KPIs load alongside the queue; a KPI failure never hides the queue.
    try {
      setKpis(await fetchAdminKpis(token.trim()));
    } catch {
      setKpis(null);
      setKpiError(t('admin.kpiErr'));
    } finally {
      setLoading(false);
    }
  }

  async function review(id: number, action: 'approve' | 'reject') {
    setBusyId(id);
    setError('');
    try {
      await reviewScamReport(token.trim(), id, action);
      setDoneId(id);
      setReports((current) => (current ? current.filter((r) => r.id !== id) : current));
    } catch {
      setError(t('admin.errLoad'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <h1>{t('admin.title')}</h1>
      </div>

      <section className="scam-card admin-card">
        <form className="scam-form" onSubmit={load}>
          <label htmlFor="admin-token">{t('admin.tokenLabel')}</label>
          <div className="scam-input-row">
            <input
              id="admin-token"
              dir="ltr"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={t('admin.tokenPh')}
            />
            <button className="button button-primary" type="submit" disabled={loading || !token.trim()}>
              {loading ? t('admin.loading') : t('admin.load')}
            </button>
          </div>
        </form>

        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {doneId !== null && (
          <div className="notice success" role="status">
            {t('admin.done')}
          </div>
        )}

        {kpiError && (
          <div className="notice error" role="alert">
            {kpiError}
          </div>
        )}
        {kpis && <KpiBlock kpis={kpis} />}

        {reports !== null && (
          <>
            <h2>{t('admin.scamQueueTitle')}</h2>
            {reports.length === 0 && <p>{t('admin.scamQueueEmpty')}</p>}
            <ul className="admin-report-list">
              {reports.map((report) => (
                <li key={report.id}>
                  <div className="scam-warning-head">
                    <span dir="ltr">@{report.username}</span>
                    <span className="scam-warning-cat">
                      {t(CATEGORY_LABEL_KEYS[report.category] ?? 'scam.cat.other')}
                    </span>
                  </div>
                  <p>{report.description}</p>
                  <small>{formatDateLocale(locale, report.createdAt)}</small>
                  {report.evidenceUrl && (
                    <p>
                      {t('admin.evidence')}:{' '}
                      <a href={report.evidenceUrl} target="_blank" rel="noreferrer noopener" dir="ltr">
                        {report.evidenceUrl}
                      </a>
                    </p>
                  )}
                  {report.reporterContact && (
                    <p>
                      {t('admin.contact')}: <span dir="ltr">{report.reporterContact}</span>
                    </p>
                  )}
                  <div className="scam-actions">
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={busyId === report.id}
                      onClick={() => void review(report.id, 'approve')}
                    >
                      {t('admin.approve')}
                    </button>
                    <button
                      type="button"
                      className="button button-ghost"
                      disabled={busyId === report.id}
                      onClick={() => void review(report.id, 'reject')}
                    >
                      {t('admin.reject')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}
