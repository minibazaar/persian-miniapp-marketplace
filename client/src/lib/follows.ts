/**
 * Developer follows (pass 2): the signed-in user's followed
 * developer slugs, mirrored in a tiny external store (same pattern
 * as lib/library) so the app page, developer page, home strip and
 * account page all stay in sync without reloads.
 *
 * Server state is authoritative: the list loads once per signed-in
 * user from GET /api/account/follows, toggles apply optimistically
 * and roll back if the request fails.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { fetchMyFollows, followDeveloper, unfollowDeveloper } from './api';
import { useAuth } from './auth';
import type { FollowDeveloperResult } from '../types';

const listeners = new Set<() => void>();
let followsCache: string[] = [];
/** User id the cache was loaded for; null = not loaded / signed out. */
let loadedForUserId: number | null = null;
let loadingForUserId: number | null = null;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFollows(): string[] {
  return followsCache;
}

export function isFollowing(slug: string): boolean {
  return followsCache.includes(slug);
}

function replaceFollows(slugs: string[]): void {
  followsCache = [...slugs];
  emit();
}

/** Load the follow list for a user once; concurrent calls share it. */
function ensureFollowsLoaded(userId: number): void {
  if (loadedForUserId === userId || loadingForUserId === userId) return;
  loadingForUserId = userId;
  fetchMyFollows()
    .then((slugs) => {
      loadedForUserId = userId;
      replaceFollows(slugs);
    })
    .catch(() => {
      /* stays empty until a later mount retries */
    })
    .finally(() => {
      if (loadingForUserId === userId) loadingForUserId = null;
    });
}

/**
 * Follow/unfollow a developer. Applies optimistically, then trusts
 * the server response (following + real followerCount); on failure
 * the previous state is restored and the error is rethrown.
 */
export async function toggleFollowDeveloper(slug: string): Promise<FollowDeveloperResult> {
  const wasFollowing = isFollowing(slug);
  replaceFollows(wasFollowing ? followsCache.filter((s) => s !== slug) : [...followsCache, slug]);
  try {
    const result = wasFollowing ? await unfollowDeveloper(slug) : await followDeveloper(slug);
    replaceFollows(
      result.following
        ? [...new Set([...followsCache, slug])]
        : followsCache.filter((s) => s !== slug),
    );
    return result;
  } catch (err) {
    replaceFollows(wasFollowing ? [...new Set([...followsCache, slug])] : followsCache.filter((s) => s !== slug));
    throw err;
  }
}

/**
 * Followed developer slugs for the signed-in user (empty when
 * signed out). Loads the server list on first use per user and
 * clears the cache on sign-out.
 */
export function useFollowedDevelopers(): string[] {
  const { user } = useAuth();
  const follows = useSyncExternalStore(subscribe, getFollows, () => []);

  useEffect(() => {
    if (user) {
      ensureFollowsLoaded(user.id);
    } else if (loadedForUserId !== null || followsCache.length > 0) {
      loadedForUserId = null;
      replaceFollows([]);
    }
  }, [user]);

  return user ? follows : [];
}
