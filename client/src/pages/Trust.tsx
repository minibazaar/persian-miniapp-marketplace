import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ScamMiniWidget } from '../components/ScamMiniWidget';
import { LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps, fetchScamStats, fetchTrustStats } from '../lib/api';
import { getPrerenderData } from '../lib/prerender';
import { formatDateLocale, formatNumber } from '../lib/format';
import type { SecurityStepKey } from '../types';

const STEP_KEYS: SecurityStepKey[] = [
  'link_valid',
  'scan_clean',
  'bot_verified',
  'no_reports',
  'no_impersonation',
  'screenshots_valid',
];

interface TrustCounters {
  appsScreened: number | null;
  scamsRejected: number | null;
  checksRun: number | null;
  greenCheckCount: number | null;
  countersSince: string | null;
  // Defined trust metrics (item: precise labels, one live source).
  appsListed: number | null;
  identityVerifiedCount: number | null;
  reportsConfirmed: number | null;
}

export function TrustPage() {
  const { locale, t, lp } = useI18n();
  const [counters, setCounters] = useState<TrustCounters | null>(() => {
    const embedded = getPrerenderData();
    if (!embedded?.trustStats && !embedded?.stats) return null;
    return {
      // Screened = submissions screened before listing (server
      // intake counter); it can legitimately be below the green-
      // check count, which covers the whole seeded catalog.
      // Never fall back to the listed-apps total here.
      appsScreened: embedded.trustStats?.appsScreened ?? null,
      scamsRejected: embedded.trustStats?.scamsRejected ?? embedded.scamStats?.scamsFlagged ?? null,
      checksRun: embedded.trustStats?.checksRun ?? embedded.scamStats?.checksRun ?? null,
      greenCheckCount:
        embedded.trustStats?.greenCheckCount ??
        embedded.apps?.filter((app) => app.security?.greenCheck).length ??
        null,
      countersSince: embedded.trustStats?.intakeCountersSince ?? null,
      appsListed: embedded.trustStats?.appsListed ?? embedded.apps?.length ?? null,
      identityVerifiedCount:
        embedded.trustStats?.identityVerifiedCount ??
        embedded.apps?.filter((app) => app.verified).length ??
        null,
      reportsConfirmed:
        embedded.trustStats?.reportsConfirmed ?? embedded.scamStats?.reportsConfirmed ?? null,
    };
  });
  const [loading, setLoading] = useState(() => counters === null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: TrustCounters = {
        appsScreened: null,
        scamsRejected: null,
        checksRun: null,
        greenCheckCount: null,
        countersSince: null,
        appsListed: null,
        identityVerifiedCount: null,
        reportsConfirmed: null,
      };
      try {
        const trust = await fetchTrustStats();
        next.appsScreened = trust.appsScreened ?? null;
        next.scamsRejected = trust.scamsRejected ?? trust.scamsFlagged ?? null;
        next.checksRun = trust.checksRun ?? null;
        next.greenCheckCount = trust.greenCheckCount ?? null;
        next.countersSince = trust.intakeCountersSince ?? null;
        next.appsListed = trust.appsListed ?? null;
        next.identityVerifiedCount = trust.identityVerifiedCount ?? null;
        next.reportsConfirmed = trust.reportsConfirmed ?? null;
      } catch {
        /* fall back to scam-stats + catalog below */
      }
      if (next.checksRun === null || next.scamsRejected === null) {
        try {
          const scam = await fetchScamStats();
          next.checksRun = next.checksRun ?? scam.checksRun;
          next.scamsRejected = next.scamsRejected ?? scam.scamsFlagged;
        } catch {
          /* counters stay partial; the page still explains the system */
        }
      }
      if (next.greenCheckCount === null) {
        try {
          const apps = await fetchApps({ sort: 'top' });
          next.greenCheckCount = apps.filter((app) => app.security?.greenCheck).length;
        } catch {
          /* ignore */
        }
      }
      if (!cancelled) {
        // Merge, never replace: a failed/partial live fetch must not
        // blank counters the embedded snapshot already provided.
        setCounters((prev) => {
          if (!prev) return next;
          const merged = { ...prev };
          for (const key of Object.keys(next) as Array<keyof TrustCounters>) {
            if (next[key] !== null && next[key] !== undefined) {
              (merged as Record<string, unknown>)[key] = next[key];
            }
          }
          return merged;
        });
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const cards = counters
    ? [
        { label: t('trust.statScreened'), value: counters.appsScreened },
        { label: t('trust.statRejected'), value: counters.scamsRejected },
        { label: t('trust.statChecks'), value: counters.checksRun },
        { label: t('trust.statGreenCheck'), value: counters.greenCheckCount },
      ]
    : [];

  return (
    <main className="container page-main trust-page">
      <div className="page-heading">
        <span className="section-kicker">{t('trust.kicker')}</span>
        <h1>{t('trust.title')}</h1>
        <p>{t('trust.subtitle')}</p>
      </div>

      {loading ? (
        <LoadingState message={t('trust.loading')} />
      ) : (
        <section className="trust-counters" aria-label={t('trust.countersAria')}>
          {cards.map((card) => (
            <div className="trust-counter" key={card.label}>
              <strong>{card.value === null || !Number.isFinite(card.value) ? '—' : formatNumber(locale, card.value)}</strong>
              <span>{card.label}</span>
            </div>
          ))}
        </section>
      )}
      {counters?.countersSince && (
        <p className="trust-counters-since">
          {t('trust.countersSince', { date: formatDateLocale(locale, counters.countersSince) })}
        </p>
      )}

      {counters && (
        <section className="section-block trust-metrics" aria-labelledby="trust-metrics-title">
          <div className="section-heading">
            <div>
              <h2 id="trust-metrics-title">{t('trust.metricsTitle')}</h2>
            </div>
          </div>
          <dl className="trust-metric-list">
            {(
              [
                ['listed', counters.appsListed],
                ['identity', counters.identityVerifiedCount],
                ['confirmedReports', counters.reportsConfirmed],
              ] as const
            ).map(([key, value]) => (
              <div className="trust-metric" key={key}>
                <dt>
                  <strong>{value === null || !Number.isFinite(value) ? '—' : formatNumber(locale, value)}</strong>{' '}
                  {t(`trust.metric.${key}` as MessageKey)}
                </dt>
                <dd>{t(`trust.metric.${key}Def` as MessageKey)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section className="section-block" aria-labelledby="trust-steps-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('trust.stepsKicker')}</span>
            <h2 id="trust-steps-title">{t('trust.stepsTitle')}</h2>
          </div>
        </div>
        <p>{t('trust.stepsText')}</p>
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
        <p>{t('trust.stepsNote')}</p>
      </section>

      <section className="section-block" aria-labelledby="trust-ranking-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('trust.rankingKicker')}</span>
            <h2 id="trust-ranking-title">{t('trust.rankingTitle')}</h2>
          </div>
        </div>
        <p>{t('trust.gateText')}</p>
        <p>{t('trust.scoreText')}</p>
        <p>{t('trust.completenessText')}</p>
        <p>{t('trust.freshnessText')}</p>
        <p>{t('trust.sponsoredExcluded')}</p>
        <h3>{t('trust.statusTitle')}</h3>
        <p>{t('trust.statusText')}</p>
        <p>{t('trust.scanHistoryText')}</p>
      </section>


      <section className="section-block" aria-labelledby="trust-values-title">
        <h2 id="trust-values-title">{t('trust.valuesTitle')}</h2>
        <p>{t('trust.valuesText')}</p>
        <div className="trust-values">
          {([1, 2, 3, 4] as const).map((n) => (
            <article key={n}>
              <h3>{t(`trust.value${n}Title` as MessageKey)}</h3>
              <p>{t(`trust.value${n}Text` as MessageKey)}</p>
            </article>
          ))}
        </div>
        <h3>{t('trust.statusesTitle')}</h3>
        <p>{t('trust.statusesText')}</p>
        <dl className="trust-status-list">
          {(['identity', 'security', 'unverified', 'warning'] as const).map((key) => (
            <div key={key}>
              <dt><span className={`security-status-badge ${key}`}>{t(`trust.status.${key}` as MessageKey)}</span></dt>
              <dd>{t(`trust.status.${key}Def` as MessageKey)}</dd>
            </div>
          ))}
        </dl>
        <h3>{t('trust.layersTitle')}</h3>
        <p>{t('trust.layersText')}</p>
        <ol className="trust-layers">
          {([1, 2, 3, 4, 5, 6] as const).map((n) => (
            <li key={n}>{t(`trust.layer${n}` as MessageKey)}</li>
          ))}
        </ol>
        <h3>{t('trust.ruleTitle')}</h3>
        <p>{t('trust.ruleText')}</p>
        <h3>{t('trust.verdictsTitle')}</h3>
        <dl className="trust-status-list">
          {(['unknown', 'low', 'risk', 'confirmed'] as const).map((key) => (
            <div key={key}>
              <dt><strong>{t(`trust.verdict.${key}` as MessageKey)}</strong></dt>
              <dd>{t(`trust.verdict.${key}Def` as MessageKey)}</dd>
            </div>
          ))}
        </dl>
        <h3>{t('trust.evidenceTitle')}</h3>
        <p>{t('trust.evidenceText')}</p>
        <h3>{t('trust.appealTitle')}</h3>
        <p>{t('trust.appealText')}</p>
        <p><Link to={lp('/contact')}>{t('trust.appealCta')}</Link></p>
      </section>

      <section className="section-block trust-package" id="security" aria-labelledby="trust-package-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('trust.packageKicker')}</span>
            <h2 id="trust-package-title">{t('trust.packageTitle')}</h2>
          </div>
        </div>
        <p>{t('trust.packageText')}</p>
        <div className="trust-evidence-grid">
          <article>
            <h3>{t('trust.operatorTitle')}</h3>
            <p>{t('trust.operatorText')}</p>
            <p className="trust-evidence-links">
              <Link to={lp('/privacy')}>{t('trust.privacyLink')}</Link>
              {' · '}
              <Link to={lp('/rules')}>{t('trust.rulesLink')}</Link>
            </p>
          </article>
          <article>
            <h3>{t('trust.microsoftTitle')}</h3>
            <p>{t('trust.microsoftText')}</p>
            <p className="trust-evidence-links">
              <a href="https://apps.microsoft.com/detail/9N6Z2S5SLPS6" target="_blank" rel="noreferrer">
                {t('trust.microsoftLink')}
              </a>
            </p>
          </article>
          <article>
            <h3>{t('trust.stripeTitle')}</h3>
            <p>{t('trust.stripeText')}</p>
          </article>
          <article>
            <h3>{t('trust.engineeringTitle')}</h3>
            <p>{t('trust.engineeringText')}</p>
            <p className="trust-scorecard">
              <a
                href="https://scorecard.dev/viewer/?uri=github.com/minibazaar/persian-miniapp-marketplace"
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src="https://api.scorecard.dev/projects/github.com/minibazaar/persian-miniapp-marketplace/badge"
                  alt={t('trust.openssfAlt')}
                  width="180"
                  height="20"
                  loading="lazy"
                />
              </a>
            </p>
            <p className="trust-evidence-links">
              <a
                href="https://github.com/minibazaar/persian-miniapp-marketplace/actions"
                target="_blank"
                rel="noreferrer"
              >
                {t('trust.githubLink')}
              </a>
            </p>
          </article>
          <article>
            <h3>{t('trust.auditTitle')}</h3>
            <p>{t('trust.auditText')}</p>
          </article>
          <article>
            <h3>{t('trust.reportTitle')}</h3>
            <p>{t('trust.reportText')}</p>
            <p className="trust-evidence-links">
              <a href="mailto:founder@minibazaar.app">founder@minibazaar.app</a>
              {' · '}
              <a href="/.well-known/security.txt">{t('trust.securityTxtLink')}</a>
            </p>
          </article>
        </div>
      </section>

      <section className="section-block trust-promise" id="promise" aria-labelledby="trust-promise-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('trust.promiseKicker')}</span>
            <h2 id="trust-promise-title">{t('trust.promiseTitle')}</h2>
          </div>
        </div>
        <p>{t('trust.promiseText')}</p>
        <ol className="trust-promise-list">
          {([1, 2, 3, 4, 5, 6, 7, 8] as const).map((n) => (
            <li key={n}>{t(`trust.promise${n}` as MessageKey)}</li>
          ))}
        </ol>
      </section>

      <section className="section-block trust-check" aria-labelledby="trust-check-title">
        <h2 id="trust-check-title">{t('trust.checkTitle')}</h2>
        <p>{t('trust.checkText')}</p>
        <ScamMiniWidget />
        <p className="trust-links">
          <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          {' · '}
          <Link to={lp('/guides/stay-safe')}>{t('detail.safetyGuideLink')}</Link>
          {' · '}
          <Link to={lp('/guides')}>{t('home.guidesCta')}</Link>
          {' · '}
          <Link to={lp('/charts')}>{t('charts.title')}</Link>
        </p>
      </section>
    </main>
  );
}
