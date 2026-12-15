/**
 * Database schemas. SQLite keeps its historical DDL (plus the
 * ensureColumns migration path in store.ts); PostgreSQL gets the same
 * tables with identity ids, BIGINT Telegram ids, and every migrated
 * column inline. Column names/types are API-compatible: boolean-ish
 * flags stay INTEGER 0/1 and timestamps stay ISO TEXT in both modes.
 */

export const SQLITE_SCHEMA = `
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
    features_en TEXT NOT NULL DEFAULT '[]',
    icon_emoji TEXT NOT NULL,
    icon_color TEXT NOT NULL,
    monthly_users INTEGER NOT NULL DEFAULT 0,
    rating REAL NOT NULL DEFAULT 0,
    upvotes INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    is_miniapp INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0,
    editor_choice INTEGER NOT NULL DEFAULT 0,
    useful_pick INTEGER NOT NULL DEFAULT 0,
    priority_review INTEGER NOT NULL DEFAULT 0,
    editor_note_fa TEXT NOT NULL DEFAULT '',
    editor_note_en TEXT NOT NULL DEFAULT '',
    editor_note_ar TEXT NOT NULL DEFAULT '',
    has_payments TEXT NOT NULL DEFAULT 'unknown',
    beginner_friendly INTEGER NOT NULL DEFAULT 0,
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
    updated_at TEXT NOT NULL DEFAULT '',
    release_date TEXT,
    last_updated_at TEXT NOT NULL DEFAULT '',
    developer_name TEXT,
    official_website TEXT,
    intro_video_url TEXT,
    app_short_name TEXT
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
    user_id INTEGER,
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

  CREATE TABLE IF NOT EXISTS audit_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_id INTEGER NOT NULL,
    currency TEXT NOT NULL,
    amount REAL NOT NULL,
    tier TEXT NOT NULL DEFAULT 'standard',
    target TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    paid_at TEXT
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
    token_hash TEXT NOT NULL DEFAULT '',
    user_id INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (review_id, token_hash)
  );

  CREATE TABLE IF NOT EXISTS dev_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tg_user_id INTEGER,
    plan TEXT NOT NULL DEFAULT 'dev-pro',
    status TEXT NOT NULL DEFAULT 'pending',
    method TEXT NOT NULL DEFAULT '',
    payment_id INTEGER,
    stripe_subscription_id TEXT NOT NULL DEFAULT '',
    stripe_customer_id TEXT NOT NULL DEFAULT '',
    current_period_start TEXT,
    current_period_end TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    last_invoice_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER NOT NULL,
    scanned_at TEXT NOT NULL,
    passed INTEGER NOT NULL DEFAULT 0,
    signals TEXT NOT NULL DEFAULT '{}',
    trigger TEXT NOT NULL DEFAULT 'recheck'
  );

  CREATE TABLE IF NOT EXISTS trust_counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS store_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    telegram_id INTEGER UNIQUE,
    apple_sub TEXT UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    locale TEXT NOT NULL DEFAULT '',
    reporter_points INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS magic_tokens (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_wishlist (
    user_id INTEGER NOT NULL,
    app_slug TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, app_slug)
  );

  -- Account-synced recently-viewed apps (workstream 3): newest
  -- first, capped at 12 per user by the auth store. Guests keep
  -- their list in localStorage only.
  CREATE TABLE IF NOT EXISTS user_recent_views (
    user_id INTEGER NOT NULL,
    app_slug TEXT NOT NULL,
    viewed_at TEXT NOT NULL,
    PRIMARY KEY (user_id, app_slug)
  );

  -- User reports against listed apps (improvement pass 2).
  -- username is a snapshot of the app's username at report time;
  -- confirming a report also writes a scam_reports row and awards
  -- the reporter 10 reporter_points.
  CREATE TABLE IF NOT EXISTS app_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_slug TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    reason_category TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    reviewed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS user_developer_follows (
    user_id INTEGER NOT NULL,
    developer_slug TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, developer_slug)
  );

  -- Privacy-light event tracking (see store.ts recordAppView/
  -- recordAppClick): visitor_hash is an HMAC of IP+User-Agent keyed
  -- by a server secret — raw IPs are never stored. user_id is set
  -- only when the request carried a valid session token.
  CREATE TABLE IF NOT EXISTS app_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_clicks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_id INTEGER,
    created_at TEXT NOT NULL
  );

  -- Trusted Discovery Rate funnel (13 Dec 2026): session_hash is an
  -- HMAC of a random per-tab client id; no IP, no query text, no
  -- user id is stored. event_type: discovery|product_view|
  -- evidence_view|open_click. source: search|finder (discovery only).
  CREATE TABLE IF NOT EXISTS discovery_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_hash TEXT NOT NULL,
    event_type TEXT NOT NULL,
    product_kind TEXT NOT NULL DEFAULT '',
    product_slug TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    locale TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );


  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_wishlist_user ON user_wishlist(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_user_recent_user ON user_recent_views(user_id, viewed_at);

  CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category);
  CREATE INDEX IF NOT EXISTS idx_apps_username ON apps(username);
  CREATE INDEX IF NOT EXISTS idx_apps_persian_origin ON apps(supports_persian, origin);
  CREATE INDEX IF NOT EXISTS idx_payments_app ON payments(app_slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_orders_payment ON audit_orders(payment_id);
  CREATE INDEX IF NOT EXISTS idx_audit_orders_status ON audit_orders(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_username ON scam_reports(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_username ON submissions(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_slug ON scam_checks(slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_hash ON scam_checks(input_hash, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_session ON scam_checks(session_hash, created_at);
`;

export const PG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS apps (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    features_en TEXT NOT NULL DEFAULT '[]',
    icon_emoji TEXT NOT NULL,
    icon_color TEXT NOT NULL,
    monthly_users INTEGER NOT NULL DEFAULT 0,
    rating DOUBLE PRECISION NOT NULL DEFAULT 0,
    upvotes INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    verified_until TEXT,
    bot_verified INTEGER NOT NULL DEFAULT 0,
    is_miniapp INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0,
    editor_choice INTEGER NOT NULL DEFAULT 0,
    useful_pick INTEGER NOT NULL DEFAULT 0,
    priority_review INTEGER NOT NULL DEFAULT 0,
    editor_note_fa TEXT NOT NULL DEFAULT '',
    editor_note_en TEXT NOT NULL DEFAULT '',
    editor_note_ar TEXT NOT NULL DEFAULT '',
    has_payments TEXT NOT NULL DEFAULT 'unknown',
    beginner_friendly INTEGER NOT NULL DEFAULT 0,
    featured_until TEXT,
    hero_until TEXT,
    category_top_until TEXT,
    supports_persian INTEGER NOT NULL DEFAULT 1,
    origin TEXT NOT NULL DEFAULT 'iran',
    languages TEXT NOT NULL DEFAULT 'fa',
    developer TEXT NOT NULL,
    screenshots TEXT NOT NULL DEFAULT '[]',
    owner_tg_id BIGINT,
    pending_edit TEXT,
    edit_needs_review INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT '',
    release_date TEXT,
    last_updated_at TEXT NOT NULL DEFAULT '',
    developer_name TEXT,
    official_website TEXT,
    intro_video_url TEXT,
    app_short_name TEXT
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    submitter_tg_id BIGINT,
    bot_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_slug TEXT NOT NULL,
    tg_user_id BIGINT,
    user_id INTEGER,
    author_name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_reports (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL,
    reason TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scam_report_submissions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_slug TEXT NOT NULL DEFAULT '',
    submission_id INTEGER,
    package TEXT NOT NULL,
    method TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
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

  CREATE TABLE IF NOT EXISTS audit_orders (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    payment_id INTEGER NOT NULL,
    currency TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    tier TEXT NOT NULL DEFAULT 'standard',
    target TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    paid_at TEXT
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    token_hash TEXT NOT NULL DEFAULT '',
    user_id INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (review_id, token_hash)
  );

  CREATE TABLE IF NOT EXISTS dev_subscriptions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER,
    tg_user_id BIGINT,
    plan TEXT NOT NULL DEFAULT 'dev-pro',
    status TEXT NOT NULL DEFAULT 'pending',
    method TEXT NOT NULL DEFAULT '',
    payment_id INTEGER,
    stripe_subscription_id TEXT NOT NULL DEFAULT '',
    stripe_customer_id TEXT NOT NULL DEFAULT '',
    current_period_start TEXT,
    current_period_end TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    last_invoice_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_scans (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_id INTEGER NOT NULL,
    scanned_at TEXT NOT NULL,
    passed INTEGER NOT NULL DEFAULT 0,
    signals TEXT NOT NULL DEFAULT '{}',
    trigger TEXT NOT NULL DEFAULT 'recheck'
  );

  CREATE TABLE IF NOT EXISTS trust_counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS store_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    email TEXT UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    telegram_id BIGINT UNIQUE,
    apple_sub TEXT UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    locale TEXT NOT NULL DEFAULT '',
    reporter_points INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS magic_tokens (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_wishlist (
    user_id INTEGER NOT NULL,
    app_slug TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, app_slug)
  );

  -- Account-synced recently-viewed apps (workstream 3): newest
  -- first, capped at 12 per user by the auth store. Guests keep
  -- their list in localStorage only.
  CREATE TABLE IF NOT EXISTS user_recent_views (
    user_id INTEGER NOT NULL,
    app_slug TEXT NOT NULL,
    viewed_at TEXT NOT NULL,
    PRIMARY KEY (user_id, app_slug)
  );

  -- User reports against listed apps (improvement pass 2).
  -- username is a snapshot of the app's username at report time;
  -- confirming a report also writes a scam_reports row and awards
  -- the reporter 10 reporter_points.
  CREATE TABLE IF NOT EXISTS app_reports (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_slug TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    reason_category TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    reviewed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS user_developer_follows (
    user_id INTEGER NOT NULL,
    developer_slug TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, developer_slug)
  );

  -- Privacy-light event tracking (see store.ts recordAppView/
  -- recordAppClick): visitor_hash is an HMAC of IP+User-Agent keyed
  -- by a server secret — raw IPs are never stored. user_id is set
  -- only when the request carried a valid session token.
  CREATE TABLE IF NOT EXISTS app_views (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_id INTEGER NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_clicks (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    app_id INTEGER NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_id INTEGER,
    created_at TEXT NOT NULL
  );

  -- Trusted Discovery Rate funnel (13 Dec 2026): session_hash is an
  -- HMAC of a random per-tab client id; no IP, no query text, no
  -- user id is stored. event_type: discovery|product_view|
  -- evidence_view|open_click. source: search|finder (discovery only).
  CREATE TABLE IF NOT EXISTS discovery_events (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    session_hash TEXT NOT NULL,
    event_type TEXT NOT NULL,
    product_kind TEXT NOT NULL DEFAULT '',
    product_slug TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    locale TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );


  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_wishlist_user ON user_wishlist(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_user_recent_user ON user_recent_views(user_id, viewed_at);

  CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category);
  CREATE INDEX IF NOT EXISTS idx_apps_username ON apps(username);
  CREATE INDEX IF NOT EXISTS idx_apps_persian_origin ON apps(supports_persian, origin);
  CREATE INDEX IF NOT EXISTS idx_apps_owner ON apps(owner_tg_id);
  CREATE INDEX IF NOT EXISTS idx_payments_app ON payments(app_slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_orders_payment ON audit_orders(payment_id);
  CREATE INDEX IF NOT EXISTS idx_audit_orders_status ON audit_orders(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_username ON scam_reports(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_username ON submissions(username);
  CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_reviews_app ON reviews(app_slug, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(app_slug, tg_user_id);
  CREATE INDEX IF NOT EXISTS idx_subscriptions_app ON subscriptions(app_slug, package);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_slug ON scam_checks(slug, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_hash ON scam_checks(input_hash, created_at);
  CREATE INDEX IF NOT EXISTS idx_scam_checks_session ON scam_checks(session_hash, created_at);
`;

/**
 * Columns added after the original schema shipped. SQLite applies
 * them via PRAGMA checks; PG via ADD COLUMN IF NOT EXISTS. Definitions
 * are valid in both dialects.
 */
export const MIGRATED_COLUMNS: Array<{ table: string; column: string; definition: string }> = [
  { table: 'apps', column: 'supports_persian', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'apps', column: 'origin', definition: "TEXT NOT NULL DEFAULT 'iran'" },
  { table: 'apps', column: 'featured_until', definition: 'TEXT' },
  { table: 'apps', column: 'hero_until', definition: 'TEXT' },
  { table: 'apps', column: 'category_top_until', definition: 'TEXT' },
  { table: 'apps', column: 'screenshots', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'apps', column: 'description_en', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'owner_tg_id', definition: 'INTEGER' },
  { table: 'apps', column: 'pending_edit', definition: 'TEXT' },
  { table: 'apps', column: 'edit_needs_review', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'updated_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'submissions', column: 'origin', definition: "TEXT NOT NULL DEFAULT 'iran'" },
  { table: 'submissions', column: 'supports_persian', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'submissions', column: 'needs_review', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'submissions', column: 'review_reasons', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'submissions', column: 'priority', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'submissions', column: 'screenshots', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'submissions', column: 'submitter_tg_id', definition: 'INTEGER' },
  { table: 'scam_reports', column: 'category', definition: "TEXT NOT NULL DEFAULT 'other'" },
  { table: 'payments', column: 'submission_id', definition: 'INTEGER' },
  { table: 'payments', column: 'billing', definition: "TEXT NOT NULL DEFAULT 'one_off'" },
  { table: 'apps', column: 'verified_until', definition: 'TEXT' },
  { table: 'apps', column: 'bot_verified', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'name_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'short_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'short_en', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'description_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'features_ar', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'apps', column: 'features_en', definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: 'submissions', column: 'bot_verified', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'submissions', column: 'languages', definition: "TEXT NOT NULL DEFAULT 'fa'" },
  { table: 'submissions', column: 'name_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'submissions', column: 'description_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'submissions', column: 'name_en', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'release_date', definition: 'TEXT' },
  { table: 'apps', column: 'last_updated_at', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'developer_name', definition: 'TEXT' },
  { table: 'apps', column: 'official_website', definition: 'TEXT' },
  { table: 'apps', column: 'intro_video_url', definition: 'TEXT' },
  { table: 'apps', column: 'app_short_name', definition: 'TEXT' },
  { table: 'apps', column: 'editor_choice', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'useful_pick', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'priority_review', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'editor_note_fa', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'editor_note_en', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'editor_note_ar', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'apps', column: 'has_payments', definition: "TEXT NOT NULL DEFAULT 'unknown'" },
  { table: 'apps', column: 'beginner_friendly', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'audit_orders', column: 'tier', definition: "TEXT NOT NULL DEFAULT 'standard'" },
  { table: 'review_helpful', column: 'user_id', definition: 'INTEGER' },
  { table: 'users', column: 'reporter_points', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'owner_verified', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'apps', column: 'owner_claim_tg_id', definition: 'BIGINT' },
  { table: 'apps', column: 'owner_claim_code', definition: 'TEXT' },
  { table: 'apps', column: 'owner_claim_expires', definition: 'TEXT' },
  { table: 'reviews', column: 'user_id', definition: 'INTEGER' },
];

export const POST_MIGRATION_INDEXES = `
  CREATE TABLE IF NOT EXISTS app_upvotes (
    app_slug TEXT NOT NULL,
    voter_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (app_slug, voter_hash)
  );
  CREATE INDEX IF NOT EXISTS idx_security_scans_app ON security_scans(app_id, scanned_at);
  CREATE INDEX IF NOT EXISTS idx_apps_owner ON apps(owner_tg_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_app ON reviews(app_slug, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(app_slug, tg_user_id);
  CREATE INDEX IF NOT EXISTS idx_subscriptions_app ON subscriptions(app_slug, package);
  CREATE INDEX IF NOT EXISTS idx_app_views_app_time ON app_views(app_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_views_dedupe ON app_views(visitor_hash, app_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_views_time ON app_views(created_at);
  CREATE INDEX IF NOT EXISTS idx_app_clicks_app_time ON app_clicks(app_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_clicks_dedupe ON app_clicks(visitor_hash, app_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_clicks_time ON app_clicks(created_at);
  CREATE INDEX IF NOT EXISTS idx_discovery_session ON discovery_events(session_hash, event_type, created_at);
  CREATE INDEX IF NOT EXISTS idx_discovery_time ON discovery_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_app_reports_status ON app_reports(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_reports_app ON app_reports(app_slug, status);
  CREATE INDEX IF NOT EXISTS idx_app_reports_user ON app_reports(user_id, app_slug, status);
  CREATE INDEX IF NOT EXISTS idx_app_reports_username ON app_reports(username, status);
  CREATE INDEX IF NOT EXISTS idx_user_dev_follows_dev ON user_developer_follows(developer_slug);
  CREATE INDEX IF NOT EXISTS idx_dev_subscriptions_tg ON dev_subscriptions(tg_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_dev_subscriptions_user ON dev_subscriptions(user_id, status);
  CREATE INDEX IF NOT EXISTS idx_dev_subscriptions_stripe ON dev_subscriptions(stripe_subscription_id);
  CREATE INDEX IF NOT EXISTS idx_review_helpful_user ON review_helpful(review_id, user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_submissions_active_username ON submissions(username) WHERE status IN ('pending', 'approved');
  CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_app_tg_user ON reviews(app_slug, tg_user_id) WHERE tg_user_id IS NOT NULL AND status IN ('pending', 'approved');
  CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_app_user ON reviews(app_slug, user_id) WHERE user_id IS NOT NULL AND status IN ('pending', 'approved');
`;
