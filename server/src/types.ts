export type SortMode = 'top' | 'new' | 'users';
export type AppOrigin = 'iran' | 'global';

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
  /** True when soft security checks flagged this submission for closer review. */
  needsReview: boolean;
  /** Machine-readable flag codes (e.g. 'airdrop', 'bot_unverified'). */
  reviewReasons: string[];
  /** Fast-track paid: reviewed ahead of the normal queue. Never auto-approves. */
  priority: boolean;
  createdAt: string;
}

export interface ScamCheckResult {
  status: 'verified' | 'warning' | 'unknown';
  messageFa: string;
  username: string;
  app?: Pick<AppRow, 'slug' | 'nameFa' | 'username' | 'verified' | 'isMiniApp' | 'supportsPersian' | 'origin'>;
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
  durationDays: number | null;
  featuresFa: string[];
}

export interface PaymentRow {
  id: number;
  /** Target app for promotion payments; null for fast-track payments. */
  appSlug: string | null;
  /** Target submission for fast-track payments; null otherwise. */
  submissionId: number | null;
  packageId: PackageId;
  method: PaymentMethod;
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
