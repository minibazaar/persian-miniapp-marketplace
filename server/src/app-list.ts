/**
 * Slim list payload for GET /api/apps (audit 14 Dec 2026: the full
 * catalog payload was ~670KB / 5.5s for 150 apps).
 *
 * Cards/rows/search in the client need names, short lines, category,
 * trust/security state, counts and slot flags — not the long
 * descriptions, feature bullets, data-safety panel or the full
 * screenshot gallery, which only the app detail page renders.
 * GET /api/apps/:slug (and GET /api/apps?full=1, used by the SEO
 * prerender refresh) keep the complete AppRow.
 *
 * The description and feature fields stay present but empty
 * instead of being
 * omitted: shipped client code reads them unguarded in list contexts
 * (client/src/lib/search.ts appParts, TrustSignals featuresFa.length),
 * so absent keys would crash Browse search. Empty placeholders cost
 * ~90 bytes/app; the heavy text is what mattered. Known client
 * degradations until the client adapts: instant search no longer
 * matches long-description text (names/shorts still match, and the
 * server `search` param still searches full text), completeness /
 * trust-score description-length points read as 0 in list contexts,
 * guide one-liners fall back to the short line, and the AI guide's
 * text qualification sees names/shorts only.
 */
import type { AppListItem, AppRow } from './types.js';

/** Maps one full catalog row to its slim list representation. */
export function toAppListItem(app: AppRow): AppListItem {
  const { dataSafety: _dataSafety, greenCheckSteps: _greenCheckSteps, ...rest } = app;
  return {
    ...rest,
    descriptionFa: '',
    descriptionEn: '',
    descriptionAr: '',
    featuresFa: [],
    featuresEn: [],
    featuresAr: [],
    // Cards render the slug icon, not screenshots; keep the first
    // shot so `screenshots.length > 0` checks stay truthful and
    // report the real gallery size separately.
    screenshots: app.screenshots.slice(0, 1),
    screenshotCount: app.screenshots.length,
  };
}
