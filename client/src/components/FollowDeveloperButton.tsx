import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useAuth } from '../lib/auth';
import { toggleFollowDeveloper, useFollowedDevelopers } from '../lib/follows';
import { formatNumber } from '../lib/format';

/**
 * Follow/unfollow button for a developer, with the real follower
 * count when the server provided one. Signed-out visitors get a
 * sign-in prompt instead of a dead button.
 */
export function FollowDeveloperButton({
  slug,
  followerCount,
}: {
  slug: string;
  /** Server-provided follower count; updated from toggle responses. */
  followerCount?: number;
}) {
  const { locale, t, lp } = useI18n();
  const { user } = useAuth();
  const follows = useFollowedDevelopers();
  const following = follows.includes(slug);
  const [busy, setBusy] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [error, setError] = useState(false);
  const [count, setCount] = useState<number | undefined>(followerCount);

  // The developer profile may arrive after first paint (app page).
  useEffect(() => {
    if (followerCount !== undefined) setCount(followerCount);
  }, [followerCount]);

  async function handleToggle() {
    if (!user) {
      setShowPrompt(true);
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const result = await toggleFollowDeveloper(slug);
      setCount(result.followerCount);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="follow-developer">
      <button
        type="button"
        className={following ? 'button button-secondary follow-button following' : 'button button-outline follow-button'}
        aria-pressed={following}
        disabled={busy}
        onClick={() => void handleToggle()}
      >
        {following ? `✓ ${t('follow.following')}` : t('follow.follow')}
      </button>
      {count !== undefined && (
        <span className="follow-count">{t('follow.followers', { count: formatNumber(locale, count) })}</span>
      )}
      {showPrompt && !user && (
        <span className="follow-prompt" role="note">
          {t('follow.signInPrompt')} <Link to={lp('/signin')}>{t('follow.signInLink')}</Link>
        </span>
      )}
      {error && (
        <span className="follow-error" role="alert">
          {t('follow.error')}
        </span>
      )}
    </span>
  );
}
