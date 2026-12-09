import { useEffect, useSyncExternalStore } from 'react';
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

  if (!waking || loadingVisible) return null;
  return (
    <div className="waking-banner" role="status">
      <span className="spinner spinner-small" aria-hidden="true" />
      <span>{t('state.connecting')}</span>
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
