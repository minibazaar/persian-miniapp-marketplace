import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AppIcon } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { ApiError, fetchCategories, fetchDevAnalytics, fetchDevApps, patchDevApp } from '../lib/api';
import { useI18n } from '../i18n';
import { formatDateLocale, formatDecimal, formatNumber } from '../lib/format';
import { isTelegramMiniApp } from '../lib/telegram';
import type { CategorySummary, DevApp, DevAppAnalytics } from '../types';

interface EditFormState {
  descriptionFa: string;
  descriptionEn: string;
  category: string;
  screenshots: string[];
  releaseDate: string;
  developerName: string;
  officialWebsite: string;
  introVideoUrl: string;
  appShortName: string;
}

function formFromApp(app: DevApp): EditFormState {
  const screenshots = [...app.screenshots];
  while (screenshots.length < 5) screenshots.push('');
  return {
    descriptionFa: app.descriptionFa,
    descriptionEn: app.descriptionEn,
    category: app.category,
    screenshots: screenshots.slice(0, 5),
    releaseDate: app.releaseDate ?? '',
    developerName: app.developerName ?? '',
    officialWebsite: app.officialWebsite ?? '',
    introVideoUrl: app.introVideoUrl ?? '',
    appShortName: app.appShortName ?? '',
  };
}

/**
 * Compact per-app traffic stats (real recorded views/clicks only).
 * Two short rows — 7d and 30d — sized for a 390px phone screen.
 */
function DevAppStats({ stats }: { stats: DevAppAnalytics }) {
  const { locale, t } = useI18n();
  const row = (label: string, views: number, clicks: number, conversion: number | null) => (
    <div className="dev-stats-row">
      <span className="dev-stats-period">{label}</span>
      <span>{t('myapps.statsViews', { count: formatNumber(locale, views) })}</span>
      <span>{t('myapps.statsClicks', { count: formatNumber(locale, clicks) })}</span>
      <span>
        {conversion === null
          ? t('myapps.statsConversionNone')
          : t('myapps.statsConversion', { pct: formatDecimal(locale, conversion) })}
      </span>
    </div>
  );
  const hasData = stats.views30d > 0 || stats.clicks30d > 0;
  return (
    <div className="dev-stats" aria-label={t('myapps.statsTitle')}>
      <p className="dev-stats-title">{t('myapps.statsTitle')}</p>
      {hasData ? (
        <>
          {row(t('myapps.stats7d'), stats.views7d, stats.clicks7d, stats.conversion7d)}
          {row(t('myapps.stats30d'), stats.views30d, stats.clicks30d, stats.conversion30d)}
        </>
      ) : (
        <p className="dev-stats-empty">{t('myapps.statsEmpty')}</p>
      )}
      <p className="dev-stats-note">{t('myapps.statsNote')}</p>
    </div>
  );
}

function DevAppEditor({
  app,
  categories,
  stats,
  onSaved,
}: {
  app: DevApp;
  categories: CategorySummary[];
  stats?: DevAppAnalytics;
  onSaved: (updated: DevApp) => void;
}) {
  const { locale, t, lp, categoryName, categorySlugByFa, serverMessage, errorMessage } = useI18n();
  const [form, setForm] = useState<EditFormState>(() => formFromApp(app));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setForm(formFromApp(app));
  }, [app]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!form.descriptionFa.trim()) {
      setError(t('myapps.errDesc'));
      return;
    }
    setSaving(true);
    try {
      // Profile fields ride along only when changed: an untouched
      // profile keeps the fast publish path, while a profile change
      // goes through admin approval on the server.
      const profile: Record<string, string> = {};
      const profileFields = [
        ['releaseDate', form.releaseDate.trim(), app.releaseDate ?? ''],
        ['developerName', form.developerName.trim(), app.developerName ?? ''],
        ['officialWebsite', form.officialWebsite.trim(), app.officialWebsite ?? ''],
        ['introVideoUrl', form.introVideoUrl.trim(), app.introVideoUrl ?? ''],
        ['appShortName', form.appShortName.trim(), app.appShortName ?? ''],
      ] as const;
      for (const [key, value, current] of profileFields) {
        if (value !== current) profile[key] = value;
      }
      const result = await patchDevApp(app.slug, {
        descriptionFa: form.descriptionFa.trim(),
        descriptionEn: form.descriptionEn.trim(),
        category: form.category,
        screenshots: form.screenshots.map((url) => url.trim()).filter(Boolean),
        ...profile,
      });
      onSaved(result.app);
      setNotice(serverMessage(result.messageFa));
    } catch (err) {
      setError(errorMessage(err, 'myapps.errSave'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="dev-app-card">
      <div className="dev-app-head">
        <AppIcon app={app} size="lg" />
        <div>
          <h2>
            <Link to={lp(`/app/${app.slug}`)}>{app.nameFa}</Link>
          </h2>
          <p className="detail-english" dir="ltr">@{app.username}</p>
          <p className="dev-app-meta">
            {t('myapps.metaUpdated', { date: formatDateLocale(locale, app.updatedAt) })}
            {app.verified ? t('myapps.metaVerified') : t('myapps.metaPending')}
          </p>
        </div>
      </div>

      {app.pendingEdit && (
        <div className="notice pending" role="status">
          {t('myapps.pendingEdit', { date: formatDateLocale(locale, app.pendingEdit.submittedAt) })}
        </div>
      )}

      {stats && <DevAppStats stats={stats} />}

      <form className="market-form dev-edit-form" onSubmit={handleSave}>
        {error && <div className="notice error" role="alert">{error}</div>}
        {notice && <div className="notice success" role="status">✓ {notice}</div>}

        <label>
          {t('myapps.descFa')}
          <textarea
            value={form.descriptionFa}
            onChange={(e) => setForm((current) => ({ ...current, descriptionFa: e.target.value }))}
            rows={5}
            maxLength={1200}
            required
          />
        </label>

        <label>
          {t('myapps.descEn')}
          <textarea
            dir="ltr"
            value={form.descriptionEn}
            onChange={(e) => setForm((current) => ({ ...current, descriptionEn: e.target.value }))}
            rows={3}
            maxLength={1200}
            placeholder="English description (optional)"
          />
        </label>

        <label>
          {t('detail.infoCategory')}
          <select
            value={form.category}
            onChange={(e) => setForm((current) => ({ ...current, category: e.target.value }))}
          >
            {(categories.length ? categories : [{ name: app.category } as CategorySummary]).map((category) => (
              <option key={category.name} value={category.name}>{categoryName(category.slug ?? categorySlugByFa(category.name), category.name)}</option>
            ))}
          </select>
        </label>

        <fieldset className="screenshot-fields">
          <legend>{t('myapps.screenshotsLegend')}</legend>
          {form.screenshots.map((url, index) => (
            <input
              key={index}
              dir="ltr"
              value={url}
              onChange={(e) =>
                setForm((current) => ({
                  ...current,
                  screenshots: current.screenshots.map((item, i) => (i === index ? e.target.value : item)),
                }))
              }
              placeholder={`https://example.com/screenshot-${index + 1}.png`}
            />
          ))}
        </fieldset>

        <fieldset className="profile-fields">
          <legend>{t('myapps.profileLegend')}</legend>
          <p className="form-note">{t('myapps.profileNote')}</p>

          <label>
            {t('myapps.developerName')}
            <input
              value={form.developerName}
              onChange={(e) => setForm((current) => ({ ...current, developerName: e.target.value }))}
              maxLength={120}
              placeholder={t('myapps.developerNamePh')}
            />
          </label>

          <label>
            {t('myapps.releaseDate')}
            <input
              type="date"
              dir="ltr"
              value={form.releaseDate}
              onChange={(e) => setForm((current) => ({ ...current, releaseDate: e.target.value }))}
            />
          </label>

          <label>
            {t('myapps.officialWebsite')}
            <input
              type="url"
              dir="ltr"
              value={form.officialWebsite}
              onChange={(e) => setForm((current) => ({ ...current, officialWebsite: e.target.value }))}
              maxLength={500}
              placeholder="https://example.com"
            />
          </label>

          <label>
            {t('myapps.introVideoUrl')}
            <input
              type="url"
              dir="ltr"
              value={form.introVideoUrl}
              onChange={(e) => setForm((current) => ({ ...current, introVideoUrl: e.target.value }))}
              maxLength={500}
              placeholder="https://www.youtube.com/watch?v=…"
            />
          </label>

          <label>
            {t('myapps.appShortName')}
            <input
              dir="ltr"
              value={form.appShortName}
              onChange={(e) => setForm((current) => ({ ...current, appShortName: e.target.value }))}
              maxLength={64}
              placeholder="myapp"
            />
            <small className="form-note">{t('myapps.appShortNameHint')}</small>
          </label>
        </fieldset>

        <button className="button button-primary" type="submit" disabled={saving}>
          {saving ? t('myapps.saving') : t('myapps.save')}
        </button>
        <p className="form-note">{t('myapps.formNote')}</p>
      </form>
    </section>
  );
}

export function MyAppsPage() {
  const { t, lp, errorMessage } = useI18n();
  const inTelegram = isTelegramMiniApp();
  const [apps, setApps] = useState<DevApp[]>([]);
  const [analytics, setAnalytics] = useState<Map<string, DevAppAnalytics>>(new Map());
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(inTelegram);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!inTelegram) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      fetchDevApps(),
      fetchCategories().catch(() => [] as CategorySummary[]),
      // Stats are additive: if analytics fails, editing still works.
      fetchDevAnalytics().catch(() => [] as DevAppAnalytics[]),
    ])
      .then(([devApps, cats, stats]) => {
        if (cancelled) return;
        setApps(devApps);
        setCategories(cats);
        setAnalytics(new Map(stats.map((row) => [row.slug, row])));
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError && err.status === 401
              ? t('myapps.errAuth')
              : errorMessage(err, 'myapps.errLoad'),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inTelegram, reloadKey]);

  if (!inTelegram) {
    return (
      <main className="container page-main form-page">
        <div className="page-heading narrow">
          <span className="section-kicker">{t('submit.kicker')}</span>
          <h1>{t('nav.myApps')}</h1>
          <p>{t('myapps.webText')}</p>
          <p>
            <a className="button button-primary" href="https://t.me/minibazaar_bot/minibazaar" target="_blank" rel="noreferrer">
              {t('myapps.openTelegram')}
            </a>
          </p>
          <p className="form-note">{t('myapps.webNote')}</p>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="container page-main">
        <LoadingState message={t('myapps.loading')} />
      </main>
    );
  }

  if (error) {
    return (
      <main className="container page-main">
        <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      </main>
    );
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">{t('submit.kicker')}</span>
        <h1>{t('nav.myApps')}</h1>
        <p>{t('myapps.subtitle')}</p>
      </div>

      {apps.length === 0 ? (
        <section className="empty-dev-apps">
          <p>{t('myapps.empty1')}</p>
          <p>{t('myapps.empty2')}</p>
          <Link className="button button-primary" to={lp('/submit')}>{t('footer.submitNew')}</Link>
        </section>
      ) : (
        <div className="dev-apps-list">
          {apps.map((app) => (
            <DevAppEditor
              key={app.id}
              app={app}
              categories={categories}
              stats={analytics.get(app.slug)}
              onSaved={(updated) =>
                setApps((current) => current.map((item) => (item.id === updated.id ? updated : item)))
              }
            />
          ))}
        </div>
      )}
    </main>
  );
}
