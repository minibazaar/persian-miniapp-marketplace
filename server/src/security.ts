/**
 * Submission security layer for MiniBazaar.
 *
 * MiniBazaar is a directory: it never hosts third-party app code. The
 * threat model is malicious *listings* — scam, phishing and wallet-drainer
 * bots that try to get listed so users trust them. This module provides:
 *
 * - strict Telegram username/link validation,
 * - scam-pattern scanning over submission text (hard rejects + soft flags),
 * - optional Google Safe Browsing URL checks,
 * - optional Telegram bot-existence verification via the Bot API,
 * - Telegram Mini App initData validation (HMAC-SHA256),
 * - an in-memory per-IP rate limiter.
 *
 * Nothing in this module logs tokens or secrets.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from './config.js';

// ---------------------------------------------------------------------------
// Telegram username / link validation
// ---------------------------------------------------------------------------

/** Telegram usernames: 5–32 chars, letters, digits and underscores. */
export const TELEGRAM_USERNAME_PATTERN = /^[a-zA-Z0-9_]{5,32}$/;

export function isValidTelegramUsername(username: string): boolean {
  return TELEGRAM_USERNAME_PATTERN.test(username);
}

/**
 * The listing link must be an https t.me URL whose first path segment is
 * exactly the submitted username (a Mini App path such as
 * https://t.me/<username>/<app> is allowed). This rejects URL shorteners,
 * look-alike hosts and links pointing at a different bot than claimed.
 */
export function isValidBotLink(username: string, link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.hostname !== 't.me' && url.hostname !== 'telegram.me') return false;
  const firstSegment = url.pathname.split('/').filter(Boolean)[0] ?? '';
  return firstSegment.toLowerCase() === username.toLowerCase();
}

// ---------------------------------------------------------------------------
// Screenshot URL validation
// ---------------------------------------------------------------------------

/** Well-known URL shorteners: rejected so screenshot links stay auditable. */
export const URL_SHORTENER_HOSTS = new Set([
  'bit.ly',
  't.co',
  'tinyurl.com',
  'goo.gl',
  'rb.gy',
  'cutt.ly',
  'is.gd',
  'v.gd',
  's.id',
  'rebrand.ly',
  'shorturl.at',
  'tiny.cc',
  'ow.ly',
  'buff.ly',
  'short.io',
  'bl.ink',
  't.ly',
]);

export const MAX_SCREENSHOTS = 5;
export const MAX_SCREENSHOT_URL_LENGTH = 500;

/**
 * A screenshot reference is valid when it is either one of MiniBazaar's
 * own static assets (/screenshots/<file>) or an https URL on a
 * non-shortener host. Plain http is rejected so galleries never load
 * mixed content.
 */
export function isValidScreenshotUrl(value: string): boolean {
  if (!value || value.length > MAX_SCREENSHOT_URL_LENGTH) return false;
  if (/^\/screenshots\/[a-zA-Z0-9._-]+$/.test(value)) return true;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (!url.hostname.includes('.')) return false;
  if (URL_SHORTENER_HOSTS.has(url.hostname.toLowerCase())) return false;
  return true;
}

export type ScreenshotValidation =
  | { ok: true; screenshots: string[] }
  | { ok: false; error: string; messageFa: string };

/** Validates a screenshots payload (array of URL strings, max 5). */
export function validateScreenshots(input: unknown): ScreenshotValidation {
  if (input === undefined || input === null) return { ok: true, screenshots: [] };
  if (!Array.isArray(input)) {
    return {
      ok: false,
      error: 'invalid_screenshots',
      messageFa: 'لینک اسکرین‌شات‌ها معتبر نیست.',
    };
  }
  const cleaned = input
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
  if (cleaned.length !== input.filter((item) => typeof item === 'string' && item.trim()).length) {
    return {
      ok: false,
      error: 'invalid_screenshots',
      messageFa: 'لینک اسکرین‌شات‌ها معتبر نیست.',
    };
  }
  if (cleaned.length > MAX_SCREENSHOTS) {
    return {
      ok: false,
      error: 'too_many_screenshots',
      messageFa: `حداکثر ${MAX_SCREENSHOTS} اسکرین‌شات می‌توانید اضافه کنید.`,
    };
  }
  for (const url of cleaned) {
    if (!isValidScreenshotUrl(url)) {
      return {
        ok: false,
        error: 'invalid_screenshot_url',
        messageFa:
          'لینک اسکرین‌شات باید یک نشانی https معتبر باشد؛ لینک‌های کوتاه‌شده و http پذیرفته نمی‌شوند.',
      };
    }
  }
  return { ok: true, screenshots: [...new Set(cleaned)] };
}

// ---------------------------------------------------------------------------
// Scam-pattern scanning
// ---------------------------------------------------------------------------

interface ScamPattern {
  code: string;
  pattern: RegExp;
}

/**
 * Hard patterns: unambiguous drainer/scam phrasing. A match rejects the
 * submission outright — no legitimate listing asks for a seed phrase,
 * promises to double sent funds, or "verifies" a wallet.
 */
const HARD_PATTERNS: ScamPattern[] = [
  { code: 'seed_phrase_request', pattern: /seed\s*phrase/i },
  { code: 'seed_phrase_request', pattern: /recovery\s*phrase/i },
  { code: 'seed_phrase_request', pattern: /\bmnemonic\b/i },
  { code: 'seed_phrase_request', pattern: /private\s*key/i },
  { code: 'seed_phrase_request', pattern: /عبارت\s*بازیابی/ },
  { code: 'seed_phrase_request', pattern: /کلمات\s*بازیابی/ },
  { code: 'seed_phrase_request', pattern: /کلید\s*خصوصی/ },
  {
    code: 'fund_doubling',
    pattern: /\bsend\b[^.!?\n]{0,60}\b(get|receive)\b[^.!?\n]{0,60}\b(double|2x|twice)\b/i,
  },
  { code: 'fund_doubling', pattern: /دو\s*برابر/ },
  { code: 'fund_doubling', pattern: /(ارسال|بفرست)[^.!?\n]{0,60}(2x|دو\s*برابر|دوبل)/i },
  { code: 'fake_wallet_verification', pattern: /verify\s+(your\s+)?wallet/i },
  { code: 'fake_wallet_verification', pattern: /validate\s+(your\s+)?wallet/i },
  { code: 'fake_wallet_verification', pattern: /wallet\s+verification/i },
  { code: 'fake_wallet_verification', pattern: /تأیید\s*کیف\s*پول/ },
  { code: 'fake_wallet_verification', pattern: /تایید\s*کیف\s*پول/ },
  { code: 'fake_wallet_verification', pattern: /احراز\s*هویت\s*کیف\s*پول/ },
  { code: 'guaranteed_profit', pattern: /guaranteed\s+(profit|returns?|income)/i },
  { code: 'guaranteed_profit', pattern: /سود\s*تضمینی/ },
  { code: 'guaranteed_profit', pattern: /سود\s*قطعی/ },
  { code: 'guaranteed_profit', pattern: /درآمد\s*تضمینی/ },
  { code: 'seed_phrase_request', pattern: /عبارة\s*(الاسترداد|البذرة|السرية)/ },
  { code: 'seed_phrase_request', pattern: /كلمات\s*الاسترداد/ },
  { code: 'seed_phrase_request', pattern: /المفتاح\s*الخاص/ },
  { code: 'fake_wallet_verification', pattern: /(تحقق|تأكيد|توثيق)\s*(من\s*)?(محفظتك|المحفظة)/ },
  { code: 'guaranteed_profit', pattern: /(ربح|أرباح|عائد)\s*مضمون/ },
  { code: 'fund_doubling', pattern: /(ضاعف|مضاعفة)\s*(أموالك|مالك|رصيدك)/ },
];

/**
 * Soft patterns: terms that appear in scams but also in legitimate apps
 * (airdrops, giveaways, wallet connections). A match never rejects; it
 * flags the submission for closer admin review.
 */
const SOFT_PATTERNS: ScamPattern[] = [
  { code: 'airdrop', pattern: /airdrop/i },
  { code: 'airdrop', pattern: /ایردراپ/ },
  { code: 'giveaway', pattern: /giveaway/i },
  { code: 'giveaway', pattern: /جایزه/ },
  { code: 'giveaway', pattern: /قرعه‌کشی/ },
  { code: 'giveaway', pattern: /قرعه کشی/ },
  { code: 'wallet_connect', pattern: /connect\s+(your\s+)?wallet/i },
  { code: 'wallet_connect', pattern: /اتصال\s*کیف\s*پول/ },
  { code: 'wallet_connect', pattern: /وصل\s*کردن\s*کیف\s*پول/ },
  { code: 'earn_claim', pattern: /earn\s+(money|crypto|ton|usdt)/i },
  { code: 'earn_claim', pattern: /کسب\s*درآمد/ },
  { code: 'earn_claim', pattern: /درآمد\s*روزانه/ },
  { code: 'bonus_claim', pattern: /\bbonus\b/i },
  { code: 'bonus_claim', pattern: /پاداش/ },
  { code: 'risk_free_claim', pattern: /risk[-\s]?free/i },
  { code: 'risk_free_claim', pattern: /بدون\s*ریسک/ },
  { code: 'free_crypto_claim', pattern: /free\s+(crypto|ton|usdt|bitcoin)/i },
  { code: 'free_crypto_claim', pattern: /ارز\s*رایگان/ },
  { code: 'claim_now', pattern: /claim\s+now/i },
  { code: 'claim_now', pattern: /همین\s*حالا\s*دریافت/ },
  { code: 'airdrop', pattern: /إيردروب|ايردروب/ },
  { code: 'wallet_connect', pattern: /(اربط|ربط)\s*(محفظتك|المحفظة)/ },
  { code: 'earn_claim', pattern: /(اربح|اكسب)\s*(المال|الدولار|الكريبتو)/ },
  { code: 'risk_free_claim', pattern: /بدون\s*(مخاطر|خسارة)/ },
  { code: 'free_crypto_claim', pattern: /عملات\s*(رقمية\s*)?مجانية/ },
];

export interface ScamScanResult {
  /** Reason codes for hard (reject) matches. */
  hard: string[];
  /** Reason codes for soft (flag for review) matches. */
  soft: string[];
}

function matchCodes(patterns: ScamPattern[], text: string): string[] {
  const codes: string[] = [];
  for (const { code, pattern } of patterns) {
    if (pattern.test(text) && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

/** Scans submission name + description text for scam phrasing. */
export function scanSubmissionText(...texts: string[]): ScamScanResult {
  // Normalize evasion tricks before matching: zero-width chars,
  // tatweel/diacritics, repeated separators inside words
  // ("s e e d phrase", "seed-phrase", "seed_phrase").
  const combined = texts
    .join('\n')
    .replace(/[\u200B-\u200F\uFEFF\u0640\u064B-\u0652]/g, '')
    .replace(/([a-zA-Z])[-_.*]([a-zA-Z])/g, '$1$2')
    .replace(/\b(?:[a-zA-Z] ){3,}[a-zA-Z]\b/g, (m) => m.replace(/ /g, ''));
  return {
    hard: matchCodes(HARD_PATTERNS, combined),
    soft: matchCodes(SOFT_PATTERNS, combined),
  };
}

// ---------------------------------------------------------------------------
// Google Safe Browsing (optional)
// ---------------------------------------------------------------------------

export type UrlSafetyResult = 'safe' | 'blocked' | 'skipped';

/**
 * Checks URLs against Google Safe Browsing (MALWARE / SOCIAL_ENGINEERING).
 * Returns 'skipped' when no API key is configured or the API errors —
 * URL safety is defense-in-depth and must never block submissions because
 * of our own outage or missing key.
 */
export async function checkUrlsSafety(config: Config, urls: string[]): Promise<UrlSafetyResult> {
  if (!config.googleSafeBrowsingKey || urls.length === 0) return 'skipped';
  try {
    const response = await fetch(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(config.googleSafeBrowsingKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: { clientId: 'minibazaar', clientVersion: '1.0' },
          threatInfo: {
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: urls.map((url) => ({ url })),
          },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) return 'skipped';
    const data = (await response.json()) as { matches?: unknown[] };
    return Array.isArray(data.matches) && data.matches.length > 0 ? 'blocked' : 'safe';
  } catch {
    return 'skipped';
  }
}

/** Extracts up to `max` http(s) URLs from free text. */
export function extractUrls(text: string, max = 3): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
  return [...new Set(matches.map((url) => url.replace(/[.,;:]+$/, '')))].slice(0, max);
}

// ---------------------------------------------------------------------------
// Telegram bot existence check (optional, needs BOT_TOKEN)
// ---------------------------------------------------------------------------

export type BotExistenceResult = 'bot' | 'not-found' | 'not-bot' | 'unknown';

/**
 * Verifies via Bot API getChat that @username exists and is a bot.
 * 'unknown' covers network/API failures: callers accept-but-flag so a
 * Telegram outage never blocks legitimate submissions.
 */
export async function verifyBotExists(
  config: Config,
  username: string,
): Promise<BotExistenceResult> {
  if (!config.botToken) return 'unknown';
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${config.botToken}/getChat?chat_id=${encodeURIComponent('@' + username)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { type?: string };
      description?: string;
    };
    if (data.ok && data.result) {
      if (process.env.BOT_CHECK_DEBUG) {
        console.log(`[bot-check] @${username} getChat type=${data.result.type ?? '(none)'}`);
      }
      // Bot API quirk (verified live 10 Dec 2026): getChat reports bots
      // with chat type "private", not "bot". Existence is proven by the
      // ok result; bot-ness follows from the username suffix, which
      // Telegram reserves for bot accounts. Channels/groups/supergroups
      // and plain users are not bots.
      if (data.result.type === 'bot') return 'bot';
      if (data.result.type === 'private') {
        // getChat cannot tell a bot from a user (both are "private").
        // The bot username suffix is one proof, but Telegram main-app
        // bots (e.g. @major, @notpixel, @tribute) carry plain
        // usernames — their public t.me page shows a "Start Bot"
        // action where a user page shows "Send Message".
        if (/bot$/i.test(username)) return 'bot';
        return verifyBotExistsViaPublicPage(username);
      }
      return 'not-bot';
    }
    if (process.env.BOT_CHECK_DEBUG) {
      console.log(
        `[bot-check] @${username} getChat ok=${data.ok} description=${data.description ?? '(none)'}`,
      );
    }
    if ((data.description ?? '').toLowerCase().includes('chat not found')) {
      // Bot API quirk: getChat by @username answers "chat not found" for
      // bots the calling bot has never interacted with, even when the
      // bot exists. Confirm via the public t.me page before concluding.
      return verifyBotExistsViaPublicPage(username);
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Fallback existence/type check via the public t.me page. An existing
 * bot's page carries its profile block and a "Send Message" action;
 * channels/groups show join/preview actions instead, and a nonexistent
 * username gets Telegram's generic contact page with no profile.
 * Telegram requires bot usernames to end in "bot".
 */
export async function verifyBotExistsViaPublicPage(
  username: string,
): Promise<BotExistenceResult> {
  try {
    const response = await fetch(`https://t.me/${encodeURIComponent(username)}`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; MiniBazaarBotCheck/1.0)' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 'unknown';
    const html = await response.text();
    // Existing public entities carry an og:title profile meta; a
    // nonexistent username gets the generic contact page without one.
    // A public profile whose username ends in "bot" is a bot —
    // Telegram reserves that suffix for bot accounts.
    const hasProfile = html.includes('property="og:title"');
    if (!hasProfile) {
      return html.includes('you can contact') ? 'not-found' : 'unknown';
    }
    // Bot pages carry a "Start Bot" action button; plain user pages
    // show "Send Message" instead. The suffix check covers bots
    // whose page layout differs.
    const isBotPage = /bot$/i.test(username) || html.includes('>Start Bot<');
    return isBotPage ? 'bot' : 'not-bot';
  } catch {
    return 'unknown';
  }
}

// ---------------------------------------------------------------------------
// Telegram Mini App initData validation
// ---------------------------------------------------------------------------

export interface InitDataValidation {
  valid: boolean;
  userId?: number;
  reason?: string;
}

const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;
const INIT_DATA_FUTURE_SKEW_SECONDS = 5 * 60;

/**
 * Validates Telegram Mini App initData per the official algorithm:
 * secret = HMAC_SHA256(key="WebAppData", message=botToken); the hash field
 * must equal HMAC_SHA256(secret, data-check-string), where the check
 * string is the remaining fields sorted as `key=value` lines. auth_date
 * must be fresh (≤ 24h, small future skew allowed).
 *
 * Bot API 8.0 added a `signature` field (Ed25519, for third-party
 * validation). Telegram's HMAC section says the check string covers
 * "all received fields", while its third-party section excludes both
 * `hash` and `signature` — and clients in the wild differ on which
 * string the `hash` was computed over. Both variants require the bot
 * token to produce, so accepting either is safe; `signature` itself is
 * never trusted here.
 */
export function validateInitData(
  initData: string,
  botToken: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): InitDataValidation {
  if (!botToken) return { valid: false, reason: 'no_bot_token' };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return { valid: false, reason: 'unparseable' };
  }

  const hash = params.get('hash');
  if (!hash) return { valid: false, reason: 'missing_hash' };

  const buildCheckString = (excludeSignature: boolean): string => {
    const pairs: string[] = [];
    params.forEach((value, key) => {
      if (key === 'hash') return;
      if (excludeSignature && key === 'signature') return;
      pairs.push(`${key}=${value}`);
    });
    pairs.sort();
    return pairs.join('\n');
  };

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const providedBuffer = Buffer.from(hash.toLowerCase());
  const hashMatches = (dataCheckString: string): boolean => {
    const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex');
    const expectedBuffer = Buffer.from(expected);
    return (
      providedBuffer.length === expectedBuffer.length &&
      timingSafeEqual(providedBuffer, expectedBuffer)
    );
  };
  const matched =
    hashMatches(buildCheckString(false)) ||
    (params.has('signature') && hashMatches(buildCheckString(true)));
  if (!matched) {
    return { valid: false, reason: 'hash_mismatch' };
  }

  const authDate = Number.parseInt(params.get('auth_date') ?? '', 10);
  if (!Number.isFinite(authDate)) return { valid: false, reason: 'missing_auth_date' };
  if (nowSeconds - authDate > INIT_DATA_MAX_AGE_SECONDS) {
    return { valid: false, reason: 'expired' };
  }
  if (authDate - nowSeconds > INIT_DATA_FUTURE_SKEW_SECONDS) {
    return { valid: false, reason: 'future_auth_date' };
  }

  let userId: number | undefined;
  const userRaw = params.get('user');
  if (userRaw) {
    try {
      const user = JSON.parse(userRaw) as { id?: number };
      if (typeof user.id === 'number') userId = user.id;
    } catch {
      // A malformed user field does not invalidate a correct hash.
    }
  }
  return { valid: true, userId };
}

// ---------------------------------------------------------------------------
// In-memory per-IP rate limiting
// ---------------------------------------------------------------------------

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Rate-limit identity; defaults to req.ip. */
  keyFn?: (req: Request) => string;
}

/** Length-normalized timing-safe secret comparison. */
export function secretEquals(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Client IP trusted for rate limiting / analytics.
 *
 * The Pages proxy attests the real client IP in X-Forwarded-For,
 * but the Render origin is directly reachable, so a direct caller
 * could spoof that header and mint fresh rate-limit identities.
 * When a proxy shared secret is configured, the forwarded IP
 * (req.ip under trust-proxy=1) is honoured only on requests
 * carrying the matching x-proxy-secret header (the proxy strips
 * any client-supplied copy and sets its own); direct callers fall
 * back to their socket address. Without a configured secret the
 * legacy req.ip behaviour is kept so existing deployments do not
 * collapse all proxied users onto Cloudflare egress IPs before
 * the secret is rolled out on both sides.
 */
export function trustedClientIp(req: Request, proxySharedSecret?: string): string {
  const secret = (proxySharedSecret ?? '').trim();
  if (secret && !secretEquals(req.header('x-proxy-secret') ?? '', secret)) {
    return req.socket.remoteAddress ?? 'unknown';
  }
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/**
 * Fixed-window-ish sliding limiter: keeps request timestamps per IP and
 * rejects with 429 once `max` requests fall inside `windowMs`. In-memory
 * only — adequate for a single-instance directory API; a shared store
 * would be needed if the server ever scales horizontally.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    // Bound memory: evict stale keys when the map grows large,
    // then oldest-inserted keys. Never clear() everything — a
    // flood of fresh keys must not reset every existing limit.
    if (hits.size > 10000) {
      const cutoff = Date.now() - options.windowMs;
      for (const [key, stamps] of hits) {
        if (stamps.every((ts) => ts <= cutoff)) hits.delete(key);
      }
      while (hits.size > 20000) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    const key = options.keyFn ? options.keyFn(req) : (req.ip ?? req.socket.remoteAddress ?? 'unknown');
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= options.max) {
      hits.set(key, recent);
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((recent[0] + options.windowMs - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'rate_limited',
        messageFa: 'درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.',
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
