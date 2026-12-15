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

export interface PrerenderFooterData {
  /** Category slugs in footer order (locale count desc, thin omitted). */
  categorySlugs: string[];
  /** Top apps for the footer column, shell locale only. */
  topApps: Array<{ slug: string; nameFa: string; nameAr?: string; nameEn?: string }>;
}

export interface PrerenderData {
  /** Tiny footer snapshot embedded in every shell so the footer
   * never downloads the full catalog just for six links. */
  footer?: PrerenderFooterData;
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
      const parsed = JSON.parse(el.textContent) as PrerenderData;
      // Slim shells are build-time data, but a stale/mismatched shell
      // must never hand pages a non-array catalog (Browse crashed on
      // categories.find when this shape was violated).
      cached = {
        ...parsed,
        apps: Array.isArray(parsed.apps) ? parsed.apps : undefined,
        categories: Array.isArray(parsed.categories) ? parsed.categories : undefined,
      };
    }
  } catch {
    cached = null;
  }
  return cached;
}
