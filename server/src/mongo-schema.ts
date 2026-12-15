/**
 * MongoDB primary-database schema metadata.
 *
 * Mirrors schema.ts (PG_SCHEMA + MIGRATED_COLUMNS +
 * POST_MIGRATION_INDEXES app_upvotes) so the MongoDB adapter can
 * enforce the same primary keys, unique constraints, defaults and
 * indexes, fill complete row shapes on read, and allocate identity
 * ids from per-table sequences. Column order follows the PostgreSQL
 * layout (schema order, then migrated columns appended) so checksum
 * parity against the SQL primary is stable.
 *
 * When schema.ts gains a table/column/index, add it here too — the
 * drift test in mongo-db.test.ts fails until both agree.
 */

export type MongoColumnType = 'int' | 'bigint' | 'double' | 'text';

export interface MongoColumn {
  name: string;
  type: MongoColumnType;
  nullable: boolean;
  /** SQL DEFAULT literal; null = no default (NULL when omitted). */
  default: string | number | null;
  /** 1-based position inside the primary key; 0 when not in the PK. */
  pk: number;
  identity: boolean;
  unique: boolean;
}

export interface MongoTable {
  name: string;
  columns: MongoColumn[];
}

export interface MongoIndex {
  name: string;
  table: string;
  keys: string[];
  unique: boolean;
  partialFilterExpression?: Record<string, unknown>;
  collation?: { locale: string; strength: number };
}

function col(
  name: string,
  type: MongoColumnType,
  nullable: boolean,
  def: string | number | null,
  pk = 0,
  flags: { identity?: boolean; unique?: boolean } = {},
): MongoColumn {
  return {
    name,
    type,
    nullable,
    default: def,
    pk,
    identity: flags.identity ?? false,
    unique: flags.unique ?? false,
  };
}

export const MONGO_TABLES: MongoTable[] = [
  { name: 'apps', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('slug', 'text', false, null, 0, { unique: true }),
    col('name_fa', 'text', false, null, 0),
    col('name_en', 'text', false, null, 0),
    col('username', 'text', false, null, 0),
    col('link', 'text', false, null, 0),
    col('category', 'text', false, null, 0),
    col('short_fa', 'text', false, null, 0),
    col('description_fa', 'text', false, null, 0),
    col('description_en', 'text', false, "", 0),
    col('features_fa', 'text', false, "[]", 0),
    col('features_en', 'text', false, "[]", 0),
    col('icon_emoji', 'text', false, null, 0),
    col('icon_color', 'text', false, null, 0),
    col('monthly_users', 'int', false, 0, 0),
    col('rating', 'double', false, 0, 0),
    col('upvotes', 'int', false, 0, 0),
    col('verified', 'int', false, 0, 0),
    col('verified_until', 'text', true, null, 0),
    col('bot_verified', 'int', false, 0, 0),
    col('is_miniapp', 'int', false, 1, 0),
    col('featured', 'int', false, 0, 0),
    col('editor_choice', 'int', false, 0, 0),
    col('useful_pick', 'int', false, 0, 0),
    col('priority_review', 'int', false, 0, 0),
    col('editor_note_fa', 'text', false, "", 0),
    col('editor_note_en', 'text', false, "", 0),
    col('editor_note_ar', 'text', false, "", 0),
    col('has_payments', 'text', false, "unknown", 0),
    col('beginner_friendly', 'int', false, 0, 0),
    col('featured_until', 'text', true, null, 0),
    col('hero_until', 'text', true, null, 0),
    col('category_top_until', 'text', true, null, 0),
    col('supports_persian', 'int', false, 1, 0),
    col('origin', 'text', false, "iran", 0),
    col('languages', 'text', false, "fa", 0),
    col('developer', 'text', false, null, 0),
    col('screenshots', 'text', false, "[]", 0),
    col('owner_tg_id', 'bigint', true, null, 0),
    col('pending_edit', 'text', true, null, 0),
    col('edit_needs_review', 'int', false, 0, 0),
    col('created_at', 'text', false, null, 0),
    col('updated_at', 'text', false, "", 0),
    col('release_date', 'text', true, null, 0),
    col('last_updated_at', 'text', false, "", 0),
    col('developer_name', 'text', true, null, 0),
    col('official_website', 'text', true, null, 0),
    col('intro_video_url', 'text', true, null, 0),
    col('app_short_name', 'text', true, null, 0),
    col('name_ar', 'text', false, "", 0),
    col('short_ar', 'text', false, "", 0),
    col('short_en', 'text', false, "", 0),
    col('description_ar', 'text', false, "", 0),
    col('features_ar', 'text', false, "[]", 0),
    col('owner_verified', 'int', false, 0, 0),
    col('owner_claim_tg_id', 'bigint', true, null, 0),
    col('owner_claim_code', 'text', true, null, 0),
    col('owner_claim_expires', 'text', true, null, 0),
  ] },
  { name: 'submissions', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('name', 'text', false, null, 0),
    col('username', 'text', false, null, 0),
    col('link', 'text', false, null, 0),
    col('category', 'text', false, null, 0),
    col('description', 'text', false, null, 0),
    col('contact', 'text', false, null, 0),
    col('origin', 'text', false, "iran", 0),
    col('supports_persian', 'int', false, 1, 0),
    col('status', 'text', false, "pending", 0),
    col('needs_review', 'int', false, 0, 0),
    col('review_reasons', 'text', false, "[]", 0),
    col('priority', 'int', false, 0, 0),
    col('screenshots', 'text', false, "[]", 0),
    col('submitter_tg_id', 'bigint', true, null, 0),
    col('bot_verified', 'int', false, 0, 0),
    col('created_at', 'text', false, null, 0),
    col('languages', 'text', false, "fa", 0),
    col('name_ar', 'text', false, "", 0),
    col('description_ar', 'text', false, "", 0),
    col('name_en', 'text', false, "", 0),
  ] },
  { name: 'reviews', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_slug', 'text', false, null, 0),
    col('tg_user_id', 'bigint', true, null, 0),
    col('user_id', 'int', true, null, 0),
    col('author_name', 'text', false, null, 0),
    col('rating', 'int', false, null, 0),
    col('text', 'text', false, null, 0),
    col('status', 'text', false, "approved", 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'scam_reports', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('username', 'text', false, null, 0),
    col('reason', 'text', false, null, 0),
    col('category', 'text', false, "other", 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'scam_report_submissions', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('username', 'text', false, null, 0),
    col('category', 'text', false, null, 0),
    col('description', 'text', false, null, 0),
    col('evidence_url', 'text', false, "", 0),
    col('reporter_contact', 'text', false, "", 0),
    col('status', 'text', false, "pending", 0),
    col('created_at', 'text', false, null, 0),
    col('reviewed_at', 'text', true, null, 0),
  ] },
  { name: 'payments', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_slug', 'text', false, "", 0),
    col('submission_id', 'int', true, null, 0),
    col('package', 'text', false, null, 0),
    col('method', 'text', false, null, 0),
    col('amount', 'double', false, null, 0),
    col('currency', 'text', false, null, 0),
    col('memo', 'text', false, null, 0),
    col('status', 'text', false, "pending", 0),
    col('demo', 'int', false, 1, 0),
    col('provider_ref', 'text', false, "", 0),
    col('claimed_at', 'text', true, null, 0),
    col('paid_at', 'text', true, null, 0),
    col('created_at', 'text', false, null, 0),
    col('billing', 'text', false, "one_off", 0),
  ] },
  { name: 'audit_orders', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('payment_id', 'int', false, null, 0),
    col('currency', 'text', false, null, 0),
    col('amount', 'double', false, null, 0),
    col('tier', 'text', false, "standard", 0),
    col('target', 'text', false, null, 0),
    col('contact', 'text', false, "", 0),
    col('note', 'text', false, "", 0),
    col('status', 'text', false, "pending", 0),
    col('created_at', 'text', false, null, 0),
    col('paid_at', 'text', true, null, 0),
  ] },
  { name: 'subscriptions', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('payment_id', 'int', false, null, 0),
    col('app_slug', 'text', false, null, 0),
    col('package', 'text', false, null, 0),
    col('stripe_subscription_id', 'text', false, null, 0, { unique: true }),
    col('stripe_customer_id', 'text', false, "", 0),
    col('status', 'text', false, "incomplete", 0),
    col('current_period_end', 'text', true, null, 0),
    col('cancel_at_period_end', 'int', false, 0, 0),
    col('last_invoice_id', 'text', false, "", 0),
    col('created_at', 'text', false, null, 0),
    col('updated_at', 'text', false, null, 0),
  ] },
  { name: 'stripe_events', columns: [
    col('event_id', 'text', false, null, 1),
    col('type', 'text', false, null, 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'scam_checks', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('slug', 'text', false, null, 0),
    col('input_hash', 'text', false, null, 0),
    col('input_type', 'text', false, null, 0),
    col('normalized', 'text', false, null, 0),
    col('score', 'int', false, null, 0),
    col('verdict', 'text', false, null, 0),
    col('result_json', 'text', false, null, 0),
    col('session_hash', 'text', false, "", 0),
    col('cached', 'int', false, 0, 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'review_helpful', columns: [
    col('review_id', 'int', false, null, 1),
    col('token_hash', 'text', false, "", 2),
    col('user_id', 'int', true, null, 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'dev_subscriptions', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('user_id', 'int', true, null, 0),
    col('tg_user_id', 'bigint', true, null, 0),
    col('plan', 'text', false, "dev-pro", 0),
    col('status', 'text', false, "pending", 0),
    col('method', 'text', false, "", 0),
    col('payment_id', 'int', true, null, 0),
    col('stripe_subscription_id', 'text', false, "", 0),
    col('stripe_customer_id', 'text', false, "", 0),
    col('current_period_start', 'text', true, null, 0),
    col('current_period_end', 'text', true, null, 0),
    col('cancel_at_period_end', 'int', false, 0, 0),
    col('last_invoice_id', 'text', false, "", 0),
    col('created_at', 'text', false, null, 0),
    col('updated_at', 'text', false, null, 0),
  ] },
  { name: 'security_scans', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_id', 'int', false, null, 0),
    col('scanned_at', 'text', false, null, 0),
    col('passed', 'int', false, 0, 0),
    col('signals', 'text', false, "{}", 0),
    col('trigger', 'text', false, "recheck", 0),
  ] },
  { name: 'trust_counters', columns: [
    col('key', 'text', false, null, 1),
    col('value', 'int', false, 0, 0),
  ] },
  { name: 'store_meta', columns: [
    col('key', 'text', false, null, 1),
    col('value', 'text', false, null, 0),
  ] },
  { name: 'users', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('email', 'text', true, null, 0, { unique: true }),
    col('email_verified', 'int', false, 0, 0),
    col('password_hash', 'text', true, null, 0),
    col('google_sub', 'text', true, null, 0, { unique: true }),
    col('telegram_id', 'bigint', true, null, 0, { unique: true }),
    col('apple_sub', 'text', true, null, 0, { unique: true }),
    col('display_name', 'text', false, "", 0),
    col('username', 'text', false, "", 0),
    col('avatar_url', 'text', false, "", 0),
    col('locale', 'text', false, "", 0),
    col('reporter_points', 'int', false, 0, 0),
    col('created_at', 'text', false, null, 0),
    col('updated_at', 'text', false, "", 0),
  ] },
  { name: 'sessions', columns: [
    col('token_hash', 'text', false, null, 1),
    col('user_id', 'int', false, null, 0),
    col('created_at', 'text', false, null, 0),
    col('expires_at', 'text', false, null, 0),
    col('user_agent', 'text', false, "", 0),
  ] },
  { name: 'magic_tokens', columns: [
    col('token_hash', 'text', false, null, 1),
    col('email', 'text', false, null, 0),
    col('created_at', 'text', false, null, 0),
    col('expires_at', 'text', false, null, 0),
  ] },
  { name: 'user_wishlist', columns: [
    col('user_id', 'int', false, null, 1),
    col('app_slug', 'text', false, null, 2),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'user_recent_views', columns: [
    col('user_id', 'int', false, null, 1),
    col('app_slug', 'text', false, null, 2),
    col('viewed_at', 'text', false, null, 0),
  ] },
  { name: 'app_reports', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_slug', 'text', false, null, 0),
    col('username', 'text', false, null, 0),
    col('user_id', 'int', true, null, 0),
    col('reason_category', 'text', false, null, 0),
    col('details', 'text', false, "", 0),
    col('status', 'text', false, "pending", 0),
    col('created_at', 'text', false, null, 0),
    col('reviewed_at', 'text', true, null, 0),
  ] },
  { name: 'user_developer_follows', columns: [
    col('user_id', 'int', false, null, 1),
    col('developer_slug', 'text', false, null, 2),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'app_views', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_id', 'int', false, null, 0),
    col('visitor_hash', 'text', false, null, 0),
    col('user_id', 'int', true, null, 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'app_clicks', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('app_id', 'int', false, null, 0),
    col('visitor_hash', 'text', false, null, 0),
    col('user_id', 'int', true, null, 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'discovery_events', columns: [
    col('id', 'int', false, null, 1, { identity: true }),
    col('session_hash', 'text', false, null, 0),
    col('event_type', 'text', false, null, 0),
    col('product_kind', 'text', false, "", 0),
    col('product_slug', 'text', false, "", 0),
    col('source', 'text', false, "", 0),
    col('locale', 'text', false, "", 0),
    col('created_at', 'text', false, null, 0),
  ] },
  { name: 'app_upvotes', columns: [
    col('app_slug', 'text', false, null, 1),
    col('voter_hash', 'text', false, null, 2),
    col('created_at', 'text', false, null, 0),
  ] },
];

export const MONGO_INDEXES: MongoIndex[] = [
  { name: 'idx_sessions_user', table: 'sessions', keys: ['user_id'], unique: false },
  { name: 'idx_user_wishlist_user', table: 'user_wishlist', keys: ['user_id', 'created_at'], unique: false },
  { name: 'idx_user_recent_user', table: 'user_recent_views', keys: ['user_id', 'viewed_at'], unique: false },
  { name: 'idx_apps_category', table: 'apps', keys: ['category'], unique: false },
  { name: 'idx_apps_username', table: 'apps', keys: ['username'], unique: false },
  { name: 'idx_apps_persian_origin', table: 'apps', keys: ['supports_persian', 'origin'], unique: false },
  { name: 'idx_apps_owner', table: 'apps', keys: ['owner_tg_id'], unique: false },
  { name: 'idx_payments_app', table: 'payments', keys: ['app_slug', 'created_at'], unique: false },
  { name: 'idx_audit_orders_payment', table: 'audit_orders', keys: ['payment_id'], unique: false },
  { name: 'idx_audit_orders_status', table: 'audit_orders', keys: ['status', 'created_at'], unique: false },
  { name: 'idx_scam_username', table: 'scam_reports', keys: ['username'], unique: false },
  { name: 'idx_submissions_username', table: 'submissions', keys: ['username'], unique: false },
  { name: 'idx_submissions_status', table: 'submissions', keys: ['status', 'created_at'], unique: false },
  { name: 'idx_reviews_app', table: 'reviews', keys: ['app_slug', 'status', 'created_at'], unique: false },
  { name: 'idx_reviews_user', table: 'reviews', keys: ['app_slug', 'tg_user_id'], unique: false },
  { name: 'idx_subscriptions_app', table: 'subscriptions', keys: ['app_slug', 'package'], unique: false },
  { name: 'idx_scam_checks_slug', table: 'scam_checks', keys: ['slug', 'created_at'], unique: false },
  { name: 'idx_scam_checks_hash', table: 'scam_checks', keys: ['input_hash', 'created_at'], unique: false },
  { name: 'idx_scam_checks_session', table: 'scam_checks', keys: ['session_hash', 'created_at'], unique: false },
  { name: 'idx_security_scans_app', table: 'security_scans', keys: ['app_id', 'scanned_at'], unique: false },
  { name: 'idx_app_views_app_time', table: 'app_views', keys: ['app_id', 'created_at'], unique: false },
  { name: 'idx_app_views_dedupe', table: 'app_views', keys: ['visitor_hash', 'app_id', 'created_at'], unique: false },
  { name: 'idx_app_views_time', table: 'app_views', keys: ['created_at'], unique: false },
  { name: 'idx_app_clicks_app_time', table: 'app_clicks', keys: ['app_id', 'created_at'], unique: false },
  { name: 'idx_app_clicks_dedupe', table: 'app_clicks', keys: ['visitor_hash', 'app_id', 'created_at'], unique: false },
  { name: 'idx_app_clicks_time', table: 'app_clicks', keys: ['created_at'], unique: false },
  { name: 'idx_discovery_session', table: 'discovery_events', keys: ['session_hash', 'event_type', 'created_at'], unique: false },
  { name: 'idx_discovery_time', table: 'discovery_events', keys: ['created_at'], unique: false },
  { name: 'idx_app_reports_status', table: 'app_reports', keys: ['status', 'created_at'], unique: false },
  { name: 'idx_app_reports_app', table: 'app_reports', keys: ['app_slug', 'status'], unique: false },
  { name: 'idx_app_reports_user', table: 'app_reports', keys: ['user_id', 'app_slug', 'status'], unique: false },
  { name: 'idx_app_reports_username', table: 'app_reports', keys: ['username', 'status'], unique: false },
  { name: 'idx_user_dev_follows_dev', table: 'user_developer_follows', keys: ['developer_slug'], unique: false },
  { name: 'idx_dev_subscriptions_tg', table: 'dev_subscriptions', keys: ['tg_user_id', 'status'], unique: false },
  { name: 'idx_dev_subscriptions_user', table: 'dev_subscriptions', keys: ['user_id', 'status'], unique: false },
  { name: 'idx_dev_subscriptions_stripe', table: 'dev_subscriptions', keys: ['stripe_subscription_id'], unique: false },
  { name: 'idx_review_helpful_user', table: 'review_helpful', keys: ['review_id', 'user_id'], unique: false },
  {
    name: 'uq_submissions_active_username',
    table: 'submissions',
    keys: ['username'],
    unique: true,
    partialFilterExpression: { status: { $in: ['pending', 'approved'] } },
    collation: { locale: 'en', strength: 2 },
  },
  {
    name: 'uq_reviews_app_tg_user',
    table: 'reviews',
    keys: ['app_slug', 'tg_user_id'],
    unique: true,
    partialFilterExpression: {
      tg_user_id: { $exists: true },
      status: { $in: ['pending', 'approved'] },
    },
  },
  {
    // One review per signed-in account per app. $gt: 0 (not
    // $exists) so legacy rows with user_id null stay outside the
    // unique index.
    name: 'uq_reviews_app_user',
    table: 'reviews',
    keys: ['app_slug', 'user_id'],
    unique: true,
    partialFilterExpression: {
      user_id: { $gt: 0 },
      status: { $in: ['pending', 'approved'] },
    },
  },
];

export const MONGO_TABLE_MAP: ReadonlyMap<string, MongoTable> = new Map(
  MONGO_TABLES.map((table) => [table.name, table]),
);

export function mongoTable(name: string): MongoTable {
  const table = MONGO_TABLE_MAP.get(name);
  if (!table) throw new Error(`mongo_unknown_table:${name}`);
  return table;
}

export function primaryKeyColumns(table: MongoTable): MongoColumn[] {
  return table.columns
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk);
}

export function identityColumn(table: MongoTable): MongoColumn | undefined {
  return table.columns.find((column) => column.identity);
}

/** PostgreSQL data_type name for checksum parity with the SQL primary. */
export function pgTypeName(type: MongoColumnType): string {
  switch (type) {
    case 'int':
      return 'integer';
    case 'bigint':
      return 'bigint';
    case 'double':
      return 'double precision';
    case 'text':
      return 'text';
  }
}
