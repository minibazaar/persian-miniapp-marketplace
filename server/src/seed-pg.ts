import type { Db } from './db.js';
import { appShortNameFromLink } from './app-profile.js';

/**
 * Seeds PostgreSQL from a live-API snapshot (server/data/live-snapshot.json,
 * produced by scripts/snapshot-live.ts). Idempotent: apps upsert by
 * slug, reviews insert only when the app has none, counters are set
 * (not incremented) so re-runs converge to the snapshot state.
 *
 * Run after the store has initialized the schema (createStore in pg
 * mode seeds SEED_APPS on an empty DB; this syncs live state —
 * bot_verified flags, upvotes, premium expiries, ratings — on top).
 */

export interface SnapshotApp {
  slug: string;
  nameFa: string;
  nameEn: string;
  username: string;
  link: string;
  category: string;
  shortFa: string;
  /** English short line (absent in snapshots taken before it landed). */
  shortEn?: string;
  descriptionFa: string;
  descriptionEn: string;
  featuresFa: string[];
  iconEmoji: string;
  iconColor: string;
  monthlyUsers: number;
  rating: number;
  upvotes: number;
  verified: boolean;
  verifiedUntil: string | null;
  isMiniApp: boolean;
  featured: boolean;
  /** Editor's Choice pick (absent in older snapshots). */
  editorChoice?: boolean;
  /** Useful Mini Apps pick (absent in older snapshots). */
  usefulPick?: boolean;
  /** Priority Review queue flag (absent in older snapshots). */
  priorityReview?: boolean;
  featuredUntil: string | null;
  heroUntil: string | null;
  categoryTopUntil: string | null;
  supportsPersian: boolean;
  origin: string;
  languages: string;
  developer: string;
  screenshots: string[];
  createdAt: string;
  updatedAt: string;
  /** Profile enrichment (absent in snapshots taken before it landed). */
  releaseDate?: string | null;
  lastUpdatedAt?: string;
  developerName?: string | null;
  officialWebsite?: string | null;
  introVideoUrl?: string | null;
  appShortName?: string | null;
  security?: { steps?: Array<{ key: string; passed: boolean }> };
}

export interface SnapshotReview {
  authorName: string;
  rating: number;
  text: string;
  helpful?: number;
  createdAt: string;
}

export interface LiveSnapshot {
  capturedAt: string;
  source: string;
  apps: SnapshotApp[];
  reviews: Record<string, SnapshotReview[]>;
  trustStats: {
    appsScreened: number;
    scamsRejected: number;
    intakeCountersSince: string;
  };
  scamWarnings: Array<{ username: string; category: string; reason: string; createdAt: string }>;
}

export interface SeedReport {
  appsUpserted: number;
  appsInserted: number;
  reviewsInserted: number;
  warningsInserted: number;
  intakeScamRejected: number;
}

function botVerifiedOf(app: SnapshotApp): number {
  const step = app.security?.steps?.find((s) => s.key === 'bot_verified');
  return step?.passed ? 1 : 0;
}

const APP_COLUMNS = [
  'slug', 'name_fa', 'name_en', 'username', 'link', 'category', 'short_fa', 'short_en',
  'description_fa', 'description_en', 'features_fa', 'icon_emoji', 'icon_color',
  'monthly_users', 'rating', 'upvotes', 'verified', 'verified_until', 'bot_verified',
  'is_miniapp', 'featured', 'editor_choice', 'useful_pick', 'priority_review', 'featured_until', 'hero_until', 'category_top_until',
  'supports_persian', 'origin', 'languages', 'developer', 'screenshots',
  'created_at', 'updated_at', 'release_date', 'last_updated_at',
  'developer_name', 'official_website', 'intro_video_url', 'app_short_name',
] as const;

function appValues(app: SnapshotApp): Array<string | number | null> {
  return [
    app.slug,
    app.nameFa,
    app.nameEn,
    app.username,
    app.link,
    app.category,
    app.shortFa,
    app.shortEn ?? '',
    app.descriptionFa,
    app.descriptionEn ?? '',
    JSON.stringify(app.featuresFa ?? []),
    app.iconEmoji,
    app.iconColor,
    app.monthlyUsers,
    app.rating,
    app.upvotes,
    app.verified ? 1 : 0,
    app.verifiedUntil,
    botVerifiedOf(app),
    app.isMiniApp ? 1 : 0,
    app.featured ? 1 : 0,
    app.editorChoice ? 1 : 0,
    app.usefulPick ? 1 : 0,
    app.priorityReview ? 1 : 0,
    app.featuredUntil,
    app.heroUntil,
    app.categoryTopUntil,
    app.supportsPersian ? 1 : 0,
    app.origin,
    app.languages,
    app.developer,
    JSON.stringify(app.screenshots ?? []),
    app.createdAt,
    app.updatedAt,
    app.releaseDate ?? null,
    app.lastUpdatedAt ?? app.updatedAt,
    app.developerName ?? null,
    app.officialWebsite ?? null,
    app.introVideoUrl ?? null,
    app.appShortName ?? appShortNameFromLink(app.link, app.username),
  ];
}

export async function seedPgFromSnapshot(db: Db, snapshot: LiveSnapshot): Promise<SeedReport> {
  const report: SeedReport = {
    appsUpserted: 0,
    appsInserted: 0,
    reviewsInserted: 0,
    warningsInserted: 0,
    intakeScamRejected: 0,
  };

  await db.transaction(async (tx) => {
    const placeholders = APP_COLUMNS.map(() => '?').join(', ');
    const updateSet = APP_COLUMNS.filter((c) => c !== 'slug')
      .map((c) => `${c} = EXCLUDED.${c}`)
      .join(', ');
    for (const app of snapshot.apps) {
      const before = await tx.get('SELECT id FROM apps WHERE slug = ?', [app.slug]);
      await tx.run(
        `INSERT INTO apps (${APP_COLUMNS.join(', ')}) VALUES (${placeholders})
         ON CONFLICT (slug) DO UPDATE SET ${updateSet}`,
        appValues(app),
      );
      report.appsUpserted += 1;
      if (!before) report.appsInserted += 1;
    }

    for (const [slug, reviews] of Object.entries(snapshot.reviews ?? {})) {
      const existing = await tx.get(
        'SELECT COUNT(*) AS count FROM reviews WHERE app_slug = ?',
        [slug],
      );
      if (Number(existing?.count ?? 0) > 0) continue;
      for (const review of reviews) {
        await tx.run(
          `INSERT INTO reviews (app_slug, tg_user_id, author_name, rating, text, status, created_at)
           VALUES (?, NULL, ?, ?, ?, 'approved', ?)`,
          [slug, review.authorName, review.rating, review.text, review.createdAt],
        );
        report.reviewsInserted += 1;
      }
    }

    for (const warning of snapshot.scamWarnings ?? []) {
      const existing = await tx.get(
        'SELECT id FROM scam_reports WHERE lower(username) = ? LIMIT 1',
        [warning.username.toLowerCase()],
      );
      if (existing) continue;
      await tx.run(
        'INSERT INTO scam_reports (username, reason, category, created_at) VALUES (?, ?, ?, ?)',
        [warning.username.toLowerCase(), warning.reason, warning.category, warning.createdAt],
      );
      report.warningsInserted += 1;
    }

    // Trust counters: preserve the public appsScreened / scamsRejected
    // totals across the cutover. scamStats() derives
    //   appsScreened  = submissionsTotal + intake_scam_rejected
    //   scamsRejected = submissionsRejected + blocklistedCount + intake_scam_rejected
    // With a fresh submissions table, intake_scam_rejected carries the
    // screened total; scamsRejected then follows from the seeded
    // blocklist. checksRun/scamsFlagged restart with the check log
    // (the ephemeral SQLite already reset them on every restart).
    const intake = Math.max(0, snapshot.trustStats.appsScreened);
    report.intakeScamRejected = intake;
    await tx.run(
      `INSERT INTO trust_counters (key, value) VALUES ('intake_scam_rejected', ?)
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
      [intake],
    );
    await tx.run(
      `INSERT INTO store_meta (key, value) VALUES ('intake_counters_since', ?)
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
      [snapshot.trustStats.intakeCountersSince],
    );
  });

  return report;
}
