export type SortMode = 'top' | 'new' | 'users';
export type AppOrigin = 'iran' | 'global';

/**
 * Blockchain network the listing text advertises (see network.ts).
 * A display label derived from the app's own text; it never affects
 * ranking or the security green check.
 */
export type AppNetwork = 'ton' | 'crypto' | 'none';

/** One step of the green-check security pipeline. `key` is localized
 * by the client (`security.step.<key>`). */
export type SecurityStepKey =
  | 'link_valid'
  | 'scan_clean'
  | 'bot_verified'
  | 'no_reports'
  | 'no_impersonation'
  | 'screenshots_valid';

export interface SecurityStep {
  key: SecurityStepKey;
  passed: boolean;
}

/**
 * Green check (تیک سبز امنیتی): granted only when every security
 * step passes. Computed on read; see green-check.ts.
 */
export interface SecurityBadge {
  greenCheck: boolean;
  steps: SecurityStep[];
  /** ISO timestamp of the latest recorded security scan, null if none. */
  checkedAt: string | null;
  /** Number of recorded security scans (append-only history length). */
  scanCount: number;
}

/**
 * Display tri-state derived from the green check + open user
 * reports (see trust.ts): 'reported' (≥1 open/unresolved report,
 * under review — not a guilt finding) overrides 'verified'
 * (green check passed) and 'unverified' (checks not passed/run).
 */
export type SecurityStatus = 'verified' | 'unverified' | 'reported';

/** One append-only security-scan history record. */
export interface SecurityScanRow {
  id: number;
  appId: number;
  /** ISO timestamp of the scan run. */
  scannedAt: string;
  /** True when every green-check step passed in this run. */
  passed: boolean;
  /** Step keys that failed in this run ([] when passed). */
  failedSteps: SecurityStepKey[];
  /** What triggered the run: backfill | approval | bot-refresh | admin-recheck. */
  trigger: string;
}

/**
 * Data-safety facts for one app, derived only from what MiniBazaar can
 * actually observe: the listing text (security scan signals), the
 * listing metadata (Mini App or not, screenshot/link URLs) and the
 * green-check pipeline. `walletConnect: 'unknown'` means the listing
 * mentions wallets without advertising a connect flow; payment flags
 * mean "advertised in the listing text", not a guarantee about
 * in-app behaviour. `dataCollected` lists platform-exposed fields for
 * Mini Apps plus 'unknown' when anything beyond that is undisclosed.
 */
export interface DataSafety {
  walletConnect: boolean | 'unknown';
  /** Listing text asks for a seed/recovery phrase or private key. */
  seedPhraseAsk: boolean;
  payments: { stars: boolean; ton: boolean; card: boolean };
  /** Listing text or screenshots link outside Telegram/MiniBazaar. */
  externalLinks: boolean;
  dataCollected: string[];
  /** The 6-step green-check breakdown (same as `security.steps`). */
  greenCheckSteps: SecurityStep[];
}

/** Developer summary attached to app payloads and developer pages. */
export interface DeveloperSummary {
  /** URL slug for GET /api/developers/:slug; null for generic names. */
  slug: string | null;
  name: string;
  /** True when claimed via the Telegram /my-apps flow (owner linked). */
  verified: boolean;
}

export interface AppRow {
  id: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  username: string;
  link: string;
  category: string;
  shortFa: string;
  /** English short line for cards; '' falls back to descriptionEn, then shortFa. */
  shortEn: string;
  descriptionFa: string;
  /** Optional English description (developer-editable); '' when unset. */
  descriptionEn: string;
  /** Arabic display name; '' when the app has no Arabic listing text. */
  nameAr: string;
  /** Arabic short line; '' when unset. */
  shortAr: string;
  /** Arabic long description; '' when unset. */
  descriptionAr: string;
  /** Arabic feature bullets; [] when unset. */
  featuresAr: string[];
  /** English feature bullets; [] when unset. */
  featuresEn: string[];
  featuresFa: string[];
  iconEmoji: string;
  iconColor: string;
  monthlyUsers: number;
  /**
   * Display rating: the approved-review average (1 decimal) when the app
   * has approved reviews, otherwise the curated seed rating.
   */
  rating: number;
  /** Number of approved text reviews. */
  reviewCount: number;
  /** Average of approved review ratings (1 decimal), null when none. */
  reviewAverage: number | null;
  upvotes: number;
  verified: boolean;
  /**
   * Legacy expiry of the retired subscription-bought verified badge
   * (package retired 11 Dec 2026; the flag is earned-only now).
   * Null with verified=true means a permanent earned badge.
   */
  verifiedUntil: string | null;
  isMiniApp: boolean;
  featured: boolean;
  /**
   * Editor's Choice: an unpaid editorial pick set by the admin.
   * Never bought and never affects the security green check.
   */
  editorChoice: boolean;
  /**
   * "Useful Mini Apps" editorial collection pick (everyday utilities),
   * set by the admin. Unpaid; never affects ranking or trust.
   */
  usefulPick: boolean;
  /**
   * Priority Review queue flag: a legacy verified-package payment or
   * a Priority Review purchase put this listing ahead in the admin
   * re-review queue. Queue position only — never a badge.
   */
  priorityReview: boolean;
  /**
   * One-line editorial reason shown with an Editor's Choice pick
   * ('' when unset). Written by the admin; never bought.
   */
  editorNoteFa: string;
  editorNoteEn: string;
  editorNoteAr: string;
  /**
   * In-app payments tri-state, set editorially from evidence:
   * 'no' = verified free with no in-app payments, 'yes' = payments
   * present, 'unknown' = not established (the default). Never
   * inferred from listing-text signals alone.
   */
  hasPayments: 'unknown' | 'yes' | 'no';
  /**
   * Beginner-friendly editorial flag: simple, low-risk first apps
   * for new Mini App users. Set by the admin; unpaid.
   */
  beginnerFriendly: boolean;
  /** Network advertised by the listing text (see network.ts). */
  network: AppNetwork;
  /** Recorded app-page views in the last 7 days (real events only). */
  views7d: number;
  /** Recorded "Open in Telegram" clicks in the last 7 days. */
  clicks7d: number;
  /** Recorded app-page views in the last 30 days. */
  views30d: number;
  /** Recorded "Open in Telegram" clicks in the last 30 days. */
  clicks30d: number;
  /** All-time recorded app-page views (deduped per visitor, 30 min). */
  viewCount: number;
  /** All-time recorded "Open in Telegram" clicks (deduped per visitor, 30 min). */
  clickCount: number;
  featuredUntil: string | null;
  /** Premium home-page slot expiry (hero package). Null = never bought. */
  heroUntil: string | null;
  /** Premium category-top slot expiry. Null = never bought. */
  categoryTopUntil: string | null;
  supportsPersian: boolean;
  origin: AppOrigin;
  languages: string;
  developer: string;
  /** Screenshot image URLs (max 5), shown as a gallery on the app page. */
  screenshots: string[];
  createdAt: string;
  /** Last content edit (admin/dev). Package purchases do not move this. */
  updatedAt: string;
  /** App launch date (YYYY-MM-DD) as declared by the developer; null when unset. */
  releaseDate: string | null;
  /**
   * Last listing-content update (ISO): set on create and on every
   * approved/applied content edit. Backfilled from updatedAt for
   * rows that predate the field.
   */
  lastUpdatedAt: string;
  /**
   * Developer display name override; null falls back to the catalog
   * `developer` resolution (slug/pages keep using `developer`).
   */
  developerName: string | null;
  /** Official website URL (http/https); null when unset. */
  officialWebsite: string | null;
  /** Intro video URL (YouTube/Vimeo/mp4 or plain link); null when unset. */
  introVideoUrl: string | null;
  /** Telegram Mini App short name for deep links; null for bot-only links. */
  appShortName: string | null;
  /**
   * "Open in Telegram" deep link: t.me/<bot>/<short>?startapp=minibazaar
   * with a short name, else t.me/<bot>?start=minibazaar.
   */
  deepLink: string;
  /** Green-check security badge (all steps must pass). */
  security: SecurityBadge;
  /** Data-safety facts derived from the security scan + listing. */
  dataSafety: DataSafety;
  /** Top-level alias of `security.steps` / `dataSafety.greenCheckSteps`. */
  greenCheckSteps: SecurityStep[];
  /**
   * Developer page slug (see GET /api/developers/:slug). Canonical
   * algorithm shared with the SEO workstream: Latin slugify, else
   * Persian/Arabic letter-by-letter transliteration. Null only for
   * empty developer names.
   */
  developerSlug: string | null;
  /** True when the developer claimed the listing via Telegram /my-apps. */
  developerVerified: boolean;
  /** Security display tri-state (reported overrides verified/unverified). */
  securityStatus: SecurityStatus;
  /** Open (pending, unresolved) user scam reports against this app. */
  openReportCount: number;
  /** ISO timestamp of the latest recorded security scan, null if none. */
  securityCheckedAt: string | null;
  /** Number of recorded security scans in the append-only history. */
  securityScanCount: number;
}

/** One app summary inside a developer page payload. */
export interface DeveloperAppSummary {
  slug: string;
  nameFa: string;
  nameEn: string;
  username: string;
  category: string;
  verified: boolean;
  greenCheck: boolean;
  rating: number;
  monthlyUsers: number;
  createdAt: string;
  /** Editor's Choice editorial pick (see AppRow.editorChoice). */
  editorChoice: boolean;
  /** Network advertised by the listing text (see network.ts). */
  network: AppNetwork;
  views7d: number;
  clicks7d: number;
  views30d: number;
  clicks30d: number;
  viewCount: number;
  clickCount: number;
}

/** GET /api/developers/:slug payload. */
export interface DeveloperProfile {
  slug: string;
  name: string;
  /** True when at least one app is claimed via Telegram /my-apps. */
  verified: boolean;
  /** Real count of accounts following this developer. */
  followerCount: number;
  apps: DeveloperAppSummary[];
  /** Earliest listing date among the developer's apps (ISO), if any. */
  joinedAt: string | null;
}

/** One row of GET /api/developers (the developer directory). */
export interface DeveloperDirectoryEntry {
  slug: string;
  name: string;
  /** True when at least one app is claimed via Telegram /my-apps. */
  verified: boolean;
  /** Real count of accounts following this developer. */
  followerCount: number;
  appCount: number;
  /** Apps currently holding the security green check. */
  greenCheckCount: number;
  /** All-time "Open in Telegram" clicks across the developer's apps. */
  totalClicks: number;
  appSlugs: string[];
  /** Earliest listing date among the developer's apps (ISO), if any. */
  joinedAt: string | null;
}

export interface AppDetail extends AppRow {
  similar: AppRow[];
  // viewCount/clickCount (all-time totals) are inherited from AppRow.
}

/**
 * One row of GET /api/apps (see app-list.ts): a card/search DTO, not
 * a full AppRow. Detail-only panels, long text, duplicate security
 * timestamps/counts and null/default fields are omitted; absent
 * optional fields mean the same null/false/zero/unknown default as
 * in AppRow. Empty description/feature placeholders stay for older
 * clients that read them unguarded in list contexts.
 * GET /api/apps/:slug and GET /api/apps?full=1 return full AppRows.
 */
export interface AppListItem {
  id: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  nameAr?: string;
  username: string;
  link: string;
  category: string;
  shortFa: string;
  shortEn?: string;
  shortAr?: string;
  descriptionFa: '';
  descriptionEn: '';
  descriptionAr: '';
  featuresFa: [];
  featuresEn: [];
  featuresAr: [];
  iconEmoji: string;
  iconColor: string;
  monthlyUsers?: number;
  rating?: number;
  reviewCount: number;
  reviewAverage?: number;
  upvotes?: number;
  verified: boolean;
  verifiedUntil?: string;
  isMiniApp: boolean;
  featured: boolean;
  editorChoice?: true;
  usefulPick?: true;
  priorityReview?: true;
  editorNoteFa?: string;
  editorNoteEn?: string;
  editorNoteAr?: string;
  hasPayments?: 'yes' | 'no';
  beginnerFriendly?: true;
  network?: Exclude<AppNetwork, 'none'>;
  views7d?: number;
  clicks7d?: number;
  views30d?: number;
  clicks30d?: number;
  viewCount?: number;
  clickCount?: number;
  featuredUntil?: string;
  heroUntil?: string;
  categoryTopUntil?: string;
  supportsPersian: boolean;
  origin: AppOrigin;
  languages: string;
  developer: string;
  screenshots: string[];
  screenshotCount: number;
  createdAt: string;
  updatedAt: string;
  releaseDate?: string;
  lastUpdatedAt?: string;
  developerName?: string;
  officialWebsite?: string;
  introVideoUrl?: string;
  appShortName?: string;
  security: {
    greenCheck: boolean;
    /** Failed green-check step keys; absent/empty means all passed. */
    failedSteps?: SecurityStepKey[];
  };
  developerSlug: string | null;
  developerVerified?: true;
  securityStatus: SecurityStatus;
  openReportCount?: number;
  securityCheckedAt: string | null;
  securityScanCount: number;
}

// ---------------------------------------------------------------------------
// App reports (POST /api/apps/:slug/report) + reporter points
// ---------------------------------------------------------------------------

export type AppReportReasonCategory =
  | 'scam'
  | 'impersonation'
  | 'malware'
  | 'spam'
  | 'misleading'
  | 'other';

export type AppReportStatus = 'pending' | 'confirmed' | 'dismissed';

/**
 * A user report against a listed app. `username` is a snapshot of
 * the app's username at report time (the green-check registry keys
 * on usernames). Confirming a report publishes it to scam_reports
 * and awards the reporter 10 points; a confirmed report keeps the
 * app flagged as 'reported' until an admin dismisses it.
 */
export interface AppReportRow {
  id: number;
  appSlug: string;
  username: string;
  /** Reporting account id; null for anonymous reports. */
  userId: number | null;
  reasonCategory: AppReportReasonCategory;
  details: string;
  status: AppReportStatus;
  createdAt: string;
  reviewedAt: string | null;
  /** Display names of the reported app (joined at read time). */
  appNameFa: string;
  appNameEn: string;
}

/** One report inside GET /api/account/reports. */
export interface AccountReport {
  id: number;
  appSlug: string;
  appNameFa: string;
  appNameEn: string;
  reasonCategory: AppReportReasonCategory;
  status: AppReportStatus;
  createdAt: string;
  reviewedAt: string | null;
}

/**
 * Per-app analytics for the owning developer (GET /api/dev/analytics).
 * Counts are real recorded events only; conversion is clicks/views
 * as a percentage (1 decimal), null when the window has no views.
 */
export interface DevAppAnalytics {
  appId: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  username: string;
  views7d: number;
  views30d: number;
  clicks7d: number;
  clicks30d: number;
  conversion7d: number | null;
  conversion30d: number | null;
  /** Developer Pro only: 90-day window (absent on the free tier). */
  views90d?: number;
  clicks90d?: number;
  conversion90d?: number | null;
  /** Developer Pro only: share of the developer's total 90d views (%). */
  viewShare90d?: number | null;
}

/** Developer Pro subscription/pass state for one developer identity. */
export interface DevProStatus {
  /** True while a paid period covers now. */
  active: boolean;
  plan: 'dev-pro' | null;
  status: 'active' | 'past_due' | 'canceled' | 'expired' | 'none';
  /** How the current period was bought: stripe (auto-renewing) or a 30-day Stars/TON pass. */
  method: 'stripe' | 'stars' | 'ton' | null;
  autoRenew: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface DevSubscriptionRow {
  id: number;
  userId: number | null;
  tgUserId: number | null;
  plan: string;
  status: string;
  method: string;
  paymentId: number | null;
  stripeSubscriptionId: string;
  stripeCustomerId: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  lastInvoiceId: string;
  createdAt: string;
  updatedAt: string;
}

/** Admin KPI summary (GET /api/admin/kpis). Real numbers only. */
export interface AdminKpis {
  views7d: number;
  views30d: number;
  clicks7d: number;
  clicks30d: number;
  /** View→click conversion % (1 decimal); null when views = 0. */
  conversion7d: number | null;
  conversion30d: number | null;
  /** Distinct owners with at least one claimed (owner-linked) app. */
  activeDevelopers: number;
  totalApps: number;
  /** Submissions still awaiting review. */
  pendingSubmissions: number;
  /** Pending submissions older than 48h (review-queue SLA breach). */
  pendingOver48h: number;
  /** Age of the oldest pending submission in hours (1 decimal); null when none pending. */
  oldestPendingAgeHours: number | null;
  /** Trusted Discovery Rate funnel (baseline from 13 Dec 2026, no backfill). */
  tdrDiscoverySessions7d: number;
  tdrDiscoverySessions30d: number;
  tdrEvidenceOpens7d: number;
  tdrEvidenceOpens30d: number;
  /** % of discovery sessions reaching an evidence-informed open; null when no sessions. */
  tdr7d: number | null;
  tdr30d: number | null;
  generatedAt: string;
}

/** Content fields a developer may edit on their own listing. */
export interface PendingEdit {
  descriptionFa?: string;
  descriptionEn?: string;
  category?: string;
  screenshots?: string[];
  /** Profile fields: undefined = untouched, null = clear the field. */
  releaseDate?: string | null;
  developerName?: string | null;
  officialWebsite?: string | null;
  introVideoUrl?: string | null;
  appShortName?: string | null;
  /** Soft security flag codes that sent this edit to admin review. */
  reviewReasons: string[];
  submittedAt: string;
}

/** App view for the owner (dev API) and admin: adds ownership + pending edit. */
export interface AppOwnerView extends AppRow {
  ownerTgId: number | null;
  pendingEdit: PendingEdit | null;
}

export type ReviewStatus = 'approved' | 'pending' | 'rejected';

export interface ReviewRow {
  id: number;
  appSlug: string;
  /** Telegram user id when the review came from the Mini App; null on web. Admin-only: public DTOs null it. */
  tgUserId: number | null;
  /** Signed-in MiniBazaar account id; null for anonymous/legacy. Admin-only. */
  userId: number | null;
  authorName: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  /** Number of "helpful" votes (one per signed-in user; legacy anonymous votes included). */
  helpful: number;
  /** True when the requesting signed-in user voted this review helpful. */
  votedByMe?: boolean;
  createdAt: string;
}

export interface CreateReviewInput {
  appSlug: string;
  tgUserId: number | null;
  userId?: number | null;
  authorName: string;
  rating: number;
  text: string;
  status: ReviewStatus;
}

export interface CategorySummary {
  name: string;
  slug: string;
  icon: string;
  descriptionFa: string;
  count: number;
}

export interface SubmissionInput {
  name: string;
  username: string;
  link: string;
  category: string;
  description: string;
  contact: string;
  origin: AppOrigin;
  supportsPersian: boolean;
  /** Comma-separated UI language codes the app supports (e.g. "ar,en"). */
  languages: string;
  /** Arabic display name; '' when the app has no Arabic listing text. */
  nameAr: string;
  /** Arabic long description; '' when unset. */
  descriptionAr: string;
  /** English display name; '' falls back to `name` at approval. */
  nameEn: string;
  /** Screenshot image URLs (max 5), validated before storage. */
  screenshots: string[];
  /** Telegram user id of the submitter (Mini App initData); null on web. */
  submitterTgId: number | null;
}

export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface SubmissionRow extends SubmissionInput {
  id: number;
  status: SubmissionStatus;
  /** Bot API confirmed at submission time that the username is a bot. */
  botVerified: boolean;
  /** True when soft security checks flagged this submission for closer review. */
  needsReview: boolean;
  /** Machine-readable flag codes (e.g. 'airdrop', 'bot_unverified'). */
  reviewReasons: string[];
  /** Fast-track paid: reviewed ahead of the normal queue. Never auto-approves. */
  priority: boolean;
  createdAt: string;
}

/**
 * Three-state scam-check outcome (11 Dec 2026 trust pass). There is
 * deliberately no "safe" state: absence of reports is reported as
 * 'no-known-reports', never as a safety guarantee. Risk comes only
 * from evidence factors; not being listed is not itself a risk.
 */
export type ScamRiskLevel = 'no-known-reports' | 'risk-indicators' | 'confirmed-scam';

/** One explainable component of a scam-risk score. `key` is localized
 * by the client (`scam.factor.<key>`); `data` carries interpolations. */
export interface ScamRiskFactor {
  key: string;
  points: number;
  data?: Record<string, string | number>;
}

export interface ScamCheckResult {
  status: 'verified' | 'warning' | 'unknown';
  messageFa: string;
  username: string;
  app?: Pick<AppRow, 'slug' | 'nameFa' | 'username' | 'verified' | 'isMiniApp' | 'supportsPersian' | 'origin'> & {
    /** Green-check security badge state for the matched app. */
    greenCheck: boolean;
  };
  /** Risk score 0–100, higher = riskier. */
  score: number;
  level: ScamRiskLevel;
  factors: ScamRiskFactor[];
  /** Number of confirmed (admin-approved) scam reports. */
  reportCount: number;
  /** Set when the name closely imitates a catalog app or known brand. */
  impersonation?: { target: string; distance: number; isBrand: boolean };
}

// ---------------------------------------------------------------------------
// Scam-check v2 (POST /api/scam-check, GET /api/scam-check/:slug)
// ---------------------------------------------------------------------------

export type ScamCheckInputType =
  | 'telegram'
  | 'url'
  | 'wallet-ton'
  | 'wallet-evm'
  | 'wallet-solana'
  | 'unknown';

/** Same three states as ScamRiskLevel (see its doc comment). */
export type ScamVerdict = 'no-known-reports' | 'risk-indicators' | 'confirmed-scam';

export type ScamFactorSeverity = 'info' | 'warn' | 'danger';

/**
 * One v2 risk factor. `id` is the stable i18n key; `detail` is an
 * English fallback explanation. `key`/`points`/`data` mirror the
 * legacy factor shape so pre-v2 clients keep working (additive only).
 */
export interface ScamCheckFactorV2 {
  id: string;
  severity: ScamFactorSeverity;
  detail: string;
  /** Legacy alias of `id` (pre-v2 clients localize `scam.factor.<key>`). */
  key: string;
  /** Legacy score contribution (negative = risk-reducing). */
  points: number;
  data?: Record<string, string | number>;
}

export interface ScamCheckCatalogMatch {
  slug: string;
  name: string;
  greenCheck: boolean;
}

export interface ScamCheckImpersonation {
  similarTo: string;
  /** 0–1 similarity on confusable-folded forms (1 = visual clone). */
  similarity: number;
  kind: 'catalog' | 'brand';
  /** Legacy aliases for pre-v2 clients. */
  target: string;
  distance: number;
  isBrand: boolean;
}

export interface RelatedCheck {
  slug: string;
  label: string;
  verdict: ScamVerdict;
}

/** The v2 scam-check response (legacy fields are merged in additively). */
export interface ScamCheckV2Result {
  inputType: ScamCheckInputType;
  /** Canonical form: lowercase username, host+path, or wallet address. */
  normalized: string;
  /** URL-safe id for /check/<slug> and GET /api/scam-check/:slug. */
  slug: string;
  /** Risk score 0–100, higher = riskier. */
  score: number;
  verdict: ScamVerdict;
  factors: ScamCheckFactorV2[];
  catalogMatch: ScamCheckCatalogMatch | null;
  impersonation: ScamCheckImpersonation | null;
  /** ISO timestamp of this check. */
  checkedAt: string;
  /** Co-checked inputs (same session token, else same-category apps). */
  relatedChecks: RelatedCheck[];
}

/**
 * Full POST /api/scam-check response: the v2 shape plus every legacy
 * field the pre-v2 client reads (status, messageFa, username, app,
 * level, reportCount). `score`, `factors` and `impersonation` are
 * dual-shaped so both clients can consume them.
 */
export type ScamCheckResponse = ScamCheckV2Result & {
  status: 'verified' | 'warning' | 'unknown';
  messageFa: string;
  username: string;
  app?: ScamCheckResult['app'];
  level: ScamRiskLevel;
  reportCount: number;
};

/** GET /api/scam-stats and GET /api/trust-stats payload. */
export interface ScamStats {
  checksRun: number;
  /** Distinct checked inputs flagged (confirmed-scam, or risk-indicators scoring ≥30; legacy 'danger' rows included). */
  scamsFlagged: number;
  /** Public scam reports received (all review states). */
  reportsReceived: number;
  /** Confirmed (admin-approved) scam reports, excluding seeded demos. */
  reportsConfirmed: number;
  /** High-confidence automated flags (confirmed-scam or high-scoring risk-indicators), newest first. */
  recentlyFlagged: Array<{
    slug: string;
    label: string;
    verdict: ScamVerdict;
    checkedAt: string;
  }>;
  /** Submissions screened (stored submissions + intake rejects). */
  appsScreened: number;
  /** Rejected submissions + blocklisted usernames + intake scam rejects. */
  scamsRejected: number;
  appsListed: number;
  greenCheckCount: number;
  /** Listed apps whose developer identity MiniBazaar has verified (earned, never bought). */
  identityVerifiedCount: number;
  /**
   * ISO date from which intake-reject counters run. Intake rejects
   * before this date were refused without a stored record, so
   * appsScreened/scamsRejected undercount earlier history.
   */
  intakeCountersSince: string;
}

/** A confirmed blocklist entry shown on the public warnings wall. */
export interface ScamWarning {
  username: string;
  category: string;
  reason: string;
  createdAt: string;
  reportCount: number;
}

export type ScamReportStatus = 'pending' | 'approved' | 'rejected';

/** A public scam report awaiting (or past) admin review. */
export interface ScamReportSubmission {
  id: number;
  username: string;
  category: string;
  description: string;
  evidenceUrl: string;
  reporterContact: string;
  status: ScamReportStatus;
  createdAt: string;
  reviewedAt: string | null;
}

export interface MarketplaceStats {
  apps: number;
  categories: number;
  totalUsers: number;
  persianApps: number;
  iranApps: number;
  globalApps: number;
}

export type PackageId =
  | 'free'
  | 'featured'
  | 'verified'
  | 'hero'
  | 'category-top'
  | 'fast-track'
  | 'audit'
  | 'audit-advanced'
  | 'dev-pro';
export type PaymentMethod = 'stars' | 'ton' | 'stripe' | 'paypal';
export type PaymentStatus = 'pending' | 'paid' | 'failed';

export interface PromotionPackage {
  id: PackageId;
  nameFa: string;
  descriptionFa: string;
  starsAmount: number;
  tonAmount: number;
  /** Card price in EUR cents (Stripe Checkout unit_amount). 0 = free. */
  eurAmount: number;
  /**
   * Monthly subscription price in EUR cents (Stripe Billing, tax
   * inclusive). 0 = package is not sold as a subscription.
   */
  monthlyEurAmount: number;
  durationDays: number | null;
  featuresFa: string[];
}

export type BillingKind = 'one_off' | 'subscription';

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'incomplete';

/** A recurring Stripe subscription that keeps a promotion alive. */
export interface SubscriptionRow {
  id: number;
  /** Initial checkout payment that created this subscription. */
  paymentId: number;
  appSlug: string;
  packageId: PackageId;
  stripeSubscriptionId: string;
  stripeCustomerId: string;
  status: SubscriptionStatus;
  /** End of the current paid period (ISO). Promotion expires then. */
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Last invoice already applied (renewal idempotency guard). */
  lastInvoiceId: string;
  createdAt: string;
  updatedAt: string;
}

/** Public subscription status view (no Stripe ids beyond what's needed). */
export interface SubscriptionStatusView {
  packageId: PackageId;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface PaymentRow {
  id: number;
  /** Target app for promotion payments; null for fast-track payments. */
  appSlug: string | null;
  /** Target submission for fast-track payments; null otherwise. */
  submissionId: number | null;
  packageId: PackageId;
  method: PaymentMethod;
  /** 'subscription' for the initial payment of a Stripe subscription. */
  billing: BillingKind;
  amount: number;
  currency: 'XTR' | 'TON' | 'EUR';
  memo: string;
  status: PaymentStatus;
  demo: boolean;
  providerRef: string;
  claimedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface CreatePaymentInput {
  appSlug: string | null;
  submissionId?: number | null;
  packageId: PackageId;
  method: PaymentMethod;
  billing?: BillingKind;
  amount: number;
  currency: 'XTR' | 'TON' | 'EUR';
  memo: string;
  demo: boolean;
  providerRef?: string;
}

/**
 * Ways a security-audit order can be paid. 'eur' = Stripe card
 * checkout; 'paypal' = PayPal checkout (also EUR-denominated, kept
 * distinct so the order records which rail settled it).
 */
export type AuditCurrency = 'stars' | 'ton' | 'eur' | 'paypal';

export type AuditOrderStatus = 'pending' | 'paid' | 'failed';

/**
 * A paid security-audit order (the €49 audit sold on /audit). The
 * money side is a regular payments row (package 'audit'); this row
 * carries what the auditor needs: the target to audit and how to
 * reach the buyer. Status flips to 'paid' when the linked payment
 * settles (Stars webhook, TON verification, or Stripe webhook).
 */
export type AuditTier = 'standard' | 'advanced';

export interface AuditOrderRow {
  id: number;
  /** Linked payments row that settles this order. */
  paymentId: number;
  currency: AuditCurrency;
  /** Amount in the payment's units: Stars count, TON, or EUR cents. */
  amount: number;
  /** Audit depth bought: standard (€49) or advanced (€129). */
  tier: AuditTier;
  /** Bot/app username or link the buyer wants audited (as given, cleaned). */
  target: string;
  /** Buyer contact (email or Telegram handle). May be empty. */
  contact: string;
  /** Optional buyer note for the auditor. */
  note: string;
  status: AuditOrderStatus;
  createdAt: string;
  paidAt: string | null;
}

export interface CreateAuditOrderInput {
  paymentId: number;
  currency: AuditCurrency;
  amount: number;
  tier: AuditTier;
  target: string;
  contact: string;
  note: string;
}

/** Remaining premium-slot inventory, returned by GET /api/slots. */
export interface SlotAvailability {
  hero: { limit: number; active: number; remaining: number };
  categoryTop: {
    limit: number;
    byCategory: Array<{ category: string; active: number; remaining: number }>;
  };
}
