import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import {
  fetchAdminAppReports,
  fetchAdminKpis,
  fetchApps,
  fetchPendingEdits,
  fetchPendingScamReports,
  reviewAdminAppReport,
  reviewPendingEdit,
  reviewScamReport,
  setAdminEditorChoice,
} from '../lib/api';
import { formatDateLocale, formatDecimal, formatNumber } from '../lib/format';
import { safeExternalUrl } from '../lib/safety';
import type { AdminKpis, AppReport, AppReportStatus, DevApp, MarketplaceApp, PendingEdit, ScamReportSubmission } from '../types';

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
    { label: t('admin.kpiTdr7'), value: pct(kpis.tdr7d ?? null) },
    { label: t('admin.kpiTdr30'), value: pct(kpis.tdr30d ?? null) },
    {
      label: t('admin.kpiTdrSessions'),
      value: `${formatNumber(locale, kpis.tdrEvidenceOpens30d ?? 0)} / ${formatNumber(locale, kpis.tdrDiscoverySessions30d ?? 0)}`,
    },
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
      <p className="kpi-sla">{t('admin.kpiTdrDefinition')}</p>
      <p className="kpi-sla">
        {kpis.oldestPendingAgeHours === null
          ? t('admin.kpiNoPending')
          : t('admin.kpiOldestPending', { hours: formatDecimal(locale, kpis.oldestPendingAgeHours) })}
      </p>
    </section>
  );
}

/** One changed field in a pending-edit diff (current → proposed). */
interface EditDiffRow {
  labelKey: MessageKey;
  current: string;
  next: string;
}

function editDiffRows(app: DevApp, t: (key: MessageKey) => string): EditDiffRow[] {
  const pending: PendingEdit | null = app.pendingEdit;
  if (!pending) return [];
  const rows: EditDiffRow[] = [];
  const text = (value: string | null | undefined) => (value ? value : t('admin.noValue'));
  const push = (labelKey: MessageKey, current: string, next: string) => {
    if (current !== next) rows.push({ labelKey, current, next });
  };
  if (pending.descriptionFa !== undefined) {
    push('myapps.descFa', text(app.descriptionFa), text(pending.descriptionFa));
  }
  if (pending.descriptionEn !== undefined) {
    push('myapps.descEn', text(app.descriptionEn), text(pending.descriptionEn));
  }
  if (pending.category !== undefined) {
    push('detail.infoCategory', text(app.category), text(pending.category));
  }
  if (pending.screenshots !== undefined) {
    push('myapps.screenshotsLegend', text(app.screenshots.join('\n')), text(pending.screenshots.join('\n')));
  }
  if (pending.releaseDate !== undefined) {
    push('myapps.releaseDate', text(app.releaseDate), text(pending.releaseDate));
  }
  if (pending.developerName !== undefined) {
    push('myapps.developerName', text(app.developerName ?? app.developer), text(pending.developerName));
  }
  if (pending.officialWebsite !== undefined) {
    push('myapps.officialWebsite', text(app.officialWebsite), text(pending.officialWebsite));
  }
  if (pending.introVideoUrl !== undefined) {
    push('myapps.introVideoUrl', text(app.introVideoUrl), text(pending.introVideoUrl));
  }
  if (pending.appShortName !== undefined) {
    push('myapps.appShortName', text(app.appShortName), text(pending.appShortName));
  }
  return rows;
}

/**
 * Pending developer edits with a field-by-field diff. Approving
 * publishes the edit (the server re-runs its hard checks first);
 * rejecting discards it and the live listing stays untouched.
 */
function PendingEditsBlock({
  edits,
  busySlug,
  onReview,
}: {
  edits: DevApp[];
  busySlug: string | null;
  onReview: (slug: string, action: 'approve' | 'reject') => void;
}) {
  const { t, locale } = useI18n();
  return (
    <>
      <h2>{t('admin.editsTitle')}</h2>
      {edits.length === 0 && <p>{t('admin.editsEmpty')}</p>}
      <ul className="admin-report-list admin-edit-list">
        {edits.map((app) => (
          <li key={app.slug}>
            <div className="scam-warning-head">
              <span>{app.nameFa}</span>
              <span dir="ltr">@{app.username}</span>
            </div>
            <small>
              {t('admin.editSubmitted', {
                date: formatDateLocale(locale, app.pendingEdit?.submittedAt ?? ''),
              })}
            </small>
            {(app.pendingEdit?.reviewReasons.length ?? 0) > 0 && (
              <p className="admin-edit-reasons">
                {t('admin.editReasons')}:{' '}
                <span dir="ltr">{app.pendingEdit?.reviewReasons.join(', ')}</span>
              </p>
            )}
            <dl className="admin-edit-diff">
              {editDiffRows(app, t).map((row) => (
                <div key={row.labelKey}>
                  <dt>{t(row.labelKey)}</dt>
                  <dd>
                    <span className="admin-diff-current">
                      {t('admin.currentValue')}: {row.current}
                    </span>
                    <span className="admin-diff-next">
                      {t('admin.newValue')}: {row.next}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="scam-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={busySlug === app.slug}
                onClick={() => onReview(app.slug, 'approve')}
              >
                {t('admin.approve')}
              </button>
              <button
                type="button"
                className="button button-ghost"
                disabled={busySlug === app.slug}
                onClick={() => onReview(app.slug, 'reject')}
              >
                {t('admin.reject')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const APP_REPORT_TABS: AppReportStatus[] = ['pending', 'confirmed', 'dismissed'];

/**
 * App-report queue (pass 2): user reports against catalog apps.
 * Confirming awards the signed-in reporter 10 points server-side
 * and keeps the app in "reported" state; dismissing closes the
 * report with no finding. Mirrors the scam-reports queue below.
 */
function AppReportsBlock({
  reports,
  tab,
  busyId,
  onTabChange,
  onReview,
}: {
  reports: AppReport[];
  tab: AppReportStatus;
  busyId: number | null;
  onTabChange: (tab: AppReportStatus) => void;
  onReview: (id: number, action: 'confirm' | 'dismiss') => void;
}) {
  const { t, locale, lp } = useI18n();
  return (
    <>
      <h2>{t('admin.reportsTitle')}</h2>
      <div className="chart-tabs" role="tablist" aria-label={t('admin.reportsTitle')}>
        {APP_REPORT_TABS.map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={tab === status}
            className={tab === status ? 'chart-tab active' : 'chart-tab'}
            onClick={() => onTabChange(status)}
          >
            {t(`admin.reportsTab.${status}`)}
          </button>
        ))}
      </div>
      {reports.length === 0 && <p>{t('admin.reportsEmpty')}</p>}
      <ul className="admin-report-list">
        {reports.map((report) => (
          <li key={report.id}>
            <div className="scam-warning-head">
              <span>
                <Link to={lp(`/app/${report.appSlug}`)}>
                  {locale === 'en' ? report.appNameEn || report.appNameFa : report.appNameFa}
                </Link>
              </span>
              <span className="scam-warning-cat">{t(`report.cat.${report.reasonCategory}`)}</span>
            </div>
            <p>{report.details ? report.details : t('admin.reportsNoDetails')}</p>
            <small>
              {formatDateLocale(locale, report.createdAt)} ·{' '}
              {report.reporterSignedIn ? t('admin.reportsReporterSignedIn') : t('admin.reportsReporterAnonymous')} ·{' '}
              {t(`account.reportsStatus.${report.status}`)}
            </small>
            {report.status === 'pending' && (
              <div className="scam-actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busyId === report.id}
                  onClick={() => onReview(report.id, 'confirm')}
                >
                  {t('admin.reportsConfirm')}
                </button>
                <button
                  type="button"
                  className="button button-ghost"
                  disabled={busyId === report.id}
                  onClick={() => onReview(report.id, 'dismiss')}
                >
                  {t('admin.reportsDismiss')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Editor's Choice toggles (pass 2): one switch per catalog app,
 * saved immediately via PATCH /api/admin/apps/:slug. The current
 * state comes from the app payload (editorChoice).
 */
function EditorChoiceBlock({
  apps,
  busySlug,
  onToggle,
}: {
  apps: MarketplaceApp[];
  busySlug: string | null;
  onToggle: (app: MarketplaceApp) => void;
}) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const visible = query
    ? apps.filter(
        (app) =>
          app.nameFa.toLowerCase().includes(query) ||
          app.nameEn.toLowerCase().includes(query) ||
          app.username.toLowerCase().includes(query) ||
          app.slug.includes(query),
      )
    : apps;
  const marked = apps.filter((app) => app.editorChoice).length;
  return (
    <>
      <h2>{t('admin.editorChoiceTitle')}</h2>
      <p>{t('admin.editorChoiceText')}</p>
      <p>{t('admin.editorChoiceCount', { count: formatNumber(locale, marked) })}</p>
      <div className="scam-input-row">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t('admin.editorChoiceSearch')}
          aria-label={t('admin.editorChoiceSearch')}
        />
      </div>
      {visible.length === 0 && <p>{t('admin.editorChoiceEmpty')}</p>}
      <ul className="admin-report-list admin-editor-choice-list">
        {visible.map((app) => (
          <li key={app.slug}>
            <div className="scam-warning-head">
              <span>{locale === 'en' ? app.nameEn || app.nameFa : app.nameFa}</span>
              <span dir="ltr">@{app.username}</span>
            </div>
            <div className="scam-actions">
              <button
                type="button"
                className={app.editorChoice ? 'button button-primary' : 'button button-ghost'}
                aria-pressed={Boolean(app.editorChoice)}
                disabled={busySlug === app.slug}
                onClick={() => onToggle(app)}
              >
                {app.editorChoice ? `✓ ${t('admin.editorChoiceOn')}` : t('admin.editorChoiceOff')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AdminPage() {
  const { t, locale } = useI18n();
  const [token, setToken] = useState('');
  const [kpis, setKpis] = useState<AdminKpis | null>(null);
  const [kpiError, setKpiError] = useState('');
  const [reports, setReports] = useState<ScamReportSubmission[] | null>(null);
  const [edits, setEdits] = useState<DevApp[] | null>(null);
  const [editsError, setEditsError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<number | null>(null);
  // Pass 2: app-report queue + Editor's Choice toggles.
  const [appReports, setAppReports] = useState<AppReport[] | null>(null);
  const [appReportsTab, setAppReportsTab] = useState<AppReportStatus>('pending');
  const [appReportsError, setAppReportsError] = useState('');
  const [busyReportId, setBusyReportId] = useState<number | null>(null);
  const [catalogApps, setCatalogApps] = useState<MarketplaceApp[] | null>(null);
  const [busyChoiceSlug, setBusyChoiceSlug] = useState<string | null>(null);
  const [choiceError, setChoiceError] = useState('');
  const [pass2Done, setPass2Done] = useState(false);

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
    }
    // Pending developer edits load independently too.
    try {
      setEdits(await fetchPendingEdits(token.trim()));
      setEditsError('');
    } catch {
      setEdits(null);
      setEditsError(t('admin.editsErr'));
    }
    // Pass 2: app reports (current tab) + catalog for Editor's Choice.
    try {
      setAppReports(await fetchAdminAppReports(token.trim(), appReportsTab));
      setAppReportsError('');
    } catch {
      setAppReports(null);
      setAppReportsError(t('admin.reportsErr'));
    }
    try {
      setCatalogApps(await fetchApps({ sort: 'top' }));
      setChoiceError('');
    } catch {
      setCatalogApps(null);
      setChoiceError(t('admin.editorChoiceErr'));
    } finally {
      setLoading(false);
    }
  }

  async function changeAppReportsTab(tab: AppReportStatus) {
    setAppReportsTab(tab);
    if (!token.trim()) return;
    setAppReportsError('');
    try {
      setAppReports(await fetchAdminAppReports(token.trim(), tab));
    } catch {
      setAppReports(null);
      setAppReportsError(t('admin.reportsErr'));
    }
  }

  async function reviewAppReport(id: number, action: 'confirm' | 'dismiss') {
    setBusyReportId(id);
    setAppReportsError('');
    try {
      const updated = await reviewAdminAppReport(token.trim(), id, action);
      setPass2Done(true);
      setAppReports((current) =>
        current
          ? appReportsTab === 'pending'
            ? current.filter((report) => report.id !== id)
            : current.map((report) => (report.id === id ? updated : report))
          : current,
      );
    } catch {
      setAppReportsError(t('admin.reportsErr'));
    } finally {
      setBusyReportId(null);
    }
  }

  async function toggleEditorChoice(app: MarketplaceApp) {
    setBusyChoiceSlug(app.slug);
    setChoiceError('');
    try {
      const updated = await setAdminEditorChoice(token.trim(), app.slug, !app.editorChoice);
      setPass2Done(true);
      setCatalogApps((current) =>
        current
          ? current.map((item) =>
              item.slug === app.slug ? { ...item, editorChoice: updated.editorChoice ?? !app.editorChoice } : item,
            )
          : current,
      );
    } catch {
      setChoiceError(t('admin.editorChoiceErr'));
    } finally {
      setBusyChoiceSlug(null);
    }
  }

  async function reviewEdit(slug: string, action: 'approve' | 'reject') {
    setBusySlug(slug);
    setEditsError('');
    try {
      await reviewPendingEdit(token.trim(), slug, action);
      setEdits((current) => (current ? current.filter((item) => item.slug !== slug) : current));
    } catch {
      setEditsError(t('admin.editsErr'));
    } finally {
      setBusySlug(null);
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
                      {safeExternalUrl(report.evidenceUrl) ? (
                        <a href={safeExternalUrl(report.evidenceUrl) ?? '#'} target="_blank" rel="noreferrer noopener" dir="ltr">
                          {report.evidenceUrl}
                        </a>
                      ) : (
                        <span dir="ltr">{report.evidenceUrl}</span>
                      )}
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

        {editsError && (
          <div className="notice error" role="alert">
            {editsError}
          </div>
        )}
        {edits !== null && (
          <PendingEditsBlock
            edits={edits}
            busySlug={busySlug}
            onReview={(slug, action) => void reviewEdit(slug, action)}
          />
        )}

        {pass2Done && (
          <div className="notice success" role="status">
            {t('admin.done')}
          </div>
        )}

        {appReportsError && (
          <div className="notice error" role="alert">
            {appReportsError}
          </div>
        )}
        {appReports !== null && (
          <AppReportsBlock
            reports={appReports}
            tab={appReportsTab}
            busyId={busyReportId}
            onTabChange={(tab) => void changeAppReportsTab(tab)}
            onReview={(id, action) => void reviewAppReport(id, action)}
          />
        )}

        {choiceError && (
          <div className="notice error" role="alert">
            {choiceError}
          </div>
        )}
        {catalogApps !== null && (
          <EditorChoiceBlock
            apps={catalogApps}
            busySlug={busyChoiceSlug}
            onToggle={(app) => void toggleEditorChoice(app)}
          />
        )}
      </section>
    </main>
  );
}
