import { useI18n } from '../i18n';

export function LoadingState({ message }: { message?: string }) {
  const { t } = useI18n();
  return (
    <div className="state-card" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{message ?? t('state.loading')}</p>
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
