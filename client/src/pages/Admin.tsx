import { useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchPendingScamReports, reviewScamReport } from '../lib/api';
import { formatDateLocale } from '../lib/format';
import type { ScamReportSubmission } from '../types';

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
export function AdminPage() {
  const { t, locale } = useI18n();
  const [token, setToken] = useState('');
  const [reports, setReports] = useState<ScamReportSubmission[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [doneId, setDoneId] = useState<number | null>(null);

  async function load(event?: FormEvent) {
    event?.preventDefault();
    setLoading(true);
    setError('');
    try {
      setReports(await fetchPendingScamReports(token.trim()));
    } catch {
      setError(t('admin.errLoad'));
      setReports(null);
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
