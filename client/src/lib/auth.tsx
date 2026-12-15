import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  addServerWishlist,
  fetchAuthConfig,
  fetchMe,
  loginWithTelegramInitData,
  logout as apiLogout,
  logoutAll as apiLogoutAll,
  mergeServerRecent,
  mergeServerWishlist,
  recordServerRecent,
  removeServerWishlist,
  updateProfile as apiUpdateProfile,
} from './api';
import { getRecent, getWishlist, replaceRecent, replaceWishlist, setRecentSync, setWishlistSync } from './library';
import { getTelegramInitData } from './telegram';
import { NOINDEX_NOFOLLOW_ROBOTS, setPageMeta } from './page-meta';
import type { AuthConfig, AuthUser } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  /** True until the first /me (and possible Telegram auto-login) settles. */
  loading: boolean;
  config: AuthConfig | null;
  /** Re-reads the session user (after provider sign-in/link flows). */
  refresh: () => Promise<AuthUser | null>;
  /** Applies a user object returned by an auth endpoint + wishlist merge. */
  applySession: (user: AuthUser) => Promise<void>;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  saveProfile: (patch: { displayName?: string; locale?: string }) => Promise<AuthUser>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  // Public provider config (bot username, Google client id) is
  // cached locally so sign-in slots render immediately on repeat
  // visits instead of a spinner while /auth/config loads; the
  // fresh config still replaces it in the background.
  const [config, setConfig] = useState<AuthConfig | null>(() => {
    try {
      const raw = window.localStorage.getItem('minibazaar-auth-config');
      const parsed = raw ? (JSON.parse(raw) as AuthConfig) : null;
      return parsed && typeof parsed === 'object' && 'telegramLoginEnabled' in parsed ? parsed : null;
    } catch {
      return null;
    }
  });
  const mergedForRef = useRef<number | null>(null);

  const mergeWishlist = useCallback(async (userId: number) => {
    if (mergedForRef.current === userId) return;
    mergedForRef.current = userId;
    try {
      const slugs = await mergeServerWishlist(getWishlist());
      replaceWishlist(slugs);
    } catch {
      mergedForRef.current = null;
    }
    // Recently-viewed merges the same way: the guest list (newest
    // first) leads, account-only entries follow, capped at 12.
    try {
      const recent = await mergeServerRecent(getRecent());
      replaceRecent(recent);
    } catch {
      /* local list stays authoritative until the next merge */
    }
  }, []);

  const applySession = useCallback(
    async (nextUser: AuthUser) => {
      setUser(nextUser);
      await mergeWishlist(nextUser.id);
    },
    [mergeWishlist],
  );

  const refresh = useCallback(async () => {
    try {
      const me = await fetchMe();
      setUser(me);
      if (me) await mergeWishlist(me.id);
      return me;
    } catch {
      return null;
    }
  }, [mergeWishlist]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Config lands on its own: the sign-in page's Telegram/
        // Google buttons must not wait behind the (slower) session
        // check — that left empty provider slots on first paint.
        void fetchAuthConfig()
          .then((cfg) => {
            if (!cancelled) {
              setConfig(cfg);
              try {
                window.localStorage.setItem('minibazaar-auth-config', JSON.stringify(cfg));
              } catch {
                /* storage unavailable */
              }
            }
          })
          .catch(() => undefined);
        const me = await fetchMe().catch(() => null);
        if (cancelled) return;
        if (me) {
          setUser(me);
          await mergeWishlist(me.id);
        } else {
          // Inside Telegram, sign in silently with the verified initData.
          const initData = getTelegramInitData();
          if (initData) {
            try {
              const result = await loginWithTelegramInitData(initData);
              if (!cancelled) await applySession(result.user);
            } catch {
              /* stays signed out; the sign-in page remains available */
            }
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applySession, mergeWishlist]);

  // Remember (locally only) whether a session existed, so the
  // header can reserve the right-sized placeholder while /me runs
  // instead of the sign-in button popping in and shifting layout.
  useEffect(() => {
    if (loading) return;
    try {
      if (user) window.localStorage.setItem('minibazaar-signed-in', '1');
      else window.localStorage.removeItem('minibazaar-signed-in');
    } catch {
      /* storage unavailable */
    }
  }, [loading, user]);

  // Keep the server wishlist in step with local toggles while signed in.
  useEffect(() => {
    if (!user) {
      setWishlistSync(null);
      setRecentSync(null);
      return;
    }
    setWishlistSync((slug, added) => {
      const sync = added ? addServerWishlist(slug) : removeServerWishlist(slug);
      void sync.catch(() => {
        /* local list stays authoritative until the next merge */
      });
    });
    setRecentSync((slug) => {
      void recordServerRecent(slug).catch(() => {
        /* local list stays authoritative until the next merge */
      });
    });
    return () => {
      setWishlistSync(null);
      setRecentSync(null);
    };
  }, [user]);

  // Drop the service worker's API cache on sign-out so nothing
  // account-adjacent persists on a shared device (sw.js v2 already
  // refuses to cache private API responses; this is belt-and-braces).
  const clearApiCache = useCallback(() => {
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'mb-clear-api-cache' });
    } catch {
      /* no service worker */
    }
  }, []);

  const signOut = useCallback(async () => {
    await apiLogout();
    mergedForRef.current = null;
    setUser(null);
    clearApiCache();
  }, [clearApiCache]);

  const signOutEverywhere = useCallback(async () => {
    await apiLogoutAll();
    mergedForRef.current = null;
    setUser(null);
    clearApiCache();
  }, [clearApiCache]);

  const saveProfile = useCallback(async (patch: { displayName?: string; locale?: string }) => {
    const updated = await apiUpdateProfile(patch);
    setUser(updated);
    return updated;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, config, refresh, applySession, signOut, signOutEverywhere, saveProfile }),
    [user, loading, config, refresh, applySession, signOut, signOutEverywhere, saveProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Marks account-only pages noindex (they must never enter search
 * indexes). Goes through the central meta stack: exactly one robots
 * tag, restored exactly when the page unmounts — the old version
 * appended a duplicate robots meta next to the shell's index,follow. */
export function useNoIndex(active = true): void {
  useEffect(() => {
    if (!active) return;
    return setPageMeta('noindex', { robots: NOINDEX_NOFOLLOW_ROBOTS });
  }, [active]);
}

/** Play-style avatar: profile photo, or a colored initial-letter disc. */
export function Avatar({ user, size = 36 }: { user: AuthUser; size?: number }) {
  const label = (user.displayName || user.email || user.username || 'M').trim();
  const initial = [...label][0]?.toUpperCase() ?? 'M';
  if (user.avatarUrl) {
    return (
      <img
        className="account-avatar"
        src={user.avatarUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      className="account-avatar account-avatar-initial"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
