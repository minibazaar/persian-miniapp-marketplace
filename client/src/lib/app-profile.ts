import type { MarketplaceApp } from '../types';
import { safeExternalUrl } from './safety';

/**
 * App profile enrichment helpers (Workstream 7) — client mirror of
 * server/src/app-profile.ts. The server payload already carries
 * `deepLink`; the builder here covers prerender snapshots and any
 * payload that predates the field, with identical rules.
 */

const USERNAME_PATTERN = /^[A-Za-z0-9_]{5,64}$/;
const SHORT_NAME_PATTERN = /^[A-Za-z0-9_]{1,64}$/;

/**
 * "Open in Telegram" href: with a Mini App short name the link
 * opens the Mini App directly (`?startapp=minibazaar`); without
 * one it opens the bot chat (`?start=minibazaar`). An unusable
 * username falls back to the catalog link.
 */
export function buildTelegramDeepLink(
  app: Pick<MarketplaceApp, 'username' | 'appShortName' | 'link' | 'deepLink'>,
): string {
  // Server-supplied links are untrusted input: only https t.me
  // URLs may become the Open-in-Telegram href.
  const deepLink = safeExternalUrl(app.deepLink, { telegramOnly: true });
  if (deepLink) return deepLink;
  const username = (app.username ?? '').trim().replace(/^@/, '');
  if (!USERNAME_PATTERN.test(username)) {
    return safeExternalUrl(app.link, { telegramOnly: true }) ?? '';
  }
  const shortName = (app.appShortName ?? '').trim();
  if (shortName && SHORT_NAME_PATTERN.test(shortName)) {
    return `https://t.me/${encodeURIComponent(username)}/${encodeURIComponent(shortName)}?startapp=minibazaar`;
  }
  return `https://t.me/${encodeURIComponent(username)}?start=minibazaar`;
}

export type IntroVideoKind = 'youtube' | 'vimeo' | 'mp4' | 'link';

export interface IntroVideoEmbed {
  kind: IntroVideoKind;
  /** Privacy-friendly embed URL for YouTube/Vimeo; null otherwise. */
  embedUrl: string | null;
}

/**
 * Classifies an intro-video URL for rendering: YouTube (nocookie
 * host) and Vimeo (dnt=1) embed in an iframe, direct mp4 files
 * play in a native <video> (controls, no autoplay), anything else
 * renders as a plain external link.
 */
export function classifyIntroVideoUrl(url: string): IntroVideoEmbed {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { kind: 'link', embedUrl: null };
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' && segments.length >= 1 && /^[\w-]{6,20}$/.test(segments[0])) {
    return { kind: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${segments[0]}?rel=0` };
  }
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    const watchId = parsed.searchParams.get('v') ?? '';
    const pathId =
      segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0]) ? segments[1] : '';
    const id = /^[\w-]{6,20}$/.test(watchId) ? watchId : pathId;
    if (/^[\w-]{6,20}$/.test(id)) {
      return { kind: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
    }
    return { kind: 'link', embedUrl: null };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = segments.find((segment) => /^\d{5,15}$/.test(segment)) ?? '';
    if (id) {
      return { kind: 'vimeo', embedUrl: `https://player.vimeo.com/video/${id}?dnt=1` };
    }
    return { kind: 'link', embedUrl: null };
  }
  if (/\.mp4$/i.test(parsed.pathname)) {
    return { kind: 'mp4', embedUrl: null };
  }
  return { kind: 'link', embedUrl: null };
}

/** Display host for an official-website link (falls back to the URL). */
export function websiteHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
