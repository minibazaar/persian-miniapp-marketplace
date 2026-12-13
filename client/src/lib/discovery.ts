/**
 * Trusted Discovery Rate funnel tracking (13 Dec 2026).
 *
 * Privacy-respecting by design: a random per-tab session id lives in
 * sessionStorage (gone when the tab closes), the server stores only
 * an HMAC of it, and no IP, search query text or user id is sent or
 * recorded. No external tracker. Fire-and-forget; failures are silent
 * so tracking can never break discovery.
 *
 * Funnel: discovery (search/Finder) → product_view → evidence_view
 * (trust/evidence section actually seen) → open_click (Open in
 * Telegram / visit tool). TDR = discovery sessions reaching an
 * evidence-informed open of the same product.
 */
const SESSION_KEY = 'mb-discovery-session';

function sessionId(): string {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return 'unavailable-session-id';
  }
}

type DiscoveryEvent =
  | { eventType: 'discovery'; source: 'search' | 'finder' }
  | {
      eventType: 'product_view' | 'evidence_view' | 'open_click';
      productKind: 'mini-app' | 'ai-tool';
      productSlug: string;
    };

export function trackDiscovery(event: DiscoveryEvent, locale: string): void {
  try {
    const body = JSON.stringify({ ...event, sessionId: sessionId(), locale });
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/discovery/events', blob)) return;
    }
    void fetch('/api/discovery/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* tracking must never break the page */
  }
}
