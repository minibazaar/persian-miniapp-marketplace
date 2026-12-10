import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES } from './categories.js';
import { CATEGORY_TOP_SLOT_LIMIT, HERO_SLOT_LIMIT, SUBSCRIPTION_PERIOD_DAYS } from './packages.js';
import { SEED_APPS, SEED_SCAM_REPORTS } from './seed.js';
import {
  assessScamCheck,
  parseCheckInput,
  type CatalogEntryFacts,
  type RiskProvider,
  type UrlResolution,
} from './check-v2.js';
import { computeDataSafety, developerSlugFor, GENERIC_DEVELOPER_NAMES } from './data-safety.js';
import { computeSecurityBadge } from './green-check.js';
import { DEMO_SCAM_USERNAMES, scoreScamRisk } from './scam-risk.js';
import type {
  AppDetail,
  AppOwnerView,
  AppRow,
  CategorySummary,
  CreatePaymentInput,
  CreateReviewInput,
  DeveloperProfile,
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

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, '..', 'data');
const DB_PATH = join(DATA_DIR, 'minibazaar.db');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS apps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name_fa TEXT NOT NULL,
    name_en TEXT NOT NULL,
    username TEXT NOT NULL,
    link TEXT NOT NULL,
    category TEXT NOT NULL,
    short_fa TEXT NOT NULL,
    description_fa TEXT NOT NULL,
    description_en TEXT NOT NULL DEFAULT '',
    features_fa TEXT NOT NULL DEFAULT '[]',
    icon_emoji TEXT NOT NULL,
    icon_color TEXT NOT NULL,
    monthly_users INTEGER NOT NULL DEFAULT 0,
    rating REAL NOT NULL DEFAULT 0,
    upvotes INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    is_miniapp INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0,
    featured_until TEXT,
    hero_until TEXT,
    category_top_until TEXT,
    supports_persian INTEGER NOT NULL DEFAULT 1,
    origin TEXT NOT NULL DEFAULT 'iran',
    languages TEXT NOT NULL DEFAULT 'fa',
    developer TEXT NOT NULL,
    screenshots TEXT NOT NULL DEFAULT '[]',
    owner_tg_id INTEGER,
    pending_edit TEXT,
    edit_needs_review INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL,
    link TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    contact TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT 'iran',
    supports_persian INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    needs_review INTEGER NOT NULL DEFAULT 0,
    review_reasons TEXT NOT NULL DEFAULT '[]',
    priority INTEGER NOT NULL DEFAULT 0,
    screenshots TEXT NOT NULL DEFAULT '[]',
    submitter_tg_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_slug TEXT NOT NULL,
    tg_user_id INTEGER,
    author_name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    reason TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_report_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    evidence_url TEXT NOT NULL DEFAULT '',
    reporter_contact TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    reviewed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_slug TEXT NOT NULL DEFAULT '',
    submission_id INTEGER,
    package TEXT NOT NULL,
    method TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    memo TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    demo INTEGER NOT NULL DEFAULT 1,
    provider_ref TEXT NOT NULL DEFAULT '',
    claimed_at TEXT,
    paid_at TEXT,
    created_at TEXT NOT NULL,
    billing TEXT NOT NULL DEFAULT 'one_off'
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_id INTEGER NOT NULL,
    app_slug TEXT NOT NULL,
    package TEXT NOT NULL,
    stripe_subscription_id TEXT NOT NULL UNIQUE,
    stripe_customer_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'incomplete',
    current_period_end TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    last_invoice_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stripe_events (
    event_id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    input_type TEXT NOT NULL,
    normalized TEXT NOT NULL,
    score INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    result_json TEXT NOT NULL,
    session_hash TEXT NOT NULL DEFAULT '',
    cached INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_helpful (
    review_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (review_id, token_hash)
  );

  CREATE TABLE IF NOT EXISTS trust_counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS store_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category);
  CREATE INDEX IF NOT EXISTS idx_apps_username ON apps(username);
  CREATE INDEX IF NOT EXISTS idx_apps_persian_origin ON apps(supports_persian, origin);
  CREATE INDEX IF NOT EXISTS idx_payments_app ON payments(app_slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_username ON scam_reports(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_username ON submissions(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_slug ON scam_checks(slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_hash ON scam_checks(input_hash, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_session ON scam_checks(session_hash, created_at);
`;

type SqlRow = Record<string, unknown>;

function bool(value: unknown): boolean {
  return value === 1 || value === true;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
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

/** Live facts the green-check computation needs beyond the app row. */
interface SecurityContext {
  /** Confirmed scam-report counts keyed by lowercase username. */
  reportCounts: Map<string, number>;
  catalogUsernames: string[];
}

function rowToApp(row: SqlRow, security: SecurityContext): AppRow {
  const reviewCount = number(row.review_count);
  const reviewAvgRaw = typeof row.review_avg === 'number' ? row.review_avg : null;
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
      descriptionFa: text(row.description_fa),
      descriptionEn: text(row.description_en),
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
  return {
    id: number(row.id),
    slug: text(row.slug),
    nameFa: text(row.name_fa),
    nameEn: text(row.name_en),
    username: text(row.username),
    link: text(row.link),
    category: text(row.category),
    shortFa: text(row.short_fa),
    descriptionFa: text(row.description_fa),
    descriptionEn: text(row.description_en),
    featuresFa: parseStringArray(row.features_fa),
    iconEmoji: text(row.icon_emoji),
    iconColor: text(row.icon_color),
    monthlyUsers: number(row.monthly_users),
    // Approved text reviews drive the displayed rating; the curated
    // seed rating is the fallback until the first review is approved.
    rating: reviewAverage ?? number(row.rating),
    reviewCount,
    reviewAverage,
    upvotes: number(row.upvotes),
    // A subscription-bought badge lapses at verified_until; a null
    // verified_until with verified=1 is a permanent one-off badge.
    verified:
      bool(row.verified) &&
      (!text(row.verified_until) || Date.parse(text(row.verified_until)) > Date.now()),
    verifiedUntil: text(row.verified_until) || null,
    isMiniApp: bool(row.is_miniapp),
    featured: bool(row.featured),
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
    security: securityBadge,
    dataSafety: computeDataSafety(
      {
        nameFa: text(row.name_fa),
        nameEn: text(row.name_en),
        shortFa: text(row.short_fa),
        descriptionFa: text(row.description_fa),
        descriptionEn: text(row.description_en),
        featuresFa: parseStringArray(row.features_fa),
        screenshots,
        isMiniApp: bool(row.is_miniapp),
      },
      securityBadge,
    ),
    greenCheckSteps: securityBadge.steps,
    developerSlug: developerSlugFor(developer),
    // Claimed via the Telegram /my-apps flow = an owner is linked.
    developerVerified: number(row.owner_tg_id) > 0,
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
    authorName: text(row.author_name),
    rating: number(row.rating),
    text: text(row.text),
    status: status === 'pending' || status === 'rejected' ? status : 'approved',
    helpful: number(row.helpful_count),
    createdAt: text(row.created_at),
  };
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
      pkg === 'fast-track'
        ? pkg
        : 'featured',
    method: method === 'ton' ? 'ton' : method === 'stripe' ? 'stripe' : 'stars',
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

export class MiniBazaarStore {
  private db: import('node:sqlite').DatabaseSync;

  constructor(dbPath: string = DB_PATH) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA);
    this.ensureColumns();
    this.seedIfEmpty();
    // Intake-reject counters start when this schema first lands;
    // earlier intake rejects left no stored record.
    this.db
      .prepare("INSERT OR IGNORE INTO store_meta (key, value) VALUES ('intake_counters_since', ?)")
      .run(new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }

  private ensureColumns(): void {
    const addColumnIfMissing = (table: string, column: string, definition: string) => {
      const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as SqlRow[];
      if (!rows.some((row) => text(row.name) === column)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    };

    addColumnIfMissing('apps', 'supports_persian', 'INTEGER NOT NULL DEFAULT 1');
    addColumnIfMissing('apps', 'origin', "TEXT NOT NULL DEFAULT 'iran'");
    addColumnIfMissing('apps', 'featured_until', 'TEXT');
    addColumnIfMissing('apps', 'hero_until', 'TEXT');
    addColumnIfMissing('apps', 'category_top_until', 'TEXT');
    addColumnIfMissing('apps', 'screenshots', "TEXT NOT NULL DEFAULT '[]'");
    addColumnIfMissing('apps', 'description_en', "TEXT NOT NULL DEFAULT ''");
    addColumnIfMissing('apps', 'owner_tg_id', 'INTEGER');
    addColumnIfMissing('apps', 'pending_edit', 'TEXT');
    addColumnIfMissing('apps', 'edit_needs_review', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('apps', 'updated_at', "TEXT NOT NULL DEFAULT ''");
    // Rows that predate updated_at count as last edited at creation time.
    this.db.exec("UPDATE apps SET updated_at = created_at WHERE updated_at = ''");
    addColumnIfMissing('submissions', 'origin', "TEXT NOT NULL DEFAULT 'iran'");
    addColumnIfMissing('submissions', 'supports_persian', 'INTEGER NOT NULL DEFAULT 1');
    addColumnIfMissing('submissions', 'needs_review', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('submissions', 'review_reasons', "TEXT NOT NULL DEFAULT '[]'");
    addColumnIfMissing('submissions', 'priority', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('submissions', 'screenshots', "TEXT NOT NULL DEFAULT '[]'");
    addColumnIfMissing('submissions', 'submitter_tg_id', 'INTEGER');
    addColumnIfMissing('scam_reports', 'category', "TEXT NOT NULL DEFAULT 'other'");
    addColumnIfMissing('payments', 'submission_id', 'INTEGER');
    addColumnIfMissing('payments', 'billing', "TEXT NOT NULL DEFAULT 'one_off'");
    addColumnIfMissing('apps', 'verified_until', 'TEXT');
    addColumnIfMissing('apps', 'bot_verified', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('submissions', 'bot_verified', 'INTEGER NOT NULL DEFAULT 0');

    // Indexes on columns that may have just been added by the migration
    // above (or created by SCHEMA on a fresh DB) — safe to run last.
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_apps_owner ON apps(owner_tg_id);
      CREATE INDEX IF NOT EXISTS idx_reviews_app ON reviews(app_slug, status, created_at);
      CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(app_slug, tg_user_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_app ON subscriptions(app_slug, package);
    `);
  }

  private seedIfEmpty(): void {
    const appCount = this.db.prepare('SELECT COUNT(*) AS count FROM apps').get() as SqlRow;
    if (number(appCount.count) === 0) {
      const insert = this.db.prepare(`
        INSERT INTO apps (
          slug, name_fa, name_en, username, link, category, short_fa,
          description_fa, description_en, features_fa, icon_emoji, icon_color,
          monthly_users, rating, upvotes, verified, is_miniapp, featured, featured_until,
          supports_persian, origin, languages, developer, screenshots, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      this.db.exec('BEGIN');
      try {
        for (const app of SEED_APPS) {
          insert.run(
            app.slug,
            app.nameFa,
            app.nameEn,
            app.username,
            app.link,
            app.category,
            app.shortFa,
            app.descriptionFa,
            app.descriptionEn,
            JSON.stringify(app.featuresFa),
            app.iconEmoji,
            app.iconColor,
            app.monthlyUsers,
            app.rating,
            app.upvotes,
            app.verified ? 1 : 0,
            app.isMiniApp ? 1 : 0,
            app.featured ? 1 : 0,
            app.featuredUntil,
            app.supportsPersian ? 1 : 0,
            app.origin,
            app.languages,
            app.developer,
            JSON.stringify(app.screenshots),
            app.createdAt,
            app.updatedAt,
          );
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }

    const scamCount = this.db.prepare('SELECT COUNT(*) AS count FROM scam_reports').get() as SqlRow;
    if (number(scamCount.count) === 0) {
      const insert = this.db.prepare(
        'INSERT INTO scam_reports (username, reason, created_at) VALUES (?, ?, ?)',
      );
      for (const report of SEED_SCAM_REPORTS) {
        insert.run(normalizeUsername(report.username), report.reason, report.createdAt);
      }
    }
  }

  /**
   * App rows joined with their approved-review aggregate, so rowToApp can
   * derive the displayed rating (review average when reviews exist, the
   * curated seed rating otherwise).
   */
  private static APP_SELECT = `
    SELECT a.*,
      COALESCE(r.review_count, 0) AS review_count,
      r.review_avg AS review_avg
    FROM apps a
    LEFT JOIN (
      SELECT app_slug, COUNT(*) AS review_count, AVG(rating) AS review_avg
      FROM reviews
      WHERE status = 'approved'
      GROUP BY app_slug
    ) r ON r.app_slug = a.slug
  `;

  /** Live green-check inputs: confirmed-report counts + catalog names. */
  private securityContext(): SecurityContext {
    const reportRows = this.db
      .prepare('SELECT lower(username) AS username, COUNT(*) AS count FROM scam_reports GROUP BY lower(username)')
      .all() as SqlRow[];
    const reportCounts = new Map<string, number>();
    for (const row of reportRows) reportCounts.set(text(row.username), number(row.count));
    const catalogRows = this.db.prepare('SELECT username FROM apps').all() as SqlRow[];
    return { reportCounts, catalogUsernames: catalogRows.map((row) => text(row.username)) };
  }

  private allApps(): AppRow[] {
    const rows = this.db.prepare(MiniBazaarStore.APP_SELECT).all() as SqlRow[];
    const security = this.securityContext();
    return rows.map((row) => rowToApp(row, security));
  }

  private appRowBySlug(slug: string): SqlRow | undefined {
    return this.db
      .prepare(`${MiniBazaarStore.APP_SELECT} WHERE a.slug = ?`)
      .get(slug) as SqlRow | undefined;
  }

  listApps(options: { search?: string; category?: string; sort?: SortMode; supportsPersian?: boolean; origin?: 'iran' | 'global' } = {}): AppRow[] {
    const sort = options.sort ?? 'top';
    const search = normalizeSearch(options.search ?? '');
    const category = options.category?.trim();

    let apps = this.allApps();
    if (options.supportsPersian) {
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
          [app.nameFa, app.nameEn, app.username, app.shortFa, app.descriptionFa, app.category, app.developer].join(' '),
        );
        return search.split(' ').every((term) => haystack.includes(term));
      });
    }

    apps.sort((a, b) => {
      if (sort === 'users') return b.monthlyUsers - a.monthlyUsers || b.rating - a.rating;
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
      return slotRank(b) - slotRank(a) || b.rating - a.rating || b.upvotes - a.upvotes || b.monthlyUsers - a.monthlyUsers;
    });
    return apps;
  }

  getApp(slug: string): AppDetail | null {
    const row = this.appRowBySlug(slug);
    if (!row) return null;
    const app = rowToApp(row, this.securityContext());
    const similar = this.listApps({ category: app.category, sort: 'top' })
      .filter((candidate) => candidate.slug !== app.slug)
      .slice(0, 4);
    return { ...app, similar };
  }

  upvoteApp(slug: string): AppRow | null {
    const result = this.db
      .prepare('UPDATE apps SET upvotes = upvotes + 1 WHERE slug = ?')
      .run(slug);
    if (Number(result.changes) === 0) return null;
    const row = this.appRowBySlug(slug);
    return row ? rowToApp(row, this.securityContext()) : null;
  }

  listCategories(supportsPersian = false): CategorySummary[] {
    const rows = this.db
      .prepare(
        supportsPersian
          ? 'SELECT category, COUNT(*) AS count FROM apps WHERE supports_persian = 1 GROUP BY category'
          : 'SELECT category, COUNT(*) AS count FROM apps GROUP BY category',
      )
      .all() as SqlRow[];
    const counts = new Map(rows.map((row) => [text(row.category), number(row.count)]));
    return CATEGORIES.map((category) => ({
      ...category,
      count: counts.get(category.name) ?? 0,
    }));
  }

  createSubmission(
    input: SubmissionInput,
    review: { needsReview: boolean; reviewReasons: string[]; botVerified?: boolean } = {
      needsReview: false,
      reviewReasons: [],
    },
  ): number {
    const result = this.db
      .prepare(`
        INSERT INTO submissions (
          name, username, link, category, description, contact, origin,
          supports_persian, status, needs_review, review_reasons, screenshots,
          submitter_tg_id, bot_verified, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.name,
        normalizeUsername(input.username),
        input.link,
        input.category,
        input.description,
        input.contact,
        input.origin,
        input.supportsPersian ? 1 : 0,
        review.needsReview ? 1 : 0,
        JSON.stringify(review.reviewReasons),
        JSON.stringify(input.screenshots),
        input.submitterTgId,
        review.botVerified ? 1 : 0,
        new Date().toISOString(),
      );
    return Number(result.lastInsertRowid);
  }

  getSubmission(id: number): SubmissionRow | null {
    const row = this.db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) as
      | SqlRow
      | undefined;
    return row ? rowToSubmission(row) : null;
  }

  listSubmissions(status: SubmissionStatus = 'pending'): SubmissionRow[] {
    // Fast-track (priority) submissions lead the review queue; within
    // each group the oldest request is reviewed first.
    const rows = this.db
      .prepare(
        'SELECT * FROM submissions WHERE status = ? ORDER BY priority DESC, created_at ASC, id ASC',
      )
      .all(status) as SqlRow[];
    return rows.map(rowToSubmission);
  }

  setSubmissionStatus(id: number, status: SubmissionStatus): SubmissionRow | null {
    const result = this.db
      .prepare('UPDATE submissions SET status = ? WHERE id = ?')
      .run(status, id);
    if (Number(result.changes) === 0) return null;
    return this.getSubmission(id);
  }

  /** True when the username is already listed or has a live submission. */
  usernameTaken(username: string): boolean {
    const normalized = normalizeUsername(username);
    const appRow = this.db
      .prepare('SELECT id FROM apps WHERE lower(username) = ? LIMIT 1')
      .get(normalized) as SqlRow | undefined;
    if (appRow) return true;
    const submissionRow = this.db
      .prepare(
        "SELECT id FROM submissions WHERE lower(username) = ? AND status IN ('pending', 'approved') LIMIT 1",
      )
      .get(normalized) as SqlRow | undefined;
    return submissionRow !== undefined;
  }

  /** All listed app usernames (for Bot-API re-verification sweeps). */
  listAppUsernames(): string[] {
    const rows = this.db.prepare('SELECT username FROM apps').all() as SqlRow[];
    return rows.map((row) => text(row.username));
  }

  /** Records the latest Bot-API existence result for a listed app. */
  setBotVerified(username: string, verified: boolean): void {
    this.db
      .prepare('UPDATE apps SET bot_verified = ? WHERE lower(username) = ?')
      .run(verified ? 1 : 0, normalizeUsername(username));
  }

  /** True when the username appears in scam_reports (the blocklist). */
  isScamBlocked(username: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM scam_reports WHERE lower(username) = ? LIMIT 1')
      .get(normalizeUsername(username)) as SqlRow | undefined;
    return row !== undefined;
  }

  private uniqueSlugForUsername(username: string): string {
    const base =
      normalizeUsername(username).replace(/_/g, '-').replace(/[^a-z0-9-]/g, '') || 'app';
    let slug = base;
    let suffix = 2;
    while (this.db.prepare('SELECT id FROM apps WHERE slug = ?').get(slug)) {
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
  approveSubmission(id: number): { submission: SubmissionRow; app: AppRow } | null {
    const submission = this.getSubmission(id);
    if (!submission || submission.status !== 'pending') return null;

    const slug = this.uniqueSlugForUsername(submission.username);
    const linkPathSegments = (() => {
      try {
        return new URL(submission.link).pathname.split('/').filter(Boolean).length;
      } catch {
        return 1;
      }
    })();

    this.db.exec('BEGIN');
    try {
      const now = new Date().toISOString();
      this.db
        .prepare(`
          INSERT INTO apps (
            slug, name_fa, name_en, username, link, category, short_fa,
            description_fa, features_fa, icon_emoji, icon_color,
            monthly_users, rating, upvotes, verified, is_miniapp, featured,
            featured_until, supports_persian, origin, languages, developer,
            screenshots, owner_tg_id, bot_verified, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          slug,
          submission.name,
          submission.name,
          submission.username,
          submission.link,
          submission.category,
          submission.description.slice(0, 160),
          submission.description,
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
          submission.supportsPersian ? 1 : 0,
          submission.origin,
          'fa',
          'توسعه‌دهنده مستقل',
          JSON.stringify(submission.screenshots),
          submission.submitterTgId,
          submission.botVerified ? 1 : 0,
          now,
          now,
        );
      this.db.prepare("UPDATE submissions SET status = 'approved' WHERE id = ?").run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    const approved = this.getSubmission(id);
    const app = this.getApp(slug);
    if (!approved || !app) throw new Error('Approved submission could not be reloaded');
    return { submission: approved, app };
  }

  createPayment(input: CreatePaymentInput): PaymentRow {
    const result = this.db
      .prepare(`
        INSERT INTO payments (app_slug, submission_id, package, method, billing, amount, currency, memo, status, demo, provider_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `)
      .run(
        input.appSlug ?? '',
        input.submissionId ?? null,
        input.packageId,
        input.method,
        input.billing ?? 'one_off',
        input.amount,
        input.currency,
        input.memo,
        input.demo ? 1 : 0,
        input.providerRef ?? '',
        new Date().toISOString(),
      );
    const payment = this.getPayment(Number(result.lastInsertRowid));
    if (!payment) throw new Error('Payment could not be created');
    return payment;
  }

  getPayment(id: number): PaymentRow | null {
    const row = this.db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? rowToPayment(row) : null;
  }

  getPaymentByMemo(memo: string): PaymentRow | null {
    const row = this.db
      .prepare('SELECT * FROM payments WHERE memo = ? ORDER BY id DESC LIMIT 1')
      .get(memo) as SqlRow | undefined;
    return row ? rowToPayment(row) : null;
  }

  updatePayment(
    id: number,
    patch: Partial<Pick<PaymentRow, 'status' | 'providerRef' | 'claimedAt' | 'paidAt'>>,
  ): PaymentRow | null {
    const current = this.getPayment(id);
    if (!current) return null;
    const next: PaymentRow = { ...current, ...patch };
    this.db
      .prepare(`
        UPDATE payments
        SET status = ?, provider_ref = ?, claimed_at = ?, paid_at = ?
        WHERE id = ?
      `)
      .run(next.status, next.providerRef, next.claimedAt, next.paidAt, id);
    return this.getPayment(id);
  }

  claimPayment(id: number): PaymentRow | null {
    const payment = this.getPayment(id);
    if (!payment || payment.status !== 'pending') return payment;
    return this.updatePayment(id, { claimedAt: new Date().toISOString() });
  }

  private applyPaidPackage(
    payment: PaymentRow,
    durationDays?: number,
  ): {
    app: AppRow | null;
    submission: SubmissionRow | null;
  } {
    // Fast-track payments target a submission: paid priority moves it to
    // the front of the admin queue. It never approves the submission.
    if (payment.submissionId !== null) {
      this.db
        .prepare('UPDATE submissions SET priority = 1 WHERE id = ?')
        .run(payment.submissionId);
      return { app: null, submission: this.getSubmission(payment.submissionId) };
    }

    const appSlug = payment.appSlug ?? '';
    const days = durationDays ?? 7;
    const subscription = payment.billing === 'subscription';
    // Subscriptions extend from the current expiry so prepaid time is
    // never lost; one-offs keep the historical reset-to-now behavior.
    const expiryFor = (current: string | null): string =>
      subscription
        ? extendExpiryIso(current, days)
        : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    if (payment.packageId === 'featured') {
      const until = expiryFor(this.getApp(appSlug)?.featuredUntil ?? null);
      this.db
        .prepare('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?')
        .run(until, appSlug);
    } else if (payment.packageId === 'verified') {
      if (subscription) {
        const app = this.getApp(appSlug);
        // Never downgrade a permanent one-off badge to a lapsing one.
        if (!(app?.verified && app.verifiedUntil === null)) {
          const until = extendExpiryIso(app?.verifiedUntil ?? null, days);
          this.db
            .prepare('UPDATE apps SET verified = 1, verified_until = ? WHERE slug = ?')
            .run(until, appSlug);
        }
      } else {
        this.db
          .prepare('UPDATE apps SET verified = 1, verified_until = NULL WHERE slug = ?')
          .run(appSlug);
      }
    } else if (payment.packageId === 'hero') {
      const until = expiryFor(this.getApp(appSlug)?.heroUntil ?? null);
      this.db.prepare('UPDATE apps SET hero_until = ? WHERE slug = ?').run(until, appSlug);
    } else if (payment.packageId === 'category-top') {
      const until = expiryFor(this.getApp(appSlug)?.categoryTopUntil ?? null);
      this.db
        .prepare('UPDATE apps SET category_top_until = ? WHERE slug = ?')
        .run(until, appSlug);
    }
    return { app: this.getApp(appSlug), submission: null };
  }

  /** Current premium-slot inventory (active placements vs limits). */
  slotAvailability(): SlotAvailability {
    const nowIso = new Date().toISOString();
    const heroRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM apps WHERE hero_until > ?')
      .get(nowIso) as SqlRow;
    const heroActive = number(heroRow.count);

    const categoryRows = this.db
      .prepare(
        'SELECT category, COUNT(*) AS count FROM apps WHERE category_top_until > ? GROUP BY category',
      )
      .all(nowIso) as SqlRow[];
    const activeByCategory = new Map(
      categoryRows.map((row) => [text(row.category), number(row.count)]),
    );

    return {
      hero: {
        limit: HERO_SLOT_LIMIT,
        active: heroActive,
        remaining: Math.max(0, HERO_SLOT_LIMIT - heroActive),
      },
      categoryTop: {
        limit: CATEGORY_TOP_SLOT_LIMIT,
        byCategory: CATEGORIES.map((category) => {
          const active = activeByCategory.get(category.name) ?? 0;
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
   * True when buying `packageId` for `app` would exceed the slot limit.
   * An app that already holds the slot may renew it. Checked at payment
   * creation time.
   */
  slotFullFor(packageId: PackageId, app: AppRow): boolean {
    const now = Date.now();
    const isActive = (until: string | null) => !!until && Date.parse(until) > now;
    if (packageId === 'hero') {
      if (isActive(app.heroUntil)) return false;
      return this.slotAvailability().hero.remaining <= 0;
    }
    if (packageId === 'category-top') {
      if (isActive(app.categoryTopUntil)) return false;
      const entry = this.slotAvailability().categoryTop.byCategory.find(
        (item) => item.category === app.category,
      );
      return (entry?.remaining ?? 0) <= 0;
    }
    return false;
  }

  /**
   * Marks a pending payment as paid and applies its effect in one
   * transaction (app promotion, premium slot, or submission priority).
   * Idempotent: an already-paid payment returns its current state
   * without re-applying. Returns null for missing or failed payments.
   * Used by demo confirmation, the Telegram Stars webhook, and TON
   * on-chain verification.
   */
  confirmPaidPayment(
    id: number,
    providerRef?: string,
    options?: { durationDays?: number },
  ): { payment: PaymentRow; app: AppRow | null; submission: SubmissionRow | null } | null {
    const payment = this.getPayment(id);
    if (!payment || payment.status === 'failed') return null;
    if (payment.status === 'paid') {
      return {
        payment,
        app: payment.appSlug ? this.getApp(payment.appSlug) : null,
        submission:
          payment.submissionId !== null ? this.getSubmission(payment.submissionId) : null,
      };
    }

    this.db.exec('BEGIN');
    try {
      const paid = this.updatePayment(id, {
        status: 'paid' as PaymentStatus,
        paidAt: new Date().toISOString(),
        ...(providerRef ? { providerRef } : {}),
      });
      if (!paid) throw new Error('Payment disappeared during confirmation');
      const applied = this.applyPaidPackage(paid, options?.durationDays);
      if (paid.submissionId !== null && !applied.submission) {
        throw new Error('Submission disappeared during payment confirmation');
      }
      if (paid.submissionId === null && !applied.app) {
        throw new Error('App disappeared during payment confirmation');
      }
      this.db.exec('COMMIT');
      return { payment: paid, app: applied.app, submission: applied.submission };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  demoConfirmPayment(
    id: number,
  ): { payment: PaymentRow; app: AppRow | null; submission: SubmissionRow | null } | null {
    const payment = this.getPayment(id);
    if (!payment || !payment.demo) return null;
    return this.confirmPaidPayment(id);
  }

  // ---------------------------------------------------------------------
  // Stripe subscriptions. A subscription keeps a promotion alive across
  // monthly renewals: invoice.paid extends the app expiry, and the
  // promotion lapses naturally at current_period_end when payments stop
  // (the same expiry fields one-off packages use, so slot inventory and
  // ranking need no subscription awareness).
  // ---------------------------------------------------------------------

  /** True when this Stripe event was already fully handled. */
  isStripeEventProcessed(eventId: string): boolean {
    const row = this.db
      .prepare('SELECT event_id FROM stripe_events WHERE event_id = ?')
      .get(eventId) as SqlRow | undefined;
    return !!row;
  }

  markStripeEventProcessed(eventId: string, type: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO stripe_events (event_id, type, created_at) VALUES (?, ?, ?)')
      .run(eventId, type, new Date().toISOString());
  }

  createSubscriptionRecord(input: {
    paymentId: number;
    appSlug: string;
    packageId: PackageId;
    stripeSubscriptionId: string;
    stripeCustomerId: string;
    status: SubscriptionStatus;
    currentPeriodEnd: string | null;
  }): SubscriptionRow {
    const existing = this.getSubscriptionByStripeId(input.stripeSubscriptionId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const result = this.db
      .prepare(`
        INSERT INTO subscriptions (payment_id, app_slug, package, stripe_subscription_id, stripe_customer_id, status, current_period_end, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.paymentId,
        input.appSlug,
        input.packageId,
        input.stripeSubscriptionId,
        input.stripeCustomerId,
        input.status,
        input.currentPeriodEnd,
        now,
        now,
      );
    const created = this.getSubscriptionByStripeId(input.stripeSubscriptionId);
    if (!created) throw new Error(`Subscription ${result.lastInsertRowid} could not be created`);
    return created;
  }

  getSubscriptionByStripeId(stripeSubscriptionId: string): SubscriptionRow | null {
    const row = this.db
      .prepare('SELECT * FROM subscriptions WHERE stripe_subscription_id = ?')
      .get(stripeSubscriptionId) as SqlRow | undefined;
    return row ? rowToSubscription(row) : null;
  }

  /** Latest subscription for an app+package in a live state, if any. */
  activeSubscriptionFor(appSlug: string, packageId: PackageId): SubscriptionRow | null {
    const row = this.db
      .prepare(
        "SELECT * FROM subscriptions WHERE app_slug = ? AND package = ? AND status IN ('active', 'past_due') ORDER BY id DESC LIMIT 1",
      )
      .get(appSlug, packageId) as SqlRow | undefined;
    return row ? rowToSubscription(row) : null;
  }

  /** Public status views for every subscription an app ever bought. */
  subscriptionStatusesForApp(appSlug: string): SubscriptionStatusView[] {
    const rows = this.db
      .prepare('SELECT * FROM subscriptions WHERE app_slug = ? ORDER BY id DESC')
      .all(appSlug) as SqlRow[];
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

  updateSubscription(
    id: number,
    patch: Partial<
      Pick<
        SubscriptionRow,
        'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'lastInvoiceId' | 'stripeCustomerId'
      >
    >,
  ): SubscriptionRow | null {
    const row = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as
      | SqlRow
      | undefined;
    if (!row) return null;
    const next: SubscriptionRow = { ...rowToSubscription(row), ...patch };
    this.db
      .prepare(`
        UPDATE subscriptions
        SET status = ?, current_period_end = ?, cancel_at_period_end = ?, last_invoice_id = ?, stripe_customer_id = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        next.status,
        next.currentPeriodEnd,
        next.cancelAtPeriodEnd ? 1 : 0,
        next.lastInvoiceId,
        next.stripeCustomerId,
        new Date().toISOString(),
        id,
      );
    const updated = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as SqlRow;
    return rowToSubscription(updated);
  }

  /** Current promotion expiry for a subscription's package, ISO or null. */
  private subscriptionExpiryFor(sub: SubscriptionRow): string | null {
    const app = this.getApp(sub.appSlug);
    if (!app) return null;
    if (sub.packageId === 'featured') return app.featuredUntil;
    if (sub.packageId === 'hero') return app.heroUntil;
    if (sub.packageId === 'category-top') return app.categoryTopUntil;
    if (sub.packageId === 'verified') return app.verifiedUntil;
    return null;
  }

  private setSubscriptionExpiry(sub: SubscriptionRow, untilIso: string): void {
    if (sub.packageId === 'featured') {
      this.db
        .prepare('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?')
        .run(untilIso, sub.appSlug);
    } else if (sub.packageId === 'hero') {
      this.db.prepare('UPDATE apps SET hero_until = ? WHERE slug = ?').run(untilIso, sub.appSlug);
    } else if (sub.packageId === 'category-top') {
      this.db
        .prepare('UPDATE apps SET category_top_until = ? WHERE slug = ?')
        .run(untilIso, sub.appSlug);
    } else if (sub.packageId === 'verified') {
      const app = this.getApp(sub.appSlug);
      if (app?.verified && app.verifiedUntil === null) return; // permanent badge
      this.db
        .prepare('UPDATE apps SET verified = 1, verified_until = ? WHERE slug = ?')
        .run(untilIso, sub.appSlug);
    }
  }

  /**
   * Applies a paid renewal invoice: extends the promotion to the
   * invoice period end when known (never backwards), otherwise by one
   * period from max(now, current expiry). Idempotent per invoice id.
   * Returns false when the invoice was already applied.
   */
  applySubscriptionRenewal(
    sub: SubscriptionRow,
    invoiceId: string,
    periodEndIso: string | null,
  ): boolean {
    if (invoiceId && sub.lastInvoiceId === invoiceId) return false;
    const current = this.subscriptionExpiryFor(sub);
    const until =
      periodEndIso && (!current || Date.parse(periodEndIso) > Date.parse(current))
        ? periodEndIso
        : extendExpiryIso(current, SUBSCRIPTION_PERIOD_DAYS);
    this.db.exec('BEGIN');
    try {
      this.setSubscriptionExpiry(sub, until);
      this.updateSubscription(sub.id, {
        status: 'active',
        currentPeriodEnd: until,
        lastInvoiceId: invoiceId || sub.lastInvoiceId,
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return true;
  }

  /**
   * Ends a subscription: status canceled and the promotion clamped to
   * the paid period end (it then lapses on its own; slots free up via
   * the existing expiry checks).
   */
  endSubscription(sub: SubscriptionRow, periodEndIso: string | null): void {
    const periodEnd = periodEndIso ?? sub.currentPeriodEnd;
    this.db.exec('BEGIN');
    try {
      if (periodEnd) {
        const current = this.subscriptionExpiryFor(sub);
        if (current && Date.parse(current) > Date.parse(periodEnd)) {
          this.setSubscriptionExpiry(sub, periodEnd);
        }
      }
      this.updateSubscription(sub.id, {
        status: 'canceled',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: periodEnd,
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  checkScam(rawUsername: string): ScamCheckResult {
    const username = normalizeUsername(rawUsername);
    const reportRows = this.db
      .prepare(
        'SELECT reason, category, created_at FROM scam_reports WHERE lower(username) = ? ORDER BY created_at DESC',
      )
      .all(username) as SqlRow[];
    const reports = reportRows.map((row) => ({
      reason: text(row.reason),
      category: text(row.category) || 'other',
      createdAt: text(row.created_at),
    }));

    const appRow = this.db
      .prepare(`${MiniBazaarStore.APP_SELECT} WHERE lower(a.username) = ? LIMIT 1`)
      .get(username) as SqlRow | undefined;
    const app = appRow ? rowToApp(appRow, this.securityContext()) : undefined;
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

    const catalogUsernames = (
      this.db.prepare('SELECT username FROM apps').all() as SqlRow[]
    ).map((row) => text(row.username).toLowerCase());

    const risk = scoreScamRisk({
      username,
      reports,
      app: app
        ? {
            verified: app.verified,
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

    if (reports.length > 0) {
      return {
        ...base,
        status: 'warning',
        messageFa: `برای @${username} گزارش هشدار ثبت شده است: ${reports[0].reason} پیش از پرداخت یا وارد کردن اطلاعات حساس، با احتیاط کامل بررسی کنید.`,
      };
    }

    if (app?.verified) {
      return {
        ...base,
        status: 'verified',
        messageFa: `@${username} در مینی‌بازار به‌عنوان «${app.nameFa}» تأیید شده است. با این حال، همیشه لینک رسمی را از صفحه اپ در مینی‌بازار باز کنید.`,
      };
    }

    if (app) {
      return {
        ...base,
        status: 'warning',
        messageFa: `@${username} با نام «${app.nameFa}» در مینی‌بازار فهرست شده، اما هنوز نشان تأیید ندارد. پیش از پرداخت یا اعتماد کامل، هویت توسعه‌دهنده و لینک رسمی را بررسی کنید.`,
      };
    }

    return {
      ...base,
      status: 'unknown',
      messageFa: `برای @${username} در مینی‌بازار سابقه تأیید یا گزارش کلاهبرداری پیدا نشد. ناشناخته بودن به معنی امن بودن نیست؛ پیش از پرداخت، اطلاعات حساس یا اتصال کیف پول، حتماً بیشتر بررسی کنید.`,
    };
  }

  // -------------------------------------------------------------------
  // Public scam reports + warnings wall
  // -------------------------------------------------------------------

  createScamReportSubmission(input: {
    username: string;
    category: string;
    description: string;
    evidenceUrl: string;
    reporterContact: string;
  }): ScamReportSubmission {
    const result = this.db
      .prepare(
        `INSERT INTO scam_report_submissions
          (username, category, description, evidence_url, reporter_contact, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        normalizeUsername(input.username),
        input.category,
        input.description,
        input.evidenceUrl,
        input.reporterContact,
        new Date().toISOString(),
      );
    const created = this.getScamReportSubmission(Number(result.lastInsertRowid));
    if (!created) throw new Error('Scam report could not be created');
    return created;
  }

  getScamReportSubmission(id: number): ScamReportSubmission | null {
    const row = this.db
      .prepare('SELECT * FROM scam_report_submissions WHERE id = ?')
      .get(id) as SqlRow | undefined;
    return row ? rowToScamReportSubmission(row) : null;
  }

  listScamReportSubmissions(status: ScamReportStatus): ScamReportSubmission[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM scam_report_submissions WHERE status = ? ORDER BY created_at DESC LIMIT 200',
      )
      .all(status) as SqlRow[];
    return rows.map(rowToScamReportSubmission);
  }

  /**
   * Approving a report publishes it to the blocklist (scam_reports) so
   * scam-check and the warnings wall pick it up immediately. The
   * blocklist reason is the report description, trimmed for display.
   */
  approveScamReportSubmission(id: number): ScamReportSubmission | null {
    const submission = this.getScamReportSubmission(id);
    if (!submission || submission.status !== 'pending') return null;
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO scam_reports (username, reason, category, created_at) VALUES (?, ?, ?, ?)')
        .run(submission.username, submission.description.slice(0, 300), submission.category, now);
      this.db
        .prepare("UPDATE scam_report_submissions SET status = 'approved', reviewed_at = ? WHERE id = ?")
        .run(now, id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.getScamReportSubmission(id);
  }

  rejectScamReportSubmission(id: number): ScamReportSubmission | null {
    const submission = this.getScamReportSubmission(id);
    if (!submission || submission.status !== 'pending') return null;
    this.db
      .prepare("UPDATE scam_report_submissions SET status = 'rejected', reviewed_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    return this.getScamReportSubmission(id);
  }

  /**
   * Confirmed blocklist entries for the public warnings wall, newest
   * first, one row per username with its total report count. Seeded
   * demo entries are excluded — they exist only as check examples.
   */
  listScamWarnings(limit = 30): ScamWarning[] {
    const rows = this.db
      .prepare(
        `SELECT username, category, reason, created_at,
                (SELECT COUNT(*) FROM scam_reports s2 WHERE lower(s2.username) = lower(s.username)) AS report_count
         FROM scam_reports s
         ORDER BY created_at DESC
         LIMIT 200`,
      )
      .all() as SqlRow[];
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

  createReview(input: CreateReviewInput): ReviewRow {
    const result = this.db
      .prepare(`
        INSERT INTO reviews (app_slug, tg_user_id, author_name, rating, text, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.appSlug,
        input.tgUserId,
        input.authorName,
        input.rating,
        input.text,
        input.status,
        new Date().toISOString(),
      );
    const review = this.getReview(Number(result.lastInsertRowid));
    if (!review) throw new Error('Review could not be created');
    return review;
  }

  getReview(id: number): ReviewRow | null {
    const row = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM review_helpful h WHERE h.review_id = r.id) AS helpful_count
         FROM reviews r WHERE r.id = ?`,
      )
      .get(id) as SqlRow | undefined;
    return row ? rowToReview(row) : null;
  }

  /** Approved reviews for an app, newest first, with the rating aggregate. */
  listAppReviews(slug: string): { reviews: ReviewRow[]; count: number; average: number | null } {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM review_helpful h WHERE h.review_id = r.id) AS helpful_count
         FROM reviews r
         WHERE r.app_slug = ? AND r.status = 'approved'
         ORDER BY r.created_at DESC, r.id DESC`,
      )
      .all(slug) as SqlRow[];
    const reviews = rows.map(rowToReview);
    const average =
      reviews.length > 0
        ? round1(reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length)
        : null;
    return { reviews, count: reviews.length, average };
  }

  listReviewsByStatus(status: ReviewStatus): ReviewRow[] {
    const rows = this.db
      .prepare('SELECT * FROM reviews WHERE status = ? ORDER BY created_at ASC, id ASC')
      .all(status) as SqlRow[];
    return rows.map(rowToReview);
  }

  /** True when this Telegram user already reviewed the app (any status). */
  hasReviewFromUser(slug: string, tgUserId: number): boolean {
    const row = this.db
      .prepare(
        "SELECT id FROM reviews WHERE app_slug = ? AND tg_user_id = ? AND status != 'rejected' LIMIT 1",
      )
      .get(slug, tgUserId) as SqlRow | undefined;
    return row !== undefined;
  }

  setReviewStatus(id: number, status: ReviewStatus): ReviewRow | null {
    const result = this.db
      .prepare('UPDATE reviews SET status = ? WHERE id = ?')
      .run(status, id);
    if (Number(result.changes) === 0) return null;
    return this.getReview(id);
  }

  // -------------------------------------------------------------------
  // Developer self-management + admin edit review
  // -------------------------------------------------------------------

  getAppOwnerView(slug: string): AppOwnerView | null {
    const row = this.appRowBySlug(slug);
    return row ? rowToOwnerView(row, this.securityContext()) : null;
  }

  listAppsByOwner(tgUserId: number): AppOwnerView[] {
    const rows = this.db
      .prepare(`${MiniBazaarStore.APP_SELECT} WHERE a.owner_tg_id = ? ORDER BY a.created_at DESC`)
      .all(tgUserId) as SqlRow[];
    const security = this.securityContext();
    return rows.map((row) => rowToOwnerView(row, security));
  }

  /** Apps with a developer edit waiting for admin review, oldest first. */
  listPendingEdits(): AppOwnerView[] {
    const rows = this.db
      .prepare(
        `${MiniBazaarStore.APP_SELECT} WHERE a.pending_edit IS NOT NULL ORDER BY a.updated_at ASC`,
      )
      .all() as SqlRow[];
    const security = this.securityContext();
    return rows.map((row) => rowToOwnerView(row, security));
  }

  /**
   * Applies a content edit to a live listing and stamps updated_at.
   * Only the editable fields are touched; username/link never change.
   */
  applyAppEdit(slug: string, edit: Omit<PendingEdit, 'reviewReasons' | 'submittedAt'>): AppOwnerView | null {
    const current = this.getAppOwnerView(slug);
    if (!current) return null;
    this.db
      .prepare(`
        UPDATE apps
        SET description_fa = ?, description_en = ?, category = ?, screenshots = ?,
            pending_edit = NULL, edit_needs_review = 0, updated_at = ?
        WHERE slug = ?
      `)
      .run(
        edit.descriptionFa ?? current.descriptionFa,
        edit.descriptionEn ?? current.descriptionEn,
        edit.category ?? current.category,
        JSON.stringify(edit.screenshots ?? current.screenshots),
        new Date().toISOString(),
        slug,
      );
    return this.getAppOwnerView(slug);
  }

  /** Stores a flagged developer edit without touching the live listing. */
  setPendingEdit(slug: string, edit: PendingEdit): AppOwnerView | null {
    const result = this.db
      .prepare('UPDATE apps SET pending_edit = ?, edit_needs_review = 1 WHERE slug = ?')
      .run(JSON.stringify(edit), slug);
    if (Number(result.changes) === 0) return null;
    return this.getAppOwnerView(slug);
  }

  /** Discards a pending developer edit; the live listing is unchanged. */
  clearPendingEdit(slug: string): AppOwnerView | null {
    const result = this.db
      .prepare('UPDATE apps SET pending_edit = NULL, edit_needs_review = 0 WHERE slug = ?')
      .run(slug);
    if (Number(result.changes) === 0) return null;
    return this.getAppOwnerView(slug);
  }

  // -------------------------------------------------------------------
  // Scam-check v2: check log, cache, stats, related checks
  // -------------------------------------------------------------------

  /** Catalog facts for the v2 engine (name = Persian display name). */
  catalogEntryFacts(): CatalogEntryFacts[] {
    return this.allApps().map((app) => ({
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
  isWalletBlocklisted(normalized: string, inputType: ScamCheckInputType): boolean {
    const caseInsensitive =
      inputType === 'wallet-evm' || (inputType === 'wallet-ton' && normalized.includes(':'));
    const row = caseInsensitive
      ? (this.db
          .prepare('SELECT id FROM scam_reports WHERE lower(username) = ? LIMIT 1')
          .get(normalized.toLowerCase()) as SqlRow | undefined)
      : (this.db
          .prepare('SELECT id FROM scam_reports WHERE username = ? LIMIT 1')
          .get(normalized) as SqlRow | undefined);
    return row !== undefined;
  }

  private confirmedReportCount(username: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM scam_reports WHERE lower(username) = ?')
      .get(username.toLowerCase()) as SqlRow;
    return number(row.count);
  }

  /**
   * Co-checked inputs for "users also checked": other inputs checked
   * under the same anonymous session token; when no session history
   * exists and the input matched a catalog app, checks of other apps
   * in the same category. Empty when neither applies.
   */
  relatedChecksFor(slug: string, sessionHash: string, catalogSlug: string | null): RelatedCheck[] {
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
          verdict:
            verdict === 'safe' || verdict === 'caution' || verdict === 'danger' ? verdict : 'unknown',
        });
        if (related.length >= 5) break;
      }
      return related;
    };

    if (sessionHash) {
      const rows = this.db
        .prepare(
          'SELECT slug, normalized, verdict FROM scam_checks WHERE session_hash = ? ORDER BY created_at DESC, id DESC LIMIT 50',
        )
        .all(sessionHash) as SqlRow[];
      const related = collect(rows);
      if (related.length > 0) return related;
    }

    if (catalogSlug) {
      const app = this.getApp(catalogSlug);
      if (app) {
        const siblingSlugs = this.listApps({ category: app.category })
          .filter((sibling) => sibling.slug !== catalogSlug)
          .map((sibling) => sibling.slug);
        if (siblingSlugs.length > 0) {
          const placeholders = siblingSlugs.map(() => '?').join(', ');
          const rows = this.db
            .prepare(
              `SELECT slug, normalized, verdict FROM scam_checks WHERE slug IN (${placeholders}) ORDER BY created_at DESC, id DESC LIMIT 50`,
            )
            .all(...siblingSlugs) as SqlRow[];
          return collect(rows);
        }
      }
    }
    return [];
  }

  private recordScamCheck(input: {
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
  }): void {
    this.db
      .prepare(
        `INSERT INTO scam_checks
          (slug, input_hash, input_type, normalized, score, verdict, result_json, session_hash, cached, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.slug,
        input.inputHash,
        input.inputType,
        input.normalized,
        input.score,
        input.verdict,
        input.resultJson,
        input.sessionHash,
        input.cached ? 1 : 0,
        input.createdAt,
      );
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
        `${preliminary.inputType}:${preliminary.normalized}${preliminary.homoglyph ? ':homoglyph' : ''}`,
      )
      .digest('hex');

    const telegramUsername =
      preliminary.inputType === 'telegram' ? preliminary.normalized : null;
    const hasConfirmedReport =
      telegramUsername !== null && this.confirmedReportCount(telegramUsername) > 0;

    if (!hasConfirmedReport) {
      // Cache expiry is anchored to the last real (non-cached)
      // assessment so cache hits cannot extend the window forever.
      const cachedRow = this.db
        .prepare(
          'SELECT result_json, slug, input_type, normalized, score, verdict, created_at FROM scam_checks WHERE input_hash = ? AND cached = 0 ORDER BY created_at DESC, id DESC LIMIT 1',
        )
        .get(inputHash) as SqlRow | undefined;
      if (cachedRow) {
        const cachedAt = Date.parse(text(cachedRow.created_at));
        if (Number.isFinite(cachedAt) && now - cachedAt < 60 * 60 * 1000) {
          const response = JSON.parse(text(cachedRow.result_json)) as ScamCheckResponse;
          response.checkedAt = checkedAt;
          response.relatedChecks = this.relatedChecksFor(
            response.slug,
            sessionHash,
            response.catalogMatch?.slug ?? null,
          );
          this.recordScamCheck({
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

    const assessment = await assessScamCheck(rawInput, {
      catalog: this.catalogEntryFacts(),
      legacyCheck: (username) => {
        const legacy = this.checkScam(username);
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

    const response = this.buildScamCheckResponse(assessment, sessionHash);
    this.recordScamCheck({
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
  private buildScamCheckResponse(
    assessment: Awaited<ReturnType<typeof assessScamCheck>>,
    sessionHash: string,
  ): ScamCheckResponse {
    const relatedChecks = this.relatedChecksFor(
      assessment.slug,
      sessionHash,
      assessment.catalogMatch?.slug ?? null,
    );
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
    if (assessment.parsed.inputType === 'telegram' && !assessment.parsed.homoglyph) {
      const legacy = this.checkScam(assessment.normalized);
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
    const level: ScamCheckResponse['level'] =
      assessment.verdict === 'safe'
        ? 'safe'
        : assessment.verdict === 'danger'
          ? walletBlocklisted
            ? 'confirmed-scam'
            : 'high'
          : 'medium';
    const messageFa =
      assessment.verdict === 'danger'
        ? 'این ورودی نشانه‌های جدی کلاهبرداری دارد. از پرداخت، اتصال کیف پول یا وارد کردن اطلاعات حساس خودداری کنید.'
        : assessment.verdict === 'safe'
          ? 'این ورودی با یک منبع رسمی شناخته‌شده مطابقت دارد. با این حال همیشه نشانی را خودتان بررسی کنید.'
          : assessment.verdict === 'caution'
            ? 'این ورودی تأیید نشده است و نشانه‌هایی از ریسک دارد. پیش از پرداخت یا اتصال کیف پول با احتیاط کامل بررسی کنید.'
            : 'درباره این ورودی اطلاعات کافی برای قضاوت وجود ندارد. ناشناخته بودن به معنی امن بودن نیست.';
    return {
      ...base,
      status: assessment.verdict === 'safe' ? 'verified' : assessment.verdict === 'danger' ? 'warning' : 'unknown',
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
  getScamCheckBySlug(slug: string): ScamCheckResponse | null {
    const lookup = (candidate: string): SqlRow | undefined =>
      this.db
        .prepare('SELECT result_json, session_hash FROM scam_checks WHERE slug = ? ORDER BY created_at DESC, id DESC LIMIT 1')
        .get(candidate) as SqlRow | undefined;

    let row = lookup(slug);
    if (!row) {
      const appRow = this.db
        .prepare('SELECT slug FROM apps WHERE lower(username) = ? LIMIT 1')
        .get(slug.toLowerCase()) as SqlRow | undefined;
      if (appRow) row = lookup(text(appRow.slug));
    }
    if (!row) return null;
    const response = JSON.parse(text(row.result_json)) as ScamCheckResponse;
    response.relatedChecks = this.relatedChecksFor(
      response.slug,
      text(row.session_hash),
      response.catalogMatch?.slug ?? null,
    );
    return response;
  }

  /** Increments a persistent trust counter (intake rejects etc.). */
  bumpIntakeCounter(key: string): void {
    this.db
      .prepare(
        'INSERT INTO trust_counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1',
      )
      .run(key);
  }

  private intakeCounter(key: string): number {
    const row = this.db.prepare('SELECT value FROM trust_counters WHERE key = ?').get(key) as
      | SqlRow
      | undefined;
    return row ? number(row.value) : 0;
  }

  /** GET /api/scam-stats + /api/trust-stats payload. */
  scamStats(): ScamStats {
    const checksRun = number(
      (this.db.prepare('SELECT COUNT(*) AS count FROM scam_checks').get() as SqlRow).count,
    );
    const flaggedRows = this.db
      .prepare(
        "SELECT slug, normalized, verdict, created_at FROM scam_checks WHERE verdict = 'danger' AND input_type != 'unknown' ORDER BY created_at DESC, id DESC LIMIT 200",
      )
      .all() as SqlRow[];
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
        verdict: 'danger',
        checkedAt: text(row.created_at),
      });
      if (recentlyFlagged.length >= 20) break;
    }

    const reportsReceived = number(
      (this.db.prepare('SELECT COUNT(*) AS count FROM scam_report_submissions').get() as SqlRow).count,
    );
    const reportsConfirmed = number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS count FROM scam_reports WHERE lower(username) NOT IN ('example_scam_bot', 'fake_prize_claim')",
          )
          .get() as SqlRow
      ).count,
    );
    const submissionsTotal = number(
      (this.db.prepare('SELECT COUNT(*) AS count FROM submissions').get() as SqlRow).count,
    );
    const submissionsRejected = number(
      (this.db.prepare("SELECT COUNT(*) AS count FROM submissions WHERE status = 'rejected'").get() as SqlRow).count,
    );
    const blocklistedRow = this.db
      .prepare('SELECT lower(username) AS username FROM scam_reports GROUP BY lower(username)')
      .all() as SqlRow[];
    const blocklistedCount = blocklistedRow.filter(
      (row) => !DEMO_SCAM_USERNAMES.has(text(row.username)),
    ).length;
    const intakeScamRejected = this.intakeCounter('intake_scam_rejected');

    const apps = this.allApps();
    const sinceRow = this.db
      .prepare("SELECT value FROM store_meta WHERE key = 'intake_counters_since'")
      .get() as SqlRow | undefined;

    const scamsFlagged = number(
      (
        this.db
          .prepare(
            "SELECT COUNT(DISTINCT slug) AS count FROM scam_checks WHERE verdict = 'danger' AND input_type != 'unknown' AND lower(normalized) NOT IN ('example_scam_bot', 'fake_prize_claim')",
          )
          .get() as SqlRow
      ).count,
    );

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
      intakeCountersSince: sinceRow ? text(sinceRow.value) : new Date().toISOString(),
    };
  }

  // -------------------------------------------------------------------
  // Review helpful votes + developer pages
  // -------------------------------------------------------------------

  /**
   * Records one helpful vote per anonymous client token. Returns the
   * new count, or null when the review does not exist / is not
   * publicly approved.
   */
  voteReviewHelpful(
    reviewId: number,
    tokenHash: string,
  ): { helpful: number; alreadyVoted: boolean } | null {
    const review = this.getReview(reviewId);
    if (!review || review.status !== 'approved') return null;
    const result = this.db
      .prepare('INSERT OR IGNORE INTO review_helpful (review_id, token_hash, created_at) VALUES (?, ?, ?)')
      .run(reviewId, tokenHash, new Date().toISOString());
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM review_helpful WHERE review_id = ?')
      .get(reviewId) as SqlRow;
    return { helpful: number(countRow.count), alreadyVoted: Number(result.changes) === 0 };
  }

  /**
   * Developer page by slug. Linkage comes from apps.developer (the
   * display name stored on each listing); `verified` means at least
   * one app is claimed via the Telegram /my-apps flow
   * (apps.owner_tg_id, set from the submission's submitter_tg_id at
   * approval). Generic placeholder names have no page.
   */
  getDeveloper(slug: string): DeveloperProfile | null {
    const apps = this.allApps().filter((app) => app.developerSlug === slug);
    if (apps.length === 0) return null;
    const sorted = [...apps].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const isGeneric = GENERIC_DEVELOPER_NAMES.has(sorted[0].developer.trim().toLowerCase());
    return {
      slug,
      name: sorted[0].developer,
      // A generic placeholder page is never "verified": claiming one
      // app must not verify every stranger sharing the placeholder.
      verified: !isGeneric && apps.some((app) => app.developerVerified),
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
      })),
      joinedAt: sorted[0].createdAt,
    };
  }

  stats(): MarketplaceStats {
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) AS apps,
          COUNT(DISTINCT category) AS categories,
          COALESCE(SUM(monthly_users), 0) AS total_users,
          COALESCE(SUM(CASE WHEN supports_persian = 1 THEN 1 ELSE 0 END), 0) AS persian_apps,
          COALESCE(SUM(CASE WHEN origin = 'iran' THEN 1 ELSE 0 END), 0) AS iran_apps,
          COALESCE(SUM(CASE WHEN origin = 'global' THEN 1 ELSE 0 END), 0) AS global_apps
        FROM apps
      `)
      .get() as SqlRow;
    return {
      apps: number(row.apps),
      categories: number(row.categories),
      totalUsers: number(row.total_users),
      persianApps: number(row.persian_apps),
      iranApps: number(row.iran_apps),
      globalApps: number(row.global_apps),
    };
  }
}

export function createStore(dbPath?: string): MiniBazaarStore {
  return new MiniBazaarStore(dbPath);
}
