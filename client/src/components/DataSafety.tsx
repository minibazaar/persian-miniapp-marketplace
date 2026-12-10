import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { fa, type MessageKey } from '../i18n/fa';
import { approxUsdForStars, approxUsdForTon, formatApproxUsd } from '../lib/pricing';
import { resolveDataSafety, resolvePricing, securitySteps } from '../lib/safety';
import type { MarketplaceApp, SafetySignal } from '../types';
import { GreenCheckBadge } from './AppCard';

type RowState = 'pass' | 'warn' | 'fail' | 'unknown';

const STATE_ICON: Record<RowState, string> = { pass: '✓', warn: '!', fail: '✕', unknown: '?' };

function signalState(signal: SafetySignal, goodWhen: boolean): RowState {
  if (signal === 'unknown') return 'unknown';
  return signal === goodWhen ? 'pass' : 'fail';
}

function SafetyRow({ state, label, detail }: { state: RowState; label: string; detail: string }) {
  const { t } = useI18n();
  const stateKey = `detail.dsState.${state}` as MessageKey;
  return (
    <li className={`ds-row ds-${state}`}>
      <span className="ds-icon" aria-hidden="true">
        {STATE_ICON[state]}
      </span>
      <span className="ds-copy">
        <strong>{label}</strong>
        <small>{detail}</small>
      </span>
      <span className="ds-state">{t(stateKey)}</span>
    </li>
  );
}

/**
 * "Data safety" section: explicit pass/warn/fail rows tied to the
 * green-check steps and the server's data-safety fields. Anything
 * the server has not verified renders as "Not verified".
 */
export function DataSafetySection({ app }: { app: MarketplaceApp }) {
  const { locale, t, lp } = useI18n();
  const safety = resolveDataSafety(app);
  const pricing = resolvePricing(app);
  const steps = securitySteps(app);
  const stepState = (key: string): RowState => {
    const step = steps.find((s) => s.key === key);
    if (!step) return 'unknown';
    return step.passed ? 'pass' : 'warn';
  };

  const payments = safety.payments;
  const paymentNames = payments
    ? [
        payments.stars ? t('detail.dsPayStars') : null,
        payments.ton ? t('detail.dsPayTon') : null,
        payments.card ? t('detail.dsPayCard') : null,
      ].filter((name): name is string => name !== null)
    : [];
  const paymentDetail =
    payments === null
      ? t('detail.dsNotVerified')
      : paymentNames.length > 0
        ? t('detail.dsPaymentsList', { methods: paymentNames.join(locale === 'en' ? ', ' : '، ') })
        : t('detail.dsPaymentsNone');

  return (
    <section className="data-safety-section" aria-labelledby="data-safety-title">
      <h2 id="data-safety-title">{t('detail.dataSafetyTitle')}</h2>
      <p>{t('detail.dataSafetyIntro')}</p>
      <ul className="ds-rows">
        <SafetyRow
          state={signalState(safety.walletConnect, false) === 'fail' ? 'warn' : signalState(safety.walletConnect, false)}
          label={t('detail.dsWalletConnect')}
          detail={
            safety.walletConnect === 'unknown'
              ? t('detail.dsNotVerified')
              : safety.walletConnect
                ? t('detail.dsWalletYes')
                : t('detail.dsWalletNo')
          }
        />
        <SafetyRow
          state={signalState(safety.seedPhraseAsk, false)}
          label={t('detail.dsSeedPhrase')}
          detail={
            safety.seedPhraseAsk === 'unknown'
              ? t('detail.dsNotVerified')
              : safety.seedPhraseAsk
                ? t('detail.dsSeedYes')
                : t('detail.dsSeedNo')
          }
        />
        <SafetyRow
          state={payments === null ? 'unknown' : 'pass'}
          label={t('detail.dsPayments')}
          detail={paymentDetail}
        />
        <SafetyRow
          state={signalState(safety.externalLinks, false) === 'fail' ? 'warn' : signalState(safety.externalLinks, false)}
          label={t('detail.dsExternalLinks')}
          detail={
            safety.externalLinks === 'unknown'
              ? t('detail.dsNotVerified')
              : safety.externalLinks
                ? t('detail.dsExternalYes')
                : t('detail.dsExternalNo')
          }
        />
        <SafetyRow
          state={safety.dataCollected === null ? 'unknown' : safety.dataCollected.length > 0 ? 'warn' : 'pass'}
          label={t('detail.dsDataCollected')}
          detail={
            safety.dataCollected === null
              ? t('detail.dsNotVerified')
              : safety.dataCollected.length > 0
                ? t('detail.dsDataList', {
                    items: safety.dataCollected
                      .map((code) => {
                        const key = `detail.dataItem.${code}` as MessageKey;
                        return key in fa ? t(key) : code;
                      })
                      .join(locale === 'en' ? ', ' : '، '),
                  })
                : t('detail.dsDataNone')
          }
        />
        <SafetyRow state={stepState('bot_verified')} label={t('detail.dsBot')} detail={t('security.step.bot_verified')} />
        <SafetyRow state={stepState('link_valid')} label={t('detail.dsLink')} detail={t('security.step.link_valid')} />
        <SafetyRow state={stepState('no_reports')} label={t('detail.dsReports')} detail={t('security.step.no_reports')} />
        <SafetyRow
          state={stepState('no_impersonation')}
          label={t('detail.dsImpersonation')}
          detail={t('security.step.no_impersonation')}
        />
      </ul>

      {(pricing.stars !== null || pricing.ton !== null) && (
        <div className="ds-pricing">
          <h3>{t('detail.priceTitle')}</h3>
          {pricing.stars !== null && (
            <p>
              {t('detail.priceStars', { stars: pricing.stars })} ·{' '}
              {t('detail.priceApprox', { usd: formatApproxUsd(locale, approxUsdForStars(pricing.stars)) })}
            </p>
          )}
          {pricing.ton !== null && (
            <p>
              {t('detail.priceTon', { ton: pricing.ton })} ·{' '}
              {t('detail.priceApprox', { usd: formatApproxUsd(locale, approxUsdForTon(pricing.ton)) })}
            </p>
          )}
          <small>{t('detail.priceApproxNote')}</small>
        </div>
      )}

      <p className="ds-check-link">
        <Link to={lp(`/check/${encodeURIComponent(app.slug)}`)}>{t('detail.viewCheck')}</Link>
        {' · '}
        <Link to={lp('/trust')}>{t('trust.linkText')}</Link>
      </p>
    </section>
  );
}

/**
 * One-line "Before you open" verdict generated from the green-check
 * steps, shown directly above the install CTA.
 */
export function BeforeYouOpen({ app }: { app: MarketplaceApp }) {
  const { t, lp } = useI18n();
  const steps = securitySteps(app);
  const safety = resolveDataSafety(app);
  const parts: string[] = [];
  const passed = (key: string) => steps.find((s) => s.key === key)?.passed;
  if (passed('bot_verified')) parts.push(t('detail.beforeBot'));
  if (passed('scan_clean')) parts.push(t('detail.beforeCleanText'));
  if (safety.seedPhraseAsk === false) parts.push(t('detail.beforeNoSeed'));
  if (safety.walletConnect === false) parts.push(t('detail.beforeNoWallet'));
  if (safety.walletConnect === true) parts.push(t('detail.beforeWallet'));
  if (passed('no_reports')) parts.push(t('detail.beforeNoReports'));
  if (parts.length === 0) parts.push(t('detail.beforeUnknown'));
  return (
    <div className={`before-open${app.security?.greenCheck ? ' verified' : ''}`} role="note">
      <span className="before-open-label">
        {app.security?.greenCheck && <GreenCheckBadge compact />} {t('detail.beforeTitle')}
      </span>
      <span className="before-open-line">{parts.join(' · ')}</span>
      <Link to={lp(`/check/${encodeURIComponent(app.slug)}`)}>{t('detail.viewCheck')}</Link>
    </div>
  );
}
