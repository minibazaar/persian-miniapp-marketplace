export type SortMode = 'top' | 'new' | 'users';
export type AppOrigin = 'iran' | 'global';

/** Network mentioned in an app listing (server-classified). */
export type AppNetwork = 'ton' | 'crypto' | 'none';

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

/** Green check (تیک سبز امنیتی): all security steps passed. */
export interface SecurityBadge {
  greenCheck: boolean;
  /** Full breakdown on detail/full payloads; list DTOs send failedSteps. */
  steps?: SecurityStep[];
  /** Failed step keys on slim list payloads; absent means all passed. */
  failedSteps?: SecurityStepKey[];
  /** Per-app verification timestamp when the server provides one. */
  checkedAt?: string | null;
  /** Recorded security-scan count (append-only history length). */
  scanCount?: number;
}

/**
 * Security display tri-state (server-computed): 'reported' (open
 * user reports under review — not a guilt finding) overrides
 * 'verified' (green check passed) and 'unverified'.
 */
export type SecurityStatus = 'verified' | 'unverified' | 'reported';

/** Tri-state safety signal: true/false when verified, 'unknown' when not. */
export type SafetySignal = boolean | 'unknown';

export interface DataSafetyPayments {
  stars?: boolean;
  ton?: boolean;
  card?: boolean;
}

/**
 * Data-safety disclosure (server workstream). Every field is optional:
 * absent means "not verified yet" and the UI must say so, never guess.
 */
export interface DataSafety {
  walletConnect?: SafetySignal;
  seedPhraseAsk?: SafetySignal;
  payments?: DataSafetyPayments;
  externalLinks?: SafetySignal;
  dataCollected?: string[];
}

export interface DeveloperInfo {
  name: string;
  slug?: string;
  verified?: boolean;
}

export interface AppPricing {
  stars?: number;
  ton?: number;
}

export interface MarketplaceApp {
  id: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  username: string;
  link: string;
  category: string;
  shortFa: string;
  /** English short line (absent on older API/prerender snapshots). */
  shortEn?: string;
  descriptionFa: string;
  descriptionEn: string;
  /** Arabic listing text (absent on older API/prerender snapshots). */
  nameAr?: string;
  shortAr?: string;
  descriptionAr?: string;
  featuresAr?: string[];
  featuresEn?: string[];
  featuresFa: string[];
  iconEmoji: string;
  iconColor: string;
  monthlyUsers?: number;
  rating?: number;
  reviewCount: number;
  reviewAverage?: number | null;
  upvotes?: number;
  verified: boolean;
  isMiniApp: boolean;
  featured: boolean;
  /**
   * Editor's Choice: an unpaid editorial pick set by the admin
   * (absent on older API/prerender snapshots).
   */
  editorChoice?: boolean;
  /** "Useful Mini Apps" editorial collection pick. */
  usefulPick?: boolean;
  /** One-line editorial reason shown with Editor's Choice picks. */
  editorNoteFa?: string;
  editorNoteEn?: string;
  editorNoteAr?: string;
  /**
   * Editorial payment-presence mark: 'no' means the editors
   * verified no in-app payments; 'unknown' (default) is never
   * presented as free. Absent on older snapshots.
   */
  hasPayments?: 'unknown' | 'yes' | 'no';
  /** Editorial beginner-friendly pick (simple, no wallet needed). */
  beginnerFriendly?: boolean;
  /** Network advertised by the listing text ('ton' | 'crypto' | 'none'). */
  network?: 'ton' | 'crypto' | 'none';
  /** Recorded views/clicks in the last 7/30 days (real events only). */
  views7d?: number;
  clicks7d?: number;
  views30d?: number;
  clicks30d?: number;
  /** All-time recorded views/clicks (deduped per visitor, 30 min). */
  viewCount?: number;
  clickCount?: number;
  featuredUntil?: string | null;
  heroUntil?: string | null;
  categoryTopUntil?: string | null;
  supportsPersian: boolean;
  origin: AppOrigin;
  languages: string;
  developer: string;
  screenshots: string[];
  createdAt: string;
  updatedAt: string;
  // --- Profile enrichment (Workstream 7; absent on old snapshots) ---
  /** App launch date (YYYY-MM-DD); null/absent when unset. */
  releaseDate?: string | null;
  /** Last listing-content update (ISO); falls back to updatedAt. */
  lastUpdatedAt?: string;
  /** Developer display name override; null/absent falls back to `developer`. */
  developerName?: string | null;
  /** Official website URL; null/absent when unset. */
  officialWebsite?: string | null;
  /** Intro video URL (YouTube/Vimeo/mp4 or link); null/absent when unset. */
  introVideoUrl?: string | null;
  /** Telegram Mini App short name for deep links; null/absent for bots. */
  appShortName?: string | null;
  /** Server-built "Open in Telegram" deep link (see lib/app-profile). */
  deepLink?: string;
  security: SecurityBadge;
  // --- Trust/discovery fields (server workstream; all optional) ---
  tags?: string[];
  developerSlug?: string;
  developerVerified?: boolean;
  developerTelegram?: string;
  developerWebsite?: string;
  developerInfo?: DeveloperInfo;
  dataSafety?: DataSafety;
  walletConnect?: SafetySignal;
  seedPhraseAsk?: SafetySignal;
  payments?: DataSafetyPayments;
  externalLinks?: SafetySignal;
  dataCollected?: string[];
  greenCheckSteps?: SecurityStep[];
  /** Per-app security-verification timestamp, when provided. */
  securityCheckedAt?: string | null;
  /** Security display tri-state, when provided by the server. */
  securityStatus?: SecurityStatus;
  /** Open (pending, unresolved) user reports against this app. */
  openReportCount?: number;
  /** Recorded security-scan count (append-only history length). */
  securityScanCount?: number;
  pricing?: AppPricing;
  priceStars?: number;
  priceTon?: number;
}

export interface AppDetail extends MarketplaceApp {
  similar: MarketplaceApp[];
}

/** Per-app analytics for the owning developer (GET /api/dev/analytics). */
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
  /** Clicks/views % (1 decimal); null when the window has no views. */
  conversion7d: number | null;
  conversion30d: number | null;
  /** Developer Pro only: 90-day windows + per-app view share. */
  views90d?: number;
  clicks90d?: number;
  conversion90d?: number | null;
  viewShare90d?: number | null;
}

/** Developer Pro entitlement (GET /api/dev/pro/status, analytics). */
export interface DevProStatus {
  active: boolean;
  plan: 'dev-pro' | null;
  status: 'active' | 'past_due' | 'canceled' | 'expired' | 'none';
  method: 'stripe' | 'stars' | 'ton' | null;
  /** True only for the Stripe monthly subscription. */
  autoRenew: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface DevProPricing {
  eurMonthlyAmount: number;
  starsPassAmount: number;
  tonPassAmount: number;
  passDays: number;
  stripeEnabled: boolean;
  starsDemo: boolean;
  tonDemo: boolean;
}

export interface DevProCheckoutResult {
  ok: boolean;
  demo: boolean;
  paymentId: number;
  memo: string;
  invoiceLink?: string;
  invoiceRef?: string;
  walletAddress?: string;
  amountTon?: number;
  amountNano?: string;
  checkoutUrl?: string;
  pro: DevProStatus;
  messageFa?: string;
}

/** Admin KPI summary (GET /api/admin/kpis). */
export interface AdminKpis {
  views7d: number;
  views30d: number;
  clicks7d: number;
  clicks30d: number;
  conversion7d: number | null;
  conversion30d: number | null;
  activeDevelopers: number;
  totalApps: number;
  pendingSubmissions: number;
  pendingOver48h: number;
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

export type ReviewStatus = 'approved' | 'pending' | 'rejected';

export interface AppReview {
  id: number;
  appSlug: string;
  tgUserId: number | null;
  authorName: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  createdAt: string;
  helpfulCount?: number;
  /** Server field name for the helpful-vote count. */
  helpful?: number;
  /** True when the signed-in viewer already voted this helpful. */
  votedByMe?: boolean;
}

export interface ReviewsResult {
  reviews: AppReview[];
  count: number;
  average: number | null;
}

export interface ReviewPayload {
  authorName: string;
  rating: number;
  text: string;
}

export interface ReviewSubmitResult {
  ok: boolean;
  review: AppReview;
  messageFa: string;
}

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
  reviewReasons: string[];
  submittedAt: string;
}

/** Owner view of an app (developer API): adds ownership + pending edit. */
export interface DevApp extends MarketplaceApp {
  ownerTgId: number | null;
  pendingEdit: PendingEdit | null;
}

export interface DevEditPayload {
  descriptionFa?: string;
  descriptionEn?: string;
  category?: string;
  screenshots?: string[];
  /** Profile fields: omit when unchanged; null/'' clears (server-normalized). */
  releaseDate?: string | null;
  developerName?: string | null;
  officialWebsite?: string | null;
  introVideoUrl?: string | null;
  appShortName?: string | null;
}

export interface DevEditResult {
  ok: boolean;
  pending: boolean;
  app: DevApp;
  messageFa: string;
}

export interface CategorySummary {
  name: string;
  slug: string;
  icon: string;
  descriptionFa: string;
  count: number;
}

export interface MarketplaceStats {
  apps: number;
  categories: number;
  totalUsers: number;
  persianApps: number;
  iranApps: number;
  globalApps: number;
}

export interface SubmitPayload {
  name: string;
  username: string;
  link: string;
  category: string;
  description: string;
  contact: string;
  origin: AppOrigin;
  supportsPersian: boolean;
  /** Comma-separated UI language codes (must include fa, ar or en). */
  languages: string;
  nameAr?: string;
  descriptionAr?: string;
  nameEn?: string;
  screenshots?: string[];
  fastTrack?: boolean;
}

export interface FastTrackOffer {
  submissionId: number;
  packageId: 'fast-track';
  starsAmount: number;
  tonAmount: number;
  eurAmount: number;
  messageFa: string;
}

export interface SubmitResult {
  ok: boolean;
  id: number;
  status: 'pending';
  needsReview: boolean;
  fastTrack?: FastTrackOffer;
  messageFa: string;
}

export interface FastTrackPricing {
  packageId: 'fast-track';
  nameFa: string;
  starsAmount: number;
  tonAmount: number;
  eurAmount: number;
}

export interface SlotsInfo {
  hero: { limit: number; active: number; remaining: number };
  categoryTop: {
    limit: number;
    byCategory: Array<{ category: string; active: number; remaining: number }>;
  };
}

/** Three-state outcome: there is no 'safe' verdict — absence of reports is 'no-known-reports'. */
export type ScamRiskLevel = 'no-known-reports' | 'risk-indicators' | 'confirmed-scam';

export interface ScamRiskFactor {
  key: string;
  points: number;
  data?: Record<string, string | number>;
}

export interface ScamCheckResult {
  status: 'verified' | 'warning' | 'unknown';
  messageFa: string;
  username: string;
  app?: Pick<MarketplaceApp, 'slug' | 'nameFa' | 'username' | 'verified' | 'isMiniApp' | 'supportsPersian' | 'origin'> & {
    greenCheck: boolean;
  };
  score: number;
  level: ScamRiskLevel;
  factors: ScamRiskFactor[];
  reportCount: number;
  impersonation?: { target: string; distance: number; isBrand: boolean };
}

/** Verdict of the v2 scam-check API (POST /api/scam-check). */
export type CheckVerdict = 'no-known-reports' | 'risk-indicators' | 'confirmed-scam';

export type CheckInputType =
  | 'telegram'
  | 'url'
  | 'wallet-ton'
  | 'wallet-evm'
  | 'wallet-solana'
  | 'unknown';

export type CheckFactorSeverity = 'info' | 'warn' | 'danger';

export interface CheckFactor {
  id: string;
  severity: CheckFactorSeverity;
  detail: string;
}

export interface CheckCatalogMatch {
  slug: string;
  name: string;
  greenCheck: boolean;
}

export interface CheckImpersonation {
  similarTo: string;
  similarity: number;
  kind: string;
}

/** Response of POST /api/scam-check and GET /api/scam-check/:slug. */
export interface ScamCheckV2 {
  inputType: CheckInputType;
  normalized: string;
  slug: string;
  /** Risk score, 0 (safest) to 100 (riskiest). */
  score: number;
  verdict: CheckVerdict;
  factors: CheckFactor[];
  catalogMatch: CheckCatalogMatch | null;
  impersonation: CheckImpersonation | null;
  checkedAt: string;
  relatedChecks?: { slug: string; label: string; verdict: CheckVerdict }[];
}

export interface RecentlyFlagged {
  slug: string;
  label: string;
  verdict: CheckVerdict;
  checkedAt: string;
}

/** Response of GET /api/scam-stats. */
export interface ScamStats {
  checksRun: number;
  scamsFlagged: number;
  reportsReceived: number;
  reportsConfirmed?: number;
  recentlyFlagged: RecentlyFlagged[];
}

/** Response of GET /api/trust-stats (all counters optional/defensive). */
export interface TrustStats {
  appsScreened?: number;
  scamsRejected?: number;
  checksRun?: number;
  greenCheckCount?: number;
  scamsFlagged?: number;
  reportsReceived?: number;
  apps?: number;
  appsListed?: number;
  identityVerifiedCount?: number;
  reportsConfirmed?: number;
  intakeCountersSince?: string;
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
  createdAt: string;
  /** Editor's Choice pick; absent on older payloads. */
  editorChoice?: boolean;
  /** "Useful Mini Apps" editorial collection pick. */
  usefulPick?: boolean;
  /** Network advertised by the listing text. */
  network?: 'ton' | 'crypto' | 'none';
  views7d?: number;
  clicks7d?: number;
  views30d?: number;
  clicks30d?: number;
  viewCount?: number;
  clickCount?: number;
}

/** Response of GET /api/developers/:slug. */
export interface DeveloperProfile {
  slug: string;
  name: string;
  verified: boolean;
  apps: DeveloperAppSummary[];
  joinedAt?: string | null;
  telegram?: string;
  website?: string;
  /** Real follower count (pass 2); absent on older payloads. */
  followerCount?: number;
}

/* ---------------- app reports + developer follows (pass 2) ---------------- */

export type AppReportCategory =
  | 'scam'
  | 'impersonation'
  | 'malware'
  | 'spam'
  | 'misleading'
  | 'other';

export type AppReportStatus = 'pending' | 'confirmed' | 'dismissed';

/** One user report against a catalog app. */
export interface AppReport {
  id: number;
  appSlug: string;
  appNameFa: string;
  appNameEn: string;
  reasonCategory: AppReportCategory;
  /** Reporter's free-text details (admin view; may be absent). */
  details?: string;
  status: AppReportStatus;
  createdAt: string;
  reviewedAt?: string | null;
  /** Admin view only: whether the reporter was signed in. */
  reporterSignedIn?: boolean;
}

export interface ReportAppPayload {
  reasonCategory: AppReportCategory;
  details?: string;
}

/** Response of POST /api/apps/:slug/report. */
export interface ReportAppResult {
  ok: boolean;
  /** True when an identical recent report already covers this app. */
  deduped?: boolean;
  report?: AppReport;
}

/** Response of GET /api/account/reports. */
export interface MyReportsResult {
  /** Reporter points: 10 per admin-confirmed report. */
  points: number;
  reports: AppReport[];
}

/** Response of POST/DELETE /api/developers/:slug/follow. */
export interface FollowDeveloperResult {
  ok: boolean;
  following: boolean;
  followerCount: number;
}

export interface ScamWarning {
  username: string;
  category: string;
  reason: string;
  createdAt: string;
  reportCount: number;
}

export type ScamReportCategory =
  | 'drainer'
  | 'seed-ask'
  | 'fake-support'
  | 'fake-giveaway'
  | 'impersonation'
  | 'other';

export interface ScamReportPayload {
  username: string;
  category: ScamReportCategory;
  description: string;
  evidenceUrl?: string;
  reporterContact?: string;
}

export interface ScamReportSubmission {
  id: number;
  username: string;
  category: string;
  description: string;
  evidenceUrl: string;
  reporterContact: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt: string | null;
}

/* ---------------- security-audit orders (B+G server) ---------------- */

export type AuditCurrency = 'stars' | 'ton' | 'eur' | 'paypal';
export type AuditTier = 'standard' | 'advanced';
export type AuditOrderStatus = 'pending' | 'paid' | 'failed';

/** One audit tier's prices + reviewed scope (GET /api/audit/pricing). */
export interface AuditTierPricing {
  id: string;
  eurAmount: number;
  starsAmount: number;
  tonAmount: number;
  basis: string;
  scope: string[];
}

/** Response of GET /api/audit/pricing. Amounts: EUR in cents. */
export interface AuditPricing {
  ok: boolean;
  eurAmount: number;
  starsAmount: number;
  tonAmount: number;
  basis: string;
  tiers?: {
    standard: AuditTierPricing;
    advanced: AuditTierPricing;
  };
  paymentModes: {
    starsDemo: boolean;
    tonDemo: boolean;
    stripeEnabled: boolean;
    /** Advanced-tier card checkout ready (Stripe price ID set). */
    stripeAdvancedEnabled?: boolean;
    /** Server supports PayPal checkout (absent on old builds). */
    paypalEnabled?: boolean;
  };
}

/** Buyer view of an audit order (POST /api/audit/orders, GET /:id). */
export interface AuditOrder {
  id: number;
  tier?: AuditTier;
  /** What the purchased tier actually reviews (scope keys). */
  scope?: string[];
  currency: AuditCurrency;
  amount: number;
  target: string;
  status: AuditOrderStatus;
  createdAt: string;
  paidAt: string | null;
  paymentId: number;
  paymentStatus: PaymentStatus;
  /** Settlement rail of the linked payment (absent on old builds). */
  method?: PaymentMethod;
  /** Buyer's proof of purchase — required to read order status. */
  memo: string;
  demo: boolean;
}

/** Response of POST /api/audit/orders (201). */
export interface AuditOrderResult {
  ok: boolean;
  demo: boolean;
  order: AuditOrder;
  /** Stars: Telegram invoice link (absent in demo mode). */
  invoiceLink?: string;
  invoiceRef?: string;
  /** TON: destination + exact amount/memo. */
  walletAddress?: string;
  amountTon?: number;
  amountNano?: string;
  memo?: string;
  /** EUR: Stripe Checkout URL. */
  checkoutUrl?: string;
  /** PayPal: pre-created order for the JS SDK button. */
  paypal?: { orderId: string; approveUrl: string | null };
  messageFa?: string;
}

export type PackageId = 'free' | 'featured' | 'verified' | 'hero' | 'category-top' | 'fast-track';
export type PaymentMethod = 'stars' | 'ton' | 'stripe' | 'paypal';
export type PaymentStatus = 'pending' | 'paid' | 'failed';

export interface PromotionPackage {
  id: PackageId;
  nameFa: string;
  descriptionFa: string;
  starsAmount: number;
  tonAmount: number;
  /** Card price in EUR cents. 0 = free. */
  eurAmount: number;
  /** Monthly subscription price in EUR cents. 0/absent = not sold monthly. */
  monthlyEurAmount?: number;
  durationDays: number | null;
  featuresFa: string[];
}

export interface PaymentModes {
  starsDemo: boolean;
  tonDemo: boolean;
  stripeEnabled: boolean;
  /** Server supports Stripe subscription promotions (absent on old builds). */
  stripeSubscriptions?: boolean;
  /** Server supports PayPal checkout (absent on old builds). */
  paypalEnabled?: boolean;
}

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'incomplete';

export interface SubscriptionStatusView {
  packageId: PackageId;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface Payment {
  id: number;
  appSlug: string | null;
  submissionId: number | null;
  packageId: PackageId;
  method: PaymentMethod;
  billing?: 'one_off' | 'subscription';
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

/** Payment target: an app promotion or a fast-track review payment. */
export type PaymentTarget =
  | { appSlug: string; packageId: PackageId }
  | { submissionId: number; packageId: 'fast-track' };

export interface StarsInvoiceResult {
  ok: boolean;
  demo: boolean;
  payment: Payment;
  invoiceRef?: string;
  invoiceLink?: string;
  messageFa: string;
}

export interface StripeCheckoutResult {
  ok: boolean;
  demo: boolean;
  payment: Payment;
  checkoutUrl: string;
  messageFa: string;
}

/** Response of GET /api/payments/config (public-safe values only). */
export interface PaymentsConfig {
  paypal: {
    enabled: boolean;
    env: 'sandbox' | 'live';
    clientId: string | null;
  };
}

/** Response of POST /api/payments/paypal/create-order (201). */
export interface PayPalCreateOrderResult {
  ok: boolean;
  demo: boolean;
  payment: Payment;
  orderId: string;
  approveUrl: string | null;
  messageFa: string;
}

/** Response of POST /api/payments/paypal/capture. */
export interface PayPalCaptureResult {
  ok: boolean;
  alreadyPaid?: boolean;
  payment: Payment;
  app?: MarketplaceApp | null;
  submission?: { id: number; priority: boolean; status: string } | null;
  /** Present for audit payments. */
  order?: AuditOrder | null;
  captureId?: string;
  messageFa: string;
}

export interface TonIntentResult {
  ok: boolean;
  demo: boolean;
  payment: Payment;
  walletAddress: string;
  amountTon: number;
  amountNano: string;
  memo: string;
  messageFa: string;
}

export interface PaymentConfirmResult {
  ok: boolean;
  verified?: boolean;
  payment: Payment;
  app?: MarketplaceApp | null;
  submission?: { id: number; priority: boolean; status: string } | null;
  messageFa: string;
}

export interface AuthUser {
  id: number;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  username: string;
  avatarUrl: string;
  locale: string;
  hasPassword: boolean;
  googleLinked: boolean;
  telegramLinked: boolean;
  appleLinked: boolean;
  telegramId: number | null;
  createdAt: string;
}

export interface AuthConfig {
  googleClientId: string | null;
  appleClientId: string | null;
  telegramBotUsername: string;
  telegramLoginEnabled: boolean;
  magicLinkEnabled: boolean;
  emailPasswordEnabled: boolean;
}

export interface MyActivity {
  submissions: Array<Record<string, unknown>>;
  reviews: Array<Record<string, unknown>>;
  ownedApps: Array<Record<string, unknown>>;
}
