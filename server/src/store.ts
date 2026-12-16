import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, type Db, type DbOptions, type SqlRow } from './db.js';
import { createMongoDb } from './mongo-db.js';
import { MIGRATED_COLUMNS, PG_SCHEMA, POST_MIGRATION_INDEXES, SQLITE_SCHEMA } from './schema.js';
import { CATEGORIES } from './categories.js';
import { CATEGORY_TOP_SLOT_LIMIT, DEV_PRO_PASS_DAYS, HERO_SLOT_LIMIT, SUBSCRIPTION_PERIOD_DAYS } from './packages.js';
import { SEED_APPS, SEED_SCAM_REPORTS } from './seed.js';
import { seedPgFromSnapshot, type LiveSnapshot, type SeedReport } from './seed-pg.js';
import {
  assessScamCheck,
  parseCheckInput,
  urlCacheKey,
  type CatalogEntryFacts,
  type RiskProvider,
  type UrlResolution,
} from './check-v2.js';
import { computeDataSafety, developerSlugFor, GENERIC_DEVELOPER_NAMES } from './data-safety.js';
import { appShortNameFromLink, buildTelegramDeepLink } from './app-profile.js';
import { computeSecurityBadge } from './green-check.js';
import {
  deriveSecurityStatus,
  type TrustLocale,
  type TrustScoreInput,
} from './trust.js';
import {
  rankForYou,
  rankSimilar,
  type ForYouHistory,
  type RecommendableApp,
} from './recommend.js';
import { DEMO_SCAM_USERNAMES, scoreScamRisk } from './scam-risk.js';
import { deriveAppNetwork } from './network.js';
import type {
  AccountReport,
  AdminKpis,
  AppDetail,
  AppReportReasonCategory,
  AppReportRow,
  AppReportStatus,
  AppOwnerView,
  AppRow,
  AuditOrderRow,
  CategorySummary,
  CreateAuditOrderInput,
  CreatePaymentInput,
  CreateReviewInput,
  DevAppAnalytics,
  DevProStatus,
  DevSubscriptionRow,
  DeveloperProfile,
  DeveloperDirectoryEntry,
  DeveloperSummary,
  MarketplaceStats,
  PackageId,
  PaymentRow,
  PaymentStatus,
  PendingEdit,
  ReviewRow,
  ReviewStatus,
  RelatedCheck,
  ScamCheckInputType,
  ScamCheckResponse,
  ScamCheckResult,
  ScamReportStatus,
  ScamStats,
  SecurityScanRow,
  SecurityStepKey,
  ScamReportSubmission,
  ScamWarning,
  SlotAvailability,
  SortMode,
  SubmissionInput,
  SubscriptionRow,
  SubscriptionStatus,
  SubscriptionStatusView,
  SubmissionRow,
  SubmissionStatus,
} from './types.js';


const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, '..', 'data');
const DB_PATH = join(DATA_DIR, 'minibazaar.db');
// HERE is src/ under tsx and dist/ in the built server; both resolve
// to server/data/, so the committed snapshot is readable at runtime.
const SNAPSHOT_PATH = join(DATA_DIR, 'live-snapshot.json');

function bool(value: unknown): boolean {
  return value === 1 || value === true;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function number(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  // PostgreSQL returns int8/numeric aggregates as strings.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parsePendingEdit(value: unknown): PendingEdit | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<PendingEdit>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      ...(typeof parsed.descriptionFa === 'string' ? { descriptionFa: parsed.descriptionFa } : {}),
      ...(typeof parsed.descriptionEn === 'string' ? { descriptionEn: parsed.descriptionEn } : {}),
      ...(typeof parsed.category === 'string' ? { category: parsed.category } : {}),
      ...(Array.isArray(parsed.screenshots)
        ? { screenshots: parsed.screenshots.filter((item): item is string => typeof item === 'string') }
        : {}),
      // Profile fields: a present key means "set or clear" — null
      // (clear) must survive the round-trip, unlike absent keys.
      ...('releaseDate' in parsed
        ? { releaseDate: typeof parsed.releaseDate === 'string' ? parsed.releaseDate : null }
        : {}),
      ...('developerName' in parsed
        ? { developerName: typeof parsed.developerName === 'string' ? parsed.developerName : null }
        : {}),
      ...('officialWebsite' in parsed
        ? { officialWebsite: typeof parsed.officialWebsite === 'string' ? parsed.officialWebsite : null }
        : {}),
      ...('introVideoUrl' in parsed
        ? { introVideoUrl: typeof parsed.introVideoUrl === 'string' ? parsed.introVideoUrl : null }
        : {}),
      ...('appShortName' in parsed
        ? { appShortName: typeof parsed.appShortName === 'string' ? parsed.appShortName : null }
        : {}),
      reviewReasons: Array.isArray(parsed.reviewReasons)
        ? parsed.reviewReasons.filter((item): item is string => typeof item === 'string')
        : [],
      submittedAt: typeof parsed.submittedAt === 'string' ? parsed.submittedAt : '',
    };
  } catch {
    return null;
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function rowToScamReportSubmission(row: SqlRow): ScamReportSubmission {
  const status = text(row.status);
  return {
    id: number(row.id),
    username: text(row.username),
    category: text(row.category),
    description: text(row.description),
    evidenceUrl: text(row.evidence_url),
    reporterContact: text(row.reporter_contact),
    status: status === 'approved' || status === 'rejected' ? status : 'pending',
    createdAt: text(row.created_at),
    reviewedAt: text(row.reviewed_at) || null,
  };
}

/** Reason categories accepted by POST /api/apps/:slug/report. */
export const APP_REPORT_REASON_CATEGORIES: readonly AppReportReasonCategory[] = [
  'scam',
  'impersonation',
  'malware',
  'spam',
  'misleading',
  'other',
];

/** Reporter points awarded when an admin confirms an app report. */
export const APP_REPORT_CONFIRM_POINTS = 10;

function rowToAppReport(row: SqlRow): AppReportRow {
  const status = text(row.status);
  const reasonCategory = text(row.reason_category);
  const userId = row.user_id == null ? null : number(row.user_id);
  return {
    id: number(row.id),
    appSlug: text(row.app_slug),
    username: text(row.username),
    userId: userId !== null && userId > 0 ? userId : null,
    reasonCategory: (APP_REPORT_REASON_CATEGORIES as readonly string[]).includes(reasonCategory)
      ? (reasonCategory as AppReportReasonCategory)
      : 'other',
    details: text(row.details),
    status: status === 'confirmed' || status === 'dismissed' ? status : 'pending',
    createdAt: text(row.created_at),
    reviewedAt: text(row.reviewed_at) || null,
    appNameFa: text(row.app_name_fa),
    appNameEn: text(row.app_name_en),
  };
}

/** Recorded view/click totals for one app (real events only). */
interface AppEventTotals {
  views7d: number;
  clicks7d: number;
  views30d: number;
  clicks30d: number;
  viewCount: number;
  clickCount: number;
}

const ZERO_EVENT_TOTALS: AppEventTotals = {
  views7d: 0,
  clicks7d: 0,
  views30d: 0,
  clicks30d: 0,
  viewCount: 0,
  clickCount: 0,
};

/** Live facts the green-check computation needs beyond the app row. */
interface SecurityContext {
  /** Confirmed scam-report counts keyed by lowercase username. */
  reportCounts: Map<string, number>;
  /**
   * Open user-report counts keyed by lowercase username: pending
   * scam-report submissions plus pending/confirmed app reports
   * (a confirmed app report stays flagged until dismissed).
   */
  openReportCounts: Map<string, number>;
  /** Confirmed app-report counts keyed by lowercase username. */
  confirmedReportCounts: Map<string, number>;
  /** Recorded scan history per app id: count + latest scan time. */
  scanStats: Map<number, { count: number; lastAt: string | null }>;
  catalogUsernames: string[];
  /** Grouped app_views/app_clicks totals per app id (payload counts). */
  eventTotals: Map<number, AppEventTotals>;
}

function rowToApp(row: SqlRow, security: SecurityContext): AppRow {
  const reviewCount = number(row.review_count);
  const reviewAvgRaw = row.review_avg == null ? null : number(row.review_avg);
  const reviewAverage = reviewCount > 0 && reviewAvgRaw !== null ? round1(reviewAvgRaw) : null;
  const createdAt = text(row.created_at);
  const username = text(row.username);
  const screenshots = parseStringArray(row.screenshots);
  const securityBadge = computeSecurityBadge(
    {
      username,
      link: text(row.link),
      nameFa: text(row.name_fa),
      nameEn: text(row.name_en),
      shortFa: text(row.short_fa),
      shortEn: text(row.short_en),
      descriptionFa: text(row.description_fa),
      descriptionEn: text(row.description_en),
      nameAr: text(row.name_ar),
      shortAr: text(row.short_ar),
      descriptionAr: text(row.description_ar),
      featuresAr: parseStringArray(row.features_ar),
      featuresEn: parseStringArray(row.features_en),
      featuresFa: parseStringArray(row.features_fa),
      screenshots,
      botVerified: bool(row.bot_verified),
    },
    {
      reportCount: security.reportCounts.get(username.toLowerCase()) ?? 0,
      catalogUsernames: security.catalogUsernames,
    },
  );
  const developer = text(row.developer);
  const appId = number(row.id);
  const scans = security.scanStats.get(appId);
  const openReportCount = security.openReportCounts.get(username.toLowerCase()) ?? 0;
  const badge = {
    ...securityBadge,
    checkedAt: scans?.lastAt ?? null,
    scanCount: scans?.count ?? 0,
  };
  const totals = security.eventTotals.get(appId) ?? ZERO_EVENT_TOTALS;
  return {
    id: number(row.id),
    slug: text(row.slug),
    nameFa: text(row.name_fa),
    nameEn: text(row.name_en),
    username: text(row.username),
    link: text(row.link),
    category: text(row.category),
    shortFa: text(row.short_fa),
    shortEn: text(row.short_en),
    descriptionFa: text(row.description_fa),
    descriptionEn: text(row.description_en),
    nameAr: text(row.name_ar),
    shortAr: text(row.short_ar),
    descriptionAr: text(row.description_ar),
    featuresAr: parseStringArray(row.features_ar),
    featuresEn: parseStringArray(row.features_en),
    featuresFa: parseStringArray(row.features_fa),
    iconEmoji: text(row.icon_emoji),
    iconColor: text(row.icon_color),
    monthlyUsers: number(row.monthly_users),
    // Approved text reviews drive the displayed rating; without real
    // reviews there is no rating (seed ratings purged 13 Dec 2026).
    rating: reviewAverage ?? 0,
    reviewCount,
    reviewAverage,
    upvotes: number(row.upvotes),
    // The verified flag is earned-only (editorial identity review).
    // verified_until only remains for badges granted by the retired
    // subscription package; those lapse at verified_until.
    verified:
      bool(row.verified) &&
      (!text(row.verified_until) || Date.parse(text(row.verified_until)) > Date.now()),
    verifiedUntil: text(row.verified_until) || null,
    isMiniApp: bool(row.is_miniapp),
    featured: bool(row.featured),
    editorChoice: bool(row.editor_choice),
    usefulPick: bool(row.useful_pick),
    priorityReview: bool(row.priority_review),
    editorNoteFa: text(row.editor_note_fa),
    editorNoteEn: text(row.editor_note_en),
    editorNoteAr: text(row.editor_note_ar),
    hasPayments: (['yes', 'no'].includes(text(row.has_payments)) ? text(row.has_payments) : 'unknown') as AppRow['hasPayments'],
    beginnerFriendly: bool(row.beginner_friendly),
    network: deriveAppNetwork({
      nameFa: text(row.name_fa),
      nameEn: text(row.name_en),
      shortFa: text(row.short_fa),
      descriptionFa: text(row.description_fa),
      descriptionEn: text(row.description_en),
      featuresFa: parseStringArray(row.features_fa),
      featuresAr: parseStringArray(row.features_ar),
      featuresEn: parseStringArray(row.features_en),
    }),
    views7d: totals.views7d,
    clicks7d: totals.clicks7d,
    views30d: totals.views30d,
    clicks30d: totals.clicks30d,
    viewCount: totals.viewCount,
    clickCount: totals.clickCount,
    featuredUntil: text(row.featured_until) || null,
    heroUntil: text(row.hero_until) || null,
    categoryTopUntil: text(row.category_top_until) || null,
    supportsPersian: bool(row.supports_persian),
    origin: text(row.origin) === 'global' ? 'global' : 'iran',
    languages: text(row.languages),
    developer: text(row.developer),
    screenshots,
    createdAt,
    updatedAt: text(row.updated_at) || createdAt,
    releaseDate: text(row.release_date) || null,
    // Rows predating last_updated_at count as last updated at their
    // recorded content edit (updated_at), else at listing time.
    lastUpdatedAt: text(row.last_updated_at) || text(row.updated_at) || createdAt,
    developerName: text(row.developer_name) || null,
    officialWebsite: text(row.official_website) || null,
    introVideoUrl: text(row.intro_video_url) || null,
    appShortName: text(row.app_short_name) || null,
    deepLink: buildTelegramDeepLink({
      username,
      appShortName: text(row.app_short_name) || null,
      link: text(row.link),
    }),
    security: badge,
    dataSafety: computeDataSafety(
      {
        nameFa: text(row.name_fa),
        nameEn: text(row.name_en),
        shortFa: text(row.short_fa),
        descriptionFa: text(row.description_fa),
        descriptionEn: text(row.description_en),
        featuresFa: parseStringArray(row.features_fa),
        featuresEn: parseStringArray(row.features_en),
        screenshots,
        isMiniApp: bool(row.is_miniapp),
      },
      securityBadge,
    ),
    greenCheckSteps: securityBadge.steps,
    developerSlug: developerSlugFor(developer),
    // Verified only after the bot-ownership challenge (code placed in
    // the bot description) — mere submission linkage proves nothing.
    developerVerified: bool(row.owner_verified),
    securityStatus: deriveSecurityStatus(
      badge.greenCheck,
      openReportCount,
      security.confirmedReportCounts.get(username.toLowerCase()) ?? 0,
    ),
    openReportCount,
    securityCheckedAt: badge.checkedAt,
    securityScanCount: badge.scanCount,
  };
}

/** Trust-score inputs for one app payload (see trust.ts weights). */
function trustInputFromApp(app: AppRow): TrustScoreInput & { slug: string } {
  const langs = appLanguages(app.languages);
  return {
    slug: app.slug,
    greenCheck: app.security.greenCheck,
    monthlyUsers: app.monthlyUsers,
    reviewCount: app.reviewCount,
    reviewAverage: app.reviewAverage,
    upvotes: app.upvotes,
    descriptionFa: app.descriptionFa,
    descriptionEn: app.descriptionEn,
    descriptionAr: app.descriptionAr,
    screenshotCount: app.screenshots.length,
    languages: app.languages,
    developer: app.developer,
    developerVerified: app.developerVerified,
    localeText: {
      fa: !!app.nameFa,
      ar: !!(app.nameAr || app.shortAr || app.descriptionAr),
      en: !!(app.nameEn || app.shortEn || app.descriptionEn),
    },
    supportsLocale: {
      fa: langs.includes('fa'),
      ar: langs.includes('ar'),
      en: langs.includes('en'),
    },
    updatedAt: app.updatedAt,
    securityCheckedAt: app.securityCheckedAt,
  };
}

/** True while an app occupies a paid placement window (mirrors the client rule). */
function isPaidPlacement(app: AppRow, now: number = Date.now()): boolean {
  const active = (until: string | null) => !!until && Date.parse(until) > now;
  return active(app.heroUntil) || active(app.categoryTopUntil) || (app.featured && active(app.featuredUntil));
}

/** Recommendation view of an app payload (see recommend.ts). */
function recommendable(app: AppRow): RecommendableApp & { app: AppRow } {
  return {
    app,
    slug: app.slug,
    category: app.category,
    languages: app.languages,
    greenCheck: app.security.greenCheck,
    paidPlacement: isPaidPlacement(app),
    trust: trustInputFromApp(app),
  };
}

function rowToOwnerView(row: SqlRow, security: SecurityContext): AppOwnerView {
  const ownerTgId = number(row.owner_tg_id);
  return {
    ...rowToApp(row, security),
    ownerTgId: ownerTgId > 0 ? ownerTgId : null,
    pendingEdit: parsePendingEdit(row.pending_edit),
  };
}

function rowToReview(row: SqlRow): ReviewRow {
  const status = text(row.status);
  const tgUserId = number(row.tg_user_id);
  return {
    id: number(row.id),
    appSlug: text(row.app_slug),
    tgUserId: tgUserId > 0 ? tgUserId : null,
    userId: number(row.user_id) > 0 ? number(row.user_id) : null,
    authorName: text(row.author_name),
    rating: number(row.rating),
    text: text(row.text),
    status: status === 'pending' || status === 'rejected' ? status : 'approved',
    helpful: number(row.helpful_count),
    votedByMe: row.voted_by_me === undefined ? undefined : number(row.voted_by_me) > 0,
    createdAt: text(row.created_at),
  };
}


/**
 * Maps a stored pre-trust-pass verdict/level onto the three states.
 * Legacy 'danger' becomes 'risk-indicators' unless the stored result
 * carries confirmed reports; 'safe'/'unknown' become
 * 'no-known-reports'. Applied whenever a stored result_json is read
 * back so old check pages never show retired verdicts.
 */
function normalizeStoredVerdict(response: ScamCheckResponse): ScamCheckResponse {
  const raw = response.verdict as string;
  if (raw !== 'no-known-reports' && raw !== 'risk-indicators' && raw !== 'confirmed-scam') {
    response.verdict =
      raw === 'danger' && (response.reportCount ?? 0) > 0
        ? 'confirmed-scam'
        : raw === 'danger' || raw === 'caution'
          ? 'risk-indicators'
          : 'no-known-reports';
  }
  const level = response.level as string;
  if (level !== 'no-known-reports' && level !== 'risk-indicators' && level !== 'confirmed-scam') {
    response.level =
      level === 'confirmed-scam' || (response.reportCount ?? 0) > 0
        ? 'confirmed-scam'
        : level === 'high' || level === 'medium' || level === 'low'
          ? 'risk-indicators'
          : 'no-known-reports';
  }
  return response;
}

function rowToPayment(row: SqlRow): PaymentRow {
  const status = text(row.status);
  const method = text(row.method);
  const pkg = text(row.package);
  const appSlug = text(row.app_slug);
  const submissionId = number(row.submission_id);
  return {
    id: number(row.id),
    appSlug: appSlug || null,
    submissionId: submissionId > 0 ? submissionId : null,
    packageId:
      pkg === 'verified' ||
      pkg === 'free' ||
      pkg === 'hero' ||
      pkg === 'category-top' ||
      pkg === 'fast-track' ||
      pkg === 'audit' ||
      pkg === 'audit-advanced' ||
      pkg === 'dev-pro'
        ? pkg
        : 'featured',
    method:
      method === 'ton'
        ? 'ton'
        : method === 'stripe'
          ? 'stripe'
          : method === 'paypal'
            ? 'paypal'
            : 'stars',
    billing: text(row.billing) === 'subscription' ? 'subscription' : 'one_off',
    amount: number(row.amount),
    currency:
      text(row.currency) === 'TON' ? 'TON' : text(row.currency) === 'EUR' ? 'EUR' : 'XTR',
    memo: text(row.memo),
    status: status === 'paid' || status === 'failed' ? status : 'pending',
    demo: bool(row.demo),
    providerRef: text(row.provider_ref),
    claimedAt: text(row.claimed_at) || null,
    paidAt: text(row.paid_at) || null,
    createdAt: text(row.created_at),
  };
}

function rowToAuditOrder(row: SqlRow): AuditOrderRow {
  const currency = text(row.currency);
  const status = text(row.status);
  return {
    id: number(row.id),
    paymentId: number(row.payment_id),
    currency:
      currency === 'ton'
        ? 'ton'
        : currency === 'eur'
          ? 'eur'
          : currency === 'paypal'
            ? 'paypal'
            : 'stars',
    amount: number(row.amount),
    tier: text(row.tier) === 'advanced' ? 'advanced' : 'standard',
    target: text(row.target),
    contact: text(row.contact),
    note: text(row.note),
    status: status === 'paid' || status === 'failed' ? status : 'pending',
    createdAt: text(row.created_at),
    paidAt: text(row.paid_at) || null,
  };
}

function rowToSubscription(row: SqlRow): SubscriptionRow {
  const status = text(row.status);
  const pkg = text(row.package);
  return {
    id: number(row.id),
    paymentId: number(row.payment_id),
    appSlug: text(row.app_slug),
    packageId:
      pkg === 'verified' || pkg === 'hero' || pkg === 'category-top' || pkg === 'free' || pkg === 'fast-track'
        ? pkg
        : 'featured',
    stripeSubscriptionId: text(row.stripe_subscription_id),
    stripeCustomerId: text(row.stripe_customer_id),
    status:
      status === 'active' || status === 'past_due' || status === 'canceled' ? status : 'incomplete',
    currentPeriodEnd: text(row.current_period_end) || null,
    cancelAtPeriodEnd: bool(row.cancel_at_period_end),
    lastInvoiceId: text(row.last_invoice_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function rowToDevSubscription(row: SqlRow): DevSubscriptionRow {
  const status = text(row.status);
  const userId = row.user_id === null || row.user_id === undefined ? null : number(row.user_id);
  const tgUserId = row.tg_user_id === null || row.tg_user_id === undefined ? null : number(row.tg_user_id);
  return {
    id: number(row.id),
    userId: userId && userId > 0 ? userId : null,
    tgUserId: tgUserId && tgUserId > 0 ? tgUserId : null,
    plan: text(row.plan) || 'dev-pro',
    status:
      status === 'active' || status === 'past_due' || status === 'canceled' ? status : 'pending',
    method: text(row.method),
    paymentId:
      row.payment_id === null || row.payment_id === undefined ? null : number(row.payment_id),
    stripeSubscriptionId: text(row.stripe_subscription_id),
    stripeCustomerId: text(row.stripe_customer_id),
    currentPeriodStart: text(row.current_period_start) || null,
    currentPeriodEnd: text(row.current_period_end) || null,
    cancelAtPeriodEnd: bool(row.cancel_at_period_end),
    lastInvoiceId: text(row.last_invoice_id),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

/**
 * How long a pending slot checkout reserves premium inventory.
 * 10 minutes covers a normal Stars/Stripe/PayPal/TON checkout
 * (shortened from 20 in the 15 Dec Medium audit fix: unauthenticated
 * checkout creation must not squat scarce slots for long);
 * longer windows let a handful of abandoned intents squat the
 * 3 hero / 2 category-top slots. Settlement after the window
 * still grants when capacity remains (confirm-time recheck).
 */
export const SLOT_RESERVATION_MS = 10 * 60 * 1000;
/** Pending payments older than this can no longer settle. */
export const PAYMENT_PENDING_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Extends an ISO expiry by `days` from max(now, current expiry). */
function extendExpiryIso(current: string | null, days: number): string {
  const base = Math.max(Date.now(), current ? Date.parse(current) || 0 : 0);
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString();
}

function rowToSubmission(row: SqlRow): SubmissionRow {
  const status = text(row.status);
  const submitterTgId = number(row.submitter_tg_id);
  return {
    id: number(row.id),
    name: text(row.name),
    username: text(row.username),
    link: text(row.link),
    category: text(row.category),
    description: text(row.description),
    contact: text(row.contact),
    origin: text(row.origin) === 'global' ? 'global' : 'iran',
    supportsPersian: bool(row.supports_persian),
    languages: text(row.languages) || 'fa',
    nameAr: text(row.name_ar),
    descriptionAr: text(row.description_ar),
    nameEn: text(row.name_en),
    screenshots: parseStringArray(row.screenshots),
    submitterTgId: submitterTgId > 0 ? submitterTgId : null,
    status: status === 'approved' || status === 'rejected' ? status : 'pending',
    botVerified: bool(row.bot_verified),
    needsReview: bool(row.needs_review),
    reviewReasons: parseStringArray(row.review_reasons),
    priority: bool(row.priority),
    createdAt: text(row.created_at),
  };
}

/** Splits the stored comma-separated `languages` value into codes. */
export function appLanguages(languages: string): string[] {
  return languages
    .split(',')
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean);
}

export function normalizeUsername(input: string): string {
  return input.trim().replace(/^@+/, '').replace(/^https?:\/\/t\.me\//i, '').split('/')[0].toLowerCase();
}

function normalizeSearch(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[‌\u200c]/g, ' ')
    .replace(/\s+/g, ' ');
}

export interface StoreCreateOptions {
  /**
   * PostgreSQL first boot: when the apps table is empty, seed from
   * data/live-snapshot.json instead of the static seed catalog, so a
   * DB_MODE=pg switch needs no manual seed step. Never runs on a
   * non-empty catalog (restarts keep live upvotes/ratings). No effect
   * in sqlite mode. Enabled by the server entrypoint only.
   */
  bootSeedSnapshot?: boolean;
  /** Snapshot file override (tests). Defaults to data/live-snapshot.json. */
  snapshotPath?: string;
  /**
   * TTL for the in-process security-context cache (report counts,
   * scan stats, catalog usernames, view/click totals). Default
   * 60s; 0 disables. Own-process report writes invalidate it
   * immediately and view/click/scan writes update it in place, so
   * the TTL only bounds staleness from other processes.
   */
  securityContextCacheTtlMs?: number;
  /**
   * TTL for the in-process materialized catalog snapshot
   * (allApps). Default: 30s in MongoDB mode, disabled for
   * SQLite/PostgreSQL where the catalog query is local/cheap.
   * 0 disables. Trust-relevant writes (reports, listings)
   * invalidate immediately via invalidateSecurityContext;
   * other catalog edits lag at most the TTL (the HTTP list
   * cache already allows 60s). After the TTL the snapshot is
   * served stale-while-revalidate for up to 3x TTL.
   */
  catalogCacheTtlMs?: number;
}

/** Thrown when a premium slot filled between check and reservation. */
export class SlotFullError extends Error {
  readonly code = 'slot_full';
  constructor(packageId: string) {
    super(`slot_full:${packageId}`);
    this.name = 'SlotFullError';
  }
}

/** Thrown when a submission username is already listed/pending. */
export class DuplicateUsernameError extends Error {
  readonly code = 'duplicate_username';
  constructor(username: string) {
    super(`duplicate_username:${username}`);
    this.name = 'DuplicateUsernameError';
  }
}

/** Thrown when a Telegram user already reviewed the app. */
export class DuplicateReviewError extends Error {
  readonly code = 'duplicate_review';
  constructor(appSlug: string) {
    super(`duplicate_review:${appSlug}`);
    this.name = 'DuplicateReviewError';
  }
}

export class MiniBazaarStore {
  private rootDb: Db;
  private txContext = new AsyncLocalStorage<Db>();
  private bootSeedReportValue: SeedReport | null = null;
  private bootSeedErrorValue: string | null = null;
  private securityCacheTtlMs = 60_000;
  private securityCache: { value: SecurityContext; expiresAt: number } | null = null;
  private securityCacheInflight: Promise<SecurityContext> | null = null;
  private securityCacheGeneration = 0;
  private catalogGeneration = 0;
  private catalogCacheTtlMs: number | null = null;
  private catalogCache: {
    value: AppRow[];
    fetchedAt: number;
    securityVersion: number;
  } | null = null;
  private catalogCacheInflight: Promise<AppRow[]> | null = null;
  /**
   * Own-process view/click dedupe hits (key -> expiry ms). The DB
   * probe remains authoritative for a visitor this process has not
   * confirmed recently; repeats (refresh, warm re-measure, double
   * tap) skip a cross-region Mongo round-trip on the detail path.
   */
  private eventDedupeCache = new Map<string, number>();
  /** Keyed in-process mutexes (slot reservation, duplicate guards). */
  private locks = new Map<string, Promise<void>>();

  private constructor(db: Db) {
    this.rootDb = db;
  }

  /** Seed counts when the pg boot seed ran; null when it did not. */
  get bootSeedReport(): SeedReport | null {
    return this.bootSeedReportValue;
  }

  /** Why the pg boot seed fell back to the seed catalog, if it did. */
  get bootSeedError(): string | null {
    return this.bootSeedErrorValue;
  }

  /** Active DB handle: the transaction client inside `transaction()`. */
  private get db(): Db {
    return this.txContext.getStore() ?? this.rootDb;
  }

  /** Root DB handle for sibling stores (auth) sharing this database. */
  authDb(): Db {
    return this.rootDb;
  }

  /** Root DB handle for the MongoDB replica snapshot reader. */
  replicationDb(): Db {
    return this.rootDb;
  }

  static async create(db: Db, options: StoreCreateOptions = {}): Promise<MiniBazaarStore> {
    const store = new MiniBazaarStore(db);
    if (
      options.securityContextCacheTtlMs !== undefined &&
      Number.isFinite(options.securityContextCacheTtlMs)
    ) {
      store.securityCacheTtlMs = Math.max(
        0,
        Math.min(300_000, options.securityContextCacheTtlMs),
      );
    }
    if (
      options.catalogCacheTtlMs !== undefined &&
      Number.isFinite(options.catalogCacheTtlMs)
    ) {
      store.catalogCacheTtlMs = Math.max(
        0,
        Math.min(300_000, options.catalogCacheTtlMs),
      );
    }
    await store.init(options);
    return store;
  }

  /**
   * Runs independent queries concurrently. Inside a transaction the
   * tasks run sequentially instead: a MongoDB session / PG tx client
   * must not execute parallel operations, and snapshot reads should
   * observe one consistent state.
   */
  private async parallel<T extends readonly unknown[]>(
    tasks: { [K in keyof T]: () => Promise<T[K]> },
  ): Promise<T> {
    if (this.txContext.getStore()) {
      const results: unknown[] = [];
      for (const task of tasks as Array<() => Promise<unknown>>) {
        results.push(await task());
      }
      return results as unknown as T;
    }
    return Promise.all(
      (tasks as Array<() => Promise<unknown>>).map((task) => task()),
    ) as unknown as Promise<T>;
  }

  /** Serializes `fn` per key within this process (FIFO). */
  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prior = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prior.then(() => current);
    this.locks.set(key, chained);
    await prior;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chained) this.locks.delete(key);
    }
  }

  /**
   * Drops the cached security context after a trust-relevant write
   * (report filed/confirmed/dismissed, new listing). The generation
   * bump also stops an in-flight fetch that started before the
   * write from repopulating the cache with pre-write data.
   */
  private invalidateSecurityContext(): void {
    this.securityCacheGeneration += 1;
    this.securityCache = null;
    this.securityCacheInflight = null;
    // Trust state is baked into snapshot rows (green check,
    // reported status): a report/listing write must drop the
    // catalog snapshot in the same breath, never serve stale
    // trust from it.
    this.catalogCache = null;
    this.catalogGeneration += 1;
  }

  /** Drops the catalog snapshot after a catalog-content write. */
  private invalidateCatalog(): void {
    this.catalogCache = null;
    this.catalogGeneration += 1;
  }

  /**
   * Monotonic catalog-content version (edits, reviews, grants,
   * upvotes). The HTTP app-list cache keys on security + catalog
   * versions so content writes drop cached list bodies at once.
   */
  get catalogVersion(): number {
    return this.catalogGeneration;
  }

  /** DB readiness probe for /api/health (bounded by caller timeout). */
  async healthCheck(): Promise<boolean> {
    await this.db.get('SELECT key FROM store_meta LIMIT 1');
    return true;
  }

  /**
   * Replaces one row in the catalog snapshot after a targeted
   * write (bot re-verification, admin security re-check) instead
   * of dropping the whole snapshot. The boot bot sweep touches
   * every app; invalidating per app meant every detail/similar
   * request during the sweep paid a full catalog refetch from
   * Atlas (live detail regressed to 3-4s after each deploy while
   * the sweep ran). Patching keeps trust state exact and immediate
   * for the touched app and leaves the rest of the snapshot warm.
   * Returns false when there is no usable snapshot row to patch
   * (caller falls back to invalidation if a snapshot exists).
   */
  private patchCatalogSnapshot(app: AppRow): boolean {
    const cache = this.catalogCache;
    if (!cache || cache.securityVersion !== this.securityCacheGeneration) {
      return false;
    }
    const index = cache.value.findIndex((entry) => entry.id === app.id);
    if (index < 0) return false;
    cache.value[index] = app;
    return true;
  }

  private effectiveCatalogCacheTtlMs(): number {
    if (this.catalogCacheTtlMs !== null) return this.catalogCacheTtlMs;
    // Only MongoDB pays cross-region round-trips + full-document
    // transfer for SELECT * over the catalog; SQLite/PG stay live.
    return this.rootDb.mode === 'mongo' ? 30_000 : 0;
  }

  /**
   * Monotonic security-context version, bumped on every
   * invalidation. The HTTP layer keys its app-list cache on this so
   * a report write also drops cached list bodies immediately.
   */
  get securityContextVersion(): number {
    return this.securityCacheGeneration;
  }

  private async init(options: StoreCreateOptions): Promise<void> {
    // MongoDB: the CREATE TABLE/INDEX statements ensure the primary
    // collections + indexes from mongo-schema.ts metadata.
    await this.db.exec(this.db.mode === 'pg' ? PG_SCHEMA : SQLITE_SCHEMA);
    await this.ensureColumns();
    await this.bootSeedFromSnapshot(options);
    await this.seedIfEmpty();
    await this.purgeSeedMetrics();
    await this.applyBootCatalogPatches();
    await this.backfillSecurityScans();
    // Intake-reject counters start when this schema first lands;
    // earlier intake rejects left no stored record.
    await this.db.run(
      "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('intake_counters_since', ?)",
      [new Date().toISOString()],
    );
  }

  async close(): Promise<void> {
    await this.rootDb.close();
  }

  private async transaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.rootDb.transaction((tx) => this.txContext.run(tx, fn));
  }

  private async ensureColumns(): Promise<void> {
    if (this.db.mode === 'pg') {
      for (const { table, column, definition } of MIGRATED_COLUMNS) {
        await this.db.exec(
          `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`,
        );
      }
    } else {
      for (const { table, column, definition } of MIGRATED_COLUMNS) {
        const rows = (await this.db.query(`PRAGMA table_info(${table})`)) as SqlRow[];
        if (!rows.some((row) => text(row.name) === column)) {
          await this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
    }
    // Rows that predate updated_at count as last edited at creation time.
    await this.db.exec("UPDATE apps SET updated_at = created_at WHERE updated_at = ''");
    // Profile enrichment backfill: last_updated_at starts at the
    // last recorded content edit (updated_at, else creation time).
    // Two column-to-column updates (equivalent to the former CASE
    // form, and inside the MongoDB adapter's supported SQL subset).
    await this.db.exec(
      "UPDATE apps SET last_updated_at = updated_at WHERE last_updated_at = '' AND updated_at <> ''",
    );
    await this.db.exec(
      "UPDATE apps SET last_updated_at = created_at WHERE last_updated_at = ''",
    );
    await this.backfillAppProfile();
    // Grandfather owners linked before the ownership challenge
    // existed (one-time, flag-guarded): they keep their badge and
    // self-management; every new owner must pass the challenge.
    const grandfathered = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'owner_verified_grandfather_v1'",
    ).catch(() => undefined);
    if (!grandfathered) {
      await this.db.exec(
        'UPDATE apps SET owner_verified = 1 WHERE owner_tg_id IS NOT NULL AND owner_tg_id > 0',
      );
      await this.db.run(
        "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('owner_verified_grandfather_v1', '1')",
      ).catch(() => undefined);
    }
    // Indexes on columns that may have just been added by the migration
    // above (or created by the schema on a fresh DB) — safe to run last.
    await this.db.exec(POST_MIGRATION_INDEXES);
  }

  /**
   * One-time profile backfill from data the catalog already holds:
   * developer_name takes the curated `developer` value (generic
   * placeholders stay null so the fallback resolution shows), and
   * app_short_name is read from t.me/<bot>/<short> catalog links.
   * Guarded by a store_meta flag so a developer later clearing a
   * field is never silently undone on the next boot. Release
   * dates, websites and videos are never invented — they stay null
   * until a developer supplies them.
   */
  private async backfillAppProfile(): Promise<void> {
    const done = await this.db.get("SELECT value FROM store_meta WHERE key = 'profile_backfill_v1'");
    if (done) return;
    const rows = (await this.db.query(
      'SELECT id, username, link, developer, developer_name, app_short_name FROM apps',
    )) as SqlRow[];
    for (const row of rows) {
      const developer = text(row.developer).trim();
      const developerName =
        text(row.developer_name) ||
        (developer && !GENERIC_DEVELOPER_NAMES.has(developer.toLowerCase()) ? developer : null);
      const appShortName =
        text(row.app_short_name) || appShortNameFromLink(text(row.link), text(row.username));
      if (developerName !== (text(row.developer_name) || null) || appShortName !== (text(row.app_short_name) || null)) {
        await this.db.run('UPDATE apps SET developer_name = ?, app_short_name = ? WHERE id = ?', [
          developerName,
          appShortName,
          number(row.id),
        ]);
      }
    }
    await this.db.run("INSERT OR IGNORE INTO store_meta (key, value) VALUES ('profile_backfill_v1', ?)", [
      new Date().toISOString(),
    ]);
  }

  /**
   * PostgreSQL first boot only: an empty apps table means a fresh
   * Enzonic database, so load the committed live snapshot (apps,
   * reviews, warnings, trust counters) before the static seed check.
   * A non-empty catalog is live data — never touched. Any failure
   * (missing/corrupt snapshot) falls back to the static seed catalog
   * so the server still boots; the entrypoint logs the outcome.
   */
  private async bootSeedFromSnapshot(options: StoreCreateOptions): Promise<void> {
    if (this.db.mode !== 'pg' || !options.bootSeedSnapshot) return;
    const appCount = (await this.db.get('SELECT COUNT(*) AS count FROM apps')) as SqlRow;
    if (number(appCount.count) > 0) return;
    try {
      const snapshot = JSON.parse(
        readFileSync(options.snapshotPath ?? SNAPSHOT_PATH, 'utf8'),
      ) as LiveSnapshot;
      this.bootSeedReportValue = await seedPgFromSnapshot(this.rootDb, snapshot);
    } catch (error) {
      this.bootSeedErrorValue = error instanceof Error ? error.message : String(error);
    }
  }

  private async seedIfEmpty(): Promise<void> {
    const appCount = (await this.db.get('SELECT COUNT(*) AS count FROM apps')) as SqlRow;
    if (number(appCount.count) === 0) {
      await this.transaction(async () => {
        for (const app of SEED_APPS) {
          await this.db.run(
            `
        INSERT INTO apps (
          slug, name_fa, name_en, username, link, category, short_fa, short_en,
          description_fa, description_en, features_fa, name_ar, short_ar,
          description_ar, features_ar, features_en, icon_emoji, icon_color,
          monthly_users, rating, upvotes, verified, is_miniapp, featured, editor_choice, useful_pick, priority_review, featured_until,
          supports_persian, origin, languages, developer, screenshots, created_at, updated_at,
          release_date, last_updated_at, developer_name, official_website, intro_video_url, app_short_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
            [
              app.slug,
              app.nameFa,
              app.nameEn,
              app.username,
              app.link,
              app.category,
              app.shortFa,
              app.shortEn,
              app.descriptionFa,
              app.descriptionEn,
              JSON.stringify(app.featuresFa),
              app.nameAr,
              app.shortAr,
              app.descriptionAr,
              JSON.stringify(app.featuresAr),
              JSON.stringify(app.featuresEn ?? []),
              app.iconEmoji,
              app.iconColor,
              app.monthlyUsers,
              app.rating,
              app.upvotes,
              app.verified ? 1 : 0,
              app.isMiniApp ? 1 : 0,
              app.featured ? 1 : 0,
              app.editorChoice ? 1 : 0,
              app.usefulPick ? 1 : 0,
              app.priorityReview ? 1 : 0,
              app.featuredUntil,
              app.supportsPersian ? 1 : 0,
              app.origin,
              app.languages,
              app.developer,
              JSON.stringify(app.screenshots),
              app.createdAt,
              app.updatedAt,
              app.releaseDate,
              app.lastUpdatedAt,
              app.developerName,
              app.officialWebsite,
              app.introVideoUrl,
              app.appShortName,
            ],
          );
        }
      });
    }

    const scamCount = (await this.db.get('SELECT COUNT(*) AS count FROM scam_reports')) as SqlRow;
    if (number(scamCount.count) === 0) {
      for (const report of SEED_SCAM_REPORTS) {
        await this.db.run('INSERT INTO scam_reports (username, reason, created_at) VALUES (?, ?, ?)', [
          normalizeUsername(report.username),
          report.reason,
          report.createdAt,
        ]);
      }
    }
  }

  /**
   * Seed-metric purge (user decision 13 Dec 2026, «حذف شود»): the 23
   * legacy seed apps carried invented monthly-user counts, upvotes
   * and ratings presented as real activity. They are deleted, not
   * relabelled: monthly_users and the seed rating go to 0 for every
   * row (displayed rating derives from approved reviews only), and
   * upvotes are recomputed from the real app_upvotes voter table so
   * genuine votes survive. Idempotent; runs every boot so a snapshot
   * reseed can never resurrect the fake numbers.
   */
  private async purgeSeedMetrics(): Promise<void> {
    await this.db.exec('UPDATE apps SET monthly_users = 0 WHERE monthly_users <> 0');
    await this.db.exec('UPDATE apps SET rating = 0 WHERE rating <> 0');
    await this.db.exec('UPDATE apps SET upvotes = 0 WHERE upvotes <> 0');
    const voteRows = (await this.db.query(
      'SELECT app_slug, COUNT(*) AS count FROM app_upvotes GROUP BY app_slug',
    )) as SqlRow[];
    for (const row of voteRows) {
      await this.db.run('UPDATE apps SET upvotes = ? WHERE slug = ?', [
        number(row.count),
        text(row.app_slug),
      ]);
    }
  }

  /**
   * Improvement-pass-2 catalog boot patches, run after seeding so a
   * fresh database is patched too. Both run exactly once, guarded by
   * store_meta markers, so later admin decisions (recategorizing an
   * app, un-picking an Editor's Choice) survive reboots:
   * - Category moves for the new AI / Web3 & DeFi categories.
   * - Initial Editor's Choice picks.
   */
  private async applyBootCatalogPatches(): Promise<void> {
    const categoryMovesDone = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'category_moves_pass2_v1'",
    );
    if (!categoryMovesDone) {
      const categoryMoves: Array<[slug: string, category: string]> = [
        ['quizzy-chatbot', 'هوش مصنوعی'],
        ['telegram-wallet', 'وب۳ و دیفای'],
        ['blum', 'وب۳ و دیفای'],
        ['cryptobot', 'وب۳ و دیفای'],
        ['tonkeeper-bot', 'وب۳ و دیفای'],
      ];
      for (const [slug, category] of categoryMoves) {
        await this.db.run('UPDATE apps SET category = ? WHERE slug = ? AND category <> ?', [
          category,
          slug,
          category,
        ]);
      }
      await this.db.run(
        "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('category_moves_pass2_v1', ?)",
        [new Date().toISOString()],
      );
    }

    const seeded = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'editor_choice_seeded_v1'",
    );
    if (!seeded) {
      const editorChoiceSlugs = [
        'admin-tools',
        'kalameh',
        'tonkeeper-bot',
        'limzorobot',
        'quizzy-chatbot',
      ];
      for (const slug of editorChoiceSlugs) {
        await this.db.run(
          'UPDATE apps SET editor_choice = 1 WHERE slug = ? AND editor_choice = 0',
          [slug],
        );
      }
      await this.db.run(
        "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('editor_choice_seeded_v1', ?)",
        [new Date().toISOString()],
      );
    }

    // "Useful Mini Apps" editorial collection (everyday utilities),
    // seeded once; afterwards the admin curates it via the curation
    // PATCH (usefulPick), exactly like Editor's Choice.
    const usefulSeeded = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'useful_pick_seeded_v1'",
    );
    if (!usefulSeeded) {
      const usefulPickSlugs = [
        'admin-tools',
        'qr-code',
        'reminder',
        'file-tools',
        'study-yar',
        'persian-flash',
        'emad-khan',
        'currency-gold-price',
        'iran-weather',
        'khabar-fori',
      ];
      for (const slug of usefulPickSlugs) {
        await this.db.run(
          'UPDATE apps SET useful_pick = 1 WHERE slug = ? AND useful_pick = 0',
          [slug],
        );
      }
      await this.db.run(
        "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('useful_pick_seeded_v1', ?)",
        [new Date().toISOString()],
      );
    }

    // Ideal-gap seeds (11 Dec 2026 trust review): Editor's Choice
    // one-line reasons, the beginner-friendly editorial set, and
    // the evidence-based has_payments tri-state. Seeded once; the
    // admin curates all three via the curation PATCH afterwards.
    // has_payments='no' is seeded ONLY where the listing shows no
    // payment signals at all (data-safety payments all false) and
    // the app is a plain utility — everything else stays 'unknown'
    // until reviewed. 'yes' where the listing itself says features
    // are paid (quizzy) or payments are a known product fact
    // (admin-tools Pro is sold in Stars).
    const idealSeeded = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'ideal_gaps_seeded_v1'",
    );
    if (!idealSeeded) {
      const editorNotes: Array<[slug: string, fa: string, en: string, ar: string]> = [
        [
          'admin-tools',
          'مدیریت کامل گروه تلگرام در یک مینی‌اپ: ضداسپم، نظرسنجی و آمار.',
          'Full Telegram group management in one Mini App: anti-spam, polls and stats.',
          'إدارة كاملة لمجموعات تيليجرام في تطبيق واحد: مكافحة إزعاج واستطلاعات وإحصاءات.',
        ],
        [
          'kalameh',
          'بازی روزانه حدس کلمه فارسی؛ ساده، سریع و بدون نیاز به کیف پول.',
          'A daily Persian word-guessing game — simple, fast, no wallet needed.',
          'لعبة يومية لتخمين الكلمات الفارسية؛ بسيطة وسريعة ودون محفظة.',
        ],
        [
          'tonkeeper-bot',
          'کیف پول رسمی TON در تلگرام؛ قبل از اتصال، هشدارهای امنیتی صفحه اپ را بخوانید.',
          'The official TON wallet in Telegram — read the safety notes on its app page before connecting.',
          'محفظة TON الرسمية في تيليجرام؛ اقرأ ملاحظات الأمان في صفحة التطبيق قبل الاتصال.',
        ],
        [
          'limzorobot',
          'مدیریت و آمار گروه تلگرام با رابط فارسی و عربی؛ برای مدیرانی که گزارش فعالیت می‌خواهند.',
          'Telegram group management and stats with Persian and Arabic interfaces — for admins who want activity reports.',
          'إدارة وإحصاءات مجموعات تيليجرام بواجهة فارسية وعربية؛ للمشرفين الذين يريدون تقارير النشاط.',
        ],
        [
          'quizzy-chatbot',
          'ساخت آزمون چهارگزینه‌ای با هوش مصنوعی از یک موضوع؛ بخشی از امکانات پولی است.',
          'Builds multiple-choice tests from a topic with AI; some features are paid.',
          'يبني اختبارات اختيار من متعدد من موضوع ما بالذكاء الاصطناعي؛ بعض الميزات مدفوعة.',
        ],
      ];
      for (const [slug, fa, en, ar] of editorNotes) {
        await this.db.run(
          "UPDATE apps SET editor_note_fa = ?, editor_note_en = ?, editor_note_ar = ? WHERE slug = ? AND editor_note_fa = ''",
          [fa, en, ar, slug],
        );
      }
      const beginnerSlugs = [
        'kalameh',
        'qr-code',
        'reminder',
        'file-tools',
        'persian-flash',
        'iran-weather',
        'emad-khan',
        'study-yar',
        'khabar-fori',
      ];
      for (const slug of beginnerSlugs) {
        await this.db.run(
          'UPDATE apps SET beginner_friendly = 1 WHERE slug = ? AND beginner_friendly = 0',
          [slug],
        );
      }
      const noPaymentSlugs = [
        'kalameh',
        'reminder',
        'file-tools',
        'persian-flash',
        'iran-weather',
        'khabar-fori',
        'emad-khan',
        'study-yar',
      ];
      for (const slug of noPaymentSlugs) {
        await this.db.run(
          "UPDATE apps SET has_payments = 'no' WHERE slug = ? AND has_payments = 'unknown'",
          [slug],
        );
      }
      for (const slug of ['admin-tools', 'quizzy-chatbot']) {
        await this.db.run(
          "UPDATE apps SET has_payments = 'yes' WHERE slug = ? AND has_payments = 'unknown'",
          [slug],
        );
      }
      await this.db.run(
        "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('ideal_gaps_seeded_v1', ?)",
        [new Date().toISOString()],
      );
    }
  }

  /**
   * App rows merged with their approved-review aggregate, so rowToApp
   * can derive the displayed rating (review average when reviews
   * exist, the curated seed rating otherwise). Two simple queries
   * merged in JS instead of a LEFT JOIN, so the same code runs on
   * SQLite, PostgreSQL and the MongoDB primary adapter.
   */
  private async appRows(
    where = '',
    params: Array<string | number | null> = [],
    orderBy = '',
  ): Promise<SqlRow[]> {
    const [rows, reviewRows] = await this.parallel([
      async () =>
        (await this.db.query(
          `SELECT * FROM apps${where ? ` WHERE ${where}` : ''}${orderBy ? ` ORDER BY ${orderBy}` : ''}`,
          params,
        )) as SqlRow[],
      async () =>
        (await this.db.query(
          `SELECT app_slug, COUNT(*) AS review_count, AVG(rating) AS review_avg
           FROM reviews WHERE status = 'approved' GROUP BY app_slug`,
        )) as SqlRow[],
    ]);
    if (rows.length === 0) return rows;
    const bySlug = new Map(reviewRows.map((row) => [text(row.app_slug), row]));
    for (const row of rows) {
      const aggregate = bySlug.get(text(row.slug));
      row.review_count = aggregate ? number(aggregate.review_count) : 0;
      row.review_avg = aggregate ? aggregate.review_avg : null;
    }
    return rows;
  }

  private async appRow(
    where: string,
    params: Array<string | number | null>,
  ): Promise<SqlRow | undefined> {
    const rows = await this.appRows(where, params);
    return rows[0];
  }

  /**
   * Green-check inputs, cached in-process for securityCacheTtlMs
   * (default 60s) with in-flight dedupe. This was 7 sequential
   * Mongo round-trips on every list/detail/scam-check. Safety:
   * report writes and new listings invalidate immediately (see
   * invalidateSecurityContext), view/click/scan writes update the
   * cached totals in place, and reads inside a transaction always
   * fetch fresh (read-your-writes, snapshot consistency). The TTL
   * therefore only bounds cross-process staleness.
   */
  private async securityContext(): Promise<SecurityContext> {
    if (this.txContext.getStore() || this.securityCacheTtlMs <= 0) {
      return this.fetchSecurityContext();
    }
    if (this.securityCache && this.securityCache.expiresAt > Date.now()) {
      return this.securityCache.value;
    }
    if (this.securityCacheInflight) return this.securityCacheInflight;
    const generation = this.securityCacheGeneration;
    const inflight = this.fetchSecurityContext()
      .then((value) => {
        if (generation === this.securityCacheGeneration) {
          this.securityCache = {
            value,
            expiresAt: Date.now() + this.securityCacheTtlMs,
          };
        }
        return value;
      })
      .finally(() => {
        if (this.securityCacheInflight === inflight) {
          this.securityCacheInflight = null;
        }
      });
    this.securityCacheInflight = inflight;
    return inflight;
  }

  /** Live green-check inputs: report counts, scan history, catalog names. */
  private async fetchSecurityContext(): Promise<SecurityContext> {
    const [reportRows, openRows, appReportRows, scanRows, catalogRows, eventTotals] =
      await this.parallel([
        async () =>
          (await this.db.query(
            'SELECT lower(username) AS username, COUNT(*) AS count FROM scam_reports GROUP BY lower(username)',
          )) as SqlRow[],
        async () =>
          (await this.db.query(
            "SELECT lower(username) AS username, COUNT(*) AS count FROM scam_report_submissions WHERE status = 'pending' GROUP BY lower(username)",
          )) as SqlRow[],
        // App reports count toward the 'reported' display state while
        // pending AND after confirmation (a confirmed report stays
        // flagged until an admin dismisses it).
        async () =>
          (await this.db.query(
            "SELECT lower(username) AS username, status, COUNT(*) AS count FROM app_reports WHERE status IN ('pending', 'confirmed') GROUP BY lower(username), status",
          )) as SqlRow[],
        async () =>
          (await this.db.query(
            'SELECT app_id, COUNT(*) AS count, MAX(scanned_at) AS last_at FROM security_scans GROUP BY app_id',
          )) as SqlRow[],
        async () => (await this.db.query('SELECT username FROM apps')) as SqlRow[],
        () => this.eventTotals(),
      ]);
    const reportCounts = new Map<string, number>();
    for (const row of reportRows) reportCounts.set(text(row.username), number(row.count));
    const openReportCounts = new Map<string, number>();
    for (const row of openRows) openReportCounts.set(text(row.username), number(row.count));
    const confirmedReportCounts = new Map<string, number>();
    for (const row of appReportRows) {
      const key = text(row.username);
      openReportCounts.set(key, (openReportCounts.get(key) ?? 0) + number(row.count));
      if (text(row.status) === 'confirmed') {
        confirmedReportCounts.set(key, (confirmedReportCounts.get(key) ?? 0) + number(row.count));
      }
    }
    const scanStats = new Map<number, { count: number; lastAt: string | null }>();
    for (const row of scanRows) {
      scanStats.set(number(row.app_id), { count: number(row.count), lastAt: text(row.last_at) || null });
    }
    return {
      reportCounts,
      openReportCounts,
      confirmedReportCounts,
      scanStats,
      catalogUsernames: catalogRows.map((row) => text(row.username)),
      eventTotals,
    };
  }

  /**
   * Grouped view/click totals per app for payload counts: one
   * grouped query per event table, windows as ISO string compares
   * (timestamps are ISO-8601 UTC text in both dialects).
   */
  private async eventTotals(now: Date = new Date()): Promise<Map<number, AppEventTotals>> {
    const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const grouped = async (table: 'app_views' | 'app_clicks') =>
      (await this.db.query(
        `SELECT app_id, COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c7,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c30
         FROM ${table} GROUP BY app_id`,
        [since7d, since30d],
      )) as SqlRow[];
    const totals = new Map<number, AppEventTotals>();
    const ensure = (appId: number): AppEventTotals => {
      let entry = totals.get(appId);
      if (!entry) {
        entry = { ...ZERO_EVENT_TOTALS };
        totals.set(appId, entry);
      }
      return entry;
    };
    const [viewRows, clickRows] = await this.parallel([
      () => grouped('app_views'),
      () => grouped('app_clicks'),
    ]);
    for (const row of viewRows) {
      const entry = ensure(number(row.app_id));
      entry.viewCount = number(row.total);
      entry.views7d = number(row.c7);
      entry.views30d = number(row.c30);
    }
    for (const row of clickRows) {
      const entry = ensure(number(row.app_id));
      entry.clickCount = number(row.total);
      entry.clicks7d = number(row.c7);
      entry.clicks30d = number(row.c30);
    }
    return totals;
  }

  /**
   * Appends one row to the append-only security-scan history.
   * History rows are never updated or deleted; a re-check adds a
   * new row so "checked N times" and the last-checked date stay
   * honest.
   */
  private async recordSecurityScan(
    appId: number,
    badge: { greenCheck: boolean; steps: Array<{ key: SecurityStepKey; passed: boolean }> },
    trigger: string,
    scannedAt: string = new Date().toISOString(),
  ): Promise<void> {
    const signals = JSON.stringify({
      steps: badge.steps,
      failed: badge.steps.filter((step) => !step.passed).map((step) => step.key),
    });
    await this.db.run(
      'INSERT INTO security_scans (app_id, scanned_at, passed, signals, trigger) VALUES (?, ?, ?, ?, ?)',
      [appId, scannedAt, badge.greenCheck ? 1 : 0, signals, trigger],
    );
    // Keep a live cached context exact instead of invalidating it:
    // boot sweeps record one scan per app and must not refetch the
    // whole context 150 times.
    if (this.securityCache && this.securityCache.expiresAt > Date.now()) {
      const stats = this.securityCache.value.scanStats.get(appId) ?? {
        count: 0,
        lastAt: null,
      };
      stats.count += 1;
      if (!stats.lastAt || scannedAt > stats.lastAt) stats.lastAt = scannedAt;
      this.securityCache.value.scanStats.set(appId, stats);
    }
  }

  /** Recomputes one app's badge from live data and records the run. */
  private async scanAppRow(row: SqlRow, trigger: string, scannedAt?: string): Promise<void> {
    const app = rowToApp(row, await this.securityContext());
    await this.recordSecurityScan(app.id, app.security, trigger, scannedAt);
    // Reflect the new scan count/date (and any badge change) in the
    // snapshot row immediately; only drop the snapshot when the app
    // is not in it (e.g. just listed) so no stale trust is served.
    if (this.catalogCache) {
      const refreshed = rowToApp(row, await this.securityContext());
      if (!this.patchCatalogSnapshot(refreshed)) this.invalidateCatalog();
    }
  }

  /**
   * One-time backfill: every listed app without scan history gets a
   * single row reflecting its current green-check state, timestamped
   * at its last listing update (the last time its facts were known
   * to change). Runs at boot; apps that already have history are
   * untouched.
   */
  private async backfillSecurityScans(): Promise<void> {
    const appIdRows = (await this.db.query('SELECT id FROM apps')) as SqlRow[];
    const scannedRows = (await this.db.query(
      'SELECT app_id, COUNT(*) AS count FROM security_scans GROUP BY app_id',
    )) as SqlRow[];
    const scannedIds = new Set(scannedRows.map((row) => number(row.app_id)));
    const missing = appIdRows.filter((row) => !scannedIds.has(number(row.id)));
    if (missing.length === 0) return;
    const security = await this.securityContext();
    for (const entry of missing) {
      const row = await this.appRow('id = ?', [number(entry.id)]);
      if (!row) continue;
      const app = rowToApp(row, security);
      await this.recordSecurityScan(app.id, app.security, 'backfill', app.updatedAt || app.createdAt);
    }
  }

  /**
   * Admin re-check: re-runs the green-check pipeline for one app,
   * appends the run to its scan history (never overwrites), and
   * returns the refreshed app payload. Null when the app is missing.
   */
  async recheckAppSecurity(slug: string): Promise<AppDetail | null> {
    const row = await this.appRowBySlug(slug);
    if (!row) return null;
    await this.scanAppRow(row, 'admin-recheck');
    return this.getApp(slug);
  }

  /** Full scan history for one app, newest first (admin/tests). */
  async listSecurityScans(slug: string): Promise<SecurityScanRow[]> {
    const app = await this.db.get('SELECT id FROM apps WHERE slug = ?', [slug]) as SqlRow | undefined;
    if (!app) return [];
    const rows = await this.db.query(
      'SELECT id, app_id, scanned_at, passed, signals, trigger FROM security_scans WHERE app_id = ? ORDER BY scanned_at DESC, id DESC',
      [number(app.id)],
    ) as SqlRow[];
    return rows.map((row) => {
      let failedSteps: SecurityStepKey[] = [];
      try {
        const parsed = JSON.parse(text(row.signals)) as { failed?: unknown };
        if (Array.isArray(parsed.failed)) {
          failedSteps = parsed.failed.filter((item): item is SecurityStepKey => typeof item === 'string');
        }
      } catch {
        failedSteps = [];
      }
      return {
        id: number(row.id),
        appId: number(row.app_id),
        scannedAt: text(row.scanned_at),
        passed: bool(row.passed),
        failedSteps,
        trigger: text(row.trigger),
      };
    });
  }

  /**
   * Materialized catalog snapshot. Live timings after the audit
   * fix still showed detail/search at 3.3–4.5s: every call ran
   * SELECT * over all 150 app documents (no projection, full
   * trilingual descriptions) from Atlas Frankfurt to Render,
   * plus the review aggregate, then re-derived every green
   * check on a throttled free CPU. The catalog changes rarely,
   * so MongoDB mode serves a 30s in-process snapshot with
   * stale-while-revalidate (hard expiry 3x TTL); trust writes
   * invalidate immediately (invalidateSecurityContext) and
   * view/click totals are overlaid from the live security
   * cache so counts stay exact for own-process events.
   * Transaction reads always fetch fresh.
   */
  private async allApps(): Promise<AppRow[]> {
    const ttl = this.effectiveCatalogCacheTtlMs();
    if (ttl <= 0 || this.txContext.getStore()) {
      return this.fetchAllApps();
    }
    const now = Date.now();
    const cached = this.catalogCache;
    if (cached && cached.securityVersion === this.securityCacheGeneration) {
      const age = now - cached.fetchedAt;
      if (age <= ttl) return this.overlayEventTotals(cached.value);
      if (age <= ttl * 3) {
        // Serve stale, refresh once in the background.
        void this.refreshCatalog().catch(() => {});
        return this.overlayEventTotals(cached.value);
      }
    }
    return this.overlayEventTotals(await this.refreshCatalog());
  }

  private refreshCatalog(): Promise<AppRow[]> {
    if (this.catalogCacheInflight) return this.catalogCacheInflight;
    const generation = this.securityCacheGeneration;
    const inflight = this.fetchAllApps()
      .then((value) => {
        if (generation === this.securityCacheGeneration) {
          this.catalogCache = {
            value,
            fetchedAt: Date.now(),
            securityVersion: generation,
          };
        }
        return value;
      })
      .finally(() => {
        if (this.catalogCacheInflight === inflight) {
          this.catalogCacheInflight = null;
        }
      });
    this.catalogCacheInflight = inflight;
    return inflight;
  }

  private async fetchAllApps(): Promise<AppRow[]> {
    const [rows, security] = await this.parallel([
      () => this.appRows(),
      () => this.securityContext(),
    ]);
    return rows.map((row) => rowToApp(row, security));
  }

  /** Exact own-process view/click totals over snapshot rows. */
  private overlayEventTotals(rows: AppRow[]): AppRow[] {
    if (!this.securityCache || this.securityCache.expiresAt <= Date.now()) {
      return rows;
    }
    const totals = this.securityCache.value.eventTotals;
    for (const row of rows) {
      const entry = totals.get(row.id);
      if (!entry) continue;
      row.viewCount = entry.viewCount;
      row.clickCount = entry.clickCount;
      row.views7d = entry.views7d;
      row.views30d = entry.views30d;
      row.clicks7d = entry.clicks7d;
      row.clicks30d = entry.clicks30d;
    }
    return rows;
  }

  /** Pre-warm catalog + security caches at boot (best-effort). */
  async warmCatalogCache(): Promise<void> {
    if (this.effectiveCatalogCacheTtlMs() <= 0) return;
    await this.allApps();
  }

  private async appRowBySlug(slug: string): Promise<SqlRow | undefined> {
    return this.appRow('slug = ?', [slug]);
  }

  /**
   * In-memory filter/sort shared by listApps and hybrid search, so
   * search derives its lexical rows and its semantic universe from
   * ONE catalog fetch instead of calling listApps twice.
   */
  private filterApps(
    catalog: AppRow[],
    options: {
      search?: string;
      category?: string;
      sort?: SortMode;
      supportsPersian?: boolean;
      lang?: string;
      origin?: 'iran' | 'global';
    },
    includeSearch: boolean,
  ): AppRow[] {
    const sort = options.sort ?? 'top';
    const search = includeSearch ? normalizeSearch(options.search ?? '') : '';
    const category = options.category?.trim();

    let apps = [...catalog];
    if (options.lang) {
      const lang = options.lang.toLowerCase();
      apps = apps.filter((app) => appLanguages(app.languages).includes(lang));
    } else if (options.supportsPersian) {
      apps = apps.filter((app) => app.supportsPersian);
    }
    if (options.origin) {
      apps = apps.filter((app) => app.origin === options.origin);
    }
    if (category) {
      apps = apps.filter((app) => app.category === category);
    }
    if (search) {
      apps = apps.filter((app) => {
        const haystack = normalizeSearch(
          [app.nameFa, app.nameEn, app.nameAr, app.username, app.shortFa, app.shortEn, app.shortAr, app.descriptionFa, app.descriptionEn, app.descriptionAr, app.category, app.developer].join(' '),
        );
        return search.split(' ').every((term) => haystack.includes(term));
      });
    }

    apps.sort((a, b) => {
      // 'users' sort retired with the seed metrics (13 Dec 2026):
      // falls through to the default trust-neutral order.
      if (sort === 'new') return b.createdAt.localeCompare(a.createdAt) || b.id - a.id;
      const now = Date.now();
      const activeUntil = (until: string | null) => (until && Date.parse(until) > now ? 1 : 0);
      const featuredRank = (app: AppRow) =>
        app.featured && (!app.featuredUntil || Date.parse(app.featuredUntil) > now) ? 1 : 0;
      // Premium slots outrank featured in the default order. Inside a
      // category listing the category-top slot leads; on the home/default
      // list the hero slot leads.
      const slotRank = (app: AppRow) =>
        (category ? activeUntil(app.categoryTopUntil) * 4 : 0) +
        activeUntil(app.heroUntil) * 2 +
        featuredRank(app);
      return slotRank(b) - slotRank(a) || b.reviewCount - a.reviewCount || a.slug.localeCompare(b.slug);
    });
    return apps;
  }

  async listApps(options: { search?: string; category?: string; sort?: SortMode; supportsPersian?: boolean; lang?: string; origin?: 'iran' | 'global' } = {}): Promise<AppRow[]> {
    return this.filterApps(await this.allApps(), options, true);
  }

  /**
   * Hybrid-search inputs from a single catalog fetch: `lexical` is
   * the keyword-filtered list, `universe` is the same filter set
   * without the keyword (semantic hits are resolved against it).
   */
  async listAppsForSearch(
    options: { search?: string; category?: string; sort?: SortMode; supportsPersian?: boolean; lang?: string; origin?: 'iran' | 'global' } = {},
  ): Promise<{ lexical: AppRow[]; universe: AppRow[] }> {
    const catalog = await this.allApps();
    return {
      lexical: this.filterApps(catalog, options, true),
      universe: this.filterApps(catalog, options, false),
    };
  }

  async getApp(slug: string): Promise<AppDetail | null> {
    // One catalog fetch serves both the detail row and the similar
    // ranking (previously detail + similar each re-ran the full
    // list pipeline: 18 queries, now 2 with a warm security cache).
    const catalog = await this.allApps();
    const app = catalog.find((entry) => entry.slug === slug);
    if (!app) return null;
    // Similar apps (recommend.ts): security gate first, then same
    // category, shared languages, trust order; paid placements are
    // excluded so they never surface as organic recommendations.
    // fa is the baseline locale here; GET /similar re-ranks per
    // UI language.
    const similar = rankSimilar(
      recommendable(app),
      catalog.map(recommendable),
      'fa',
    ).map((entry) => entry.app);
    // viewCount/clickCount ride on the app payload itself (grouped
    // event totals in the mapping context).
    return { ...app, similar };
  }

  /** Similar apps for a payload already in hand (cap 6, paid excluded). */
  async similarApps(source: AppRow, locale: TrustLocale): Promise<AppRow[]> {
    const catalog = (await this.listApps({ sort: 'top' })).map(recommendable);
    return rankSimilar(recommendable(source), catalog, locale).map((entry) => entry.app);
  }

  /** Similar apps by slug for the dedicated endpoint; null when unknown. */
  async similarAppsBySlug(slug: string, locale: TrustLocale): Promise<AppRow[] | null> {
    const catalog = await this.allApps();
    const app = catalog.find((entry) => entry.slug === slug);
    if (!app) return null;
    return rankSimilar(
      recommendable(app),
      catalog.map(recommendable),
      locale,
    ).map((entry) => entry.app);
  }

  /**
   * "For you" recommendations (recommend.ts). `personalized` is
   * false when no history slug resolves — the client then keeps
   * its popular labeling instead of claiming personalization.
   */
  async forYouApps(
    history: ForYouHistory,
    locale: TrustLocale,
  ): Promise<{ apps: AppRow[]; personalized: boolean }> {
    const catalog = (await this.listApps({ sort: 'top' })).map(recommendable);
    const result = rankForYou(catalog, history, locale);
    return { apps: result.apps.map((entry) => entry.app), personalized: result.personalized };
  }

  /**
   * Compare payload: up to 3 apps in the requested order, each with
   * real view/click counts. Unknown slugs are reported in
   * `missing` instead of failing the whole comparison. One catalog
   * fetch for all three (previously one full detail per slug).
   */
  async compareApps(slugs: string[]): Promise<{ apps: AppDetail[]; missing: string[] }> {
    const catalog = await this.allApps();
    const bySlug = new Map(catalog.map((app) => [app.slug, app]));
    const apps: AppDetail[] = [];
    const missing: string[] = [];
    for (const slug of slugs.slice(0, 3)) {
      const app = bySlug.get(slug);
      if (!app) {
        missing.push(slug);
        continue;
      }
      apps.push({ ...app, similar: [] });
    }
    return { apps, missing };
  }

  // -------------------------------------------------------------------
  // Event tracking + analytics (app_views / app_clicks).
  //
  // Aggregation choice: exact COUNT(*) over the raw event tables,
  // served by the (app_id, created_at) and (created_at) indexes.
  // At catalog scale (~50 apps) this is cheaper and simpler than a
  // daily rollup table; revisit a rollup if events reach millions.
  // Timestamps are ISO-8601 UTC text in both dialects, so window
  // filters are plain string comparisons.
  // -------------------------------------------------------------------

  /** Lightweight slug → id lookup for event recording (no joins). */
  async appIdBySlug(slug: string): Promise<number | null> {
    // Warm snapshot answers without a Mongo round-trip; a miss
    // falls through to the DB so a just-listed app still resolves.
    const snapshot = this.catalogCache;
    if (
      snapshot &&
      snapshot.securityVersion === this.securityCacheGeneration &&
      Date.now() - snapshot.fetchedAt <= this.effectiveCatalogCacheTtlMs() * 3
    ) {
      const hit = snapshot.value.find((app) => app.slug === slug);
      if (hit) return hit.id;
    }
    const row = await this.db.get('SELECT id FROM apps WHERE slug = ?', [slug]) as SqlRow | undefined;
    return row ? number(row.id) : null;
  }

  /**
   * Records one event unless the same visitor already produced the
   * same event for this app within the 30-minute dedupe window
   * (refreshes and double-taps count once). Returns true when a row
   * was inserted. Clicks share the view dedupe window so view→click
   * conversion stays meaningful (≤100% per visitor window).
   */
  private async recordAppEvent(
    table: 'app_views' | 'app_clicks',
    input: { appId: number; visitorHash: string; userId: number | null; at?: Date },
  ): Promise<boolean> {
    const at = input.at ?? new Date();
    const dedupeKey = `${table}:${input.appId}:${input.visitorHash}`;
    const dedupedUntil = this.eventDedupeCache.get(dedupeKey);
    if (dedupedUntil !== undefined && dedupedUntil > at.getTime()) {
      return false;
    }
    const dedupeCutoff = new Date(at.getTime() - 30 * 60 * 1000).toISOString();
    const recent = await this.db.get(
      `SELECT id FROM ${table} WHERE app_id = ? AND visitor_hash = ? AND created_at >= ? LIMIT 1`,
      [input.appId, input.visitorHash, dedupeCutoff],
    );
    if (recent) {
      this.rememberEventDedupe(dedupeKey, at);
      return false;
    }
    await this.db.run(
      `INSERT INTO ${table} (app_id, visitor_hash, user_id, created_at) VALUES (?, ?, ?, ?)`,
      [input.appId, input.visitorHash, input.userId, at.toISOString()],
    );
    // Keep cached event totals exact for own-process writes (a
    // detail-page view must show in its own response) without
    // invalidating the whole security context on every view.
    if (this.securityCache && this.securityCache.expiresAt > Date.now()) {
      const totals = this.securityCache.value.eventTotals;
      const entry = totals.get(input.appId) ?? { ...ZERO_EVENT_TOTALS };
      const nowMs = Date.now();
      const in7d = at.getTime() >= nowMs - 7 * 24 * 60 * 60 * 1000;
      const in30d = at.getTime() >= nowMs - 30 * 24 * 60 * 60 * 1000;
      if (table === 'app_views') {
        entry.viewCount += 1;
        if (in7d) entry.views7d += 1;
        if (in30d) entry.views30d += 1;
      } else {
        entry.clickCount += 1;
        if (in7d) entry.clicks7d += 1;
        if (in30d) entry.clicks30d += 1;
      }
      totals.set(input.appId, entry);
    }
    this.rememberEventDedupe(dedupeKey, at);
    return true;
  }

  /** Bounded own-process dedupe memory (see eventDedupeCache). */
  private rememberEventDedupe(key: string, at: Date): void {
    if (this.eventDedupeCache.size >= 10_000) {
      const now = Date.now();
      for (const [entryKey, expiry] of this.eventDedupeCache) {
        if (expiry <= now) this.eventDedupeCache.delete(entryKey);
      }
      // Still full of live entries: drop oldest-inserted first.
      while (this.eventDedupeCache.size >= 10_000) {
        const oldest = this.eventDedupeCache.keys().next().value;
        if (oldest === undefined) break;
        this.eventDedupeCache.delete(oldest);
      }
    }
    this.eventDedupeCache.set(key, at.getTime() + 30 * 60 * 1000);
  }

  /** Records an app-page view (app-detail API fetch). See recordAppEvent. */
  async recordAppView(input: {
    appId: number;
    visitorHash: string;
    userId: number | null;
    at?: Date;
  }): Promise<boolean> {
    return this.recordAppEvent('app_views', input);
  }

  /** Records an "Open in Telegram" outbound click. See recordAppEvent. */
  async recordAppClick(input: {
    appId: number;
    visitorHash: string;
    userId: number | null;
    at?: Date;
  }): Promise<boolean> {
    return this.recordAppEvent('app_clicks', input);
  }

  /**
   * Trusted Discovery Rate funnel event. sessionHash is an HMAC of a
   * random per-tab client id (route hashes it; raw id never stored).
   * Deduped per session+type+product within 30 minutes so refreshes
   * and double-taps count once. No IP/query/user data is stored.
   */
  async recordDiscoveryEvent(input: {
    sessionHash: string;
    eventType: 'discovery' | 'product_view' | 'evidence_view' | 'open_click';
    productKind?: string;
    productSlug?: string;
    source?: string;
    locale?: string;
    at?: Date;
  }): Promise<boolean> {
    const at = input.at ?? new Date();
    const dedupeCutoff = new Date(at.getTime() - 30 * 60 * 1000).toISOString();
    const recent = await this.db.get(
      `SELECT id FROM discovery_events
       WHERE session_hash = ? AND event_type = ? AND product_kind = ? AND product_slug = ?
         AND source = ? AND created_at >= ? LIMIT 1`,
      [input.sessionHash, input.eventType, input.productKind ?? '', input.productSlug ?? '',
       input.source ?? '', dedupeCutoff],
    );
    if (recent) return false;
    await this.db.run(
      `INSERT INTO discovery_events
         (session_hash, event_type, product_kind, product_slug, source, locale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.sessionHash, input.eventType, input.productKind ?? '', input.productSlug ?? '',
       input.source ?? '', input.locale ?? '', at.toISOString()],
    );
    return true;
  }

  /** All-time recorded view/click totals for one app. */
  async appEventCounts(appId: number): Promise<{ views: number; clicks: number }> {
    const [views, clicks] = await this.parallel([
      async () =>
        (await this.db.get('SELECT COUNT(*) AS count FROM app_views WHERE app_id = ?', [
          appId,
        ])) as SqlRow,
      async () =>
        (await this.db.get('SELECT COUNT(*) AS count FROM app_clicks WHERE app_id = ?', [
          appId,
        ])) as SqlRow,
    ]);
    return { views: number(views.count), clicks: number(clicks.count) };
  }

  /**
   * Per-app 7/30-day analytics for apps claimed by one developer
   * (apps.owner_tg_id). Only the owner's apps are returned — the
   * caller (route) is responsible for proving the Telegram identity.
   */
  async devAnalytics(tgUserId: number, now: Date = new Date()): Promise<DevAppAnalytics[]> {
    const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const windowCounts = async (table: 'app_views' | 'app_clicks') => {
      const grouped = (await this.db.query(
        `SELECT app_id,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c7,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c30
         FROM ${table} WHERE created_at >= ? GROUP BY app_id`,
        [since7d, since30d, since30d],
      )) as SqlRow[];
      return new Map(grouped.map((row) => [number(row.app_id), row]));
    };
    const [rows, views, clicks] = await this.parallel([
      async () =>
        (await this.db.query(
          `SELECT id AS app_id, slug, name_fa, name_en, username
           FROM apps WHERE owner_tg_id = ? ORDER BY created_at DESC`,
          [tgUserId],
        )) as SqlRow[],
      () => windowCounts('app_views'),
      () => windowCounts('app_clicks'),
    ]);
    const conversion = (clickCount: number, viewCount: number): number | null =>
      viewCount > 0 ? round1((clickCount / viewCount) * 100) : null;
    return rows.map((row) => {
      const viewRow = views.get(number(row.app_id));
      const clickRow = clicks.get(number(row.app_id));
      const views7d = viewRow ? number(viewRow.c7) : 0;
      const views30d = viewRow ? number(viewRow.c30) : 0;
      const clicks7d = clickRow ? number(clickRow.c7) : 0;
      const clicks30d = clickRow ? number(clickRow.c30) : 0;
      return {
        appId: number(row.app_id),
        slug: text(row.slug),
        nameFa: text(row.name_fa),
        nameEn: text(row.name_en),
        username: text(row.username),
        views7d,
        views30d,
        clicks7d,
        clicks30d,
        conversion7d: conversion(clicks7d, views7d),
        conversion30d: conversion(clicks30d, views30d),
      };
    });
  }

  /** Marketplace-wide KPI summary for the admin page. Real numbers only. */
  async adminKpis(now: Date = new Date()): Promise<AdminKpis> {
    const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const slaCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

    // All KPI inputs are independent: one parallel batch (event
    // windows combined per table) instead of 8 sequential queries.
    const windowCount = async (table: 'app_views' | 'app_clicks') => {
      const row = (await this.db.get(
        `SELECT COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c7,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS c30
         FROM ${table}`,
        [since7d, since30d],
      )) as SqlRow;
      return { c7: number(row.c7), c30: number(row.c30) };
    };
    const [viewWindows, clickWindows, catalogRow, ownerRows, queue, discoveryRows] =
      await this.parallel([
        () => windowCount('app_views'),
        () => windowCount('app_clicks'),
        async () =>
          (await this.db.get('SELECT COUNT(*) AS total_apps FROM apps')) as SqlRow,
        async () =>
          (await this.db.query(
            'SELECT owner_tg_id FROM apps WHERE owner_tg_id IS NOT NULL AND owner_tg_id > 0',
          )) as SqlRow[],
        async () =>
          (await this.db.get(
            `SELECT COUNT(*) AS pending_total,
               COALESCE(SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END), 0) AS pending_over_48h,
               MIN(created_at) AS oldest_pending
             FROM submissions WHERE status = 'pending'`,
            [slaCutoff],
          )) as SqlRow,
        async () =>
          (await this.db.query(
            'SELECT session_hash, event_type, product_kind, product_slug, created_at FROM discovery_events',
          )) as SqlRow[],
      ]);
    const events = {
      views_7d: viewWindows.c7,
      views_30d: viewWindows.c30,
      clicks_7d: clickWindows.c7,
      clicks_30d: clickWindows.c30,
    };
    const catalog = {
      total_apps: number(catalogRow.total_apps),
      active_developers: new Set(ownerRows.map((row) => number(row.owner_tg_id))).size,
    };

    // Trusted Discovery Rate: share of discovery sessions (search or
    // Finder use) that go on to view the evidence/trust section of a
    // product AND open that same product, in that order, within the
    // window. Baseline starts 13 Dec 2026; nothing is backfilled.
    const tdrFor = async (since: string) => {
      const bySession = new Map<string, SqlRow[]>();
      for (const row of discoveryRows) {
        const key = text(row.session_hash);
        const list = bySession.get(key) ?? [];
        list.push(row);
        bySession.set(key, list);
      }
      let sessions = 0;
      let evidenceOpens = 0;
      for (const events of bySession.values()) {
        const discoveries = events.filter(
          (row) => text(row.event_type) === 'discovery' && text(row.created_at) >= since,
        );
        if (discoveries.length === 0) continue;
        sessions += 1;
        const qualified = discoveries.some((discovery) =>
          events.some(
            (evidence) =>
              text(evidence.event_type) === 'evidence_view' &&
              text(evidence.created_at) >= text(discovery.created_at) &&
              events.some(
                (open) =>
                  text(open.event_type) === 'open_click' &&
                  text(open.product_kind) === text(evidence.product_kind) &&
                  text(open.product_slug) === text(evidence.product_slug) &&
                  text(open.created_at) >= text(evidence.created_at),
              ),
          ),
        );
        if (qualified) evidenceOpens += 1;
      }
      return {
        sessions,
        evidenceOpens,
        rate: sessions > 0 ? round1((evidenceOpens / sessions) * 100) : null,
      };
    };
    const tdr7 = await tdrFor(since7d);
    const tdr30 = await tdrFor(since30d);

    const views7d = number(events.views_7d);
    const views30d = number(events.views_30d);
    const clicks7d = number(events.clicks_7d);
    const clicks30d = number(events.clicks_30d);
    const oldestPending = text(queue.oldest_pending);
    const oldestMs = oldestPending ? Date.parse(oldestPending) : NaN;
    return {
      views7d,
      views30d,
      clicks7d,
      clicks30d,
      conversion7d: views7d > 0 ? round1((clicks7d / views7d) * 100) : null,
      conversion30d: views30d > 0 ? round1((clicks30d / views30d) * 100) : null,
      activeDevelopers: number(catalog.active_developers),
      totalApps: number(catalog.total_apps),
      pendingSubmissions: number(queue.pending_total),
      pendingOver48h: number(queue.pending_over_48h),
      oldestPendingAgeHours: Number.isFinite(oldestMs)
        ? round1(Math.max(0, now.getTime() - oldestMs) / 3_600_000)
        : null,
      tdrDiscoverySessions7d: tdr7.sessions,
      tdrDiscoverySessions30d: tdr30.sessions,
      tdrEvidenceOpens7d: tdr7.evidenceOpens,
      tdrEvidenceOpens30d: tdr30.evidenceOpens,
      tdr7d: tdr7.rate,
      tdr30d: tdr30.rate,
      generatedAt: now.toISOString(),
    };
  }

  async upvoteApp(slug: string, voterHash = ''): Promise<AppRow | null> {
    const existing = await this.appRowBySlug(slug);
    if (!existing) return null;
    if (voterHash) {
      // One vote per voter (HMAC of IP+UA, or TG id when known):
      // repeat votes are idempotent, Sybil inflation is bounded.
      const inserted = await this.db.run(
        'INSERT OR IGNORE INTO app_upvotes (app_slug, voter_hash, created_at) VALUES (?, ?, ?)',
        [slug, voterHash, new Date().toISOString()],
      );
      if (Number(inserted.changes) === 0) {
        return rowToApp(existing, await this.securityContext());
      }
    }
    await this.db.run('UPDATE apps SET upvotes = upvotes + 1 WHERE slug = ?', [slug]);
    this.invalidateCatalog();
    const row = await this.appRowBySlug(slug);
    return row ? rowToApp(row, await this.securityContext()) : null;
  }

  async listCategories(supportsPersian = false, lang?: string): Promise<CategorySummary[]> {
    if (lang) {
      const wanted = lang.toLowerCase();
      // Light projection only: category counts by language never
      // needed the full catalog + security context.
      const rows = (await this.db.query(
        'SELECT category, languages FROM apps',
      )) as SqlRow[];
      const counts = new Map<string, number>();
      for (const row of rows) {
        if (appLanguages(text(row.languages)).includes(wanted)) {
          const category = text(row.category);
          counts.set(category, (counts.get(category) ?? 0) + 1);
        }
      }
      return CATEGORIES.map((category) => ({
        ...category,
        count: counts.get(category.name) ?? 0,
      }));
    }
    const rows = await this.db.query(
        supportsPersian
          ? 'SELECT category, COUNT(*) AS count FROM apps WHERE supports_persian = 1 GROUP BY category'
          : 'SELECT category, COUNT(*) AS count FROM apps GROUP BY category',
      ) as SqlRow[];
    const counts = new Map(rows.map((row) => [text(row.category), number(row.count)]));
    return CATEGORIES.map((category) => ({
      ...category,
      count: counts.get(category.name) ?? 0,
    }));
  }

  async createSubmission(
    input: SubmissionInput,
    review: { needsReview: boolean; reviewReasons: string[]; botVerified?: boolean } = {
      needsReview: false,
      reviewReasons: [],
    },
  ): Promise<number> {
    // Duplicate guard is atomic per username within this process:
    // the intake route's earlier usernameTaken check is only a
    // fast path, this recheck under the lock is authoritative.
    // (Cross-process safety still needs a partial unique index on
    // submissions(lower(username)) WHERE status IN
    // ('pending','approved') — schema-owned, see audit report.)
    return this.withLock(`submission:${normalizeUsername(input.username)}`, async () => {
      if (await this.usernameTaken(input.username)) {
        throw new DuplicateUsernameError(normalizeUsername(input.username));
      }
      const result = await this.db.run(`
        INSERT INTO submissions (
          name, username, link, category, description, contact, origin,
          supports_persian, languages, name_ar, description_ar, name_en,
          status, needs_review, review_reasons, screenshots,
          submitter_tg_id, bot_verified, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
      `, [input.name,
        normalizeUsername(input.username),
        input.link,
        input.category,
        input.description,
        input.contact,
        input.origin,
        input.supportsPersian ? 1 : 0,
        input.languages,
        input.nameAr,
        input.descriptionAr,
        input.nameEn,
        review.needsReview ? 1 : 0,
        JSON.stringify(review.reviewReasons),
        JSON.stringify(input.screenshots),
        input.submitterTgId,
        review.botVerified ? 1 : 0,
        new Date().toISOString(),]);
      return Number(result.lastInsertRowid);
    });
  }

  async getSubmission(id: number): Promise<SubmissionRow | null> {
    const row = await this.db.get('SELECT * FROM submissions WHERE id = ?', [id]) as
      | SqlRow
      | undefined;
    return row ? rowToSubmission(row) : null;
  }

  async listSubmissions(status: SubmissionStatus = 'pending'): Promise<SubmissionRow[]> {
    // Fast-track (priority) submissions lead the review queue; within
    // each group the oldest request is reviewed first.
    const rows = await this.db.query(
        'SELECT * FROM submissions WHERE status = ? ORDER BY priority DESC, created_at ASC, id ASC',
      [status]) as SqlRow[];
    return rows.map(rowToSubmission);
  }

  async setSubmissionStatus(id: number, status: SubmissionStatus): Promise<SubmissionRow | null> {
    const result = await this.db.run('UPDATE submissions SET status = ? WHERE id = ?', [status, id]);
    if (Number(result.changes) === 0) return null;
    return await this.getSubmission(id);
  }

  /** True when the username is already listed or has a live submission. */
  async usernameTaken(username: string): Promise<boolean> {
    const normalized = normalizeUsername(username);
    const [appRow, submissionRow] = await this.parallel([
      async () =>
        (await this.db.get('SELECT id FROM apps WHERE lower(username) = ? LIMIT 1', [
          normalized,
        ])) as SqlRow | undefined,
      async () =>
        (await this.db.get(
          "SELECT id FROM submissions WHERE lower(username) = ? AND status IN ('pending', 'approved') LIMIT 1",
          [normalized],
        )) as SqlRow | undefined,
    ]);
    return appRow !== undefined || submissionRow !== undefined;
  }

  /** All listed app usernames (for Bot-API re-verification sweeps). */
  async listAppUsernames(): Promise<string[]> {
    const rows = await this.db.query('SELECT username FROM apps') as SqlRow[];
    return rows.map((row) => text(row.username));
  }

  /** Records the latest Bot-API existence result for a listed app. */
  async setBotVerified(username: string, verified: boolean): Promise<void> {
    await this.db.run('UPDATE apps SET bot_verified = ? WHERE lower(username) = ?', [verified ? 1 : 0, normalizeUsername(username)]);
    // A Bot-API re-verification is a green-check re-run: record it
    // in the append-only scan history with the refreshed badge.
    const row = await this.appRow('lower(username) = ?', [normalizeUsername(username)]);
    // scanAppRow patches the snapshot row in place. Do NOT
    // invalidate the whole catalog here: the boot sweep calls this
    // for every app, and per-app invalidation forced every detail
    // request during the sweep to refetch the full catalog.
    if (row) await this.scanAppRow(row, 'bot-refresh');
  }

  /** True when the username appears in scam_reports (the blocklist). */
  async isScamBlocked(username: string): Promise<boolean> {
    const row = await this.db.get('SELECT id FROM scam_reports WHERE lower(username) = ? LIMIT 1', [normalizeUsername(username)]) as SqlRow | undefined;
    return row !== undefined;
  }

  private async uniqueSlugForUsername(username: string): Promise<string> {
    const base =
      normalizeUsername(username).replace(/_/g, '-').replace(/[^a-z0-9-]/g, '') || 'app';
    let slug = base;
    let suffix = 2;
    while (await this.db.get('SELECT id FROM apps WHERE slug = ?', [slug])) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    return slug;
  }

  /**
   * Approves a pending submission: creates its app row and marks the
   * submission approved in one transaction. Returns null when the
   * submission is missing or no longer pending. Callers must re-run the
   * hard security checks before calling this.
   */
  async approveSubmission(id: number): Promise<{ submission: SubmissionRow; app: AppRow } | null> {
    // Serialize double-approve (two admins / retry) per submission.
    return this.withLock(`approve-submission:${id}`, () =>
      this.approveSubmissionLocked(id),
    );
  }

  private async approveSubmissionLocked(id: number): Promise<{ submission: SubmissionRow; app: AppRow } | null> {
    const submission = await this.getSubmission(id);
    if (!submission || submission.status !== 'pending') return null;

    const slug = await this.uniqueSlugForUsername(submission.username);
    const linkPathSegments = (() => {
      try {
        return new URL(submission.link).pathname.split('/').filter(Boolean).length;
      } catch {
        return 1;
      }
    })();

    await this.transaction(async () => {
      const now = new Date().toISOString();
      const languages = submission.languages || (submission.supportsPersian ? 'fa' : 'fa');
      const supportsArabic = appLanguages(languages).includes('ar');
      await this.db.run(`
          INSERT INTO apps (
            slug, name_fa, name_en, username, link, category, short_fa,
            description_fa, features_fa, name_ar, short_ar, description_ar,
            features_ar, features_en, icon_emoji, icon_color,
            monthly_users, rating, upvotes, verified, is_miniapp, featured,
            featured_until, supports_persian, origin, languages, developer,
            screenshots, owner_tg_id, bot_verified, created_at, updated_at,
            last_updated_at, app_short_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [slug,
          submission.name,
          submission.nameEn || submission.name,
          submission.username,
          submission.link,
          submission.category,
          submission.description.slice(0, 160),
          submission.description,
          '[]',
          submission.nameAr || (supportsArabic ? submission.name : ''),
          submission.descriptionAr.slice(0, 160),
          submission.descriptionAr,
          '[]',
          '[]',
          '🤖',
          '#64748b',
          0,
          0,
          0,
          0,
          linkPathSegments > 1 ? 1 : 0,
          0,
          null,
          appLanguages(languages).includes('fa') ? 1 : 0,
          submission.origin,
          languages,
          'توسعه‌دهنده مستقل',
          JSON.stringify(submission.screenshots),
          // Ownership is NOT assigned from the submitter: anyone can
          // submit someone else's bot. The real owner claims the
          // listing via the description-code challenge.
          null,
          submission.botVerified ? 1 : 0,
          now,
          now,
          now,
          // A t.me/<bot>/<short> submission link already names the
          // Mini App short name; anything else stays null.
          appShortNameFromLink(submission.link, submission.username),]);
      await this.db.run("UPDATE submissions SET status = 'approved' WHERE id = ?", [id]);
    });

    this.invalidateSecurityContext();
    const approved = await this.getSubmission(id);
    const listed = await this.getApp(slug);
    if (!approved || !listed) throw new Error('Approved submission could not be reloaded');
    // First listing = first recorded security scan.
    await this.recordSecurityScan(listed.id, listed.security, 'approval');
    const app = await this.getApp(slug);
    if (!app) throw new Error('Approved submission could not be reloaded');
    return { submission: approved, app };
  }

  /**
   * Starts a bot-ownership claim: issues a short-lived code the
   * claimant must place in the bot's public description (BotFather
   * /setdescription). Only a verified owner can self-manage or carry
   * the developer-verified badge. Null when the app is unknown or
   * already has a verified owner (other than the claimant).
   */
  async startOwnerClaim(
    slug: string,
    tgUserId: number,
  ): Promise<{ code: string; username: string; expiresAt: string } | null> {
    const row = await this.db.get(
      'SELECT username, owner_tg_id, owner_verified, owner_claim_tg_id, owner_claim_expires FROM apps WHERE slug = ?',
      [slug],
    ) as SqlRow | undefined;
    if (!row) return null;
    const ownerTgId = number(row.owner_tg_id);
    if (bool(row.owner_verified) && ownerTgId > 0 && ownerTgId !== tgUserId) return null;
    const existingClaimant = number(row.owner_claim_tg_id);
    const existingExpiry = text(row.owner_claim_expires);
    if (existingClaimant > 0 && existingClaimant !== tgUserId && existingExpiry && Date.parse(existingExpiry) > Date.now()) return null;
    const code = `MB-VERIFY-${randomBytes(8).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await this.db.run(
      'UPDATE apps SET owner_claim_tg_id = ?, owner_claim_code = ?, owner_claim_expires = ? WHERE slug = ?',
      [tgUserId, code, expiresAt, slug],
    );
    return { code, username: text(row.username), expiresAt };
  }

  /** Pending claim for verification, or null when none/expired/mismatched. */
  async pendingOwnerClaim(
    slug: string,
    tgUserId: number,
  ): Promise<{ code: string; username: string } | null> {
    const row = await this.db.get(
      'SELECT username, owner_claim_tg_id, owner_claim_code, owner_claim_expires FROM apps WHERE slug = ?',
      [slug],
    ) as SqlRow | undefined;
    if (!row) return null;
    const code = text(row.owner_claim_code);
    if (!code || number(row.owner_claim_tg_id) !== tgUserId) return null;
    if (Date.parse(text(row.owner_claim_expires)) <= Date.now()) return null;
    return { code, username: text(row.username) };
  }

  /** Completes a claim after the code was seen in the bot description. */
  async completeOwnerClaim(slug: string, tgUserId: number): Promise<boolean> {
    const result = await this.db.run(
      `UPDATE apps
       SET owner_tg_id = ?, owner_verified = 1,
           owner_claim_tg_id = NULL, owner_claim_code = NULL, owner_claim_expires = NULL
       WHERE slug = ? AND owner_claim_tg_id = ? AND owner_claim_code IS NOT NULL`,
      [tgUserId, slug, tgUserId],
    );
    return Number(result.changes) > 0;
  }

  /**
   * Creates a pending payment. For premium-slot packages
   * (hero/category-top) the capacity recheck and the insert are
   * atomic: serialized by an in-process lock, run in a transaction,
   * and the transaction writes a common slot-lock row so concurrent
   * transactions in OTHER processes conflict (MongoDB write
   * conflict -> withTransaction retry; PostgreSQL row lock)
   * instead of both observing the last free slot. Throws
   * SlotFullError when the slot filled since the caller's check;
   * no payment row is created in that case, so the buyer is never
   * charged for a slot that does not exist.
   */
  async createPayment(input: CreatePaymentInput): Promise<PaymentRow> {
    const insert = async (): Promise<PaymentRow> => {
      const result = await this.db.run(`
        INSERT INTO payments (app_slug, submission_id, package, method, billing, amount, currency, memo, status, demo, provider_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `, [input.appSlug ?? '',
        input.submissionId ?? null,
        input.packageId,
        input.method,
        input.billing ?? 'one_off',
        input.amount,
        input.currency,
        input.memo,
        input.demo ? 1 : 0,
        input.providerRef ?? '',
        new Date().toISOString(),]);
      const payment = await this.getPayment(Number(result.lastInsertRowid));
      if (!payment) throw new Error('Payment could not be created');
      return payment;
    };
    const isSlot =
      (input.packageId === 'hero' || input.packageId === 'category-top') &&
      Boolean(input.appSlug);
    if (!isSlot) return insert();
    return this.withLock('paid-slot', () =>
      this.transaction(async () => {
        await this.touchSlotLock();
        const fields = await this.appSlotFields(input.appSlug ?? '');
        if (!fields) throw new Error('App disappeared during payment creation');
        if (await this.slotFullForFields(input.packageId, fields)) {
          throw new SlotFullError(input.packageId);
        }
        return insert();
      }),
    );
  }

  /**
   * Writes the shared slot-lock row inside the current transaction.
   * Two concurrent slot transactions therefore write the same
   * document/row: one commits, the other conflicts and retries
   * (MongoDB) or waits on the row lock (PostgreSQL), then rechecks
   * capacity against the winner's reservation.
   */
  private async touchSlotLock(): Promise<void> {
    await this.db.run(
      "INSERT OR IGNORE INTO store_meta (key, value) VALUES ('paid_slot_lock', '0')",
    );
    const row = await this.db.get(
      "SELECT value FROM store_meta WHERE key = 'paid_slot_lock'",
    ) as SqlRow | undefined;
    const next = String((Number.parseInt(text(row?.value), 10) || 0) + 1);
    await this.db.run("UPDATE store_meta SET value = ? WHERE key = 'paid_slot_lock'", [
      next,
    ]);
  }

  /** Light slot/expiry fields for one app (no catalog pipeline). */
  private async appSlotFields(slug: string): Promise<{
    slug: string;
    nameFa: string;
    category: string;
    heroUntil: string | null;
    categoryTopUntil: string | null;
    featuredUntil: string | null;
  } | null> {
    const row = await this.db.get(
      'SELECT slug, name_fa, category, hero_until, category_top_until, featured_until FROM apps WHERE slug = ?',
      [slug],
    ) as SqlRow | undefined;
    if (!row) return null;
    return {
      slug: text(row.slug),
      nameFa: text(row.name_fa),
      category: text(row.category),
      heroUntil: text(row.hero_until) || null,
      categoryTopUntil: text(row.category_top_until) || null,
      featuredUntil: text(row.featured_until) || null,
    };
  }

  /** Payment-target facts for checkout validation (light query). */
  async appPaymentTarget(slug: string): Promise<{
    slug: string;
    nameFa: string;
    category: string;
    heroUntil: string | null;
    categoryTopUntil: string | null;
  } | null> {
    return this.appSlotFields(slug);
  }

  async getPayment(id: number): Promise<PaymentRow | null> {
    const row = await this.db.get('SELECT * FROM payments WHERE id = ?', [id]) as SqlRow | undefined;
    return row ? rowToPayment(row) : null;
  }

  async getPaymentByMemo(memo: string): Promise<PaymentRow | null> {
    const row = await this.db.get('SELECT * FROM payments WHERE memo = ? ORDER BY id DESC LIMIT 1', [memo]) as SqlRow | undefined;
    return row ? rowToPayment(row) : null;
  }

  /**
   * Finds a payment by its provider reference (e.g. a PayPal order ID
   * while pending, or the capture ID once paid). Empty refs never match.
   */
  async getPaymentByProviderRef(providerRef: string): Promise<PaymentRow | null> {
    if (!providerRef) return null;
    const row = await this.db.get('SELECT * FROM payments WHERE provider_ref = ? ORDER BY id DESC LIMIT 1', [providerRef]) as SqlRow | undefined;
    return row ? rowToPayment(row) : null;
  }

  async updatePayment(
    id: number,
    patch: Partial<Pick<PaymentRow, 'status' | 'providerRef' | 'claimedAt' | 'paidAt'>>,
  ): Promise<PaymentRow | null> {
    const current = await this.getPayment(id);
    if (!current) return null;
    const next: PaymentRow = { ...current, ...patch };
    await this.db.run(`
        UPDATE payments
        SET status = ?, provider_ref = ?, claimed_at = ?, paid_at = ?
        WHERE id = ?
      `, [next.status, next.providerRef, next.claimedAt, next.paidAt, id]);
    return await this.getPayment(id);
  }

  async claimPayment(id: number): Promise<PaymentRow | null> {
    // Conditional update: a claim can never resurrect or mutate a
    // payment that already settled (the old read-modify-write via
    // updatePayment could write status='pending' back over 'paid').
    await this.db.run(
      "UPDATE payments SET claimed_at = ? WHERE id = ? AND status = 'pending'",
      [new Date().toISOString(), id],
    );
    return await this.getPayment(id);
  }

  // ---------------------------------------------------------------------
  // Security-audit orders. The money side is a payments row with
  // package 'audit'; settlement (Stars webhook, TON verification,
  // Stripe webhook) flips the linked order to 'paid' via
  // applyPaidPackage below.
  // ---------------------------------------------------------------------

  async createAuditOrder(input: CreateAuditOrderInput): Promise<AuditOrderRow> {
    const result = await this.db.run(`
        INSERT INTO audit_orders (payment_id, currency, amount, tier, target, contact, note, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `, [input.paymentId,
        input.currency,
        input.amount,
        input.tier === 'advanced' ? 'advanced' : 'standard',
        input.target,
        input.contact,
        input.note,
        new Date().toISOString(),]);
    const order = await this.getAuditOrder(Number(result.lastInsertRowid));
    if (!order) {
      console.error(
        `[minibazaar] createAuditOrder: insert returned rowid ${result.lastInsertRowid} ` +
          `for payment ${input.paymentId} but the row was not readable`,
      );
      throw new Error('Audit order could not be created');
    }
    return order;
  }

  async getAuditOrder(id: number): Promise<AuditOrderRow | null> {
    const row = await this.db.get('SELECT * FROM audit_orders WHERE id = ?', [id]) as SqlRow | undefined;
    return row ? rowToAuditOrder(row) : null;
  }

  async getAuditOrderByPaymentId(paymentId: number): Promise<AuditOrderRow | null> {
    const row = await this.db.get(
      'SELECT * FROM audit_orders WHERE payment_id = ? ORDER BY id DESC LIMIT 1',
      [paymentId],
    ) as SqlRow | undefined;
    return row ? rowToAuditOrder(row) : null;
  }

  /** Newest first; paid orders are the auditor's work queue. */
  async listAuditOrders(limit = 100): Promise<AuditOrderRow[]> {
    const rows = await this.db.query(
      'SELECT * FROM audit_orders ORDER BY id DESC LIMIT ?',
      [Math.max(1, Math.min(limit, 500))],
    ) as SqlRow[];
    return rows.map(rowToAuditOrder);
  }

  async markAuditOrderPaid(paymentId: number): Promise<AuditOrderRow | null> {
    await this.db.run(
      "UPDATE audit_orders SET status = 'paid', paid_at = ? WHERE payment_id = ? AND status IN ('pending', 'failed')",
      [new Date().toISOString(), paymentId],
    );
    return await this.getAuditOrderByPaymentId(paymentId);
  }

  async markAuditOrderFailed(paymentId: number): Promise<AuditOrderRow | null> {
    await this.db.run(
      "UPDATE audit_orders SET status = 'failed' WHERE payment_id = ? AND status IN ('pending', 'paid')",
      [paymentId],
    );
    return await this.getAuditOrderByPaymentId(paymentId);
  }

  private async applyPaidPackage(
    payment: PaymentRow,
    durationDays?: number,
  ): Promise<{
    app: AppRow | null;
    submission: SubmissionRow | null;
  }> {
    // Audit payments settle a security-audit order: the order becomes
    // the auditor's paid work item. No catalog effect.
    if (payment.packageId === 'audit' || payment.packageId === 'audit-advanced') {
      const order = await this.markAuditOrderPaid(payment.id);
      if (!order) throw new Error('Audit order disappeared during payment confirmation');
      return { app: null, submission: null };
    }

    // Developer Pro payments grant/extend the buyer's analytics
    // entitlement (30-day pass for Stars/TON; Stripe subscriptions
    // extend by period). No catalog effect.
    if (payment.packageId === 'dev-pro') {
      await this.grantDevProFromPayment(payment);
      return { app: null, submission: null };
    }

    // Fast-track payments target a submission: paid priority moves it to
    // the front of the admin queue. It never approves the submission.
    if (payment.submissionId !== null) {
      await this.db.run('UPDATE submissions SET priority = 1 WHERE id = ?', [payment.submissionId]);
      return { app: null, submission: await this.getSubmission(payment.submissionId) };
    }

    const appSlug = payment.appSlug ?? '';
    const days = durationDays ?? 7;
    const subscription = payment.billing === 'subscription';
    // Subscriptions extend from the current expiry so prepaid time is
    // never lost; one-offs take max(current, now+days).
    const expiryFor = (current: string | null): string => {
      if (subscription) return extendExpiryIso(current, days);
      // One-off: at least `days` from now, but never shorten an
      // existing longer entitlement (early renewal / overlap).
      const fresh = Date.now() + days * 24 * 60 * 60 * 1000;
      const existing = current ? Date.parse(current) || 0 : 0;
      return new Date(Math.max(fresh, existing)).toISOString();
    };
    if (payment.packageId === 'featured') {
      const until = expiryFor((await this.appSlotFields(appSlug))?.featuredUntil ?? null);
      await this.db.run('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?', [until, appSlug]);
    } else if (payment.packageId === 'verified') {
      // Retired package (11 Dec 2026): verification is earned, never
      // bought. A legacy payment that still settles buys Priority
      // Review queue position only — it must never set the verified
      // flag or any badge.
      await this.db.run('UPDATE apps SET priority_review = 1 WHERE slug = ?', [appSlug]);
    } else if (payment.packageId === 'hero') {
      const until = expiryFor((await this.appSlotFields(appSlug))?.heroUntil ?? null);
      await this.db.run('UPDATE apps SET hero_until = ? WHERE slug = ?', [until, appSlug]);
    } else if (payment.packageId === 'category-top') {
      const until = expiryFor((await this.appSlotFields(appSlug))?.categoryTopUntil ?? null);
      await this.db.run('UPDATE apps SET category_top_until = ? WHERE slug = ?', [until, appSlug]);
    }
    return { app: await this.getApp(appSlug), submission: null };
  }

  /**
   * Raw slot inventory: active holders + fresh pending reservations
   * (10-minute reserve window), as distinct app slugs. Two parallel
   * queries; counts are derived in JS (MongoDB adapter friendly).
   * `excludeReservedSlug` drops one app's own reservations (used at
   * payment confirmation, where the payer's own pending rows must
   * not count against themselves).
   */
  private async slotInventory(excludeReservedSlug?: string): Promise<{
    heroActive: Set<string>;
    heroReserved: Set<string>;
    categoryActive: Map<string, Set<string>>;
    categoryReserved: Map<string, Set<string>>;
  }> {
    const nowIso = new Date().toISOString();
    const reserveSince = new Date(Date.now() - SLOT_RESERVATION_MS).toISOString();
    const [pendingPayments, appSlotRows] = await this.parallel([
      async () =>
        (await this.db.query(
          `SELECT app_slug, package FROM payments
           WHERE status = 'pending' AND created_at > ? AND package IN ('hero', 'category-top')`,
          [reserveSince],
        )) as SqlRow[],
      async () =>
        (await this.db.query(
          'SELECT slug, category, hero_until, category_top_until FROM apps',
        )) as SqlRow[],
    ]);
    const appBySlug = new Map(appSlotRows.map((row) => [text(row.slug), row]));
    const heroActive = new Set<string>();
    const categoryActive = new Map<string, Set<string>>();
    for (const row of appSlotRows) {
      if (text(row.hero_until) > nowIso) heroActive.add(text(row.slug));
      if (text(row.category_top_until) > nowIso) {
        const key = text(row.category);
        const set = categoryActive.get(key) ?? new Set<string>();
        set.add(text(row.slug));
        categoryActive.set(key, set);
      }
    }
    const heroReserved = new Set<string>();
    const categoryReserved = new Map<string, Set<string>>();
    for (const payment of pendingPayments) {
      const slug = text(payment.app_slug);
      if (slug === excludeReservedSlug) continue;
      const app = appBySlug.get(slug);
      if (!app) continue;
      if (text(payment.package) === 'hero' && !heroActive.has(slug)) {
        heroReserved.add(slug);
      } else if (text(payment.package) === 'category-top') {
        const key = text(app.category);
        if (!categoryActive.get(key)?.has(slug)) {
          const set = categoryReserved.get(key) ?? new Set<string>();
          set.add(slug);
          categoryReserved.set(key, set);
        }
      }
    }
    return { heroActive, heroReserved, categoryActive, categoryReserved };
  }

  /** Current premium-slot inventory (active placements vs limits). */
  async slotAvailability(): Promise<SlotAvailability> {
    const inventory = await this.slotInventory();
    const heroActive = inventory.heroActive.size + inventory.heroReserved.size;
    return {
      hero: {
        limit: HERO_SLOT_LIMIT,
        active: heroActive,
        remaining: Math.max(0, HERO_SLOT_LIMIT - heroActive),
      },
      categoryTop: {
        limit: CATEGORY_TOP_SLOT_LIMIT,
        byCategory: CATEGORIES.map((category) => {
          const active =
            (inventory.categoryActive.get(category.name)?.size ?? 0) +
            (inventory.categoryReserved.get(category.name)?.size ?? 0);
          return {
            category: category.name,
            active,
            remaining: Math.max(0, CATEGORY_TOP_SLOT_LIMIT - active),
          };
        }),
      },
    };
  }

  /**
   * True when buying `packageId` for this app would exceed the slot
   * limit. An app that already holds the slot may renew it.
   * `excludeOwnReservations` is for confirmation-time rechecks.
   */
  private async slotFullForFields(
    packageId: PackageId,
    fields: { slug: string; category: string; heroUntil: string | null; categoryTopUntil: string | null },
    excludeOwnReservations = false,
  ): Promise<boolean> {
    const now = Date.now();
    const isActive = (until: string | null) => !!until && Date.parse(until) > now;
    if (packageId === 'hero') {
      if (isActive(fields.heroUntil)) return false;
      const inventory = await this.slotInventory(
        excludeOwnReservations ? fields.slug : undefined,
      );
      return (
        inventory.heroActive.size + inventory.heroReserved.size >= HERO_SLOT_LIMIT
      );
    }
    if (packageId === 'category-top') {
      if (isActive(fields.categoryTopUntil)) return false;
      const inventory = await this.slotInventory(
        excludeOwnReservations ? fields.slug : undefined,
      );
      const taken =
        (inventory.categoryActive.get(fields.category)?.size ?? 0) +
        (inventory.categoryReserved.get(fields.category)?.size ?? 0);
      return taken >= CATEGORY_TOP_SLOT_LIMIT;
    }
    return false;
  }

  /**
   * True when buying `packageId` for `app` would exceed the slot limit.
   * An app that already holds the slot may renew it. Checked at payment
   * creation time (and rechecked atomically inside createPayment).
   */
  async slotFullFor(
    packageId: PackageId,
    app: Pick<AppRow, 'slug' | 'category' | 'heroUntil' | 'categoryTopUntil'>,
  ): Promise<boolean> {
    return this.slotFullForFields(packageId, app);
  }

  /**
   * Marks a pending payment as paid and applies its effect in one
   * transaction (app promotion, premium slot, or submission priority).
   * Idempotent: an already-paid payment returns its current state
   * without re-applying. Returns null for missing payments and for
   * failed payments, unless the caller passes allowFailedSettlement
   * with verified provider evidence (webhook/capture/on-chain tx)
   * for a payment that was marked failed before settlement landed
   * (checkout-creation error, slot-full race) and never paid
   * (paid_at IS NULL — a refunded payment can never resurrect).
   * Pending intents older than PAYMENT_PENDING_TTL_MS expire
   * instead of settling a stale memo.
   * Used by demo confirmation, the Telegram Stars webhook, TON
   * on-chain verification, and Stripe/PayPal settlement.
   *
   * The pending→paid flip is a check-and-set (conditional UPDATE …
   * WHERE status = 'pending' inside the transaction): when two
   * settlers race — e.g. a PayPal capture response and its
   * PAYMENT.CAPTURE.COMPLETED webhook — exactly one wins the
   * transition and applies the package; the loser observes the paid
   * row and returns it without re-applying.
   */
  async confirmPaidPayment(
    id: number,
    providerRef?: string,
    options?: { durationDays?: number; allowFailedSettlement?: boolean },
  ): Promise<{
    payment: PaymentRow;
    app: AppRow | null;
    submission: SubmissionRow | null;
    /** True when capacity recheck lost: no grant, payment failed. */
    slotFull?: boolean;
    /** True when the pending intent outlived its TTL: no grant. */
    expired?: boolean;
  } | null> {
    const payment = await this.getPayment(id);
    if (!payment) return null;
    if (
      payment.status === 'failed' &&
      !(options?.allowFailedSettlement && !payment.paidAt)
    ) {
      return null;
    }
    if (
      payment.status !== 'paid' &&
      Date.now() - Date.parse(payment.createdAt) > PAYMENT_PENDING_TTL_MS
    ) {
      await this.db.run(
        `UPDATE payments SET status = 'failed', provider_ref = ?
         WHERE id = ? AND status IN ('pending', 'failed') AND paid_at IS NULL`,
        [providerRef ?? payment.providerRef, id],
      );
      console.error(
        `[minibazaar] expired payment ${id} (${payment.packageId}) settled after ` +
          'the pending TTL; not granted, refund/reconcile the provider charge',
      );
      const failed = (await this.getPayment(id)) ?? payment;
      return { payment: failed, app: null, submission: null, expired: true };
    }
    if (payment.status === 'paid') {
      return {
        payment,
        app: payment.appSlug ? await this.getApp(payment.appSlug) : null,
        submission:
          payment.submissionId !== null ? await this.getSubmission(payment.submissionId) : null,
      };
    }

    const settle = async (): Promise<{
      payment: PaymentRow;
      app: AppRow | null;
      submission: SubmissionRow | null;
      slotFull?: boolean;
      expired?: boolean;
    } | null> =>
      this.transaction(async () => {
        const isSlot =
          (payment.packageId === 'hero' || payment.packageId === 'category-top') &&
          Boolean(payment.appSlug);
        if (isSlot) {
          // Capacity recheck at settlement, atomic with the grant:
          // a pending intent older than the 10-minute reservation
          // window may have lost its slot to a newer checkout.
          // The common slot-lock write makes concurrent slot
          // transactions conflict/retry instead of overselling.
          await this.touchSlotLock();
          const current = await this.getPayment(id);
          if (
            !current ||
            (current.status === 'failed' &&
              !(options?.allowFailedSettlement && !current.paidAt))
          ) {
            return null;
          }
          if (current.status === 'paid') {
            return {
              payment: current,
              app: current.appSlug ? await this.getApp(current.appSlug) : null,
              submission: null,
            };
          }
          const fields = await this.appSlotFields(payment.appSlug ?? '');
          if (!fields) throw new Error('App disappeared during payment confirmation');
          if (await this.slotFullForFields(payment.packageId, fields, true)) {
            // Loser behavior: never grant, never mark paid. The
            // payment is failed with the provider reference kept
            // so the charge can be refunded/reconciled (a later
            // provider refund event finds it by that reference and
            // is a no-op). Logged for admin refund follow-up.
            await this.db.run(
              `UPDATE payments
               SET status = 'failed', provider_ref = ?
               WHERE id = ? AND status IN ('pending', 'failed') AND paid_at IS NULL`,
              [providerRef ?? payment.providerRef, id],
            );
            console.error(
              `[minibazaar] slot_full at confirmation: payment ${id} ` +
                `(${payment.packageId} for ${payment.appSlug}) not granted; ` +
                'refund/reconcile the provider charge',
            );
            const failed = await this.getPayment(id);
            if (!failed) throw new Error('Payment disappeared during confirmation');
            return {
              payment: failed,
              app: await this.getApp(payment.appSlug ?? ''),
              submission: null,
              slotFull: true,
            };
          }
        }
        const transition = await this.db.run(
          options?.allowFailedSettlement
            ? `UPDATE payments
               SET status = 'paid', paid_at = ?, provider_ref = ?
               WHERE id = ? AND (status = 'pending' OR (status = 'failed' AND paid_at IS NULL))`
            : `UPDATE payments
               SET status = 'paid', paid_at = ?, provider_ref = ?
               WHERE id = ? AND status = 'pending'`,
          [new Date().toISOString(), providerRef ?? payment.providerRef, id],
        );
        if (Number(transition.changes) === 0) {
          // Lost the race (or the payment failed meanwhile): never
          // re-apply. A paid row is returned as-is; anything else is
          // not confirmable.
          const current = await this.getPayment(id);
          if (!current || current.status !== 'paid') return null;
          return {
            payment: current,
            app: current.appSlug ? await this.getApp(current.appSlug) : null,
            submission:
              current.submissionId !== null ? await this.getSubmission(current.submissionId) : null,
          };
        }
        const paid = await this.getPayment(id);
        if (!paid) throw new Error('Payment disappeared during confirmation');
        const applied = await this.applyPaidPackage(paid, options?.durationDays);
        if (paid.submissionId !== null && !applied.submission) {
          throw new Error('Submission disappeared during payment confirmation');
        }
        // Audit payments have neither an app nor a submission target;
        // applyPaidPackage already verified the audit order exists.
        if (
          paid.submissionId === null &&
          paid.packageId !== 'audit' &&
          paid.packageId !== 'audit-advanced' &&
          paid.packageId !== 'dev-pro' &&
          !applied.app
        ) {
          throw new Error('App disappeared during payment confirmation');
        }
        return { payment: paid, app: applied.app, submission: applied.submission };
      });

    // Serialize slot settlements against slot creations in-process;
    // the transaction + slot-lock row covers other processes.
    const isSlotPackage =
      payment.packageId === 'hero' || payment.packageId === 'category-top';
    const result = await (isSlotPackage && payment.appSlug
      ? this.withLock('paid-slot', settle)
      : settle());
    // A grant changed catalog placement fields; the snapshot
    // must not keep serving the pre-payment row.
    if (result) this.invalidateCatalog();
    return result;
  }

  /**
   * Refund/dispute reversal: marks a paid payment failed and revokes
   * the grant it bought (placement window ends now, DevPro pass ends
   * now, audit order fails). Idempotent; null for unknown payments.
   * Only the exact payment's package is revoked — a later separate
   * purchase of the same slot is a different payment row, but its
   * window may still be clamped if it overlaps; that rare overlap is
   * an admin-reconciliation case, noted in the audit report.
   */
  async refundPayment(id: number): Promise<PaymentRow | null> {
    const payment = await this.getPayment(id);
    if (!payment) return null;
    if (payment.status !== 'paid') return payment;
    const nowIso = new Date().toISOString();
    await this.transaction(async () => {
      const transition = await this.db.run(
        "UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'paid'",
        [id],
      );
      if (Number(transition.changes) === 0) return;
      if (payment.packageId === 'audit' || payment.packageId === 'audit-advanced') {
        await this.markAuditOrderFailed(id);
      } else if (payment.packageId === 'dev-pro') {
        await this.db.run(
          "UPDATE dev_subscriptions SET status = 'canceled', current_period_end = ? WHERE payment_id = ?",
          [nowIso, id],
        );
      } else if (payment.appSlug) {
        const column =
          payment.packageId === 'hero'
            ? 'hero_until'
            : payment.packageId === 'category-top'
              ? 'category_top_until'
              : payment.packageId === 'featured'
                ? 'featured_until'
                : null;
        if (column) {
          await this.db.run(`UPDATE apps SET ${column} = ? WHERE slug = ?`, [nowIso, payment.appSlug]);
          if (payment.packageId === 'featured') {
            await this.db.run('UPDATE apps SET featured = 0 WHERE slug = ?', [payment.appSlug]);
          }
        }
      }
    });
    this.invalidateCatalog();
    return await this.getPayment(id);
  }

  async demoConfirmPayment(
    id: number,
  ): Promise<{
    payment: PaymentRow;
    app: AppRow | null;
    submission: SubmissionRow | null;
    slotFull?: boolean;
  } | null> {
    const payment = await this.getPayment(id);
    if (!payment || !payment.demo) return null;
    return await this.confirmPaidPayment(id);
  }

  // ---------------------------------------------------------------------
  // Stripe subscriptions. A subscription keeps a promotion alive across
  // monthly renewals: invoice.paid extends the app expiry, and the
  // promotion lapses naturally at current_period_end when payments stop
  // (the same expiry fields one-off packages use, so slot inventory and
  // ranking need no subscription awareness).
  // ---------------------------------------------------------------------

  /** True when this Stripe event was already fully handled. */
  async isStripeEventProcessed(eventId: string): Promise<boolean> {
    const row = await this.db.get('SELECT event_id FROM stripe_events WHERE event_id = ?', [eventId]) as SqlRow | undefined;
    return !!row;
  }

  async markStripeEventProcessed(eventId: string, type: string): Promise<void> {
    await this.db.run('INSERT OR IGNORE INTO stripe_events (event_id, type, created_at) VALUES (?, ?, ?)', [eventId, type, new Date().toISOString()]);
  }

  async createSubscriptionRecord(input: {
    paymentId: number;
    appSlug: string;
    packageId: PackageId;
    stripeSubscriptionId: string;
    stripeCustomerId: string;
    status: SubscriptionStatus;
    currentPeriodEnd: string | null;
  }): Promise<SubscriptionRow> {
    const existing = await this.getSubscriptionByStripeId(input.stripeSubscriptionId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const result = await this.db.run(`
        INSERT INTO subscriptions (payment_id, app_slug, package, stripe_subscription_id, stripe_customer_id, status, current_period_end, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [input.paymentId,
        input.appSlug,
        input.packageId,
        input.stripeSubscriptionId,
        input.stripeCustomerId,
        input.status,
        input.currentPeriodEnd,
        now,
        now,]);
    const created = await this.getSubscriptionByStripeId(input.stripeSubscriptionId);
    if (!created) throw new Error(`Subscription ${result.lastInsertRowid} could not be created`);
    return created;
  }

  async getSubscriptionByStripeId(stripeSubscriptionId: string): Promise<SubscriptionRow | null> {
    const row = await this.db.get('SELECT * FROM subscriptions WHERE stripe_subscription_id = ?', [stripeSubscriptionId]) as SqlRow | undefined;
    return row ? rowToSubscription(row) : null;
  }

  /** Latest subscription for an app+package in a live state, if any. */
  async activeSubscriptionFor(appSlug: string, packageId: PackageId): Promise<SubscriptionRow | null> {
    const row = await this.db.get(
        "SELECT * FROM subscriptions WHERE app_slug = ? AND package = ? AND status IN ('active', 'past_due') ORDER BY id DESC LIMIT 1",
      [appSlug, packageId]) as SqlRow | undefined;
    return row ? rowToSubscription(row) : null;
  }

  /** Public status views for every subscription an app ever bought. */
  async subscriptionStatusesForApp(appSlug: string): Promise<SubscriptionStatusView[]> {
    const rows = await this.db.query('SELECT * FROM subscriptions WHERE app_slug = ? ORDER BY id DESC', [appSlug]) as SqlRow[];
    const seen = new Set<string>();
    const views: SubscriptionStatusView[] = [];
    for (const row of rows) {
      const sub = rowToSubscription(row);
      if (seen.has(sub.packageId)) continue;
      seen.add(sub.packageId);
      views.push({
        packageId: sub.packageId,
        status: sub.status,
        currentPeriodEnd: sub.currentPeriodEnd,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      });
    }
    return views;
  }

  async updateSubscription(
    id: number,
    patch: Partial<
      Pick<
        SubscriptionRow,
        'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'lastInvoiceId' | 'stripeCustomerId'
      >
    >,
  ): Promise<SubscriptionRow | null> {
    const row = await this.db.get('SELECT * FROM subscriptions WHERE id = ?', [id]) as
      | SqlRow
      | undefined;
    if (!row) return null;
    const next: SubscriptionRow = { ...rowToSubscription(row), ...patch };
    await this.db.run(`
        UPDATE subscriptions
        SET status = ?, current_period_end = ?, cancel_at_period_end = ?, last_invoice_id = ?, stripe_customer_id = ?, updated_at = ?
        WHERE id = ?
      `, [next.status,
        next.currentPeriodEnd,
        next.cancelAtPeriodEnd ? 1 : 0,
        next.lastInvoiceId,
        next.stripeCustomerId,
        new Date().toISOString(),
        id,]);
    const updated = await this.db.get('SELECT * FROM subscriptions WHERE id = ?', [id]) as SqlRow;
    return rowToSubscription(updated);
  }

  /** Current promotion expiry for a subscription's package, ISO or null. */
  private async subscriptionExpiryFor(sub: SubscriptionRow): Promise<string | null> {
    const app = await this.appSlotFields(sub.appSlug);
    if (!app) return null;
    if (sub.packageId === 'featured') return app.featuredUntil;
    if (sub.packageId === 'hero') return app.heroUntil;
    if (sub.packageId === 'category-top') return app.categoryTopUntil;
    // Retired verified package: no badge expiry is tracked anymore.
    if (sub.packageId === 'verified') return null;
    return null;
  }

  private async setSubscriptionExpiry(sub: SubscriptionRow, untilIso: string): Promise<void> {
    if (sub.packageId === 'featured') {
      await this.db.run('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?', [untilIso, sub.appSlug]);
    } else if (sub.packageId === 'hero') {
      await this.db.run('UPDATE apps SET hero_until = ? WHERE slug = ?', [untilIso, sub.appSlug]);
    } else if (sub.packageId === 'category-top') {
      await this.db.run('UPDATE apps SET category_top_until = ? WHERE slug = ?', [untilIso, sub.appSlug]);
    } else if (sub.packageId === 'verified') {
      // Retired package: a legacy renewal keeps Priority Review
      // queue position; it never grants or extends a badge.
      await this.db.run('UPDATE apps SET priority_review = 1 WHERE slug = ?', [sub.appSlug]);
    }
  }

  /**
   * Applies a paid renewal invoice: extends the promotion to the
   * invoice period end when known (never backwards), otherwise by one
   * period from max(now, current expiry). Idempotent per invoice id.
   * Returns false when the invoice was already applied.
   */
  async applySubscriptionRenewal(
    sub: SubscriptionRow,
    invoiceId: string,
    periodEndIso: string | null,
  ): Promise<boolean> {
    if (invoiceId && sub.lastInvoiceId === invoiceId) return false;
    const apply = async (): Promise<boolean> => {
      const current = await this.subscriptionExpiryFor(sub);
      const until =
        periodEndIso && (!current || Date.parse(periodEndIso) > Date.parse(current))
          ? periodEndIso
          : extendExpiryIso(current, SUBSCRIPTION_PERIOD_DAYS);
      return this.transaction(async () => {
        if (sub.packageId === 'hero' || sub.packageId === 'category-top') {
          // A renewal arriving after the slot lapsed and was taken
          // by others must not oversell: skip the extension (the
          // invoice id is still recorded so retries stay
          // idempotent) and log for refund reconciliation.
          await this.touchSlotLock();
          const fields = await this.appSlotFields(sub.appSlug);
          if (fields && (await this.slotFullForFields(sub.packageId, fields, true))) {
            console.error(
              `[minibazaar] slot_full at subscription renewal: subscription ${sub.id} ` +
                `(${sub.packageId} for ${sub.appSlug}) not extended; ` +
                'refund/reconcile the invoice',
            );
            await this.updateSubscription(sub.id, {
              status: 'active',
              lastInvoiceId: invoiceId || sub.lastInvoiceId,
            });
            return false;
          }
        }
        await this.setSubscriptionExpiry(sub, until);
        await this.updateSubscription(sub.id, {
          status: 'active',
          currentPeriodEnd: until,
          lastInvoiceId: invoiceId || sub.lastInvoiceId,
        });
        return true;
      });
    };
    return sub.packageId === 'hero' || sub.packageId === 'category-top'
      ? this.withLock('paid-slot', apply)
      : apply();
  }

  /**
   * Ends a subscription: status canceled and the promotion clamped to
   * the paid period end (it then lapses on its own; slots free up via
   * the existing expiry checks).
   */
  async endSubscription(sub: SubscriptionRow, periodEndIso: string | null): Promise<void> {
    const periodEnd = periodEndIso ?? sub.currentPeriodEnd;
    await this.transaction(async () => {
      if (periodEnd) {
        const current = await this.subscriptionExpiryFor(sub);
        if (current && Date.parse(current) > Date.parse(periodEnd)) {
          await this.setSubscriptionExpiry(sub, periodEnd);
        }
      }
      await this.updateSubscription(sub.id, {
        status: 'canceled',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: periodEnd,
      });
    });
  }

  // -------------------------------------------------------------------
  // Developer Pro (€9/mo analytics entitlement). Stripe buys a true
  // monthly subscription; Stars/TON buy a one-time 30-day pass that
  // stacks onto any remaining paid time. Entitlement is keyed by
  // the developer's Telegram id (the analytics identity) and, when
  // known, the MiniBazaar user id. Pro buys analytics depth only.
  // -------------------------------------------------------------------

  async createDevSubscription(input: {
    userId: number | null;
    tgUserId: number | null;
    method: string;
    paymentId: number | null;
  }): Promise<DevSubscriptionRow> {
    const now = new Date().toISOString();
    const result = await this.db.run(`
        INSERT INTO dev_subscriptions (user_id, tg_user_id, plan, status, method, payment_id, created_at, updated_at)
        VALUES (?, ?, 'dev-pro', 'pending', ?, ?, ?, ?)
      `, [input.userId, input.tgUserId, input.method, input.paymentId, now, now]);
    const created = await this.getDevSubscription(Number(result.lastInsertRowid));
    if (!created) throw new Error('Dev subscription could not be created');
    return created;
  }

  async getDevSubscription(id: number): Promise<DevSubscriptionRow | null> {
    const row = await this.db.get('SELECT * FROM dev_subscriptions WHERE id = ?', [id]) as SqlRow | undefined;
    return row ? rowToDevSubscription(row) : null;
  }

  async getDevSubscriptionByPaymentId(paymentId: number): Promise<DevSubscriptionRow | null> {
    const row = await this.db.get(
      'SELECT * FROM dev_subscriptions WHERE payment_id = ? ORDER BY id DESC LIMIT 1',
      [paymentId],
    ) as SqlRow | undefined;
    return row ? rowToDevSubscription(row) : null;
  }

  async getDevSubscriptionByStripeId(stripeSubscriptionId: string): Promise<DevSubscriptionRow | null> {
    if (!stripeSubscriptionId) return null;
    const row = await this.db.get(
      'SELECT * FROM dev_subscriptions WHERE stripe_subscription_id = ? ORDER BY id DESC LIMIT 1',
      [stripeSubscriptionId],
    ) as SqlRow | undefined;
    return row ? rowToDevSubscription(row) : null;
  }

  async updateDevSubscription(
    id: number,
    fields: Partial<{
      status: string;
      stripeSubscriptionId: string;
      stripeCustomerId: string;
      currentPeriodStart: string | null;
      currentPeriodEnd: string | null;
      cancelAtPeriodEnd: boolean;
      lastInvoiceId: string;
    }>,
  ): Promise<DevSubscriptionRow | null> {
    const current = await this.getDevSubscription(id);
    if (!current) return null;
    await this.db.run(`
        UPDATE dev_subscriptions
        SET status = ?, stripe_subscription_id = ?, stripe_customer_id = ?,
            current_period_start = ?, current_period_end = ?,
            cancel_at_period_end = ?, last_invoice_id = ?, updated_at = ?
        WHERE id = ?
      `, [
      fields.status ?? current.status,
      fields.stripeSubscriptionId ?? current.stripeSubscriptionId,
      fields.stripeCustomerId ?? current.stripeCustomerId,
      fields.currentPeriodStart !== undefined ? fields.currentPeriodStart : current.currentPeriodStart,
      fields.currentPeriodEnd !== undefined ? fields.currentPeriodEnd : current.currentPeriodEnd,
      (fields.cancelAtPeriodEnd ?? current.cancelAtPeriodEnd) ? 1 : 0,
      fields.lastInvoiceId ?? current.lastInvoiceId,
      new Date().toISOString(),
      id,
    ]);
    return await this.getDevSubscription(id);
  }

  /**
   * Grants/extends Developer Pro from a settled dev-pro payment.
   * The pending dev_subscriptions row created at checkout carries
   * the buyer identity; the new period stacks on any remaining
   * paid time for the same identity. Idempotent per payment: a
   * row already active for this payment is left untouched.
   */
  async grantDevProFromPayment(payment: PaymentRow): Promise<void> {
    const sub = await this.getDevSubscriptionByPaymentId(payment.id);
    if (!sub) throw new Error('Dev Pro subscription row disappeared during payment confirmation');
    if (sub.status === 'active' && sub.currentPeriodEnd) return;
    const now = new Date();
    const identityEnd = await this.devProPeriodEnd(sub.tgUserId, sub.userId, sub.id);
    const base =
      identityEnd && Date.parse(identityEnd) > now.getTime() ? new Date(identityEnd) : now;
    const end = new Date(base.getTime() + DEV_PRO_PASS_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await this.updateDevSubscription(sub.id, {
      status: 'active',
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: end,
    });
  }

  /** Latest paid period end across an identity's dev subscriptions. */
  private async devProPeriodEnd(
    tgUserId: number | null,
    userId: number | null,
    excludeId?: number,
  ): Promise<string | null> {
    const rows = await this.db.query(
      `SELECT current_period_end FROM dev_subscriptions
       WHERE status IN ('active', 'past_due') AND current_period_end IS NOT NULL
         AND ((? IS NOT NULL AND tg_user_id = ?) OR (? IS NOT NULL AND user_id = ?))
         AND id <> ?`,
      [tgUserId, tgUserId, userId, userId, excludeId ?? -1],
    ) as SqlRow[];
    let latest: string | null = null;
    for (const row of rows) {
      const end = text(row.current_period_end);
      if (end && (!latest || Date.parse(end) > Date.parse(latest))) latest = end;
    }
    return latest;
  }

  /** Current Developer Pro entitlement for an identity. */
  async devProStatus(
    tgUserId: number | null,
    userId: number | null,
    now: Date = new Date(),
  ): Promise<DevProStatus> {
    const rows = await this.db.query(
      `SELECT * FROM dev_subscriptions
       WHERE ((? IS NOT NULL AND tg_user_id = ?) OR (? IS NOT NULL AND user_id = ?))
       ORDER BY id DESC`,
      [tgUserId, tgUserId, userId, userId],
    ) as SqlRow[];
    const subs = rows.map(rowToDevSubscription);
    const covering = subs.find(
      (sub) =>
        (sub.status === 'active' || sub.status === 'past_due') &&
        sub.currentPeriodEnd &&
        Date.parse(sub.currentPeriodEnd) > now.getTime(),
    );
    if (covering) {
      return {
        active: true,
        plan: 'dev-pro',
        status: covering.status === 'past_due' ? 'past_due' : 'active',
        method:
          covering.method === 'stripe' || covering.method === 'stars' || covering.method === 'ton'
            ? covering.method
            : null,
        autoRenew: covering.method === 'stripe' && !covering.cancelAtPeriodEnd,
        currentPeriodEnd: covering.currentPeriodEnd,
        cancelAtPeriodEnd: covering.cancelAtPeriodEnd,
      };
    }
    const latest = subs[0];
    return {
      active: false,
      plan: null,
      status: latest ? (latest.status === 'canceled' ? 'canceled' : 'expired') : 'none',
      method: null,
      autoRenew: false,
      currentPeriodEnd: latest?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: latest?.cancelAtPeriodEnd ?? false,
    };
  }

  /**
   * Applies a Stripe invoice.paid renewal to a Developer Pro
   * subscription. Idempotent per invoice id.
   */
  async applyDevProRenewal(
    sub: DevSubscriptionRow,
    invoiceId: string,
    periodEndIso: string | null,
  ): Promise<boolean> {
    if (invoiceId && sub.lastInvoiceId === invoiceId) return false;
    const until =
      periodEndIso && (!sub.currentPeriodEnd || Date.parse(periodEndIso) > Date.parse(sub.currentPeriodEnd))
        ? periodEndIso
        : extendExpiryIso(sub.currentPeriodEnd, DEV_PRO_PASS_DAYS);
    await this.updateDevSubscription(sub.id, {
      status: 'active',
      currentPeriodEnd: until,
      lastInvoiceId: invoiceId || sub.lastInvoiceId,
    });
    return true;
  }

  /**
   * Developer Pro analytics: the free 7d/30d windows plus 90-day
   * totals, 90d conversion, and each app's share of the
   * developer's total 90d views (per-app comparison).
   */
  async devAnalyticsPro(tgUserId: number, now: Date = new Date()): Promise<DevAppAnalytics[]> {
    const basePromise = this.devAnalytics(tgUserId, now);
    const since90d = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const groupedCounts = async (table: 'app_views' | 'app_clicks') => {
      const grouped = (await this.db.query(
        `SELECT app_id, COUNT(*) AS count FROM ${table}
         WHERE created_at >= ? GROUP BY app_id`,
        [since90d],
      )) as SqlRow[];
      return new Map(grouped.map((row) => [number(row.app_id), number(row.count)]));
    };
    const [base, viewsByApp, clicksByApp] = await this.parallel([
      () => basePromise,
      () => groupedCounts('app_views'),
      () => groupedCounts('app_clicks'),
    ]);
    const totalViews90d = base.reduce(
      (sum, app) => sum + (viewsByApp.get(app.appId) ?? 0),
      0,
    );
    return base.map((app) => {
      const views90d = viewsByApp.get(app.appId) ?? 0;
      const clicks90d = clicksByApp.get(app.appId) ?? 0;
      return {
        ...app,
        views90d,
        clicks90d,
        conversion90d: views90d > 0 ? round1((clicks90d / views90d) * 100) : null,
        viewShare90d: totalViews90d > 0 ? round1((views90d / totalViews90d) * 100) : null,
      };
    });
  }

  async checkScam(rawUsername: string): Promise<ScamCheckResult> {
    const username = normalizeUsername(rawUsername);
    const [reportRows, appRow, security] = await this.parallel([
      async () =>
        (await this.db.query(
          'SELECT reason, category, created_at FROM scam_reports WHERE lower(username) = ? ORDER BY created_at DESC',
          [username],
        )) as SqlRow[],
      () => this.appRow('lower(username) = ?', [username]),
      () => this.securityContext(),
    ]);
    const reports = reportRows.map((row) => ({
      reason: text(row.reason),
      category: text(row.category) || 'other',
      createdAt: text(row.created_at),
    }));

    const app = appRow ? rowToApp(appRow, security) : undefined;
    const appSummary = app
      ? {
          slug: app.slug,
          nameFa: app.nameFa,
          username: app.username,
          verified: app.verified,
          isMiniApp: app.isMiniApp,
          supportsPersian: app.supportsPersian,
          origin: app.origin,
          greenCheck: app.security.greenCheck,
        }
      : undefined;

    const catalogUsernames = security.catalogUsernames.map((name) =>
      name.toLowerCase(),
    );

    const risk = scoreScamRisk({
      username,
      reports,
      app: app
        ? {
            greenCheck: app.security.greenCheck,
            rating: app.rating,
            reviewCount: app.reviewCount,
            reviewAverage: app.reviewAverage,
            monthlyUsers: app.monthlyUsers,
            createdAt: app.createdAt,
          }
        : null,
      catalogUsernames,
    });

    const base: Omit<ScamCheckResult, 'status' | 'messageFa'> = {
      username,
      app: appSummary,
      score: risk.score,
      level: risk.level,
      factors: risk.factors,
      reportCount: reports.length,
      impersonation: risk.impersonation
        ? {
            target: risk.impersonation.target,
            distance: risk.impersonation.distance,
            isBrand: risk.impersonation.isBrand,
          }
        : undefined,
    };

    // Three-state semantics: confirmed reports warn; any evidence
    // indicator warns; otherwise the honest answer is "no known
    // reports" — never a safety claim. The legacy `status` field
    // keeps its old shape for pre-v2 clients ('verified' only when
    // the app holds the green check and has no indicators).
    if (risk.level === 'confirmed-scam') {
      return {
        ...base,
        status: 'warning',
        messageFa: `برای @${username} گزارش کلاهبرداری تأییدشده ثبت شده است: ${reports[0].reason} از این حساب استفاده نکنید.`,
      };
    }

    if (risk.level === 'risk-indicators') {
      return {
        ...base,
        status: 'warning',
        messageFa: app
          ? `@${username} با نام «${app.nameFa}» در مینی‌بازار فهرست شده، اما نشانه‌هایی از ریسک برای آن پیدا شد. جزئیات را در گزارش کامل ببینید و پیش از پرداخت یا اتصال کیف پول با احتیاط کامل بررسی کنید.`
          : `برای @${username} گزارش کلاهبرداری تأییدشده‌ای نیست، اما نشانه‌هایی از ریسک پیدا شد. جزئیات را در گزارش کامل ببینید و پیش از پرداخت، اطلاعات حساس یا اتصال کیف پول حتماً بیشتر بررسی کنید.`,
      };
    }

    if (app?.security.greenCheck) {
      return {
        ...base,
        status: 'verified',
        messageFa: `@${username} با نام «${app.nameFa}» در مینی‌بازار هر شش مرحله بررسی امنیتی را گذرانده و گزارش کلاهبرداری تأییدشده‌ای ندارد. این تضمین امنیت نیست؛ همیشه لینک رسمی را از صفحه اپ در مینی‌بازار باز کنید.`,
      };
    }

    if (app) {
      return {
        ...base,
        status: 'unknown',
        messageFa: `@${username} با نام «${app.nameFa}» در مینی‌بازار فهرست شده و گزارش کلاهبرداری تأییدشده‌ای ندارد، اما هنوز همه مراحل بررسی امنیتی را نگذرانده است. نبود گزارش به معنی امن بودن نیست؛ پیش از پرداخت یا اعتماد کامل، هویت توسعه‌دهنده و لینک رسمی را بررسی کنید.`,
      };
    }

    return {
      ...base,
      status: 'unknown',
      messageFa: `برای @${username} در مینی‌بازار گزارش کلاهبرداری تأییدشده‌ای پیدا نشد و نشانه ریسکی هم دیده نشد. نبود گزارش به معنی امن بودن نیست؛ پیش از پرداخت، اطلاعات حساس یا اتصال کیف پول، حتماً بیشتر بررسی کنید.`,
    };
  }

  // -------------------------------------------------------------------
  // Public scam reports + warnings wall
  // -------------------------------------------------------------------

  async createScamReportSubmission(input: {
    username: string;
    category: string;
    description: string;
    evidenceUrl: string;
    reporterContact: string;
  }): Promise<ScamReportSubmission> {
    const result = await this.db.run(
        `INSERT INTO scam_report_submissions
          (username, category, description, evidence_url, reporter_contact, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [normalizeUsername(input.username),
        input.category,
        input.description,
        input.evidenceUrl,
        input.reporterContact,
        new Date().toISOString(),]);
    this.invalidateSecurityContext();
    const created = await this.getScamReportSubmission(Number(result.lastInsertRowid));
    if (!created) throw new Error('Scam report could not be created');
    return created;
  }

  async getScamReportSubmission(id: number): Promise<ScamReportSubmission | null> {
    const row = await this.db.get('SELECT * FROM scam_report_submissions WHERE id = ?', [id]) as SqlRow | undefined;
    return row ? rowToScamReportSubmission(row) : null;
  }

  async listScamReportSubmissions(status: ScamReportStatus): Promise<ScamReportSubmission[]> {
    const rows = await this.db.query(
        'SELECT * FROM scam_report_submissions WHERE status = ? ORDER BY created_at DESC LIMIT 200',
      [status]) as SqlRow[];
    return rows.map(rowToScamReportSubmission);
  }

  /**
   * Approving a report publishes it to the blocklist (scam_reports) so
   * scam-check and the warnings wall pick it up immediately. The
   * blocklist reason is the report description, trimmed for display.
   */
  async approveScamReportSubmission(id: number): Promise<ScamReportSubmission | null> {
    return this.withLock(`scam-report:${id}`, async () => {
      const submission = await this.getScamReportSubmission(id);
      if (!submission || submission.status !== 'pending') return null;
      const now = new Date().toISOString();
      await this.transaction(async () => {
        await this.db.run('INSERT INTO scam_reports (username, reason, category, created_at) VALUES (?, ?, ?, ?)', [submission.username, submission.description.slice(0, 300), submission.category, now]);
        await this.db.run("UPDATE scam_report_submissions SET status = 'approved', reviewed_at = ? WHERE id = ?", [now, id]);
      });
      this.invalidateSecurityContext();
      return await this.getScamReportSubmission(id);
    });
  }

  async rejectScamReportSubmission(id: number): Promise<ScamReportSubmission | null> {
    return this.withLock(`scam-report:${id}`, async () => {
      const submission = await this.getScamReportSubmission(id);
      if (!submission || submission.status !== 'pending') return null;
      await this.db.run("UPDATE scam_report_submissions SET status = 'rejected', reviewed_at = ? WHERE id = ?", [new Date().toISOString(), id]);
      this.invalidateSecurityContext();
      return await this.getScamReportSubmission(id);
    });
  }

  // -------------------------------------------------------------------
  // App reports (against listed apps) + reporter points
  // -------------------------------------------------------------------

  /**
   * App-report rows merged with the reported app's names (former
   * LEFT JOIN apps, merged in JS for the MongoDB primary adapter).
   */
  private async appReportRows(
    where = '',
    params: Array<string | number | null> = [],
    orderBy = '',
    limit?: number,
  ): Promise<SqlRow[]> {
    const rows = (await this.db.query(
      `SELECT * FROM app_reports${where ? ` WHERE ${where}` : ''}` +
        `${orderBy ? ` ORDER BY ${orderBy}` : ''}${limit ? ` LIMIT ${limit}` : ''}`,
      params,
    )) as SqlRow[];
    if (rows.length === 0) return rows;
    const slugs = [...new Set(rows.map((row) => text(row.app_slug)))];
    const placeholders = slugs.map(() => '?').join(', ');
    const appRows = (await this.db.query(
      `SELECT slug, name_fa, name_en FROM apps WHERE slug IN (${placeholders})`,
      slugs,
    )) as SqlRow[];
    const bySlug = new Map(appRows.map((row) => [text(row.slug), row]));
    for (const row of rows) {
      const app = bySlug.get(text(row.app_slug));
      row.app_name_fa = app ? app.name_fa : null;
      row.app_name_en = app ? app.name_en : null;
    }
    return rows;
  }

  async getAppReport(id: number): Promise<AppReportRow | null> {
    const rows = await this.appReportRows('id = ?', [id]);
    return rows[0] ? rowToAppReport(rows[0]) : null;
  }

  /**
   * Files a report against a listed app. A signed-in reporter with
   * an already-pending report on the same app gets that report back
   * with deduped=true instead of a duplicate row. Null when the app
   * slug is unknown.
   */
  async createAppReport(input: {
    appSlug: string;
    userId: number | null;
    reasonCategory: AppReportReasonCategory;
    details: string;
  }): Promise<{ report: AppReportRow; deduped: boolean } | null> {
    // Serialize the dedupe check + insert per reporter/app so two
    // concurrent reports from one account cannot both land.
    if (input.userId !== null) {
      return this.withLock(`app-report:${input.userId}:${input.appSlug}`, () =>
        this.createAppReportLocked(input),
      );
    }
    return this.createAppReportLocked(input);
  }

  private async createAppReportLocked(input: {
    appSlug: string;
    userId: number | null;
    reasonCategory: AppReportReasonCategory;
    details: string;
  }): Promise<{ report: AppReportRow; deduped: boolean } | null> {
    const app = await this.db.get('SELECT slug, username FROM apps WHERE slug = ?', [input.appSlug]) as SqlRow | undefined;
    if (!app) return null;
    if (input.userId !== null) {
      const existingRows = await this.appReportRows(
        "user_id = ? AND app_slug = ? AND status = 'pending'",
        [input.userId, input.appSlug],
        'id ASC',
        1,
      );
      if (existingRows[0]) return { report: rowToAppReport(existingRows[0]), deduped: true };
    }
    const result = await this.db.run(
      `INSERT INTO app_reports (app_slug, username, user_id, reason_category, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [
        text(app.slug),
        text(app.username),
        input.userId,
        input.reasonCategory,
        input.details,
        new Date().toISOString(),
      ],
    );
    this.invalidateSecurityContext();
    const created = await this.getAppReport(Number(result.lastInsertRowid));
    if (!created) throw new Error('App report could not be created');
    return { report: created, deduped: false };
  }

  async listAppReports(status: AppReportStatus | 'all'): Promise<AppReportRow[]> {
    const rows =
      status === 'all'
        ? await this.appReportRows('', [], 'created_at DESC, id DESC', 200)
        : await this.appReportRows('status = ?', [status], 'created_at DESC, id DESC', 200);
    return rows.map(rowToAppReport);
  }

  /**
   * Confirms a pending app report: publishes it to the scam_reports
   * registry (so the green check and warnings wall reflect it) and
   * awards the reporter APP_REPORT_CONFIRM_POINTS points when the
   * report came from a signed-in account. Null when the report is
   * missing or no longer pending.
   */
  async confirmAppReport(id: number): Promise<AppReportRow | null> {
    return this.withLock(`app-report-review:${id}`, () =>
      this.confirmAppReportLocked(id),
    );
  }

  private async confirmAppReportLocked(id: number): Promise<AppReportRow | null> {
    const report = await this.getAppReport(id);
    if (!report || report.status !== 'pending') return null;
    const now = new Date().toISOString();
    await this.transaction(async () => {
      await this.db.run(
        'INSERT INTO scam_reports (username, reason, category, created_at) VALUES (?, ?, ?, ?)',
        [
          normalizeUsername(report.username),
          (report.details || report.reasonCategory).slice(0, 300),
          report.reasonCategory,
          now,
        ],
      );
      await this.db.run("UPDATE app_reports SET status = 'confirmed', reviewed_at = ? WHERE id = ?", [now, id]);
      if (report.userId !== null) {
        await this.db.run('UPDATE users SET reporter_points = reporter_points + ? WHERE id = ?', [
          APP_REPORT_CONFIRM_POINTS,
          report.userId,
        ]);
      }
    });
    this.invalidateSecurityContext();
    return await this.getAppReport(id);
  }

  /**
   * Dismisses a pending or confirmed app report (dismissing a
   * confirmed report clears its 'reported' flag; the scam_reports
   * registry row from confirmation stays, like an approved scam
   * report). Null when missing or already dismissed.
   */
  async dismissAppReport(id: number): Promise<AppReportRow | null> {
    return this.withLock(`app-report-review:${id}`, () =>
      this.dismissAppReportLocked(id),
    );
  }

  private async dismissAppReportLocked(id: number): Promise<AppReportRow | null> {
    const report = await this.getAppReport(id);
    if (!report || report.status === 'dismissed') return null;
    await this.db.run("UPDATE app_reports SET status = 'dismissed', reviewed_at = ? WHERE id = ?", [
      new Date().toISOString(),
      id,
    ]);
    this.invalidateSecurityContext();
    return await this.getAppReport(id);
  }

  /** A reporter's own reports (newest first) plus their points balance. */
  async accountReports(userId: number): Promise<{ points: number; reports: AccountReport[] }> {
    const [userRow, rows] = await this.parallel([
      async () =>
        (await this.db.get('SELECT reporter_points FROM users WHERE id = ?', [
          userId,
        ])) as SqlRow | undefined,
      () => this.appReportRows('user_id = ?', [userId], 'created_at DESC, id DESC', 200),
    ]);
    return {
      points: userRow ? number(userRow.reporter_points) : 0,
      reports: rows.map((row) => {
        const report = rowToAppReport(row);
        return {
          id: report.id,
          appSlug: report.appSlug,
          appNameFa: report.appNameFa,
          appNameEn: report.appNameEn,
          reasonCategory: report.reasonCategory,
          status: report.status,
          createdAt: report.createdAt,
          reviewedAt: report.reviewedAt,
        };
      }),
    };
  }

  /**
   * Confirmed blocklist entries for the public warnings wall, newest
   * first, one row per username with its total report count. Seeded
   * demo entries are excluded — they exist only as check examples.
   */
  async listScamWarnings(limit = 30): Promise<ScamWarning[]> {
    const [rows, countRows] = await this.parallel([
      async () =>
        (await this.db.query(
          `SELECT username, category, reason, created_at
           FROM scam_reports ORDER BY created_at DESC LIMIT 200`,
        )) as SqlRow[],
      async () =>
        (await this.db.query(
          'SELECT lower(username) AS username, COUNT(*) AS count FROM scam_reports GROUP BY lower(username)',
        )) as SqlRow[],
    ]);
    const reportCounts = new Map(
      countRows.map((row) => [text(row.username), number(row.count)]),
    );
    for (const row of rows) {
      row.report_count = reportCounts.get(text(row.username).toLowerCase()) ?? 0;
    }
    const seen = new Set<string>();
    const warnings: ScamWarning[] = [];
    for (const row of rows) {
      const username = text(row.username).toLowerCase();
      if (DEMO_SCAM_USERNAMES.has(username) || seen.has(username)) continue;
      seen.add(username);
      warnings.push({
        username,
        category: text(row.category) || 'other',
        reason: text(row.reason),
        createdAt: text(row.created_at),
        reportCount: number(row.report_count),
      });
      if (warnings.length >= limit) break;
    }
    return warnings;
  }

  // -------------------------------------------------------------------
  // Text reviews
  // -------------------------------------------------------------------

  async createReview(input: CreateReviewInput): Promise<ReviewRow> {
    // One review per identity per app (Telegram id and/or signed-in
    // account id), atomic within this process under a per-identity
    // lock; partial unique indexes back it cross-process.
    // Anonymous reviews (both null) stay unlimited + moderated.
    const userId = input.userId ?? null;
    if (input.tgUserId !== null || userId !== null) {
      const key = `review:${input.appSlug}:${userId ?? ''}:${input.tgUserId ?? ''}`;
      return this.withLock(key, async () => {
        if (await this.hasReviewFromIdentity(input.appSlug, input.tgUserId, userId)) {
          throw new DuplicateReviewError(input.appSlug);
        }
        return this.insertReview(input);
      });
    }
    return this.insertReview(input);
  }

  private async insertReview(input: CreateReviewInput): Promise<ReviewRow> {
    let result;
    try {
      result = await this.db.run(`
        INSERT INTO reviews (app_slug, tg_user_id, user_id, author_name, rating, text, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [input.appSlug,
        input.tgUserId,
        input.userId ?? null,
        input.authorName,
        input.rating,
        input.text,
        input.status,
        new Date().toISOString(),]);
    } catch (error) {
      // Partial unique index lost a cross-process race.
      const message = error instanceof Error ? error.message : String(error);
      if (/unique|duplicate|E11000|23505/i.test(message)) {
        throw new DuplicateReviewError(input.appSlug);
      }
      throw error;
    }
    const review = await this.getReview(Number(result.lastInsertRowid));
    if (!review) throw new Error('Review could not be created');
    if (review.status === 'approved') this.invalidateCatalog();
    return review;
  }

  async getReview(id: number): Promise<ReviewRow | null> {
    const [row, helpful] = await this.parallel([
      async () =>
        (await this.db.get('SELECT * FROM reviews WHERE id = ?', [id])) as
          | SqlRow
          | undefined,
      async () =>
        (await this.db.get(
          'SELECT COUNT(*) AS count FROM review_helpful WHERE review_id = ?',
          [id],
        )) as SqlRow,
    ]);
    if (!row) return null;
    row.helpful_count = number(helpful.count);
    return rowToReview(row);
  }

  /**
   * Approved reviews for an app, most helpful first (then newest),
   * with the rating aggregate. When a signed-in user id is given,
   * each review carries votedByMe for that user.
   */
  async listAppReviews(
    slug: string,
    userId?: number | null,
    page: { limit?: number; offset?: number } = {},
  ): Promise<{
    reviews: ReviewRow[];
    count: number;
    average: number | null;
    limit: number;
    offset: number;
  }> {
    const [rows, helpfulRows] = await this.parallel([
      async () =>
        (await this.db.query(
          `SELECT * FROM reviews WHERE app_slug = ? AND status = 'approved'`,
          [slug],
        )) as SqlRow[],
      async () =>
        (await this.db.query(
          `SELECT review_id, COUNT(*) AS count,
             COALESCE(SUM(CASE WHEN user_id = ? THEN 1 ELSE 0 END), 0) AS voted_by_me
           FROM review_helpful GROUP BY review_id`,
          [userId ?? -1],
        )) as SqlRow[],
    ]);
    const helpfulByReview = new Map(
      helpfulRows.map((row) => [number(row.review_id), row]),
    );
    for (const row of rows) {
      const helpful = helpfulByReview.get(number(row.id));
      row.helpful_count = helpful ? number(helpful.count) : 0;
      row.voted_by_me = helpful ? number(helpful.voted_by_me) : 0;
    }
    rows.sort(
      (a, b) =>
        number(b.helpful_count) - number(a.helpful_count) ||
        text(b.created_at).localeCompare(text(a.created_at)) ||
        number(b.id) - number(a.id),
    );
    const all = rows.map(rowToReview);
    const average =
      all.length > 0
        ? round1(all.reduce((sum, review) => sum + review.rating, 0) / all.length)
        : null;
    const limit = Math.max(1, Math.min(page.limit ?? 50, 100));
    const offset = Math.max(0, page.offset ?? 0);
    return {
      reviews: all.slice(offset, offset + limit),
      count: all.length,
      average,
      limit,
      offset,
    };
  }

  async listReviewsByStatus(status: ReviewStatus): Promise<ReviewRow[]> {
    const rows = await this.db.query('SELECT * FROM reviews WHERE status = ? ORDER BY created_at ASC, id ASC', [status]) as SqlRow[];
    return rows.map(rowToReview);
  }

  /** True when this Telegram user already reviewed the app (any status). */
  async hasReviewFromUser(slug: string, tgUserId: number): Promise<boolean> {
    return this.hasReviewFromIdentity(slug, tgUserId, null);
  }

  /** True when either identity already reviewed the app (non-rejected). */
  async hasReviewFromIdentity(
    slug: string,
    tgUserId: number | null,
    userId: number | null,
  ): Promise<boolean> {
    if (tgUserId !== null) {
      const row = await this.db.get(
        "SELECT id FROM reviews WHERE app_slug = ? AND tg_user_id = ? AND status != 'rejected' LIMIT 1",
        [slug, tgUserId],
      ) as SqlRow | undefined;
      if (row !== undefined) return true;
    }
    if (userId !== null) {
      const row = await this.db.get(
        "SELECT id FROM reviews WHERE app_slug = ? AND user_id = ? AND status != 'rejected' LIMIT 1",
        [slug, userId],
      ) as SqlRow | undefined;
      if (row !== undefined) return true;
    }
    return false;
  }

  async setReviewStatus(id: number, status: ReviewStatus): Promise<ReviewRow | null> {
    const result = await this.db.run('UPDATE reviews SET status = ? WHERE id = ?', [status, id]);
    if (Number(result.changes) === 0) return null;
    this.invalidateCatalog();
    return await this.getReview(id);
  }

  // -------------------------------------------------------------------
  // Developer self-management + admin edit review
  // -------------------------------------------------------------------

  async getAppOwnerView(slug: string): Promise<AppOwnerView | null> {
    const [row, security] = await this.parallel([
      () => this.appRowBySlug(slug),
      () => this.securityContext(),
    ]);
    return row ? rowToOwnerView(row, security) : null;
  }

  async listAppsByOwner(tgUserId: number): Promise<AppOwnerView[]> {
    const [rows, security] = await this.parallel([
      () => this.appRows('owner_tg_id = ?', [tgUserId], 'created_at DESC'),
      () => this.securityContext(),
    ]);
    return rows.map((row) => rowToOwnerView(row, security));
  }

  /** Apps with a developer edit waiting for admin review, oldest first. */
  async listPendingEdits(): Promise<AppOwnerView[]> {
    const [rows, security] = await this.parallel([
      () => this.appRows('pending_edit IS NOT NULL', [], 'updated_at ASC'),
      () => this.securityContext(),
    ]);
    return rows.map((row) => rowToOwnerView(row, security));
  }

  /**
   * Applies a content edit to a live listing and stamps updated_at
   * and last_updated_at. Only the editable fields are touched;
   * username/link never change. Profile fields use
   * undefined = untouched, null = clear.
   */
  async applyAppEdit(slug: string, edit: Omit<PendingEdit, 'reviewReasons' | 'submittedAt'>): Promise<AppOwnerView | null> {
    const current = await this.getAppOwnerView(slug);
    if (!current) return null;
    const now = new Date().toISOString();
    await this.db.run(`
        UPDATE apps
        SET description_fa = ?, description_en = ?, category = ?, screenshots = ?,
            release_date = ?, developer_name = ?, official_website = ?,
            intro_video_url = ?, app_short_name = ?,
            pending_edit = NULL, edit_needs_review = 0, updated_at = ?, last_updated_at = ?
        WHERE slug = ?
      `, [edit.descriptionFa ?? current.descriptionFa,
        edit.descriptionEn ?? current.descriptionEn,
        edit.category ?? current.category,
        JSON.stringify(edit.screenshots ?? current.screenshots),
        edit.releaseDate !== undefined ? edit.releaseDate : current.releaseDate,
        edit.developerName !== undefined ? edit.developerName : current.developerName,
        edit.officialWebsite !== undefined ? edit.officialWebsite : current.officialWebsite,
        edit.introVideoUrl !== undefined ? edit.introVideoUrl : current.introVideoUrl,
        edit.appShortName !== undefined ? edit.appShortName : current.appShortName,
        now,
        now,
        slug,]);
    this.invalidateCatalog();
    return await this.getAppOwnerView(slug);
  }

  /**
   * Admin curation patch: localized listing text, languages and icon
   * for a live app (e.g. adding the Arabic name/description to an app
   * that supports Arabic). Only allowlisted columns change; username
   * and link are immutable. Callers must re-run the hard scam scan.
   */
  async updateAppCuration(
    slug: string,
    fields: {
      nameAr?: string;
      shortAr?: string;
      descriptionAr?: string;
      featuresAr?: string[];
      featuresEn?: string[];
      nameEn?: string;
      shortEn?: string;
      descriptionEn?: string;
      featuresFa?: string[];
      languages?: string;
      iconEmoji?: string;
      iconColor?: string;
      developer?: string;
      featured?: boolean;
      editorChoice?: boolean;
      usefulPick?: boolean;
      editorNoteFa?: string;
      editorNoteEn?: string;
      editorNoteAr?: string;
      hasPayments?: 'unknown' | 'yes' | 'no';
      beginnerFriendly?: boolean;
      screenshots?: string[];
    },
  ): Promise<AppRow | null> {
    const current = await this.getApp(slug);
    if (!current) return null;
    const languages = fields.languages ?? current.languages;
    await this.db.run(`
        UPDATE apps
        SET name_ar = ?, short_ar = ?, description_ar = ?, features_ar = ?,
            name_en = ?, short_en = ?, description_en = ?, features_fa = ?, features_en = ?,
            languages = ?, supports_persian = ?, icon_emoji = ?,
            icon_color = ?, developer = ?, featured = ?, editor_choice = ?, useful_pick = ?,
            editor_note_fa = ?, editor_note_en = ?, editor_note_ar = ?,
            has_payments = ?, beginner_friendly = ?, screenshots = ?,
            updated_at = ?, last_updated_at = ?
        WHERE slug = ?
      `, [fields.nameAr ?? current.nameAr,
        fields.shortAr ?? current.shortAr,
        fields.descriptionAr ?? current.descriptionAr,
        JSON.stringify(fields.featuresAr ?? current.featuresAr),
        fields.nameEn ?? current.nameEn,
        fields.shortEn ?? current.shortEn,
        fields.descriptionEn ?? current.descriptionEn,
        JSON.stringify(fields.featuresFa ?? current.featuresFa),
        JSON.stringify(fields.featuresEn ?? current.featuresEn),
        languages,
        appLanguages(languages).includes('fa') ? 1 : 0,
        fields.iconEmoji ?? current.iconEmoji,
        fields.iconColor ?? current.iconColor,
        fields.developer ?? current.developer,
        (fields.featured ?? current.featured) ? 1 : 0,
        (fields.editorChoice ?? current.editorChoice) ? 1 : 0,
        (fields.usefulPick ?? current.usefulPick) ? 1 : 0,
        fields.editorNoteFa ?? current.editorNoteFa,
        fields.editorNoteEn ?? current.editorNoteEn,
        fields.editorNoteAr ?? current.editorNoteAr,
        fields.hasPayments ?? current.hasPayments,
        (fields.beginnerFriendly ?? current.beginnerFriendly) ? 1 : 0,
        JSON.stringify(fields.screenshots ?? current.screenshots),
        new Date().toISOString(),
        new Date().toISOString(),
        slug,]);
    this.invalidateCatalog();
    return await this.getApp(slug);
  }

  /**
   * Admin localization patch: only the provided localized text fields
   * change (undefined = untouched; '' clears a field). Returns null
   * for an unknown slug.
   */
  async updateAppLocalization(
    slug: string,
    fields: {
      shortEn?: string;
      descriptionEn?: string;
      shortAr?: string;
      descriptionAr?: string;
      nameEn?: string;
      nameAr?: string;
      featuresFa?: string[];
      featuresAr?: string[];
      featuresEn?: string[];
    },
  ): Promise<AppRow | null> {
    const current = await this.getApp(slug);
    if (!current) return null;
    const columns: Array<[string, string]> = [];
    if (fields.shortEn !== undefined) columns.push(['short_en', fields.shortEn]);
    if (fields.descriptionEn !== undefined) columns.push(['description_en', fields.descriptionEn]);
    if (fields.shortAr !== undefined) columns.push(['short_ar', fields.shortAr]);
    if (fields.descriptionAr !== undefined) columns.push(['description_ar', fields.descriptionAr]);
    if (fields.nameEn !== undefined) columns.push(['name_en', fields.nameEn]);
    if (fields.nameAr !== undefined) columns.push(['name_ar', fields.nameAr]);
    if (fields.featuresFa !== undefined) columns.push(['features_fa', JSON.stringify(fields.featuresFa)]);
    if (fields.featuresAr !== undefined) columns.push(['features_ar', JSON.stringify(fields.featuresAr)]);
    if (fields.featuresEn !== undefined) columns.push(['features_en', JSON.stringify(fields.featuresEn)]);
    if (columns.length === 0) return current;
    const now = new Date().toISOString();
    const assignments = columns.map(([column]) => `${column} = ?`).join(', ');
    await this.db.run(
      `UPDATE apps SET ${assignments}, updated_at = ?, last_updated_at = ? WHERE slug = ?`,
      [...columns.map(([, value]) => value), now, now, slug],
    );
    this.invalidateCatalog();
    return await this.getApp(slug);
  }

  /** Stores a flagged developer edit without touching the live listing. */
  async setPendingEdit(slug: string, edit: PendingEdit): Promise<AppOwnerView | null> {
    const result = await this.db.run('UPDATE apps SET pending_edit = ?, edit_needs_review = 1 WHERE slug = ?', [JSON.stringify(edit), slug]);
    if (Number(result.changes) === 0) return null;
    return await this.getAppOwnerView(slug);
  }

  /** Discards a pending developer edit; the live listing is unchanged. */
  async clearPendingEdit(slug: string): Promise<AppOwnerView | null> {
    const result = await this.db.run('UPDATE apps SET pending_edit = NULL, edit_needs_review = 0 WHERE slug = ?', [slug]);
    if (Number(result.changes) === 0) return null;
    return await this.getAppOwnerView(slug);
  }

  // -------------------------------------------------------------------
  // Scam-check v2: check log, cache, stats, related checks
  // -------------------------------------------------------------------

  /** Catalog facts for the v2 engine (name = Persian display name). */
  async catalogEntryFacts(): Promise<CatalogEntryFacts[]> {
    return (await this.allApps()).map((app) => ({
      slug: app.slug,
      name: app.nameFa,
      username: app.username.toLowerCase(),
      greenCheck: app.security.greenCheck,
      category: app.category,
    }));
  }

  /**
   * True when a wallet address appears in the confirmed scam
   * blocklist. EVM and TON-raw addresses compare case-insensitively;
   * case-sensitive encodings (TON friendly, Solana) compare exactly.
   */
  async isWalletBlocklisted(normalized: string, inputType: ScamCheckInputType): Promise<boolean> {
    const caseInsensitive =
      inputType === 'wallet-evm' || (inputType === 'wallet-ton' && normalized.includes(':'));
    const row = caseInsensitive
      ? (await this.db.get('SELECT id FROM scam_reports WHERE lower(username) = ? LIMIT 1', [normalized.toLowerCase()]) as SqlRow | undefined)
      : (await this.db.get('SELECT id FROM scam_reports WHERE username = ? LIMIT 1', [normalized]) as SqlRow | undefined);
    return row !== undefined;
  }

  private async confirmedReportCount(username: string): Promise<number> {
    const row = await this.db.get('SELECT COUNT(*) AS count FROM scam_reports WHERE lower(username) = ?', [username.toLowerCase()]) as SqlRow;
    return number(row.count);
  }

  /**
   * Co-checked inputs for "users also checked": other inputs checked
   * under the same anonymous session token; when no session history
   * exists and the input matched a catalog app, checks of other apps
   * in the same category. Empty when neither applies.
   */
  async relatedChecksFor(slug: string, sessionHash: string, catalogSlug: string | null): Promise<RelatedCheck[]> {
    const collect = (rows: SqlRow[]): RelatedCheck[] => {
      const seen = new Set<string>();
      const related: RelatedCheck[] = [];
      for (const row of rows) {
        const rowSlug = text(row.slug);
        if (!rowSlug || rowSlug === slug || seen.has(rowSlug)) continue;
        seen.add(rowSlug);
        const verdict = text(row.verdict);
        related.push({
          slug: rowSlug,
          label: text(row.normalized),
          // Map pre-trust-pass stored verdicts onto the three states.
          // Legacy 'danger' rows are shown as risk-indicators: the
          // stored row alone does not prove confirmed reports.
          verdict:
            verdict === 'confirmed-scam'
              ? 'confirmed-scam'
              : verdict === 'risk-indicators' || verdict === 'danger' || verdict === 'caution'
                ? 'risk-indicators'
                : 'no-known-reports',
        });
        if (related.length >= 5) break;
      }
      return related;
    };

    if (sessionHash) {
      const rows = await this.db.query(
          'SELECT slug, normalized, verdict FROM scam_checks WHERE session_hash = ? ORDER BY created_at DESC, id DESC LIMIT 50',
        [sessionHash]) as SqlRow[];
      const related = collect(rows);
      if (related.length > 0) return related;
    }

    if (catalogSlug) {
      // Light slug/category projections instead of two full
      // catalog pipelines (detail + category list).
      const categoryRow = await this.db.get(
        'SELECT category FROM apps WHERE slug = ?',
        [catalogSlug],
      ) as SqlRow | undefined;
      if (categoryRow) {
        const siblingRows = (await this.db.query(
          'SELECT slug FROM apps WHERE category = ?',
          [text(categoryRow.category)],
        )) as SqlRow[];
        const siblingSlugs = siblingRows
          .map((row) => text(row.slug))
          .filter((sibling) => sibling !== catalogSlug);
        if (siblingSlugs.length > 0) {
          const placeholders = siblingSlugs.map(() => '?').join(', ');
          const rows = await this.db.query(
              `SELECT slug, normalized, verdict FROM scam_checks WHERE slug IN (${placeholders}) ORDER BY created_at DESC, id DESC LIMIT 50`,
              siblingSlugs,
            ) as SqlRow[];
          return collect(rows);
        }
      }
    }
    return [];
  }

  private async recordScamCheck(input: {
    slug: string;
    inputHash: string;
    inputType: ScamCheckInputType;
    normalized: string;
    score: number;
    verdict: string;
    resultJson: string;
    sessionHash: string;
    cached: boolean;
    createdAt: string;
  }): Promise<void> {
    await this.db.run(
        `INSERT INTO scam_checks
          (slug, input_hash, input_type, normalized, score, verdict, result_json, session_hash, cached, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.slug,
        input.inputHash,
        input.inputType,
        input.normalized,
        input.score,
        input.verdict,
        input.resultJson,
        input.sessionHash,
        input.cached ? 1 : 0,
        input.createdAt,]);
  }

  /**
   * Runs a scam-check v2 assessment, persisting it to the check log.
   * Identical normalized inputs are served from a 1-hour cache (the
   * hit is still logged); the cache is bypassed when a confirmed
   * report exists so a fresh blocklist entry never serves stale.
   */
  async runScamCheck(
    rawInput: string,
    options: {
      sessionToken?: string;
      providers?: RiskProvider[];
      resolveUrl?: (url: string) => Promise<UrlResolution>;
      now?: number;
    } = {},
  ): Promise<ScamCheckResponse> {
    const now = options.now ?? Date.now();
    const checkedAt = new Date(now).toISOString();
    const sessionHash = options.sessionToken
      ? createHash('sha256').update(options.sessionToken).digest('hex')
      : '';
    const preliminary = parseCheckInput(rawInput);
    // Homoglyph clones hash separately so they never share the
    // genuine account's cache entry.
    const inputHash = createHash('sha256')
      .update(
        `${preliminary.inputType}:${preliminary.url ? urlCacheKey(preliminary.url) : preliminary.normalized}${preliminary.homoglyph ? ':homoglyph' : ''}`,
      )
      .digest('hex');
    const telegramUsername =
      preliminary.inputType === 'telegram' ? preliminary.normalized : null;
    // Retention purge, confirmed-report probe and cache lookup are
    // independent (the purge only removes >90-day rows, never a
    // <1-hour cache entry): one parallel batch.
    const [, confirmedCount, cachedRow] = await this.parallel([
      // Retention: check log rows older than 90 days are purged so
      // pasted inputs never accumulate indefinitely.
      async () => {
        await this.db.run('DELETE FROM scam_checks WHERE created_at < ?', [
          new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString(),
        ]).catch(() => undefined);
      },
      async () =>
        telegramUsername !== null
          ? this.confirmedReportCount(telegramUsername)
          : 0,
      async () =>
        (await this.db.get(
          'SELECT result_json, slug, input_type, normalized, score, verdict, created_at FROM scam_checks WHERE input_hash = ? AND cached = 0 ORDER BY created_at DESC, id DESC LIMIT 1',
          [inputHash],
        )) as SqlRow | undefined,
    ]);
    const hasConfirmedReport = confirmedCount > 0;

    if (!hasConfirmedReport) {
      // Cache expiry is anchored to the last real (non-cached)
      // assessment so cache hits cannot extend the window forever.
      if (cachedRow) {
        const cachedAt = Date.parse(text(cachedRow.created_at));
        if (Number.isFinite(cachedAt) && now - cachedAt < 60 * 60 * 1000) {
          const response = normalizeStoredVerdict(JSON.parse(text(cachedRow.result_json)) as ScamCheckResponse);
          response.checkedAt = checkedAt;
          response.relatedChecks = await this.relatedChecksFor(
            response.slug,
            sessionHash,
            response.catalogMatch?.slug ?? null,
          );
          await this.recordScamCheck({
            slug: response.slug,
            inputHash,
            inputType: response.inputType,
            normalized: response.normalized,
            score: response.score,
            verdict: response.verdict,
            resultJson: JSON.stringify(response),
            sessionHash,
            cached: true,
            createdAt: checkedAt,
          });
          return response;
        }
      }
    }

    // Memoize the legacy check: assessScamCheck consumes it for
    // scoring and buildScamCheckResponse merges its fields — it
    // must not run twice per request.
    let legacyResult: ScamCheckResult | null = null;
    let legacyUsername = '';
    const assessment = await assessScamCheck(rawInput, {
      catalog: await this.catalogEntryFacts(),
      legacyCheck: async (username) => {
        const legacy = await this.checkScam(username);
        legacyResult = legacy;
        legacyUsername = username;
        return {
          score: legacy.score,
          factors: legacy.factors,
          reportCount: legacy.reportCount,
          ...(legacy.impersonation ? { impersonation: legacy.impersonation } : {}),
        };
      },
      walletBlocklisted: (normalized, inputType) => this.isWalletBlocklisted(normalized, inputType),
      ...(options.resolveUrl ? { resolveUrl: options.resolveUrl } : {}),
      ...(options.providers ? { providers: options.providers } : {}),
      now: () => now,
    });

    const response = await this.buildScamCheckResponse(
      assessment,
      sessionHash,
      legacyResult && legacyUsername === assessment.normalized
        ? legacyResult
        : null,
    );
    await this.recordScamCheck({
      slug: response.slug,
      inputHash,
      inputType: response.inputType,
      normalized: response.normalized,
      score: response.score,
      verdict: response.verdict,
      resultJson: JSON.stringify(response),
      sessionHash,
      cached: false,
      createdAt: response.checkedAt,
    });
    return response;
  }

  /** Merges the v2 assessment with the legacy response fields. */
  private async buildScamCheckResponse(
    assessment: Awaited<ReturnType<typeof assessScamCheck>>,
    sessionHash: string,
    precomputedLegacy: ScamCheckResult | null = null,
  ): Promise<ScamCheckResponse> {
    const [relatedChecks, legacy] = await this.parallel([
      () =>
        this.relatedChecksFor(
          assessment.slug,
          sessionHash,
          assessment.catalogMatch?.slug ?? null,
        ),
      async (): Promise<ScamCheckResult | null> =>
        assessment.parsed.inputType === 'telegram' && !assessment.parsed.homoglyph
          ? (precomputedLegacy ?? (await this.checkScam(assessment.normalized)))
          : null,
    ]);
    const base = {
      inputType: assessment.parsed.inputType,
      normalized: assessment.normalized,
      slug: assessment.slug,
      score: assessment.score,
      verdict: assessment.verdict,
      factors: assessment.factors,
      catalogMatch: assessment.catalogMatch,
      impersonation: assessment.impersonation,
      checkedAt: assessment.checkedAt,
      relatedChecks,
    };

    // Homoglyph clones get synthesized legacy fields: the genuine
    // account's legacy verdict must never attach to its clone.
    if (legacy) {
      return {
        ...base,
        status: legacy.status,
        messageFa: legacy.messageFa,
        username: legacy.username,
        ...(legacy.app ? { app: legacy.app } : {}),
        level: legacy.level,
        reportCount: legacy.reportCount,
      };
    }

    const walletBlocklisted = assessment.factors.some((f) => f.id === 'wallet_blocklisted');
    const level: ScamCheckResponse['level'] = assessment.verdict;
    const messageFa =
      assessment.verdict === 'confirmed-scam'
        ? 'برای این ورودی گزارش کلاهبرداری تأییدشده وجود دارد. از پرداخت، اتصال کیف پول یا وارد کردن اطلاعات حساس خودداری کنید.'
        : assessment.verdict === 'risk-indicators'
          ? 'برای این ورودی نشانه‌هایی از ریسک پیدا شد. جزئیات را در گزارش کامل ببینید و پیش از پرداخت یا اتصال کیف پول با احتیاط کامل بررسی کنید.'
          : 'برای این ورودی گزارش کلاهبرداری تأییدشده‌ای پیدا نشد و نشانه ریسکی هم دیده نشد. نبود گزارش به معنی امن بودن نیست؛ همیشه نشانی را خودتان بررسی کنید.';
    return {
      ...base,
      status:
        assessment.verdict === 'no-known-reports' && assessment.catalogMatch?.greenCheck
          ? 'verified'
          : assessment.verdict === 'no-known-reports'
            ? 'unknown'
            : 'warning',
      messageFa,
      username: assessment.normalized,
      level,
      reportCount: walletBlocklisted ? 1 : 0,
    };
  }

  /**
   * Latest stored check for a slug (catalog usernames resolve to
   * their app slug). Null when the input was never checked.
   */
  async getScamCheckBySlug(slug: string): Promise<ScamCheckResponse | null> {
    const lookup = async (candidate: string): Promise<SqlRow | undefined> =>
      (await this.db.get('SELECT result_json, session_hash FROM scam_checks WHERE slug = ? ORDER BY created_at DESC, id DESC LIMIT 1', [candidate])) as SqlRow | undefined;

    let row = await lookup(slug);
    if (!row) {
      const appRow = await this.db.get('SELECT slug FROM apps WHERE lower(username) = ? LIMIT 1', [slug.toLowerCase()]) as SqlRow | undefined;
      if (appRow) row = await lookup(text(appRow.slug));
    }
    if (!row) return null;
    const response = normalizeStoredVerdict(JSON.parse(text(row.result_json)) as ScamCheckResponse);
    // Never surface the original checker's co-checked inputs to a
    // slug visitor: related checks here are category-based only.
    response.relatedChecks = await this.relatedChecksFor(
      response.slug,
      '',
      response.catalogMatch?.slug ?? null,
    );
    return response;
  }

  /** Increments a persistent trust counter (intake rejects etc.). */
  async bumpIntakeCounter(key: string): Promise<void> {
    await this.db.run(
        'INSERT INTO trust_counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = trust_counters.value + 1',
      [key]);
  }

  private async intakeCounter(key: string): Promise<number> {
    const row = await this.db.get('SELECT value FROM trust_counters WHERE key = ?', [key]) as
      | SqlRow
      | undefined;
    return row ? number(row.value) : 0;
  }

  /** GET /api/scam-stats + /api/trust-stats payload. */
  async scamStats(): Promise<ScamStats> {
    // Every counter is independent: one parallel batch instead of
    // ~11 sequential queries (19 with the catalog pipeline).
    const countOf = async (sql: string): Promise<number> =>
      number(((await this.db.get(sql)) as SqlRow).count);
    const [
      checksRun,
      flaggedRows,
      reportsReceived,
      reportsConfirmed,
      submissionsTotal,
      submissionsRejected,
      blocklistedRow,
      intakeScamRejected,
      apps,
      sinceRow,
      scamsFlagged,
    ] = await this.parallel([
      () => countOf('SELECT COUNT(*) AS count FROM scam_checks'),
      async () =>
        (await this.db.query(
          "SELECT slug, normalized, verdict, created_at FROM scam_checks WHERE (verdict IN ('confirmed-scam', 'danger') OR (verdict = 'risk-indicators' AND score >= 30)) AND input_type != 'unknown' ORDER BY created_at DESC, id DESC LIMIT 200",
        )) as SqlRow[],
      () => countOf('SELECT COUNT(*) AS count FROM scam_report_submissions'),
      () =>
        countOf(
          "SELECT COUNT(*) AS count FROM scam_reports WHERE lower(username) NOT IN ('example_scam_bot', 'fake_prize_claim')",
        ),
      () => countOf('SELECT COUNT(*) AS count FROM submissions'),
      () =>
        countOf(
          "SELECT COUNT(*) AS count FROM submissions WHERE status = 'rejected'",
        ),
      async () =>
        (await this.db.query(
          'SELECT lower(username) AS username FROM scam_reports GROUP BY lower(username)',
        )) as SqlRow[],
      () => this.intakeCounter('intake_scam_rejected'),
      () => this.allApps(),
      async () =>
        (await this.db.get(
          "SELECT value FROM store_meta WHERE key = 'intake_counters_since'",
        )) as SqlRow | undefined,
      () =>
        countOf(
          "SELECT COUNT(DISTINCT slug) AS count FROM scam_checks WHERE (verdict IN ('confirmed-scam', 'danger') OR (verdict = 'risk-indicators' AND score >= 30)) AND input_type != 'unknown' AND lower(normalized) NOT IN ('example_scam_bot', 'fake_prize_claim')",
        ),
    ]);
    const seenSlugs = new Set<string>();
    const recentlyFlagged: ScamStats['recentlyFlagged'] = [];
    for (const row of flaggedRows) {
      const normalized = text(row.normalized);
      if (DEMO_SCAM_USERNAMES.has(normalized.toLowerCase())) continue;
      const slug = text(row.slug);
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      recentlyFlagged.push({
        slug,
        label: normalized,
        verdict: text(row.verdict) === 'confirmed-scam' ? 'confirmed-scam' : 'risk-indicators',
        checkedAt: text(row.created_at),
      });
      if (recentlyFlagged.length >= 20) break;
    }
    const blocklistedCount = blocklistedRow.filter(
      (row) => !DEMO_SCAM_USERNAMES.has(text(row.username)),
    ).length;

    return {
      checksRun,
      scamsFlagged,
      reportsReceived,
      reportsConfirmed,
      recentlyFlagged,
      appsScreened: submissionsTotal + intakeScamRejected,
      scamsRejected: submissionsRejected + blocklistedCount + intakeScamRejected,
      appsListed: apps.length,
      greenCheckCount: apps.filter((app) => app.security.greenCheck).length,
      identityVerifiedCount: apps.filter((app) => app.verified).length,
      intakeCountersSince: sinceRow ? text(sinceRow.value) : new Date().toISOString(),
    };
  }

  // -------------------------------------------------------------------
  // Review helpful votes + developer pages
  // -------------------------------------------------------------------

  /**
   * Toggles one signed-in user's "helpful" vote on a review: the
   * first call votes, the next call by the same user withdraws it.
   * One vote per (review, user) — enforced by the 'user:<id>'
   * token_hash primary key. Legacy anonymous-token votes still
   * count in the total. Returns the new count + the user's state,
   * or null when the review does not exist / is not approved.
   */
  async toggleReviewHelpful(
    reviewId: number,
    userId: number,
  ): Promise<{ helpful: number; voted: boolean } | null> {
    const review = await this.getReview(reviewId);
    if (!review || review.status !== 'approved') return null;
    const tokenHash = `user:${userId}`;
    const existing = await this.db.get(
      'SELECT review_id FROM review_helpful WHERE review_id = ? AND token_hash = ?',
      [reviewId, tokenHash],
    ) as SqlRow | undefined;
    let voted: boolean;
    if (existing) {
      await this.db.run(
        'DELETE FROM review_helpful WHERE review_id = ? AND token_hash = ?',
        [reviewId, tokenHash],
      );
      voted = false;
    } else {
      await this.db.run(
        'INSERT OR IGNORE INTO review_helpful (review_id, token_hash, user_id, created_at) VALUES (?, ?, ?, ?)',
        [reviewId, tokenHash, userId, new Date().toISOString()],
      );
      voted = true;
    }
    const countRow = await this.db.get('SELECT COUNT(*) AS count FROM review_helpful WHERE review_id = ?', [reviewId]) as SqlRow;
    return { helpful: number(countRow.count), voted };
  }

  /**
   * Developer page by slug. Linkage comes from apps.developer (the
   * display name stored on each listing); `verified` means at least
   * one app is claimed via the Telegram /my-apps flow
   * (apps.owner_tg_id, set from the submission's submitter_tg_id at
   * approval). Generic placeholder names have no page.
   */
  async getDeveloper(slug: string): Promise<DeveloperProfile | null> {
    const [catalog, followerCount] = await this.parallel([
      () => this.allApps(),
      () => this.developerFollowerCount(slug),
    ]);
    const apps = catalog.filter((app) => app.developerSlug === slug);
    if (apps.length === 0) return null;
    const sorted = [...apps].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const isGeneric = GENERIC_DEVELOPER_NAMES.has(sorted[0].developer.trim().toLowerCase());
    return {
      slug,
      name: sorted[0].developer,
      // A generic placeholder page is never "verified": claiming one
      // app must not verify every stranger sharing the placeholder.
      verified: !isGeneric && apps.some((app) => app.developerVerified),
      followerCount,
      apps: sorted.map((app) => ({
        slug: app.slug,
        nameFa: app.nameFa,
        nameEn: app.nameEn,
        username: app.username,
        category: app.category,
        verified: app.verified,
        greenCheck: app.security.greenCheck,
        rating: app.rating,
        monthlyUsers: app.monthlyUsers,
        createdAt: app.createdAt,
        editorChoice: app.editorChoice,
        network: app.network,
        views7d: app.views7d,
        clicks7d: app.clicks7d,
        views30d: app.views30d,
        clicks30d: app.clicks30d,
        viewCount: app.viewCount,
        clickCount: app.clickCount,
      })),
      joinedAt: sorted[0].createdAt,
    };
  }

  /**
   * Developer directory (GET /api/developers): every canonical
   * developer slug carried by a catalog app, with real counts.
   * Generic placeholder names are excluded (they aggregate
   * unrelated listings). Sorted by app count, then total
   * clicks, then name — the order the prerender shells and
   * directory page expect.
   */
  async listDevelopers(): Promise<DeveloperDirectoryEntry[]> {
    const [catalog, followerRows] = await this.parallel([
      () => this.allApps(),
      async () =>
        (await this.db.query(
          'SELECT developer_slug, COUNT(*) AS count FROM user_developer_follows GROUP BY developer_slug',
        )) as SqlRow[],
    ]);
    const bySlug = new Map<string, AppRow[]>();
    for (const app of catalog) {
      if (!app.developerSlug) continue;
      // Generic placeholders aggregate unrelated listings; their
      // profile page exists (never verified) but they are not a
      // directory entry.
      if (GENERIC_DEVELOPER_NAMES.has(app.developer.trim().toLowerCase())) continue;
      const group = bySlug.get(app.developerSlug) ?? [];
      group.push(app);
      bySlug.set(app.developerSlug, group);
    }
    const followers = new Map(
      followerRows.map((row) => [String(row.developer_slug), number(row.count)]),
    );
    const summaries: DeveloperDirectoryEntry[] = [];
    for (const [slug, apps] of bySlug) {
      const sorted = [...apps].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      summaries.push({
        slug,
        name: sorted[0].developer,
        verified: apps.some((app) => app.developerVerified),
        followerCount: followers.get(slug) ?? 0,
        appCount: apps.length,
        greenCheckCount: apps.filter((app) => app.security.greenCheck).length,
        totalClicks: apps.reduce((sum, app) => sum + app.clickCount, 0),
        appSlugs: sorted.map((app) => app.slug),
        joinedAt: sorted[0].createdAt,
      });
    }
    summaries.sort(
      (a, b) =>
        b.appCount - a.appCount ||
        b.totalClicks - a.totalClicks ||
        a.name.localeCompare(b.name),
    );
    return summaries;
  }

  /** Real follower count for a developer slug. */
  async developerFollowerCount(developerSlug: string): Promise<number> {
    const row = await this.db.get(
      'SELECT COUNT(*) AS count FROM user_developer_follows WHERE developer_slug = ?',
      [developerSlug],
    ) as SqlRow;
    return number(row.count);
  }

  /**
   * Follows a developer (idempotent). Returns the real follower
   * count after the change, or null when no catalog app carries
   * this developer slug.
   */
  async followDeveloper(userId: number, developerSlug: string): Promise<number | null> {
    if (!(await this.getDeveloper(developerSlug))) return null;
    await this.db.run(
      'INSERT OR IGNORE INTO user_developer_follows (user_id, developer_slug, created_at) VALUES (?, ?, ?)',
      [userId, developerSlug, new Date().toISOString()],
    );
    return this.developerFollowerCount(developerSlug);
  }

  /** Unfollows a developer (idempotent). Null for unknown slugs. */
  async unfollowDeveloper(userId: number, developerSlug: string): Promise<number | null> {
    if (!(await this.getDeveloper(developerSlug))) return null;
    await this.db.run(
      'DELETE FROM user_developer_follows WHERE user_id = ? AND developer_slug = ?',
      [userId, developerSlug],
    );
    return this.developerFollowerCount(developerSlug);
  }

  /** Developer slugs one account follows, newest follow first. */
  async listDeveloperFollows(userId: number): Promise<string[]> {
    const rows = await this.db.query(
      'SELECT developer_slug FROM user_developer_follows WHERE user_id = ? ORDER BY created_at DESC, developer_slug ASC',
      [userId],
    ) as SqlRow[];
    return rows.map((row) => text(row.developer_slug));
  }

  async stats(): Promise<MarketplaceStats> {
    const row = await this.db.get(`
        SELECT
          COUNT(*) AS apps,
          COUNT(DISTINCT category) AS categories,
          COALESCE(SUM(CASE WHEN supports_persian = 1 THEN 1 ELSE 0 END), 0) AS persian_apps,
          COALESCE(SUM(CASE WHEN origin = 'iran' THEN 1 ELSE 0 END), 0) AS iran_apps,
          COALESCE(SUM(CASE WHEN origin = 'global' THEN 1 ELSE 0 END), 0) AS global_apps
        FROM apps
      `) as SqlRow;
    return {
      apps: number(row.apps),
      categories: number(row.categories),
      totalUsers: 0,
      persianApps: number(row.persian_apps),
      iranApps: number(row.iran_apps),
      globalApps: number(row.global_apps),
    };
  }
}

export async function createStore(
  options: string | (Partial<DbOptions> & StoreCreateOptions) = {},
): Promise<MiniBazaarStore> {
  const sqlitePath = typeof options === 'string' ? options : (options.sqlitePath ?? DB_PATH);
  const mode = typeof options === 'string' ? 'sqlite' : (options.mode ?? 'sqlite');
  if (mode === 'sqlite' && sqlitePath !== ':memory:') {
    mkdirSync(dirname(sqlitePath), { recursive: true });
  }
  if (mode === 'mongo' && typeof options !== 'string') {
    const db = await createMongoDb({
      uri: options.mongodbUri,
      database: options.mongodbDatabase,
      databaseLike: options.mongoDatabaseLike,
      transactionRunner: options.mongoTransactionRunner,
      closeFn: options.mongoCloseFn,
      markLive: options.mongoMarkLive,
    });
    return MiniBazaarStore.create(db, options);
  }
  const db = createDb({
    mode,
    sqlitePath,
    databaseUrl: typeof options === 'string' ? undefined : options.databaseUrl,
    pgQueryFn: typeof options === 'string' ? undefined : options.pgQueryFn,
    pgCloseFn: typeof options === 'string' ? undefined : options.pgCloseFn,
  });
  return MiniBazaarStore.create(db, typeof options === 'string' ? {} : options);
}
