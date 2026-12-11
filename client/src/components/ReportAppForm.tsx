import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { ApiError, reportApp } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatNumber } from '../lib/format';
import type { AppReportCategory } from '../types';

const CATEGORIES: AppReportCategory[] = ['scam', 'impersonation', 'malware', 'spam', 'misleading', 'other'];
const DETAILS_MAX = 500;

/**
 * "Report this app" (pass 2): a small inline form on the app page,
 * open to everyone. Signed-in reporters can track the outcome and
 * earn points for admin-confirmed reports; signed-out reports are
 * accepted too (rate-limited server-side) with an honest note.
 * A 422 'report_blocked_security' means the details text tripped
 * the scam-phrase scan and gets a friendly rewrite prompt.
 */
export function ReportAppForm({ slug }: { slug: string }) {
  const { locale, t, lp } = useI18n();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<AppReportCategory>('scam');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<'sent' | 'duplicate' | null>(null);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const result = await reportApp(slug, {
        reasonCategory: category,
        ...(details.trim() ? { details: details.trim() } : {}),
      });
      setOutcome(result.deduped ? 'duplicate' : 'sent');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 422 || err.code === 'report_blocked_security')) {
        setError(t('report.blocked'));
      } else {
        setError(t('report.error'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <span className="report-app">
      <button
        type="button"
        className="button button-danger-ghost"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {t('report.button')}
      </button>
      {open && (
        <form className="report-form" onSubmit={handleSubmit}>
          <h3>{t('report.title')}</h3>
          <p>{t('report.intro')}</p>
          {outcome ? (
            <div className="notice success" role="status">
              <p>{outcome === 'duplicate' ? t('report.duplicate') : t('report.success')}</p>
              {user ? (
                <p>
                  <Link to={lp('/account')}>{t('report.viewMyReports')}</Link>
                </p>
              ) : (
                <p>
                  {t('report.signInHint')} <Link to={lp('/signin')}>{t('report.signInLink')}</Link>
                </p>
              )}
            </div>
          ) : (
            <>
              {error && (
                <div className="notice error" role="alert">
                  {error}
                </div>
              )}
              <label>
                {t('report.category')}
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value as AppReportCategory)}
                  required
                >
                  {CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {t(`report.cat.${value}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('report.details')}
                <textarea
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                  placeholder={t('report.detailsPlaceholder')}
                  rows={4}
                  maxLength={DETAILS_MAX}
                />
                <small className="report-char-count">
                  {formatNumber(locale, details.length)} / {formatNumber(locale, DETAILS_MAX)}
                </small>
              </label>
              {!user && (
                <p className="form-note">
                  {t('report.signInHint')} <Link to={lp('/signin')}>{t('report.signInLink')}</Link>
                </p>
              )}
              <div className="report-form-actions">
                <button type="submit" className="button button-primary" disabled={submitting}>
                  {submitting ? t('report.submitting') : t('report.submit')}
                </button>
                <button type="button" className="button button-ghost" onClick={() => setOpen(false)}>
                  {t('report.cancel')}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </span>
  );
}
