export type SortMode = 'top' | 'new' | 'users';
export type AppOrigin = 'iran' | 'global';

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
  descriptionFa: string;
  /** Optional English description (developer-editable); '' when unset. */
  descriptionEn: string;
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
   * Expiry of a subscription-bought verified badge. Null with
   * verified=true means a permanent (one-off) verified badge.
   */
  verifiedUntil: string | null;
  isMiniApp: boolean;
  featured: boolean;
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
  /** Green-check security badge (all steps must pass). */
  security: SecurityBadge;
}

export interface AppDetail extends AppRow {
  similar: AppRow[];
}

/** Content fields a developer may edit on their own listing. */
export interface PendingEdit {
  descriptionFa?: string;
  descriptionEn?: string;
  category?: string;
  screenshots?: string[];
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
  /** Telegram user id when the review came from the Mini App; null on web. */
  tgUserId: number | null;
  authorName: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  createdAt: string;
}

export interface CreateReviewInput {
  appSlug: string;
  tgUserId: number | null;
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

export type ScamRiskLevel = 'safe' | 'low' | 'medium' | 'high' | 'confirmed-scam';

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

export type PackageId = 'free' | 'featured' | 'verified' | 'hero' | 'category-top' | 'fast-track';
export type PaymentMethod = 'stars' | 'ton' | 'stripe';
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

/** Remaining premium-slot inventory, returned by GET /api/slots. */
export interface SlotAvailability {
  hero: { limit: number; active: number; remaining: number };
  categoryTop: {
    limit: number;
    byCategory: Array<{ category: string; active: number; remaining: number }>;
  };
}
