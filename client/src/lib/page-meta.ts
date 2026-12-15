/**
 * Central <head> meta handling (title / description / robots /
 * canonical / Open Graph / Twitter).
 *
 * One stack owns every singleton tag: the route baseline (App.tsx
 * RouteMeta) registers first, page-level overrides (app detail,
 * guides, noindex states) register on top, and removing an entry
 * recomputes from what remains — so cleanup restores the previous
 * values exactly instead of leaving a stale title, a duplicated
 * robots meta, or the home title/description stamped over a lazy
 * page when a dictionary chunk lands.
 *
 * Invariants enforced on every apply:
 * - exactly one description / robots / canonical / og:* / twitter:*
 *   singleton (duplicates left by older code are removed);
 * - canonical + og:url carry the trailing-slash URL form that
 *   actually serves 200 (mirrors prerender.mjs canonUrl);
 * - when the stack empties, the original shell values are restored
 *   byte-for-byte (and tags we created are removed).
 */

export interface PageMeta {
  title?: string;
  description?: string;
  robots?: string;
  /** Path or absolute URL; normalized to the trailing-slash form.
   * Explicit null removes the tag (404 pages claim no canonical). */
  canonical?: string | null;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  ogType?: string;
}

const SITE = 'https://minibazaar.app';
export const INDEX_ROBOTS =
  'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1';
export const NOINDEX_ROBOTS = 'noindex,follow';
export const NOINDEX_NOFOLLOW_ROBOTS = 'noindex,nofollow';

/** Canonical URL for a pathname: site origin + trailing slash. */
export function canonicalUrl(pathname: string): string {
  const path = pathname.startsWith('http')
    ? new URL(pathname).pathname
    : pathname.split(/[?#]/)[0] || '/';
  const slashed = path === '/' || path.endsWith('/') ? path : `${path}/`;
  return `${SITE}${slashed}`;
}

type SingletonSpec = {
  key: keyof PageMeta | 'ogUrl' | 'twitterTitle' | 'twitterDescription' | 'twitterImage';
  selector: string;
  attr: 'content' | 'href';
  create: () => HTMLElement;
};

function metaEl(attrName: 'name' | 'property', value: string): () => HTMLElement {
  return () => {
    const el = document.createElement('meta');
    el.setAttribute(attrName, value);
    return el;
  };
}

const SINGLETONS: SingletonSpec[] = [
  { key: 'description', selector: 'meta[name="description"]', attr: 'content', create: metaEl('name', 'description') },
  { key: 'robots', selector: 'meta[name="robots"]', attr: 'content', create: metaEl('name', 'robots') },
  {
    key: 'canonical',
    selector: 'link[rel="canonical"]',
    attr: 'href',
    create: () => {
      const el = document.createElement('link');
      el.rel = 'canonical';
      return el;
    },
  },
  { key: 'ogType', selector: 'meta[property="og:type"]', attr: 'content', create: metaEl('property', 'og:type') },
  { key: 'ogTitle', selector: 'meta[property="og:title"]', attr: 'content', create: metaEl('property', 'og:title') },
  { key: 'ogDescription', selector: 'meta[property="og:description"]', attr: 'content', create: metaEl('property', 'og:description') },
  { key: 'ogUrl', selector: 'meta[property="og:url"]', attr: 'content', create: metaEl('property', 'og:url') },
  { key: 'ogImage', selector: 'meta[property="og:image"]', attr: 'content', create: metaEl('property', 'og:image') },
  { key: 'twitterTitle', selector: 'meta[name="twitter:title"]', attr: 'content', create: metaEl('name', 'twitter:title') },
  { key: 'twitterDescription', selector: 'meta[name="twitter:description"]', attr: 'content', create: metaEl('name', 'twitter:description') },
  { key: 'twitterImage', selector: 'meta[name="twitter:image"]', attr: 'content', create: metaEl('name', 'twitter:image') },
];

interface BaseSnapshot {
  title: string;
  values: Map<string, string | null>;
}

let base: BaseSnapshot | null = null;
const stack = new Map<string, PageMeta>();

function captureBase(): BaseSnapshot {
  if (base) return base;
  const values = new Map<string, string | null>();
  for (const spec of SINGLETONS) {
    const el = document.querySelector(spec.selector);
    values.set(spec.key, el ? el.getAttribute(spec.attr) : null);
  }
  base = { title: document.title, values };
  return base;
}

function mergedMeta(): Required<Pick<PageMeta, never>> & Record<string, string | undefined> {
  const snapshot = captureBase();
  const merged: Record<string, string | undefined> = {};
  for (const spec of SINGLETONS) {
    merged[spec.key] = snapshot.values.get(spec.key) ?? undefined;
  }
  merged.title = snapshot.title;
  // Insertion order = priority order: later entries win per field.
  for (const entry of stack.values()) {
    for (const [key, value] of Object.entries(entry)) {
      if (value === null) merged[key] = undefined;
      else if (value !== undefined) merged[key] = value;
    }
  }
  if (merged.canonical) merged.canonical = canonicalUrl(merged.canonical);
  // Social tags mirror the resolved title/description/canonical
  // unless an entry overrode them explicitly.
  const explicit = (key: string) =>
    [...stack.values()].some((entry) => (entry as Record<string, unknown>)[key] !== undefined);
  if (!explicit('ogTitle')) merged.ogTitle = merged.title;
  if (!explicit('ogDescription')) merged.ogDescription = merged.description;
  if (!explicit('twitterTitle')) merged.twitterTitle = merged.title;
  if (!explicit('twitterDescription')) merged.twitterDescription = merged.description;
  if (!explicit('twitterImage')) merged.twitterImage = merged.ogImage;
  merged.ogUrl = merged.canonical;
  return merged;
}

function apply(): void {
  const merged = mergedMeta();
  if (merged.title !== undefined) document.title = merged.title;
  for (const spec of SINGLETONS) {
    const value = merged[spec.key];
    const existing = Array.from(document.querySelectorAll<HTMLElement>(spec.selector));
    // Single meta tags: keep the first, drop any duplicates.
    for (const dupe of existing.slice(1)) dupe.remove();
    const el = existing[0];
    if (value === undefined || value === null || value === '') {
      // No resolved value: remove the tag rather than leave a stale
      // one from a previous route (e.g. canonical on a 404).
      el?.remove();
      continue;
    }
    if (el) {
      if (el.getAttribute(spec.attr) !== value) el.setAttribute(spec.attr, value);
    } else {
      const created = spec.create();
      created.setAttribute(spec.attr, value);
      document.head.appendChild(created);
    }
  }
}

/**
 * Register a meta layer under `id` (re-registering the same id
 * replaces it in place, keeping its stack position). Returns the
 * remover; removing restores the next layer down, or the original
 * shell values when the stack empties.
 */
export function setPageMeta(id: string, meta: PageMeta): () => void {
  captureBase();
  stack.set(id, meta);
  apply();
  return () => {
    if (stack.get(id) === meta) {
      stack.delete(id);
      apply();
    }
  };
}
