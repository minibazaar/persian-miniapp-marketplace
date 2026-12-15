import { useEffect, useState, useSyncExternalStore } from 'react';
import { useI18n } from '../i18n';
import { isServerWaking, subscribeServerWaking } from '../lib/api';

function useServerWaking(): boolean {
  return useSyncExternalStore(subscribeServerWaking, isServerWaking, isServerWaking);
}

// Count mounted LoadingStates so the floating banner only appears when no
// loading card is on screen (e.g. during a slow POST on Submit/Promote).
let mountedLoadingStates = 0;
const loadingCountListeners = new Set<() => void>();

function notifyLoadingCount() {
  loadingCountListeners.forEach((listener) => listener());
}

export function LoadingState({ message }: { message?: string }) {
  const { t } = useI18n();
  const waking = useServerWaking();

  useEffect(() => {
    mountedLoadingStates += 1;
    notifyLoadingCount();
    return () => {
      mountedLoadingStates -= 1;
      notifyLoadingCount();
    };
  }, []);

  return (
    <div className="state-card" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{waking ? t('state.connecting') : (message ?? t('state.loading'))}</p>
      {waking && <p className="state-hint">{t('state.connectingHint')}</p>}
    </div>
  );
}

/**
 * Floating "connecting" pill shown while the server is waking and no
 * LoadingState card is visible (mutation flows). Rendered once in App.
 */
export function WakingBanner() {
  const { t } = useI18n();
  const waking = useServerWaking();
  // Dismissal is per waking episode: tapping × (or 20s elapsing —
  // a hung background request must not pin the pill over loaded
  // content forever) hides it until the server-waking signal next
  // clears and re-fires. Load/error of the blocking request clears
  // the signal in lib/api.ts, which also dismisses the pill.
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!waking) {
      setDismissed(false);
      return;
    }
    const timer = window.setTimeout(() => setDismissed(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [waking]);
  const loadingVisible = useSyncExternalStore(
    (listener) => {
      loadingCountListeners.add(listener);
      return () => {
        loadingCountListeners.delete(listener);
      };
    },
    () => mountedLoadingStates > 0,
    () => false,
  );

  if (!waking || loadingVisible || dismissed) return null;
  return (
    <div className="waking-banner" role="status">
      <span className="spinner spinner-small" aria-hidden="true" />
      <span>{t('state.connecting')}</span>
      <button
        type="button"
        className="waking-banner-close"
        aria-label={t('state.dismissConnecting')}
        onClick={() => setDismissed(true)}
      >
        ×
      </button>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="state-card error-state" role="alert">
      <span className="state-icon" aria-hidden="true">!</span>
      <h2>{t('state.errorTitle')}</h2>
      <p>{message}</p>
      {onRetry && (
        <button className="button button-primary" type="button" onClick={onRetry}>
          {t('state.retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="state-card">
      <span className="state-icon" aria-hidden="true">⌕</span>
      <h2>{title}</h2>
      <p>{message}</p>
    </div>
  );
}
