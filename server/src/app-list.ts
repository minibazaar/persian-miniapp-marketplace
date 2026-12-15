/**
 * Slim list payload for GET /api/apps.
 *
 * Cards/rows/search need names, short lines, category, trust state,
 * counts and slot flags — not long descriptions, feature bullets,
 * the data-safety panel, duplicate security timestamps/counts, or
 * null/default fields. Absent optional fields carry their AppRow
 * default meaning (null/false/zero/unknown), which every shipped
 * client already treats that way for prerender snapshots.
 *
 * Description/feature placeholders stay present but empty: older
 * client code reads them unguarded in list contexts. The full
 * security step objects collapse to failed step keys; the client
 * reconstructs the six-step breakdown from those keys, and detail
 * (?full=1 / :slug) keeps the complete AppRow.
 */
import type { AppListItem, AppRow } from './types.js';

function present<T>(key: string, value: T | null | undefined | false | 0 | ''): Record<string, T> {
  return value ? { [key]: value as T } : {};
}

/** Card summary fallback: excerpt the existing long description in the
 *  same language (never cross-language) when no short line is stored. */
function excerpt(text: string | null | undefined): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= 160) return clean;
  const cut = clean.slice(0, 160);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/** Maps one full catalog row to its slim list representation. */
export function toAppListItem(app: AppRow): AppListItem {
  const failedSteps = app.security.steps.filter((step) => !step.passed).map((step) => step.key);
  return {
    id: app.id,
    slug: app.slug,
    nameFa: app.nameFa,
    nameEn: app.nameEn,
    ...present('nameAr', app.nameAr),
    username: app.username,
    link: app.link,
    category: app.category,
    shortFa: app.shortFa,
    ...present('shortEn', app.shortEn || excerpt(app.descriptionEn)),
    ...present('shortAr', app.shortAr || excerpt(app.descriptionAr)),
    descriptionFa: '',
    descriptionEn: '',
    descriptionAr: '',
    featuresFa: [],
    featuresEn: [],
    featuresAr: [],
    iconEmoji: app.iconEmoji,
    iconColor: app.iconColor,
    ...present('monthlyUsers', app.monthlyUsers),
    ...present('rating', app.rating),
    reviewCount: app.reviewCount,
    ...(app.reviewAverage !== null ? { reviewAverage: app.reviewAverage } : {}),
    ...present('upvotes', app.upvotes),
    verified: app.verified,
    ...present('verifiedUntil', app.verifiedUntil),
    isMiniApp: app.isMiniApp,
    featured: app.featured,
    ...present('editorChoice', app.editorChoice),
    ...present('usefulPick', app.usefulPick),
    ...present('priorityReview', app.priorityReview),
    ...present('editorNoteFa', app.editorNoteFa),
    ...present('editorNoteEn', app.editorNoteEn),
    ...present('editorNoteAr', app.editorNoteAr),
    ...(app.hasPayments !== 'unknown' ? { hasPayments: app.hasPayments } : {}),
    ...present('beginnerFriendly', app.beginnerFriendly),
    ...(app.network !== 'none' ? { network: app.network } : {}),
    ...present('views7d', app.views7d),
    ...present('clicks7d', app.clicks7d),
    ...present('views30d', app.views30d),
    ...present('clicks30d', app.clicks30d),
    ...present('viewCount', app.viewCount),
    ...present('clickCount', app.clickCount),
    ...present('featuredUntil', app.featuredUntil),
    ...present('heroUntil', app.heroUntil),
    ...present('categoryTopUntil', app.categoryTopUntil),
    supportsPersian: app.supportsPersian,
    origin: app.origin,
    languages: app.languages,
    developer: app.developer,
    // Cards render the slug icon, not screenshots; keep the first
    // shot so `screenshots.length > 0` checks stay truthful and
    // report the real gallery size separately.
    screenshots: app.screenshots.slice(0, 1),
    screenshotCount: app.screenshots.length,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    ...present('releaseDate', app.releaseDate),
    ...(app.lastUpdatedAt !== app.updatedAt ? { lastUpdatedAt: app.lastUpdatedAt } : {}),
    ...(app.developerName && app.developerName !== app.developer
      ? { developerName: app.developerName }
      : {}),
    ...present('officialWebsite', app.officialWebsite),
    ...present('introVideoUrl', app.introVideoUrl),
    ...present('appShortName', app.appShortName),
    security: {
      greenCheck: app.security.greenCheck,
      ...(failedSteps.length ? { failedSteps } : {}),
    },
    developerSlug: app.developerSlug,
    ...present('developerVerified', app.developerVerified),
    securityStatus: app.securityStatus,
    ...present('openReportCount', app.openReportCount),
    securityCheckedAt: app.securityCheckedAt,
    securityScanCount: app.securityScanCount,
  };
}
