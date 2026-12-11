/**
 * First-paint data embedded in prerender shells
 * (`<script id="mb-prerender" type="application/json">`, written by
 * scripts/prerender.mjs). Pages initialize their state from this
 * snapshot so real content paints immediately, then refresh from
 * the API in the background (stale-while-revalidate). When the API
 * is unreachable or waking up, the snapshot keeps the page useful
 * instead of showing an error.
 */
import type {
  AppDetail,
  CategorySummary,
  MarketplaceApp,
  MarketplaceStats,
  ScamStats,
  TrustStats,
} from '../types';

export interface PrerenderData {
  /** Catalog snapshot timestamp (global verification-run date). */
  refreshedAt?: string;
  apps?: MarketplaceApp[];
  categories?: CategorySummary[];
  stats?: MarketplaceStats;
  scamStats?: ScamStats | null;
  trustStats?: TrustStats | null;
  app?: AppDetail;
}

let cached: PrerenderData | null | undefined;

export function getPrerenderData(): PrerenderData | null {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const el = document.getElementById('mb-prerender');
    if (el?.textContent) {
      cached = JSON.parse(el.textContent) as PrerenderData;
    }
  } catch {
    cached = null;
  }
  return cached;
}
