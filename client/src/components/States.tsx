export function LoadingState({ message = 'در حال بارگذاری…' }: { message?: string }) {
  return (
    <div className="state-card" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>{message}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state-card error-state" role="alert">
      <span className="state-icon" aria-hidden="true">!</span>
      <h2>مشکلی پیش آمد</h2>
      <p>{message}</p>
      {onRetry && (
        <button className="button button-primary" type="button" onClick={onRetry}>
          تلاش دوباره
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
