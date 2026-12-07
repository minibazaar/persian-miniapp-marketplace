import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES } from './categories.js';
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
  SortMode,
  SubmissionInput,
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
    app_slug TEXT NOT NULL,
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
  return {
    id: number(row.id),
    appSlug: text(row.app_slug),
    packageId: pkg === 'verified' || pkg === 'free' ? pkg : 'featured',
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
    addColumnIfMissing('submissions', 'origin', "TEXT NOT NULL DEFAULT 'iran'");
    addColumnIfMissing('submissions', 'supports_persian', 'INTEGER NOT NULL DEFAULT 1');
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
      const featuredRank = (app: AppRow) =>
        app.featured && (!app.featuredUntil || Date.parse(app.featuredUntil) > now) ? 1 : 0;
      return featuredRank(b) - featuredRank(a) || b.rating - a.rating || b.upvotes - a.upvotes || b.monthlyUsers - a.monthlyUsers;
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

  createSubmission(input: SubmissionInput): number {
    const result = this.db
      .prepare(`
        INSERT INTO submissions (name, username, link, category, description, contact, origin, supports_persian, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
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
        new Date().toISOString(),
      );
    return Number(result.lastInsertRowid);
  }

  createPayment(input: CreatePaymentInput): PaymentRow {
    const result = this.db
      .prepare(`
        INSERT INTO payments (app_slug, package, method, amount, currency, memo, status, demo, provider_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `)
      .run(
        input.appSlug,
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

  private applyPaidPackage(payment: PaymentRow): AppRow | null {
    if (payment.packageId === 'featured') {
      const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      this.db
        .prepare('UPDATE apps SET featured = 1, featured_until = ? WHERE slug = ?')
        .run(until, payment.appSlug);
    } else if (payment.packageId === 'verified') {
      this.db.prepare('UPDATE apps SET verified = 1 WHERE slug = ?').run(payment.appSlug);
    }
    const detail = this.getApp(payment.appSlug);
    return detail;
  }

  demoConfirmPayment(id: number): { payment: PaymentRow; app: AppRow } | null {
    const payment = this.getPayment(id);
    if (!payment || !payment.demo || payment.status === 'failed') return null;
    if (payment.status === 'paid') {
      const app = this.getApp(payment.appSlug);
      return app ? { payment, app } : null;
    }

    this.db.exec('BEGIN');
    try {
      const paid = this.updatePayment(id, {
        status: 'paid' as PaymentStatus,
        paidAt: new Date().toISOString(),
      });
      if (!paid) throw new Error('Payment disappeared during confirmation');
      const app = this.applyPaidPackage(paid);
      if (!app) throw new Error('App disappeared during payment confirmation');
      this.db.exec('COMMIT');
      return { payment: paid, app };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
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
