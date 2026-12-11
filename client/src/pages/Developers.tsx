import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps } from '../lib/api';
import { formatNumber } from '../lib/format';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp, SecurityStepKey } from '../types';

interface DeveloperSummary {
  slug: string;
  name: string;
  verified: boolean;
  apps: MarketplaceApp[];
}

const STEP_KEYS: SecurityStepKey[] = [
  'link_valid',
  'scan_clean',
  'bot_verified',
  'no_reports',
  'no_impersonation',
  'screenshots_valid',
];

const HOW_STEPS: { title: MessageKey; text: MessageKey }[] = [
  { title: 'developers.how1Title', text: 'developers.how1Text' },
  { title: 'developers.how2Title', text: 'developers.how2Text' },
  { title: 'developers.how3Title', text: 'developers.how3Text' },
  { title: 'developers.how4Title', text: 'developers.how4Text' },
];

interface Tier {
  name: MessageKey;
  price: MessageKey;
  note: MessageKey;
  features: { key: MessageKey; soon?: boolean }[];
  cta: MessageKey;
  to: string;
  highlighted?: boolean;
}

const TIERS: Tier[] = [
  {
    name: 'developers.tierFreeName',
    price: 'developers.tierFreePrice',
    note: 'developers.tierFreeNote',
    features: [
      { key: 'developers.tierFreeF1' },
      { key: 'developers.tierFreeF2' },
      { key: 'developers.tierFreeF3' },
      { key: 'developers.tierFreeF4' },
    ],
    cta: 'developers.tierFreeCta',
    to: '/submit',
  },
  {
    name: 'developers.tierProName',
    price: 'developers.tierProPrice',
    note: 'developers.tierProNote',
    features: [
      { key: 'developers.tierProF1' },
      { key: 'developers.tierProF2' },
      { key: 'developers.tierProF3' },
      { key: 'developers.tierProF4', soon: true },
    ],
    cta: 'developers.tierProCta',
    to: '/promote',
    highlighted: true,
  },
  {
    name: 'developers.tierBizName',
    price: 'developers.tierBizPrice',
    note: 'developers.tierBizNote',
    features: [
      { key: 'developers.tierBizF1' },
      { key: 'developers.tierBizF2' },
      { key: 'developers.tierBizF3' },
      { key: 'developers.tierBizF4' },
    ],
    cta: 'developers.tierBizCta',
    to: '/audit',
  },
];

/** Comparison rows: cell values are ✓ / — / a literal current price. */
const TABLE_ROWS: { label: MessageKey; cells: [string, string, string]; soon?: boolean }[] = [
  { label: 'developers.rowListing', cells: ['✓', '✓', '✓'] },
  { label: 'developers.rowScreening', cells: ['✓', '✓', '✓'] },
  { label: 'developers.rowPresence', cells: ['✓', '✓', '✓'] },
  { label: 'developers.rowReviews', cells: ['✓', '✓', '✓'] },
  { label: 'developers.rowHero', cells: ['—', '1000⭐ / 6 TON', '1000⭐ / 6 TON'] },
  { label: 'developers.rowCategoryTop', cells: ['—', '600⭐ / 3.5 TON', '600⭐ / 3.5 TON'] },
  { label: 'developers.rowFastTrack', cells: ['—', '100⭐ / 0.6 TON', '100⭐ / 0.6 TON'] },
  { label: 'developers.rowAnalytics', cells: ['—', 'soon', 'soon'], soon: true },
  { label: 'developers.rowAudit', cells: ['—', '—', '€49 / 2500⭐ / 15 TON'] },
  { label: 'developers.rowBadge', cells: ['—', '—', '✓'] },
];

/**
 * /developers — landing page for developers (publishing flow, free
 * listing promise, security screening, packages) followed by the
 * catalog developer directory (matches the prerendered shell).
 */
export function DevelopersPage() {
  const { locale, t, lp, errorMessage } = useI18n();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchApps({ sort: 'top' })
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'developers.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const developers = useMemo<DeveloperSummary[]>(() => {
    const bySlug = new Map<string, DeveloperSummary>();
    for (const app of apps) {
      const developer = resolveDeveloper(app);
      const existing = bySlug.get(developer.slug);
      if (existing) {
        existing.apps.push(app);
        existing.verified = existing.verified || developer.verified;
      } else {
        bySlug.set(developer.slug, { slug: developer.slug, name: developer.name, verified: developer.verified, apps: [app] });
      }
    }
    return [...bySlug.values()].sort((a, b) => b.apps.length - a.apps.length || a.name.localeCompare(b.name));
  }, [apps]);

  const cellText = (value: string) => {
    if (value === '✓') return <span aria-label={t('developers.tblIncluded')}>✓</span>;
    if (value === '—') return <span aria-label={t('developers.tblNotIncluded')}>—</span>;
    if (value === 'soon') return <span className="devland-soon">{t('developers.comingSoon')}</span>;
    return <span dir="ltr">{value}</span>;
  };

  return (
    <main className="container page-main developers-page">
      <div className="page-heading">
        <span className="section-kicker">{t('developers.heroKicker')}</span>
        <h1>{t('developers.heroTitle')}</h1>
        <p>{t('developers.heroText')}</p>
        <div className="devland-cta-row">
          <Link className="button button-primary" to={lp('/submit')}>
            {t('developers.ctaSubmit')}
          </Link>
          <a className="button button-secondary" href="#packages">
            {t('developers.ctaPackages')}
          </a>
          <Link className="button button-secondary" to={lp('/my-apps')}>
            {t('developers.ctaPanel')}
          </Link>
        </div>
      </div>

      <section className="section-block" aria-labelledby="devland-how-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('developers.heroKicker')}</span>
            <h2 id="devland-how-title">{t('developers.howTitle')}</h2>
          </div>
        </div>
        <p>{t('developers.howText')}</p>
        <ol className="trust-steps">
          {HOW_STEPS.map((step, index) => (
            <li key={step.title}>
              <span className="trust-step-number">{formatNumber(locale, index + 1)}</span>
              <span>
                <strong>{t(step.title)}</strong>
                <small>{t(step.text)}</small>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="section-block devland-free" aria-labelledby="devland-free-title">
        <h2 id="devland-free-title">{t('developers.freeTitle')}</h2>
        <p>{t('developers.freeText')}</p>
      </section>

      <section className="section-block" aria-labelledby="devland-sec-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('trust.stepsKicker')}</span>
            <h2 id="devland-sec-title">{t('developers.secTitle')}</h2>
          </div>
        </div>
        <p>{t('developers.secText')}</p>
        <h3>{t('developers.secVerifiesTitle')}</h3>
        <ol className="trust-steps">
          {STEP_KEYS.map((key, index) => (
            <li key={key}>
              <span className="trust-step-number">{formatNumber(locale, index + 1)}</span>
              <span>
                <strong>{t(`trust.step.${key}.title` as MessageKey)}</strong>
                <small>{t(`security.step.${key}` as MessageKey)}</small>
              </span>
            </li>
          ))}
        </ol>
        <h3>{t('developers.secNotTitle')}</h3>
        <p>{t('developers.secNotText')}</p>
        <p>
          <Link to={lp('/trust')}>{t('developers.secLink')}</Link>
        </p>
      </section>

      <section className="section-block" aria-labelledby="devland-analytics-title">
        <h2 id="devland-analytics-title">{t('developers.analyticsTitle')}</h2>
        <p>{t('developers.analyticsText')}</p>
        <p>
          <span className="devland-soon">{t('developers.analyticsSoon')}</span>
        </p>
        <div className="devland-cta-row">
          <Link className="button button-secondary" to={lp('/my-apps')}>
            {t('developers.ctaPanel')}
          </Link>
        </div>
      </section>

      <section className="section-block" id="packages" aria-labelledby="devland-pkg-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('pricing.kicker')}</span>
            <h2 id="devland-pkg-title">{t('developers.pkgTitle')}</h2>
          </div>
        </div>
        <p>{t('developers.pkgText')}</p>
        <div className="devland-tiers">
          {TIERS.map((tier) => (
            <article key={tier.name} className={`devland-tier${tier.highlighted ? ' highlighted' : ''}`}>
              <h3>{t(tier.name)}</h3>
              <p className="devland-tier-price" dir="auto">
                {t(tier.price)}
              </p>
              <p className="devland-tier-note">{t(tier.note)}</p>
              <ul className="audit-facts">
                {tier.features.map((feature) => (
                  <li key={feature.key}>
                    {t(feature.key)}
                    {feature.soon ? (
                      <>
                        {' '}
                        <span className="devland-soon">{t('developers.comingSoon')}</span>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
              <Link className={`button ${tier.highlighted ? 'button-primary' : 'button-secondary'}`} to={lp(tier.to)}>
                {t(tier.cta)}
              </Link>
            </article>
          ))}
        </div>
        <div className="pricing-table-wrap devland-table-wrap">
          <table className="pricing-table devland-table">
            <thead>
              <tr>
                <th scope="col">{t('developers.tblFeature')}</th>
                {TIERS.map((tier) => (
                  <th key={tier.name} scope="col">
                    {t(tier.name)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {TABLE_ROWS.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{t(row.label)}</th>
                  {row.cells.map((cell, index) => (
                    <td key={TIERS[index].name} data-tier={t(TIERS[index].name)}>
                      {cellText(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="devland-pkg-note">{t('developers.pkgNote')}</p>
      </section>

      <section className="section-block" aria-labelledby="devland-dir-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('developer.kicker')}</span>
            <h2 id="devland-dir-title">{t('developers.dirTitle')}</h2>
          </div>
        </div>
        <p>{t('developers.subtitle', { count: formatNumber(locale, developers.length) })}</p>
        {loading && <LoadingState message={t('developers.loading')} />}
        {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
        {!loading && !error && developers.length === 0 && (
          <EmptyState title={t('developers.emptyTitle')} message={t('developers.emptyText')} />
        )}
        {!loading && !error && developers.length > 0 && (
          <div className="developer-grid">
            {developers.map((developer) => (
              <Link key={developer.slug} className="developer-card" to={lp(`/developer/${encodeURIComponent(developer.slug)}`)}>
                <strong>{developer.name}</strong>
                {developer.verified ? (
                  <span className="developer-badge verified">
                    <span aria-hidden="true">✓</span> {t('developer.verified')}
                  </span>
                ) : (
                  <span className="developer-badge community">{t('developer.community')}</span>
                )}
                <small>{t('developer.appsCount', { count: formatNumber(locale, developer.apps.length) })}</small>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="section-block devland-final" aria-labelledby="devland-final-title">
        <h2 id="devland-final-title">{t('developers.finalTitle')}</h2>
        <p>{t('developers.finalText')}</p>
        <div className="devland-cta-row">
          <Link className="button button-primary" to={lp('/submit')}>
            {t('developers.ctaSubmit')}
          </Link>
        </div>
      </section>
    </main>
  );
}
