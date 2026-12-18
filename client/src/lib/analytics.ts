/**
 * Privacy-first Mixpanel integration (15 Dec 2026).
 *
 * Deliberately NOT the Mixpanel browser SDK: no autocapture, no
 * session replay, no cookies, no persistent identifier, no user
 * profiles, no identify() call. Events are sent directly to the
 * Mixpanel EU ingestion endpoint with `ip=0` so Mixpanel does not
 * geolocate or store the visitor IP.
 *
 * Disabled entirely when NEXT_PUBLIC_MIXPANEL_TOKEN (or VITE_MIXPANEL_TOKEN) is absent. Also
 * disabled when the visitor opted out on the Privacy page, sends
 * Do Not Track, or sends Global Privacy Control.
 *
 * Only aggregate properties are ever sent: language, category slug
 * and app slug. Never search text, names, emails, Telegram ids,
 * wallet addresses, or any other personal data.
 */

const TOKEN =
  ((import.meta.env.NEXT_PUBLIC_MIXPANEL_TOKEN as string | undefined) ??
    (import.meta.env.VITE_MIXPANEL_TOKEN as string | undefined))?.trim() ?? '';
const RAW_HOST =
  (import.meta.env.VITE_MIXPANEL_API_HOST as string | undefined)?.trim() ??
  'https://api-eu.mixpanel.com';
// Only Mixpanel's regional ingestion hosts are allowed, so a
// misconfigured env var can never exfiltrate events elsewhere.
const ALLOWED_HOSTS = new Set([
  'https://api-eu.mixpanel.com',
  'https://api.mixpanel.com',
  'https://api-in.mixpanel.com',
]);
const API_HOST = ALLOWED_HOSTS.has(RAW_HOST.replace(/\/$/, ''))
  ? RAW_HOST.replace(/\/$/, '')
  : 'https://api-eu.mixpanel.com';

const OPT_OUT_KEY = 'mb-analytics-opt-out';
const SESSION_KEY = 'mb-analytics-session';

export type AnalyticsEvent = 'page_view' | 'search' | 'app_view' | 'submit_start';

export interface AnalyticsProps {
  language?: string;
  category?: string;
  app_slug?: string;
  route?: string;
}

export function isAnalyticsOptedOut(): boolean {
  try {
    if (window.localStorage.getItem(OPT_OUT_KEY) === '1') return true;
  } catch {
    /* storage unavailable */
  }
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.globalPrivacyControl === true) return true;
  if (navigator.doNotTrack === '1') return true;
  return false;
}

export function setAnalyticsOptOut(optedOut: boolean): void {
  try {
    if (optedOut) window.localStorage.setItem(OPT_OUT_KEY, '1');
    else window.localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    /* storage unavailable: opt-out simply does not persist */
  }
}

export function analyticsEnabled(): boolean {
  return TOKEN.length > 0 && !isAnalyticsOptedOut();
}

/**
 * Random per-tab identifier (sessionStorage only): links the few
 * events of one visit into a funnel, never persists across visits,
 * and is never tied to an account.
 */
function sessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return 'anonymous';
  }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const recent = new Map<string, number>();

function cleanProps(props: AnalyticsProps): Record<string, string> {
  const out: Record<string, string> = {};
  if (props.language && ['fa', 'ar', 'en'].includes(props.language)) {
    out.language = props.language;
  }
  if (props.category && SLUG_RE.test(props.category)) out.category = props.category;
  if (props.app_slug && SLUG_RE.test(props.app_slug)) out.app_slug = props.app_slug;
  if (props.route && SLUG_RE.test(props.route)) out.route = props.route;
  return out;
}

export function trackEvent(event: AnalyticsEvent, props: AnalyticsProps = {}): void {
  if (!analyticsEnabled()) return;
  const clean = cleanProps(props);
  // Dedupe identical events fired twice in quick succession
  // (StrictMode double effects, double mounts).
  const dedupeKey = `${event}:${JSON.stringify(clean)}`;
  const now = Date.now();
  if (now - (recent.get(dedupeKey) ?? 0) < 1000) return;
  recent.set(dedupeKey, now);

  const payload = [
    {
      event,
      properties: {
        token: TOKEN,
        distinct_id: sessionId(),
        time: Math.floor(now / 1000),
        $insert_id: crypto.randomUUID(),
        ip: 0,
        ...clean,
      },
    },
  ];
  const body = new URLSearchParams({ data: btoa(JSON.stringify(payload)) }).toString();
  const url = `${API_HOST}/track?ip=0`;
  try {
    if (navigator.sendBeacon) {
      const sent = navigator.sendBeacon(
        url,
        new Blob([body], { type: 'application/x-www-form-urlencoded' }),
      );
      if (sent) return;
    }
    void fetch(url, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      credentials: 'omit',
      keepalive: true,
      mode: 'no-cors',
    }).catch(() => undefined);
  } catch {
    /* analytics must never break the page */
  }
}

/** Route bucket for page_view; private routes are never tracked. */
export function pageViewProps(pathname: string, language: string): AnalyticsProps | null {
  const bare = pathname.replace(/^\/(ar|en)(?=\/|$)/, '') || '/';
  if (/^\/(signin|account|settings|admin|my-apps)(\/|$)/.test(bare)) return null;
  const app = bare.match(/^\/app\/([a-z0-9-]+)\/?$/);
  if (app) return { language, route: 'app', app_slug: app[1] };
  const category = bare.match(/^\/category\/([a-z0-9-]+)\/?$/);
  if (category) return { language, route: 'category', category: category[1] };
  const route = bare === '/' ? 'home' : bare.split('/')[1] || 'home';
  return { language, route };
}
