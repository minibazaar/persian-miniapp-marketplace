import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AppIcon } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import {
  ApiError,
  createDevProCheckout,
  downloadDevAnalyticsCsv,
  fetchCategories,
  fetchDevAnalytics,
  fetchDevApps,
  fetchDevProStatus,
  patchDevApp,
  verifyDevProTon,
} from '../lib/api';
import { useI18n } from '../i18n';
import { formatDateLocale, formatDecimal, formatNumber } from '../lib/format';
import { isTelegramMiniApp, openExternalCheckout } from '../lib/telegram';
import { safeExternalUrl } from '../lib/safety';
import type { CategorySummary, DevApp, DevAppAnalytics, DevProCheckoutResult, DevProPricing, DevProStatus } from '../types';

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


/** Live trust badge + copy-paste embed snippets (growth loop). */
function BadgeEmbed({ slug }: { slug: string }) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState('');
  const badgeUrl = `https://minibazaar.app/badge/${slug}.svg?lang=${locale}`;
  const pageUrl = `https://minibazaar.app${locale === 'fa' ? '' : `/${locale}`}/app/${slug}`;
  // Localized alt text from the existing badge-title key (fa/ar/en),
  // escaped for each snippet format.
  const alt = t('myapps.badgeTitle');
  const html = `<a href="${pageUrl}"><img src="${badgeUrl}" alt="${alt.replace(/"/g, '&quot;')}"></a>`;
  const markdown = `[![${alt.replace(/[\[\]]/g, '')}](${badgeUrl})](${pageUrl})`;
  const copy = async (kind: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(''), 2500);
    } catch { /* clipboard unavailable */ }
  };
  return (
    <div className="badge-embed">
      <h3>{t('myapps.badgeTitle')}</h3>
      <p className="form-note">{t('myapps.badgeNote')}</p>
      <p>
        <a href={pageUrl}>
          <img src={`/badge/${slug}.svg?lang=${locale}`} alt={t('myapps.badgeTitle')} height={24} />
        </a>
      </p>
      <div className="badge-embed-actions">
        <button type="button" className="button button-ghost" onClick={() => void copy('html', html)}>
          {copied === 'html' ? t('myapps.badgeCopied') : t('myapps.badgeCopyHtml')}
        </button>
        <button type="button" className="button button-ghost" onClick={() => void copy('md', markdown)}>
          {copied === 'md' ? t('myapps.badgeCopied') : t('myapps.badgeCopyMarkdown')}
        </button>
      </div>
      <code className="badge-embed-code" dir="ltr">{markdown}</code>
    </div>
  );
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
  const hasPro = stats.views90d !== undefined;
  return (
    <div className="dev-stats" aria-label={t('myapps.statsTitle')}>
      <p className="dev-stats-title">{t('myapps.statsTitle')}</p>
      {hasData || hasPro ? (
        <>
          {row(t('myapps.stats7d'), stats.views7d, stats.clicks7d, stats.conversion7d)}
          {row(t('myapps.stats30d'), stats.views30d, stats.clicks30d, stats.conversion30d)}
          {hasPro &&
            row(
              t('myApps.proCol90'),
              stats.views90d ?? 0,
              stats.clicks90d ?? 0,
              stats.conversion90d ?? null,
            )}
          {hasPro && stats.viewShare90d !== null && stats.viewShare90d !== undefined && (
            <div className="dev-stats-share">
              <span>{t('myApps.proShare')}</span>
              <span className="dev-stats-share-track" aria-hidden="true">
                <span
                  className="dev-stats-share-fill"
                  style={{ width: `${Math.min(100, Math.max(0, stats.viewShare90d))}%` }}
                />
              </span>
              <span>{formatDecimal(locale, stats.viewShare90d)}%</span>
            </div>
          )}
        </>
      ) : (
        <p className="dev-stats-empty">{t('myapps.statsEmpty')}</p>
      )}
      <p className="dev-stats-note">{t('myapps.statsNote')}</p>
    </div>
  );
}

/**
 * Developer Pro panel: entitlement status, 30-day Stars/TON
 * passes (honestly non-renewing), Stripe monthly subscription
 * when configured, and the Pro CSV export.
 */
function DevProPanel({ onProChanged }: { onProChanged: () => void }) {
  const { locale, t } = useI18n();
  const [pro, setPro] = useState<DevProStatus | null>(null);
  const [pricing, setPricing] = useState<DevProPricing | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tonCheckout, setTonCheckout] = useState<DevProCheckoutResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchDevProStatus()
      .then((data) => {
        if (cancelled) return;
        setPro(data.pro);
        setPricing(data.pricing);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function buy(method: 'stripe' | 'stars' | 'ton') {
    setBusy(method);
    setError('');
    try {
      const result = await createDevProCheckout(method);
      if (result.checkoutUrl) {
        openExternalCheckout(result.checkoutUrl);
        return;
      }
      const invoice = safeExternalUrl(result.invoiceLink, { telegramOnly: true });
      if (invoice) {
        window.open(invoice, '_blank', 'noopener,noreferrer');
      }
      if (method === 'ton') setTonCheckout(result);
      setPro(result.pro);
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'checkout_unavailable'
          ? t('myApps.proStripeUnavailable')
          : t('myapps.errSave'),
      );
    } finally {
      setBusy('');
    }
  }

  async function verifyTon() {
    if (!tonCheckout) return;
    setBusy('verify');
    try {
      const result = await verifyDevProTon(tonCheckout.paymentId, tonCheckout.memo);
      setPro(result.pro);
      if (result.pro.active) {
        setTonCheckout(null);
        onProChanged();
      }
    } catch {
      setError(t('myapps.errSave'));
    } finally {
      setBusy('');
    }
  }

  async function refreshAfterStars() {
    try {
      const data = await fetchDevProStatus();
      setPro(data.pro);
      if (data.pro.active) onProChanged();
    } catch {
      /* keep current state */
    }
  }

  if (!pro || !pricing) return null;

  return (
    <section className="dev-pro-panel" aria-labelledby="dev-pro-title">
      <h2 id="dev-pro-title">{t('myApps.proTitle')}</h2>
      {pro.active ? (
        <>
          <p className="notice success" role="status">
            {t('myApps.proActive', {
              date: pro.currentPeriodEnd ? formatDateLocale(locale, pro.currentPeriodEnd) : '',
            })}
          </p>
          <p>{pro.autoRenew ? t('myApps.proAutoRenew') : t('myApps.proPassNote')}</p>
          <div className="dev-pro-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void downloadDevAnalyticsCsv().catch(() => setError(t('myapps.errSave')))}
            >
              {t('myApps.proCsv')}
            </button>
          </div>
        </>
      ) : (
        <p>{t('myApps.proUpsell')}</p>
      )}
      <div className="dev-pro-actions">
        <button type="button" className="button button-primary" disabled={busy !== ''} onClick={() => void buy('stars')}>
          {t('myApps.proBuyStars', { amount: formatNumber(locale, pricing.starsPassAmount) })}
        </button>
        <button type="button" className="button button-secondary" disabled={busy !== ''} onClick={() => void buy('ton')}>
          {t('myApps.proBuyTon', { amount: formatNumber(locale, pricing.tonPassAmount) })}
        </button>
        {pricing.stripeEnabled ? (
          <button type="button" className="button button-secondary" disabled={busy !== ''} onClick={() => void buy('stripe')}>
            {t('myApps.proBuyStripe')}
          </button>
        ) : (
          <span className="form-note">{t('myApps.proStripeUnavailable')}</span>
        )}
        <button type="button" className="button button-ghost" onClick={() => void refreshAfterStars()}>
          {t('myApps.proVerifyTon')}
        </button>
      </div>
      <p className="form-note">{t('myApps.proPassNote')}</p>
      {tonCheckout?.walletAddress && (
        <div className="dev-pro-ton">
          <p>
            {t('audit.tonInstructions', { amount: formatNumber(locale, tonCheckout.amountTon ?? pricing.tonPassAmount) })}
          </p>
          <p>
            {t('audit.tonAddress')}: <code dir="ltr">{tonCheckout.walletAddress}</code>
          </p>
          <p>
            {t('audit.tonMemo')}: <code dir="ltr">{tonCheckout.memo}</code>
          </p>
          <button type="button" className="button button-primary" disabled={busy !== ''} onClick={() => void verifyTon()}>
            {t('myApps.proVerifyTon')}
          </button>
        </div>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </section>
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

      <BadgeEmbed slug={app.slug} />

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
              aria-label={`${t('myapps.screenshotsLegend')} ${index + 1}`}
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
      fetchDevAnalytics().catch(() => ({ apps: [] as DevAppAnalytics[], pro: null })),
    ])
      .then(([devApps, cats, stats]) => {
        if (cancelled) return;
        setApps(devApps);
        setCategories(cats);
        setAnalytics(new Map(stats.apps.map((row) => [row.slug, row])));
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
        <>
          <DevProPanel onProChanged={() => setReloadKey((key) => key + 1)} />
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
        </>
      )}
    </main>
  );
}
