/**
 * Personal library stored on the device: wishlist + recently viewed.
 * localStorage keys: `mb_wishlist` (app slugs), `mb_recent` (max 12).
 * A tiny external store so every card/rail stays in sync without reloads.
 */
import { useSyncExternalStore } from 'react';

export const WISHLIST_KEY = 'mb_wishlist';
export const RECENT_KEY = 'mb_recent';
export const RECENT_MAX = 12;

function readList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeList(key: string, slugs: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(slugs));
  } catch {
    /* storage unavailable (private mode etc.) — library stays in memory */
  }
}

const listeners = new Set<() => void>();
let wishlistCache: string[] | null = null;
let recentCache: string[] | null = null;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWishlist(): string[] {
  if (wishlistCache === null) wishlistCache = readList(WISHLIST_KEY);
  return wishlistCache;
}

export function getRecent(): string[] {
  if (recentCache === null) recentCache = readList(RECENT_KEY);
  return recentCache;
}

export function isWishlisted(slug: string): boolean {
  return getWishlist().includes(slug);
}

export function toggleWishlist(slug: string): boolean {
  const current = getWishlist();
  const next = current.includes(slug) ? current.filter((s) => s !== slug) : [slug, ...current];
  wishlistCache = next;
  writeList(WISHLIST_KEY, next);
  emit();
  const added = next.includes(slug);
  wishlistSync?.(slug, added);
  return added;
}

/** Replace the local wishlist (used after server sync/merge). */
export function replaceWishlist(slugs: string[]): void {
  wishlistCache = [...slugs];
  writeList(WISHLIST_KEY, wishlistCache);
  emit();
}

type WishlistSync = (slug: string, added: boolean) => void;
let wishlistSync: WishlistSync | null = null;

/** Auth layer registers a server sync hook while signed in. */
export function setWishlistSync(sync: WishlistSync | null): void {
  wishlistSync = sync;
}

type RecentSync = (slug: string) => void;
let recentSync: RecentSync | null = null;

/** Auth layer registers a server sync hook while signed in. */
export function setRecentSync(sync: RecentSync | null): void {
  recentSync = sync;
}

/** Record an app view: newest first, de-duplicated, capped at RECENT_MAX. */
export function recordRecent(slug: string): void {
  const next = [slug, ...getRecent().filter((s) => s !== slug)].slice(0, RECENT_MAX);
  recentCache = next;
  writeList(RECENT_KEY, next);
  emit();
  recentSync?.(slug);
}

/** Replace the local recent list (used after server sync/merge). */
export function replaceRecent(slugs: string[]): void {
  recentCache = [...slugs].slice(0, RECENT_MAX);
  writeList(RECENT_KEY, recentCache);
  emit();
}

/** Remove one app from the recent list (local; caller syncs server). */
export function removeRecent(slug: string): void {
  replaceRecent(getRecent().filter((s) => s !== slug));
}

/** Clear the recent list (local; caller syncs server). */
export function clearRecent(): void {
  replaceRecent([]);
}

/** Wishlist slugs, re-rendering subscribers on every toggle. */
export function useWishlist(): string[] {
  return useSyncExternalStore(subscribe, getWishlist, () => []);
}

/** Recently-viewed slugs (newest first), re-rendering on change. */
export function useRecent(): string[] {
  return useSyncExternalStore(subscribe, getRecent, () => []);
}
