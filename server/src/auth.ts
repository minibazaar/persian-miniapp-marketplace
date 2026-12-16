import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  verify as cryptoVerify,
} from 'node:crypto';
import type { Db, SqlRow } from './db.js';
import { validateInitData } from './security.js';

/**
 * Account system: users + opaque sessions.
 *
 * Sign-in methods: Telegram (Mini App initData + Login Widget),
 * Google (GIS ID token, JWKS-verified), Apple (ID token, JWKS —
 * needs a paid Apple Developer Services ID), email+password
 * (scrypt), and email magic links when a Resend key is configured.
 * Session tokens are random 32-byte values; only their SHA-256 hash
 * is stored. Passwords are scrypt-hashed, never logged.
 */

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

export interface ProviderIdentity {
  provider: 'telegram' | 'google' | 'apple' | 'email';
  /** Provider-scoped id (telegram id, google sub, apple sub). */
  providerId?: string;
  telegramId?: number;
  email?: string | null;
  emailVerified?: boolean;
  displayName?: string;
  username?: string;
  avatarUrl?: string;
  locale?: string;
}

const SESSION_DAYS = 30;
/** Recently-viewed cap per account (mirrors the client's RECENT_MAX). */
export const RECENT_MAX = 12;
/** Wishlist cap per account (bounds storage + merge payloads). */
export const WISHLIST_MAX = 200;
const MAGIC_LINK_MINUTES = 15;

function nowIso(): string {
  return new Date().toISOString();
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function rowToUser(row: SqlRow): AuthUser {
  const email = text(row.email);
  return {
    id: num(row.id),
    email: email || null,
    emailVerified: num(row.email_verified) === 1,
    displayName: text(row.display_name),
    username: text(row.username),
    avatarUrl: text(row.avatar_url),
    locale: text(row.locale),
    hasPassword: text(row.password_hash).length > 0,
    googleLinked: text(row.google_sub).length > 0,
    telegramLinked: row.telegram_id !== null && row.telegram_id !== undefined,
    appleLinked: text(row.apple_sub).length > 0,
    telegramId:
      row.telegram_id === null || row.telegram_id === undefined ? null : num(row.telegram_id),
    createdAt: text(row.created_at),
  };
}

// ---------------------------------------------------------------------
// Passwords (scrypt)
// ---------------------------------------------------------------------

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;

export function hashPassword(password: string): string {
  if (password.length > 200) password = password.slice(0, 200);
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nRaw, rRaw, pRaw, saltB64, hashB64] = parts;
  try {
    const expected = Buffer.from(hashB64, 'base64');
    const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(nRaw),
      r: Number(rRaw),
      p: Number(pRaw),
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

// ---------------------------------------------------------------------
// Telegram identities
// ---------------------------------------------------------------------

export interface TelegramProfile {
  telegramId: number;
  displayName: string;
  username: string;
  avatarUrl: string;
  locale: string;
}

function profileFromUserJson(user: Record<string, unknown>): TelegramProfile | null {
  const id = typeof user.id === 'number' ? user.id : Number(user.id);
  if (!Number.isFinite(id) || id <= 0) return null;
  const first = text(user.first_name);
  const last = text(user.last_name);
  return {
    telegramId: id,
    displayName: [first, last].filter(Boolean).join(' ').trim(),
    username: text(user.username),
    avatarUrl: text(user.photo_url),
    locale: text(user.language_code).slice(0, 8),
  };
}

/** Verifies Mini App initData and extracts the Telegram profile. */
export function telegramProfileFromInitData(
  initData: string,
  botToken: string,
): TelegramProfile | null {
  const validation = validateInitData(initData, botToken);
  if (!validation.valid) return null;
  try {
    const userRaw = new URLSearchParams(initData).get('user');
    if (!userRaw) return null;
    return profileFromUserJson(JSON.parse(userRaw) as Record<string, unknown>);
  } catch {
    return null;
  }
}

/**
 * Verifies Telegram Login Widget auth data per the official algorithm:
 * secret = SHA256(botToken); hash must equal HMAC_SHA256(secret,
 * data-check-string) over the remaining fields sorted as key=value.
 */
export function telegramProfileFromWidget(
  fields: Record<string, unknown>,
  botToken: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): TelegramProfile | null {
  if (!botToken) return null;
  const hash = text(fields.hash).toLowerCase();
  if (!hash) return null;
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'hash' || value === undefined || value === null) continue;
    pairs.push(`${key}=${String(value)}`);
  }
  pairs.sort();
  const secret = createHash('sha256').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(pairs.join('\n')).digest('hex');
  const provided = Buffer.from(hash);
  const expectedBuffer = Buffer.from(expected);
  if (provided.length !== expectedBuffer.length || !timingSafeEqual(provided, expectedBuffer)) {
    return null;
  }
  const authDate = Number(fields.auth_date);
  if (!Number.isFinite(authDate) || nowSeconds - authDate > 24 * 60 * 60) return null;
  // Telegram stamps auth_date server-side; a stamp far in the future
  // cannot be a genuine fresh login (mirrors the initData skew rule).
  if (authDate - nowSeconds > 5 * 60) return null;
  return profileFromUserJson(fields);
}

// ---------------------------------------------------------------------
// OIDC ID-token verification (Google + Apple) via JWKS
// ---------------------------------------------------------------------

interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

export type JwksFetcher = (url: string) => Promise<{ keys: Jwk[] }>;

const jwksCache = new Map<string, { keys: Jwk[]; fetchedAt: number }>();

const defaultJwksFetcher: JwksFetcher = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`JWKS fetch failed: ${response.status}`);
  return (await response.json()) as { keys: Jwk[] };
};

function base64UrlToBuffer(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

export interface IdTokenClaims {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string;
  locale: string;
}

export async function verifyIdToken(
  idToken: string,
  options: {
    jwksUrl: string;
    issuers: string[];
    audience: string;
    fetcher?: JwksFetcher;
    nowSeconds?: number;
  },
): Promise<IdTokenClaims | null> {
  if (!options.audience) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  let header: { kid?: string; alg?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8')) as typeof header;
    payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  const fetcher = options.fetcher ?? defaultJwksFetcher;
  const now = Date.now();
  let cached = jwksCache.get(options.jwksUrl);
  if (!cached || now - cached.fetchedAt > 60 * 60 * 1000) {
    try {
      const fresh = await fetcher(options.jwksUrl);
      cached = { keys: fresh.keys ?? [], fetchedAt: now };
      jwksCache.set(options.jwksUrl, cached);
    } catch {
      if (!cached) return null;
    }
  }
  const jwk = cached.keys.find((key) => key.kid === header.kid);
  if (!jwk) return null;

  let verified = false;
  try {
    const keyObject = createPublicKey({ key: jwk as never, format: 'jwk' });
    verified = cryptoVerify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      keyObject,
      base64UrlToBuffer(parts[2]),
    );
  } catch {
    return null;
  }
  if (!verified) return null;

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const iss = text(payload.iss);
  if (!options.issuers.includes(iss)) return null;
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud.map(String) : [text(aud)];
  if (!audiences.includes(options.audience)) return null;
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || exp <= nowSeconds) return null;
  const sub = text(payload.sub);
  if (!sub) return null;

  return {
    sub,
    email: normalizeEmail(payload.email),
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    displayName: text(payload.name),
    avatarUrl: text(payload.picture),
    locale: text(payload.locale).slice(0, 8),
  };
}

export function verifyGoogleIdToken(
  idToken: string,
  clientId: string,
  fetcher?: JwksFetcher,
): Promise<IdTokenClaims | null> {
  return verifyIdToken(idToken, {
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    audience: clientId,
    fetcher,
  });
}

export function verifyAppleIdToken(
  idToken: string,
  servicesId: string,
  fetcher?: JwksFetcher,
): Promise<IdTokenClaims | null> {
  return verifyIdToken(idToken, {
    jwksUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    audience: servicesId,
    fetcher,
  });
}

// ---------------------------------------------------------------------
// Auth store
// ---------------------------------------------------------------------

export class AuthStore {
  constructor(private db: Db) {}

  private async userById(id: number): Promise<SqlRow | undefined> {
    return this.db.get('SELECT * FROM users WHERE id = ?', [id]);
  }

  async getUser(id: number): Promise<AuthUser | null> {
    const row = await this.userById(id);
    return row ? rowToUser(row) : null;
  }

  /**
   * Finds an account by a *proven* provider id first, then by a
   * verified email. The match kind matters for pre-hijacking: an
   * account matched only by verified email whose stored email was
   * never verified may be an attacker's unverified registration
   * (password + sessions + linked providers planted before the real
   * owner arrives), so callers must not merge into it.
   */
  private async findByIdentity(
    identity: ProviderIdentity,
  ): Promise<{ row: SqlRow; via: 'provider' | 'email' } | undefined> {
    if (identity.provider === 'telegram' && identity.telegramId) {
      const row = await this.db.get('SELECT * FROM users WHERE telegram_id = ?', [
        identity.telegramId,
      ]);
      if (row) return { row, via: 'provider' };
    }
    if (identity.provider === 'google' && identity.providerId) {
      const row = await this.db.get('SELECT * FROM users WHERE google_sub = ?', [
        identity.providerId,
      ]);
      if (row) return { row, via: 'provider' };
    }
    if (identity.provider === 'apple' && identity.providerId) {
      const row = await this.db.get('SELECT * FROM users WHERE apple_sub = ?', [
        identity.providerId,
      ]);
      if (row) return { row, via: 'provider' };
    }
    // Email alone never identifies an account unless the provider
    // verified ownership of that address; otherwise anyone could
    // claim a victim's account by asserting their email.
    if (identity.email && identity.emailVerified) {
      const row = await this.db.get('SELECT * FROM users WHERE email = ?', [identity.email]);
      if (row) return { row, via: 'email' };
    }
    return undefined;
  }

  /**
   * Detaches an unverified email claim from an account when the
   * verified owner shows up (pre-hijack neutralisation): the email,
   * any password set under the unverified claim, and all sessions
   * are removed. The account itself (and any provider identities
   * its holder proved) survives without the victim's email, and
   * the verified owner gets a clean account instead of inheriting
   * the attacker's credentials.
   */
  private async detachUnverifiedEmailClaim(row: SqlRow): Promise<void> {
    const id = num(row.id);
    await this.db.transaction(async (tx) => {
      await tx.run(
        'UPDATE users SET email = NULL, email_verified = 0, password_hash = NULL, updated_at = ? WHERE id = ?',
        [nowIso(), id],
      );
      await tx.run('DELETE FROM sessions WHERE user_id = ?', [id]);
      await tx.run('DELETE FROM magic_tokens WHERE email = ?', [text(row.email)]);
    });
  }

  private async createUser(identity: ProviderIdentity): Promise<SqlRow> {
    const now = nowIso();
    const result = await this.db.run(
      `INSERT INTO users (email, email_verified, google_sub, telegram_id, apple_sub,
         display_name, username, avatar_url, locale, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        identity.email ?? null,
        identity.emailVerified ? 1 : 0,
        identity.provider === 'google' ? (identity.providerId ?? null) : null,
        identity.provider === 'telegram' ? (identity.telegramId ?? null) : null,
        identity.provider === 'apple' ? (identity.providerId ?? null) : null,
        (identity.displayName ?? '').slice(0, 120),
        (identity.username ?? '').slice(0, 64),
        (identity.avatarUrl ?? '').slice(0, 500),
        (identity.locale ?? '').slice(0, 8),
        now,
        now,
      ],
    );
    const row = await this.userById(result.lastInsertRowid);
    if (!row) throw new Error('user_create_failed');
    return row;
  }

  /** Attaches provider fields to an existing user row (never overwrites a different provider id). */
  private async attachIdentity(row: SqlRow, identity: ProviderIdentity): Promise<SqlRow> {
    const updates: string[] = [];
    const params: Array<string | number | null> = [];
    const set = (column: string, value: string | number | null) => {
      updates.push(`${column} = ?`);
      params.push(value);
    };
    if (identity.provider === 'google' && identity.providerId && !text(row.google_sub)) {
      set('google_sub', identity.providerId);
    }
    if (identity.provider === 'apple' && identity.providerId && !text(row.apple_sub)) {
      set('apple_sub', identity.providerId);
    }
    if (
      identity.provider === 'telegram' &&
      identity.telegramId &&
      (row.telegram_id === null || row.telegram_id === undefined)
    ) {
      set('telegram_id', identity.telegramId);
    }
    if (identity.email && !text(row.email)) set('email', identity.email);
    if (
      identity.emailVerified &&
      num(row.email_verified) === 0 &&
      identity.email &&
      (!text(row.email) || text(row.email) === identity.email)
    ) {
      set('email_verified', 1);
    }
    if (identity.displayName && !text(row.display_name)) {
      set('display_name', identity.displayName.slice(0, 120));
    }
    if (identity.username && !text(row.username)) set('username', identity.username.slice(0, 64));
    if (identity.avatarUrl && !text(row.avatar_url)) {
      set('avatar_url', identity.avatarUrl.slice(0, 500));
    }
    if (identity.locale && !text(row.locale)) set('locale', identity.locale.slice(0, 8));
    if (updates.length === 0) return row;
    set('updated_at', nowIso());
    params.push(num(row.id));
    await this.db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    return (await this.userById(num(row.id))) ?? row;
  }

  /**
   * Finds or creates the user for a verified provider identity.
   * Same-email identities merge into one account.
   */
  async findOrCreateUser(identity: ProviderIdentity): Promise<AuthUser> {
    const found = await this.findByIdentity(identity);
    if (found) {
      // Verified-email claim on an account whose email was never
      // verified: possible pre-hijack. Never merge into it (its
      // password/sessions/linked providers may be the attacker's);
      // detach the claim and fall through to a clean account.
      if (found.via === 'email' && num(found.row.email_verified) === 0) {
        await this.detachUnverifiedEmailClaim(found.row);
      } else {
        return rowToUser(await this.attachIdentity(found.row, identity));
      }
    }
    // Unverified email already owned by another account: create the
    // provider account without claiming that email.
    if (identity.email && !identity.emailVerified) {
      const owner = await this.db.get('SELECT id FROM users WHERE email = ?', [identity.email]);
      if (owner) return rowToUser(await this.createUser({ ...identity, email: null }));
    }
    return rowToUser(await this.createUser(identity));
  }

  /**
   * Links a provider identity to the signed-in user. When the identity
   * already belongs to another account, merges that account into the
   * signed-in one (wishlist + provider fields move; the other account
   * and its sessions are removed). Returns an error code on conflict
   * that cannot merge safely (both accounts hold different ids for the
   * same provider).
   */
  async linkIdentity(
    userId: number,
    identity: ProviderIdentity,
  ): Promise<{ user: AuthUser } | { error: string }> {
    const me = await this.userById(userId);
    if (!me) return { error: 'user_not_found' };
    // An unverified email claim must never merge (and delete) the
    // account that owns that email.
    if (identity.provider === 'email' && identity.email && !identity.emailVerified) {
      const owner = await this.db.get('SELECT id FROM users WHERE email = ?', [identity.email]);
      if (owner && num(owner.id) !== userId) return { error: 'link_conflict' };
    }
    const found = await this.findByIdentity(identity);
    const other = found?.row;
    if (!other || num(other.id) === userId) {
      const row = await this.attachIdentity(me, identity);
      return { user: rowToUser(row) };
    }
    // Verified-email claim against an unverified-email account:
    // do not merge/delete it or inherit its password/wishlist (it
    // may be a pre-hijack plant). Detach the claim there and attach
    // the now-verified email to the signed-in account only. A
    // conflicting different email on `me` still refuses.
    if (found.via === 'email' && num(other.email_verified) === 0) {
      if (text(me.email) && text(me.email) !== text(other.email)) {
        return { error: 'link_conflict' };
      }
      await this.detachUnverifiedEmailClaim(other);
      const row = await this.attachIdentity(me, identity);
      return { user: rowToUser(row) };
    }
    // Merge `other` into `me` when provider ids do not conflict.
    const conflict =
      (text(me.google_sub) && text(other.google_sub) && text(me.google_sub) !== text(other.google_sub)) ||
      (text(me.apple_sub) && text(other.apple_sub) && text(me.apple_sub) !== text(other.apple_sub)) ||
      (me.telegram_id !== null &&
        me.telegram_id !== undefined &&
        other.telegram_id !== null &&
        other.telegram_id !== undefined &&
        num(me.telegram_id) !== num(other.telegram_id)) ||
      (text(me.email) && text(other.email) && text(me.email) !== text(other.email));
    if (conflict) return { error: 'link_conflict' };

    const otherId = num(other.id);
    await this.db.transaction(async (tx) => {
      const wishlist = await tx.query('SELECT app_slug, created_at FROM user_wishlist WHERE user_id = ?', [otherId]);
      for (const item of wishlist) {
        await tx.run(
          'INSERT OR IGNORE INTO user_wishlist (user_id, app_slug, created_at) VALUES (?, ?, ?)',
          [userId, text(item.app_slug), text(item.created_at)],
        );
      }
      await tx.run('DELETE FROM user_wishlist WHERE user_id = ?', [otherId]);
      const recent = await tx.query(
        'SELECT app_slug, viewed_at FROM user_recent_views WHERE user_id = ? ORDER BY viewed_at DESC',
        [otherId],
      );
      for (const item of recent) {
        await tx.run('DELETE FROM user_recent_views WHERE user_id = ? AND app_slug = ?', [
          userId,
          text(item.app_slug),
        ]);
        await tx.run(
          'INSERT INTO user_recent_views (user_id, app_slug, viewed_at) VALUES (?, ?, ?)',
          [userId, text(item.app_slug), text(item.viewed_at)],
        );
      }
      await tx.run('DELETE FROM user_recent_views WHERE user_id = ?', [otherId]);
      await tx.run('DELETE FROM sessions WHERE user_id = ?', [otherId]);
      // Free the unique provider ids before attaching them to `me`.
      await tx.run(
        'UPDATE users SET email = NULL, google_sub = NULL, telegram_id = NULL, apple_sub = NULL WHERE id = ?',
        [otherId],
      );
      await tx.run('DELETE FROM users WHERE id = ?', [otherId]);
    });
    const mergedIdentity: ProviderIdentity = {
      ...identity,
      email: identity.email ?? (text(other.email) || null),
      emailVerified: identity.emailVerified || num(other.email_verified) === 1,
      displayName: identity.displayName || text(other.display_name),
      username: identity.username || text(other.username),
      avatarUrl: identity.avatarUrl || text(other.avatar_url),
      locale: identity.locale || text(other.locale),
    };
    if (text(other.google_sub)) {
      await this.db.run('UPDATE users SET google_sub = ? WHERE id = ? AND (google_sub IS NULL OR google_sub = ?)', [
        text(other.google_sub),
        userId,
        '',
      ]);
    }
    if (text(other.apple_sub)) {
      await this.db.run('UPDATE users SET apple_sub = ? WHERE id = ? AND (apple_sub IS NULL OR apple_sub = ?)', [
        text(other.apple_sub),
        userId,
        '',
      ]);
    }
    if (other.telegram_id !== null && other.telegram_id !== undefined) {
      await this.db.run('UPDATE users SET telegram_id = ? WHERE id = ? AND telegram_id IS NULL', [
        num(other.telegram_id),
        userId,
      ]);
    }
    // The merged-away account's password is never inherited: it may
    // have been set under an unverified email claim. The owner sets
    // a fresh password while signed in if they want one.
    const fresh = (await this.userById(userId)) ?? me;
    const row = await this.attachIdentity(fresh, mergedIdentity);
    return { user: rowToUser(row) };
  }

  // --- Email + password -------------------------------------------------

  async registerWithEmail(
    email: string,
    password: string,
    displayName: string,
  ): Promise<{ user: AuthUser } | { error: string }> {
    const existing = await this.db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (existing) {
      // Never set a password on an existing (possibly password-less
      // provider) account from an unauthenticated registration: that
      // is account takeover by email assertion. The owner signs in
      // with their provider / magic link and sets a password while
      // authenticated.
      return { error: 'email_taken' };
    }
    const row = await this.createUser({ provider: 'email', email, displayName });
    await this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', [
      hashPassword(password),
      num(row.id),
    ]);
    const fresh = await this.userById(num(row.id));
    return { user: rowToUser(fresh ?? row) };
  }

  async loginWithEmail(email: string, password: string): Promise<AuthUser | null> {
    const row = await this.db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!row || !text(row.password_hash)) {
      // Spend comparable time on unknown emails to blunt enumeration.
      verifyPassword(password, hashPassword('timing-equalizer'));
      return null;
    }
    if (!verifyPassword(password, text(row.password_hash))) return null;
    return rowToUser(row);
  }

  async setPassword(userId: number, password: string): Promise<void> {
    await this.db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      hashPassword(password),
      nowIso(),
      userId,
    ]);
  }

  /** True when the account has a password and it matches. */
  async verifyUserPassword(userId: number, password: string): Promise<boolean> {
    const row = await this.userById(userId);
    if (!row || !text(row.password_hash)) return false;
    return verifyPassword(password, text(row.password_hash));
  }

  /** Drops every session except the caller's current token. */
  async deleteOtherSessions(userId: number, keepToken: string): Promise<void> {
    if (!keepToken) {
      await this.deleteAllSessions(userId);
      return;
    }
    await this.db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [
      userId,
      sha256Hex(keepToken),
    ]);
  }

  // --- Magic links --------------------------------------------------------

  async createMagicToken(email: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.db.run('DELETE FROM magic_tokens WHERE email = ?', [email]);
    await this.db.run(
      'INSERT INTO magic_tokens (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [
        sha256Hex(token),
        email,
        new Date(now).toISOString(),
        new Date(now + MAGIC_LINK_MINUTES * 60 * 1000).toISOString(),
      ],
    );
    return token;
  }

  async consumeMagicToken(token: string): Promise<AuthUser | null> {
    const hash = sha256Hex(token);
    const row = await this.db.get('SELECT * FROM magic_tokens WHERE token_hash = ?', [hash]);
    if (!row) return null;
    const deleted = await this.db.run('DELETE FROM magic_tokens WHERE token_hash = ?', [hash]);
    if (!deleted.changes) return null;
    if (Date.parse(text(row.expires_at)) <= Date.now()) return null;
    const email = text(row.email);
    await this.db.run('DELETE FROM magic_tokens WHERE email = ?', [email]);
    return this.findOrCreateUser({ provider: 'email', email, emailVerified: true });
  }

  // --- Sessions -----------------------------------------------------------

  async createSession(userId: number, userAgent: string): Promise<{ token: string; expiresAt: string }> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = new Date(now + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await this.db.run(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)',
      [sha256Hex(token), userId, new Date(now).toISOString(), expiresAt, userAgent.slice(0, 200)],
    );
    return { token, expiresAt };
  }

  async userForSession(token: string): Promise<AuthUser | null> {
    if (!token) return null;
    const hash = sha256Hex(token);
    const row = await this.db.get('SELECT * FROM sessions WHERE token_hash = ?', [hash]);
    if (!row) return null;
    if (Date.parse(text(row.expires_at)) <= Date.now()) {
      await this.db.run('DELETE FROM sessions WHERE token_hash = ?', [hash]);
      return null;
    }
    return this.getUser(num(row.user_id));
  }

  async deleteSession(token: string): Promise<void> {
    if (!token) return;
    await this.db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256Hex(token)]);
  }

  async deleteAllSessions(userId: number): Promise<void> {
    await this.db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }

  // --- Profile + wishlist ---------------------------------------------------

  async updateProfile(
    userId: number,
    patch: { displayName?: string; locale?: string; avatarUrl?: string },
  ): Promise<AuthUser | null> {
    const updates: string[] = [];
    const params: Array<string | number> = [];
    if (patch.displayName !== undefined) {
      updates.push('display_name = ?');
      params.push(patch.displayName.slice(0, 120));
    }
    if (patch.locale !== undefined) {
      updates.push('locale = ?');
      params.push(patch.locale.slice(0, 8));
    }
    if (patch.avatarUrl !== undefined) {
      updates.push('avatar_url = ?');
      params.push(patch.avatarUrl.slice(0, 500));
    }
    if (updates.length === 0) return this.getUser(userId);
    updates.push('updated_at = ?');
    params.push(nowIso(), userId);
    await this.db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    return this.getUser(userId);
  }

  async wishlistSlugs(userId: number): Promise<string[]> {
    const rows = await this.db.query(
      'SELECT app_slug FROM user_wishlist WHERE user_id = ? ORDER BY created_at DESC',
      [userId],
    );
    return rows.map((row) => text(row.app_slug)).filter(Boolean);
  }

  async addWishlist(userId: number, slug: string): Promise<string[]> {
    const existing = await this.wishlistSlugs(userId);
    if (!existing.includes(slug) && existing.length >= WISHLIST_MAX) return existing;
    await this.db.run(
      'INSERT OR IGNORE INTO user_wishlist (user_id, app_slug, created_at) VALUES (?, ?, ?)',
      [userId, slug, nowIso()],
    );
    return this.wishlistSlugs(userId);
  }

  async removeWishlist(userId: number, slug: string): Promise<string[]> {
    await this.db.run('DELETE FROM user_wishlist WHERE user_id = ? AND app_slug = ?', [
      userId,
      slug,
    ]);
    return this.wishlistSlugs(userId);
  }

  async mergeWishlist(userId: number, slugs: string[]): Promise<string[]> {
    const now = nowIso();
    const seen = new Set(await this.wishlistSlugs(userId));
    for (const raw of slugs.slice(0, WISHLIST_MAX)) {
      if (typeof raw !== 'string' || !raw) continue;
      const slug = raw.slice(0, 160);
      if (seen.has(slug)) continue;
      if (seen.size >= WISHLIST_MAX) break;
      seen.add(slug);
      await this.db.run(
        'INSERT OR IGNORE INTO user_wishlist (user_id, app_slug, created_at) VALUES (?, ?, ?)',
        [userId, slug, now],
      );
    }
    return this.wishlistSlugs(userId);
  }

  // --- Recently viewed (account-synced; guests use localStorage) ----------

  async recentSlugs(userId: number): Promise<string[]> {
    const rows = await this.db.query(
      'SELECT app_slug FROM user_recent_views WHERE user_id = ? ORDER BY viewed_at DESC',
      [userId],
    );
    return rows.map((row) => text(row.app_slug)).filter(Boolean).slice(0, RECENT_MAX);
  }

  /** Records a view: newest first, de-duplicated, capped at RECENT_MAX. */
  async recordRecent(userId: number, slug: string): Promise<string[]> {
    const clean = slug.slice(0, 160);
    await this.db.run('DELETE FROM user_recent_views WHERE user_id = ? AND app_slug = ?', [
      userId,
      clean,
    ]);
    await this.db.run(
      'INSERT INTO user_recent_views (user_id, app_slug, viewed_at) VALUES (?, ?, ?)',
      [userId, clean, nowIso()],
    );
    await this.pruneRecent(userId);
    return this.recentSlugs(userId);
  }

  /**
   * Merges a guest (localStorage) list into the account list. The
   * client list is newest-first; its entries are stamped just
   * before now in order, so they lead, and server-only entries
   * follow in their stored order. Result is capped at RECENT_MAX.
   */
  async mergeRecent(userId: number, slugs: string[]): Promise<string[]> {
    const now = Date.now();
    const seen = new Set<string>();
    let offset = 0;
    for (const raw of slugs.slice(0, RECENT_MAX)) {
      if (typeof raw !== 'string' || !raw) continue;
      const slug = raw.slice(0, 160);
      if (seen.has(slug)) continue;
      seen.add(slug);
      await this.db.run('DELETE FROM user_recent_views WHERE user_id = ? AND app_slug = ?', [
        userId,
        slug,
      ]);
      await this.db.run(
        'INSERT INTO user_recent_views (user_id, app_slug, viewed_at) VALUES (?, ?, ?)',
        [userId, slug, new Date(now - offset).toISOString()],
      );
      offset += 1;
    }
    await this.pruneRecent(userId);
    return this.recentSlugs(userId);
  }

  async removeRecent(userId: number, slug: string): Promise<string[]> {
    await this.db.run('DELETE FROM user_recent_views WHERE user_id = ? AND app_slug = ?', [
      userId,
      slug,
    ]);
    return this.recentSlugs(userId);
  }

  async clearRecent(userId: number): Promise<string[]> {
    await this.db.run('DELETE FROM user_recent_views WHERE user_id = ?', [userId]);
    return [];
  }

  private async pruneRecent(userId: number): Promise<void> {
    const rows = await this.db.query(
      'SELECT app_slug FROM user_recent_views WHERE user_id = ? ORDER BY viewed_at DESC',
      [userId],
    );
    for (const row of rows.slice(RECENT_MAX)) {
      await this.db.run('DELETE FROM user_recent_views WHERE user_id = ? AND app_slug = ?', [
        userId,
        text(row.app_slug),
      ]);
    }
  }

  /** Submissions/reviews/owned apps tied to this account (by Telegram id or email contact). */
  async myActivity(user: AuthUser): Promise<{
    submissions: Array<Record<string, unknown>>;
    reviews: Array<Record<string, unknown>>;
    ownedApps: Array<Record<string, unknown>>;
  }> {
    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (user.telegramId) {
      conditions.push('submitter_tg_id = ?');
      params.push(user.telegramId);
    }
    if (user.email && user.emailVerified) {
      conditions.push('lower(contact) = ?');
      params.push(user.email);
    }
    const submissions = conditions.length
      ? await this.db.query(
          `SELECT id, name, username, category, status, created_at FROM submissions
           WHERE ${conditions.join(' OR ')}
           ORDER BY created_at DESC LIMIT 50`,
          params,
        )
      : [];
    const reviews = await this.db.query(
      `SELECT id, app_slug, rating, text, status, created_at FROM reviews
       WHERE user_id = ? OR (? IS NOT NULL AND tg_user_id = ?)
       ORDER BY created_at DESC LIMIT 50`,
      [user.id, user.telegramId, user.telegramId],
    );
    const ownedApps = user.telegramId
      ? await this.db.query(
          `SELECT slug, name_fa, name_en, category, upvotes, created_at FROM apps
           WHERE owner_tg_id = ? ORDER BY created_at DESC LIMIT 50`,
          [user.telegramId],
        )
      : [];
    return {
      submissions: submissions as Array<Record<string, unknown>>,
      reviews: reviews as Array<Record<string, unknown>>,
      ownedApps: ownedApps as Array<Record<string, unknown>>,
    };
  }
}

/** Sends a magic-link email via Resend. Returns false when unconfigured/failing. */
export async function sendMagicLinkEmail(options: {
  resendApiKey: string;
  from: string;
  to: string;
  link: string;
}): Promise<boolean> {
  if (!options.resendApiKey) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: options.from,
        to: [options.to],
        subject: 'Sign in to MiniBazaar · ورود به مینی‌بازار',
        html: `<p>Tap to sign in to MiniBazaar. This link expires in ${MAGIC_LINK_MINUTES} minutes.</p><p><a href="${options.link}">Sign in · ورود</a></p><p>If you did not request this, ignore this email.</p>`,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
