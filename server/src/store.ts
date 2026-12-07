import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES } from './categories.js';
import { CATEGORY_TOP_SLOT_LIMIT, HERO_SLOT_LIMIT } from './packages.js';
import { SEED_APPS, SEED_SCAM_REPORTS } from './seed.js';
import type {
  AppDetail,
  AppRow,
  CategorySummary,
  CreatePaymentInput,
  MarketplaceStats,
  PackageId,
  PaymentRow,
  PaymentStatus,
  ScamCheckResult,
  SlotAvailability,
  SortMode,
  SubmissionInput,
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
    created_at TEXT NOT NULL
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
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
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
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category);
  CREATE INDEX IF NOT EXISTS idx_apps_username ON apps(username);
  CREATE INDEX IF NOT EXISTS idx_apps_persian_origin ON apps(supports_persian, origin);
  CREATE INDEX IF NOT EXISTS idx_payments_app ON payments(app_slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_username ON scam_reports(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_username ON submissions(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status, created_at);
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

function parseFeatures(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function rowToApp(row: SqlRow): AppRow {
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
    featuresFa: parseFeatures(row.features_fa),
    iconEmoji: text(row.icon_emoji),
    iconColor: text(row.icon_color),
    monthlyUsers: number(row.monthly_users),
    rating: number(row.rating),
    upvotes: number(row.upvotes),
    verified: bool(row.verified),
    isMiniApp: bool(row.is_miniapp),
    featured: bool(row.featured),
    featuredUntil: text(row.featured_until) || null,
    heroUntil: text(row.hero_until) || null,
    categoryTopUntil: text(row.category_top_until) || null,
    supportsPersian: bool(row.supports_persian),
    origin: text(row.origin) === 'global' ? 'global' : 'iran',
    languages: text(row.languages),
    developer: text(row.developer),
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
    method: method === 'ton' ? 'ton' : 'stars',
    amount: number(row.amount),
    currency: text(row.currency) === 'TON' ? 'TON' : 'XTR',
    memo: text(row.memo),
    status: status === 'paid' || status === 'failed' ? status : 'pending',
    demo: bool(row.demo),
    providerRef: text(row.provider_ref),
    claimedAt: text(row.claimed_at) || null,
    paidAt: text(row.paid_at) || null,
    createdAt: text(row.created_at),
  };
}

function rowToSubmission(row: SqlRow): SubmissionRow {
  const status = text(row.status);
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
    status: status === 'approved' || status === 'rejected' ? status : 'pending',
    needsReview: bool(row.needs_review),
    reviewReasons: parseFeatures(row.review_reasons),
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

  constructor() {
    mkdirSync(DATA_DIR, { recursive: true });
    this.db = new DatabaseSync(DB_PATH);
    this.db.exec(SCHEMA);
    this.ensureColumns();
    this.seedIfEmpty();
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
    addColumnIfMissing('submissions', 'origin', "TEXT NOT NULL DEFAULT 'iran'");
    addColumnIfMissing('submissions', 'supports_persian', 'INTEGER NOT NULL DEFAULT 1');
    addColumnIfMissing('submissions', 'needs_review', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('submissions', 'review_reasons', "TEXT NOT NULL DEFAULT '[]'");
    addColumnIfMissing('submissions', 'priority', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing('payments', 'submission_id', 'INTEGER');
  }

  private seedIfEmpty(): void {
    const appCount = this.db.prepare('SELECT COUNT(*) AS count FROM apps').get() as SqlRow;
    if (number(appCount.count) === 0) {
      const insert = this.db.prepare(`
        INSERT INTO apps (
          slug, name_fa, name_en, username, link, category, short_fa,
          description_fa, features_fa, icon_emoji, icon_color,
          monthly_users, rating, upvotes, verified, is_miniapp, featured, featured_until,
          supports_persian, origin, languages, developer, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            app.createdAt,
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

  private allApps(): AppRow[] {
    const rows = this.db.prepare('SELECT * FROM apps').all() as SqlRow[];
    return rows.map(rowToApp);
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
    const row = this.db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug) as SqlRow | undefined;
    if (!row) return null;
    const app = rowToApp(row);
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
    const row = this.db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug) as SqlRow | undefined;
    return row ? rowToApp(row) : null;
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
    review: { needsReview: boolean; reviewReasons: string[] } = {
      needsReview: false,
      reviewReasons: [],
    },
  ): number {
    const result = this.db
      .prepare(`
        INSERT INTO submissions (
          name, username, link, category, description, contact, origin,
          supports_persian, status, needs_review, review_reasons, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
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
      this.db
        .prepare(`
          INSERT INTO apps (
            slug, name_fa, name_en, username, link, category, short_fa,
            description_fa, features_fa, icon_emoji, icon_color,
            monthly_users, rating, upvotes, verified, is_miniapp, featured,
            featured_until, supports_persian, origin, languages, developer,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          new Date().toISOString(),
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
        INSERT INTO payments (app_slug, submission_id, package, method, amount, currency, memo, status, demo, provider_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `)
      .run(
        input.appSlug ?? '',
        input.submissionId ?? null,
        input.packageId,
        input.method,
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

  private applyPaidPackage(payment: PaymentRow): {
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
    if (payment.packageId === 'featured') {
      const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      this.db
        .prepare('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?')
        .run(until, appSlug);
    } else if (payment.packageId === 'verified') {
      this.db.prepare('UPDATE apps SET verified = 1 WHERE slug = ?').run(appSlug);
    } else if (payment.packageId === 'hero') {
      const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      this.db.prepare('UPDATE apps SET hero_until = ? WHERE slug = ?').run(until, appSlug);
    } else if (payment.packageId === 'category-top') {
      const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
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
      const applied = this.applyPaidPackage(paid);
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

  checkScam(rawUsername: string): ScamCheckResult {
    const username = normalizeUsername(rawUsername);
    const report = this.db
      .prepare('SELECT reason FROM scam_reports WHERE lower(username) = ? ORDER BY created_at DESC LIMIT 1')
      .get(username) as SqlRow | undefined;

    const appRow = this.db
      .prepare('SELECT * FROM apps WHERE lower(username) = ? LIMIT 1')
      .get(username) as SqlRow | undefined;
    const app = appRow ? rowToApp(appRow) : undefined;
    const appSummary = app
      ? {
          slug: app.slug,
          nameFa: app.nameFa,
          username: app.username,
          verified: app.verified,
          isMiniApp: app.isMiniApp,
          supportsPersian: app.supportsPersian,
          origin: app.origin,
        }
      : undefined;

    if (report) {
      return {
        status: 'warning',
        username,
        app: appSummary,
        messageFa: `برای @${username} گزارش هشدار ثبت شده است: ${text(report.reason)} پیش از پرداخت یا وارد کردن اطلاعات حساس، با احتیاط کامل بررسی کنید.`,
      };
    }

    if (app?.verified) {
      return {
        status: 'verified',
        username,
        app: appSummary,
        messageFa: `@${username} در مینی‌بازار به‌عنوان «${app.nameFa}» تأیید شده است. با این حال، همیشه لینک رسمی را از صفحه اپ در مینی‌بازار باز کنید.`,
      };
    }

    if (app) {
      return {
        status: 'warning',
        username,
        app: appSummary,
        messageFa: `@${username} با نام «${app.nameFa}» در مینی‌بازار فهرست شده، اما هنوز نشان تأیید ندارد. پیش از پرداخت یا اعتماد کامل، هویت توسعه‌دهنده و لینک رسمی را بررسی کنید.`,
      };
    }

    return {
      status: 'unknown',
      username,
      messageFa: `برای @${username} در مینی‌بازار سابقه تأیید یا گزارش کلاهبرداری پیدا نشد. ناشناخته بودن به معنی امن بودن نیست؛ پیش از پرداخت، اطلاعات حساس یا اتصال کیف پول، حتماً بیشتر بررسی کنید.`,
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

export function createStore(): MiniBazaarStore {
  return new MiniBazaarStore();
}
