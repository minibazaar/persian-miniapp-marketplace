import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { postScamCheck } from '../lib/api';

/**
 * Compact scam-check: type a username/link/wallet, land on /check/<slug>.
 * Falls back to a slugified navigation when the API is unreachable so
 * the check page can retry the POST itself.
 */
export function ScamMiniWidget({ compact = false }: { compact?: boolean }) {
  const { t, lp } = useI18n();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) {
      setError(t('scam.errUsername'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await postScamCheck(value);
      navigate(lp(`/check/${encodeURIComponent(result.slug)}`));
    } catch {
      // Let the check page surface the failure and offer a retry.
      const fallbackSlug = value.replace(/^@/, '').replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9_-]+/g, '-');
      navigate(lp(`/check/${encodeURIComponent(fallbackSlug)}?input=${encodeURIComponent(value)}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={compact ? 'scam-mini-widget compact' : 'scam-mini-widget'} onSubmit={handleSubmit} role="search">
      <label className="sr-only" htmlFor={compact ? 'scam-mini-compact' : 'scam-mini'}>
        {t('scam.anyInputLabel')}
      </label>
      <input
        id={compact ? 'scam-mini-compact' : 'scam-mini'}
        dir="ltr"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        placeholder={t('scam.anyInputPlaceholder')}
      />
      <button type="submit" className="button button-primary" disabled={busy}>
        {busy ? t('scam.checking') : t('scam.check')}
      </button>
      {error && (
        <span className="scam-mini-error" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
