/**
 * Scam-check v2 engine.
 *
 * Accepts Telegram usernames/links, arbitrary URLs and wallet
 * addresses (TON / EVM / Solana), and produces the v2 response shape
 * (inputType, normalized, slug, score, verdict, factors,
 * catalogMatch, impersonation, checkedAt) with legacy fields merged
 * in additively by the store layer.
 *
 * Architecture: `parseCheckInput` classifies the raw input; the store
 * gathers facts (catalog entries, confirmed reports, the legacy
 * score, wallet blocklist hits); URL inputs are redirect-resolved
 * behind strict SSRF guards; a `RiskProvider` turns facts into
 * explainable factors. `HeuristicProvider` always runs;
 * `WebacyProvider` (webacy.ts) adds external DD.xyz risk signals
 * when WEBACY_API_KEY is configured and contributes nothing
 * otherwise.
 *
 * Telegram scoring reuses the legacy engine (scam-risk.ts) as its
 * base so pre-v2 scores never regress, then layers v2 pattern
 * factors (brand+suffix combos, digit/underscore stuffing, homoglyph
 * usernames, bot-suffix brand misuse) on top.
 */
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { domainToUnicode } from 'node:url';
import {
  foldUsername,
  KNOWN_BRAND_USERNAMES,
  levenshtein,
  parseTelegramUsername,
} from './scam-risk.js';
import { URL_SHORTENER_HOSTS } from './security.js';
import type {
  ScamCheckCatalogMatch,
  ScamCheckFactorV2,
  ScamCheckImpersonation,
  ScamCheckInputType,
  ScamFactorSeverity,
  ScamRiskFactor,
  ScamVerdict,
} from './types.js';

/** Every factor id the v2 engine can emit (stable i18n keys). */
export const CHECK_V2_FACTOR_IDS = [
  // Legacy-converted telegram factors (ids preserved from v1).
  'confirmed_report',
  'in_catalog',
  'green_check',
  'no_green_check',
  'many_reviews',
  'no_reviews',
  'high_rating',
  'low_rating',
  'established_listing',
  'new_listing',
  'large_user_base',
  'not_in_catalog',
  'impersonates_brand',
  'impersonates_app',
  'risky_tokens',
  'many_digits',
  'many_underscores',
  'long_username',
  // v2 telegram additions.
  'exact_brand_match',
  'catalog_green_check',
  'catalog_no_green_check',
  'brand_suffix_combo',
  'digit_stuffing',
  'underscore_stuffing',
  'bot_suffix_brand_misuse',
  'homoglyph_username',
  'throwaway_pattern',
  // URL factors.
  'url_known_official',
  'url_unknown_baseline',
  'url_shortener',
  'url_punycode_host',
  'url_homoglyph_host',
  'url_impersonates_brand',
  'url_userinfo_trick',
  'url_ip_literal_host',
  'url_http_not_https',
  'url_redirect_chain',
  'url_redirects_elsewhere',
  'url_redirects_to_telegram',
  'url_private_ip_blocked',
  'url_unreachable',
  'url_telegram_invite_link',
  // Wallet factors.
  'wallet_format_valid',
  'wallet_format_invalid',
  'wallet_no_history',
  'wallet_blocklisted',
  'wallet_zero_address',
  'wallet_burn_address',
  // Unknown-input factors.
  'unrecognized_input',
  'possible_seed_phrase',
  // Webacy (DD.xyz) external risk factors (webacy.ts).
  'webacy_address_high_risk',
  'webacy_address_medium_risk',
  'webacy_address_low_risk',
  'webacy_contract_high_risk',
  'webacy_contract_medium_risk',
  'webacy_contract_low_risk',
  'webacy_url_phishing',
  'webacy_url_lookalike',
  'webacy_url_known_site',
  'webacy_url_no_verdict',
] as const;

// ---------------------------------------------------------------------------
// Confusable folding + lookalike scoring
// ---------------------------------------------------------------------------

/**
 * Unicode lookalikes that render like Latin letters (Cyrillic, Greek,
 * fullwidth). Telegram usernames are ASCII-only, so a "username"
 * containing these is a visual clone attempt.
 */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x',
  'к': 'k', 'м': 'm', 'н': 'h', 'т': 't', 'в': 'b', 'і': 'i', 'ј': 'j',
  'ѕ': 's', 'һ': 'h', 'ԁ': 'd', 'ԝ': 'w', 'ԛ': 'q',
  'А': 'a', 'В': 'b', 'Е': 'e', 'К': 'k', 'М': 'm', 'Н': 'h', 'О': 'o',
  'Р': 'p', 'С': 'c', 'Т': 't', 'Х': 'x', 'І': 'i',
  // Greek
  'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p',
  'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w', 'β': 'b', 'η': 'n', 'μ': 'u',
  'π': 'n', 'ς': 's', 'σ': 's', 'Α': 'a', 'Β': 'b', 'Ε': 'e', 'Η': 'h',
  'Ι': 'i', 'Κ': 'k', 'Μ': 'm', 'Ν': 'n', 'Ο': 'o', 'Ρ': 'p', 'Τ': 't',
  'Χ': 'x', 'Ζ': 'z',
  // Latin Extended / misc
  'ɑ': 'a', 'ı': 'i', 'ł': 'l', 'ø': 'o',
  'ⅼ': 'l', 'ⅰ': 'i', 'ⅴ': 'v', 'ⅹ': 'x',
};

const ZERO_WIDTH_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g;

/**
 * Folds a string for lookalike comparison: strips zero-width
 * characters, maps Cyrillic/Greek confusables to Latin, then applies
 * the legacy fold (leet digits, underscore removal, rn→m, vv→w).
 */
export function foldConfusable(input: string): string {
  let mapped = '';
  for (const ch of input.replace(ZERO_WIDTH_RE, '')) {
    mapped += CONFUSABLES[ch] ?? ch;
  }
  return foldUsername(mapped);
}

/** Maps confusables to ASCII without the leet/underscore fold. */
function confusableToAscii(input: string): string {
  let mapped = '';
  for (const ch of input.replace(ZERO_WIDTH_RE, '')) {
    mapped += CONFUSABLES[ch] ?? ch;
  }
  return mapped;
}

/** 0–1 similarity on confusable-folded forms (1 = visual clone). */
export function foldedSimilarity(a: string, b: string): number {
  const fa = foldConfusable(a);
  const fb = foldConfusable(b);
  const maxLen = Math.max(fa.length, fb.length);
  if (maxLen === 0) return 1;
  return Math.round((1 - levenshtein(fa, fb) / maxLen) * 1000) / 1000;
}

/**
 * Brand handles impersonators clone (exact match = the genuine
 * handle). Extends the legacy list with catalog-adjacent official
 * bots. Brand *words* used for combo detection live in BRAND_WORDS.
 */
export const BRAND_TARGETS: readonly string[] = [
  ...new Set([
    ...KNOWN_BRAND_USERNAMES,
    'notcoin_bot',
    'hamster_kombat_bot',
    'catizenbot',
    'mytonwallet',
  ]),
];

/** Brand words for brand+suffix combo detection (substring match). */
const BRAND_WORDS: readonly string[] = [
  'telegram',
  'wallet',
  'notcoin',
  'hamsterkombat',
  'blum',
  'catizen',
  'tonkeeper',
  'mytonwallet',
  'trustwallet',
  'metamask',
  'binance',
  'okx',
  'bybit',
  'kucoin',
  'premium',
  'toncoin',
  'fragment',
  'getgems',
  'phantom',
  'minibazaar',
];

/** Suffix/prefix tokens that turn a brand mention into a scam combo. */
const COMBO_TOKENS: readonly string[] = [
  'support',
  'help',
  'official',
  'gift',
  'airdrop',
  'claim',
  'bonus',
  'premium',
  'verify',
  'admin',
  'free',
  'giveaway',
  'prize',
  'reward',
  'security',
  'recovery',
  'unlock',
  'helpdesk',
];

export interface LookalikeMatch {
  similarTo: string;
  similarity: number;
  kind: 'catalog' | 'brand';
  /** Edit distance on confusable-folded forms. */
  distance: number;
}

/**
 * Finds the closest genuine username (catalog or brand) that the
 * checked name imitates. Exact matches return null. A match needs
 * folded edit distance ≤ 2 or folded similarity ≥ 0.8.
 */
export function findLookalike(
  username: string,
  catalogUsernames: readonly string[],
): LookalikeMatch | null {
  const folded = foldConfusable(username);
  let best: LookalikeMatch | null = null;

  const consider = (target: string, kind: 'catalog' | 'brand') => {
    const targetLower = target.toLowerCase();
    if (targetLower === username) return;
    const targetFolded = foldConfusable(targetLower);
    const distance = levenshtein(folded, targetFolded);
    const maxLen = Math.max(folded.length, targetFolded.length);
    const similarity = maxLen === 0 ? 1 : 1 - distance / maxLen;
    if (distance > 2 && similarity < 0.8) return;
    const candidate: LookalikeMatch = {
      similarTo: targetLower,
      similarity: Math.round(similarity * 1000) / 1000,
      kind,
      distance,
    };
    if (
      !best ||
      candidate.similarity > best.similarity ||
      (candidate.similarity === best.similarity && candidate.distance < best.distance)
    ) {
      best = candidate;
    }
  };

  for (const target of catalogUsernames) consider(target, 'catalog');
  for (const target of BRAND_TARGETS) consider(target, 'brand');
  return best;
}

// ---------------------------------------------------------------------------
// Wallet format validation
// ---------------------------------------------------------------------------

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Decodes base58 to bytes; null on invalid characters. */
export function decodeBase58(input: string): Uint8Array | null {
  if (!input) return null;
  const bytes: number[] = [0];
  for (const ch of input) {
    const value = BASE58_ALPHABET.indexOf(ch);
    if (value < 0) return null;
    let carry = value;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  while (leadingZeros < input.length && input[leadingZeros] === '1') leadingZeros++;
  const body = bytes.reverse();
  while (body.length > 0 && body[0] === 0) body.shift();
  return new Uint8Array([...new Array(leadingZeros).fill(0), ...body]);
}

/** CRC-16/XMODEM, as used by TON friendly addresses. */
export function crc16Xmodem(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export interface WalletValidation {
  valid: boolean;
  zeroAddress: boolean;
  burnAddress: boolean;
}

export function validateEvmAddress(input: string): WalletValidation {
  const valid = /^0x[0-9a-fA-F]{40}$/.test(input);
  const lower = input.toLowerCase();
  return {
    valid,
    zeroAddress: lower === '0x0000000000000000000000000000000000000000',
    burnAddress: /^0x0{24,}dead$/.test(lower),
  };
}

const TON_FRIENDLY_TAGS = new Set([0x11, 0x51, 0x91, 0xd1]);

export function validateTonAddress(input: string): WalletValidation {
  const raw = /^(-1|0):([0-9a-fA-F]{64})$/.exec(input);
  if (raw) {
    const hex = raw[2].toLowerCase();
    return { valid: true, zeroAddress: /^0+$/.test(hex), burnAddress: false };
  }
  if (/^[A-Za-z0-9_-]{48}$/.test(input)) {
    const bytes = Buffer.from(input, 'base64url');
    if (bytes.length === 36 && TON_FRIENDLY_TAGS.has(bytes[0])) {
      const expectedCrc = (bytes[34] << 8) | bytes[35];
      const valid = crc16Xmodem(bytes.subarray(0, 34)) === expectedCrc;
      const hash = bytes.subarray(2, 34);
      return { valid, zeroAddress: hash.every((b) => b === 0), burnAddress: false };
    }
  }
  return { valid: false, zeroAddress: false, burnAddress: false };
}

export function validateSolanaAddress(input: string): WalletValidation {
  const decoded = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input) ? decodeBase58(input) : null;
  const valid = decoded !== null && decoded.length === 32;
  return {
    valid,
    zeroAddress: valid && decoded.every((b) => b === 0),
    burnAddress: false,
  };
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

export interface ParsedCheckInput {
  inputType: ScamCheckInputType;
  normalized: string;
  /** Telegram username when inputType is 'telegram'. */
  telegramUsername?: string;
  /** True when the username contained confusable/homoglyph chars. */
  homoglyph?: boolean;
  /** Parsed URL when inputType is 'url'. */
  url?: URL;
  /** t.me invite link (opaque, no username). */
  inviteLink?: boolean;
  /** Wallet format verdict when inputType is a wallet type. */
  wallet?: WalletValidation;
  /** Input looks like a seed phrase (never stored raw). */
  seedPhraseLike?: boolean;
}

const USERNAME_RE = /^[a-z][a-z0-9_]{3,31}$/;
const URLISH_RE = /^(https?:\/\/|www\.)/i;
const HOSTISH_RE = /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i;
const TELEGRAM_HOSTS = new Set(['t.me', 'telegram.me', 'telegram.dog']);

function looksLikeSeedPhrase(raw: string): boolean {
  // Case-insensitive, tolerant of numbering ("1. abandon 2. ability"),
  // commas and extra whitespace — a capitalized or numbered mnemonic
  // is still a mnemonic and must never be persisted.
  const cleaned = raw
    .toLowerCase()
    .replace(/\b\d{1,2}\s*[.)\-:]/g, ' ')
    .replace(/[,;|]/g, ' ');
  const words = cleaned.trim().split(/\s+/).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) return false;
  return words.every((word) => /^[a-z]{3,8}$/.test(word));
}

/**
 * True when the input looks like a raw secret (private key / extended
 * private key / PEM / WIF / Solana secret key) rather than a public
 * identifier. Such inputs are redacted before any persistence and
 * never echoed back in stored results.
 */
export function looksLikeSecret(raw: string): boolean {
  const value = raw.trim();
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) return true;
  if (/^(xprv|yprv|zprv|tprv)[1-9A-HJ-NP-Za-km-z]{100,}$/.test(value)) return true;
  // 64-hex (with or without 0x) is an EVM private key shape; it is
  // also a tx-hash shape, but MiniBazaar has no tx-hash check, so
  // redacting is the safe side.
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(value)) return true;
  // WIF private key (51-52 base58 chars, 5/K/L prefix).
  if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(value)) return true;
  // Solana secret key: 64 bytes base58-encoded (~87-88 chars). Public
  // Solana addresses decode to 32 bytes (<=44 chars), so no overlap.
  if (/^[1-9A-HJ-NP-Za-km-z]{86,88}$/.test(value)) return true;
  // Embedded secret anywhere in free text (e.g. pasted with a label).
  if (/(0x)?[0-9a-fA-F]{64}/.test(value) && value.length > 66) return true;
  return false;
}

function normalizeUrlForCheck(url: URL): string {
  const rawPath = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  // Redact long token-like path segments (reset links, API keys in
  // paths) so stored checks never persist embedded credentials.
  const path = rawPath
    .split('/')
    .map((segment) =>
      segment.length >= 24 && /^[A-Za-z0-9._~+\-=]+$/.test(segment) ? 'redacted' : segment,
    )
    .join('/');
  return `${url.hostname.toLowerCase()}${path}`;
}

/**
 * Full cache identity for a URL check: scheme, host, port, path and
 * query all matter — two URLs differing only by port/query must never
 * share a cached verdict. Query values are hashed, never stored.
 */
export function urlCacheKey(url: URL): string {
  return `${url.protocol}//${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ''}${url.pathname}?${sha256Hex(url.search).slice(0, 16)}`;
}

/** Classifies raw user input into a v2 check input. Pure. */
export function parseCheckInput(rawInput: string): ParsedCheckInput {
  const raw = rawInput.trim().slice(0, 500);
  if (!raw) return { inputType: 'unknown', normalized: '' };

  if (looksLikeSeedPhrase(raw) || looksLikeSecret(raw)) {
    return { inputType: 'unknown', normalized: 'redacted-secret', seedPhraseLike: true };
  }

  // EVM (also catches malformed 0x… so it can be flagged, not lost).
  if (/^0x[0-9a-fA-F]+$/.test(raw)) {
    const normalized = raw.toLowerCase();
    return { inputType: 'wallet-evm', normalized, wallet: validateEvmAddress(normalized) };
  }

  // TON raw form (workchain:hex).
  if (/^-?\d+:[0-9a-fA-F]+$/.test(raw)) {
    const normalized = raw.toLowerCase();
    return { inputType: 'wallet-ton', normalized, wallet: validateTonAddress(normalized) };
  }

  // TON friendly form: 48-char base64url with a known tag prefix.
  if (/^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(raw)) {
    return { inputType: 'wallet-ton', normalized: raw, wallet: validateTonAddress(raw) };
  }

  // Solana: base58 decoding to exactly 32 bytes (usernames are ≤32
  // chars and cannot decode to 32 bytes, so there is no overlap).
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw)) {
    const wallet = validateSolanaAddress(raw);
    if (wallet.valid) return { inputType: 'wallet-solana', normalized: raw, wallet };
  }

  // Telegram links and usernames via the legacy parser.
  const telegram = parseTelegramUsername(raw);
  if (telegram.ok) {
    return { inputType: 'telegram', normalized: telegram.username, telegramUsername: telegram.username };
  }

  // Homoglyph usernames: Cyrillic/Greek clones of a valid username.
  const bareCandidate = raw.replace(/^@+/, '').split(/[/?#\s]/)[0] ?? '';
  if (/[^\x00-\x7F]/.test(bareCandidate)) {
    const ascii = confusableToAscii(bareCandidate).toLowerCase();
    if (USERNAME_RE.test(ascii)) {
      return { inputType: 'telegram', normalized: ascii, telegramUsername: ascii, homoglyph: true };
    }
  }

  // URLs (including t.me invite links and non-Telegram hosts).
  if (URLISH_RE.test(raw) || HOSTISH_RE.test(raw)) {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    let url: URL | null = null;
    try {
      url = new URL(withScheme);
    } catch {
      url = null;
    }
    if (url && (url.protocol === 'http:' || url.protocol === 'https:')) {
      const host = url.hostname.toLowerCase();
      const firstSegment = url.pathname.split('/').filter(Boolean)[0] ?? '';
      const inviteLink =
        TELEGRAM_HOSTS.has(host) &&
        (firstSegment.startsWith('+') || firstSegment.toLowerCase() === 'joinchat');
      return {
        inputType: 'url',
        normalized: normalizeUrlForCheck(url),
        url,
        ...(inviteLink ? { inviteLink: true } : {}),
      };
    }
  }

  // Unknown free text is never stored verbatim: it may embed a secret
  // the patterns above missed. The normalized form is an opaque hash
  // label, so the check log and shareable slug carry no user content.
  return { inputType: 'unknown', normalized: `unknown-${sha256Hex(raw.toLowerCase()).slice(0, 16)}` };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function slugify(value: string, maxLength = 60): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return slug || 'check';
}

/**
 * URL-safe id for /check/<slug>. Telegram inputs use the username,
 * or the catalog app slug when the username matches a catalog app.
 * Case-sensitive addresses (TON friendly, Solana) get hash slugs so
 * lowercasing never corrupts them.
 */
export function slugForCheck(
  parsed: ParsedCheckInput,
  catalogSlug?: string,
  urlForHash?: string,
): string {
  switch (parsed.inputType) {
    case 'telegram':
      return catalogSlug ?? parsed.normalized;
    case 'wallet-evm':
      return parsed.normalized;
    case 'wallet-ton':
      return `ton-${sha256Hex(parsed.normalized).slice(0, 16)}`;
    case 'wallet-solana':
      return `sol-${sha256Hex(parsed.normalized).slice(0, 16)}`;
    case 'url': {
      const hashSource = urlForHash ?? parsed.normalized;
      return `${slugify(parsed.normalized)}-${sha256Hex(hashSource).slice(0, 8)}`;
    }
    default:
      return `unknown-${sha256Hex(parsed.normalized).slice(0, 16)}`;
  }
}

// ---------------------------------------------------------------------------
// SSRF-guarded redirect resolution
// ---------------------------------------------------------------------------

/** True when an IP literal is private, loopback, link-local or reserved. */
export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true; // unparseable input is never trusted
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => acc * 256 + Number(part), 0);
}

const IPV4_PRIVATE_RANGES: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this host" / software
  ['10.0.0.0', 8], // RFC1918
  ['100.64.0.0', 10], // CGNAT shared address space
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata)
  ['172.16.0.0', 12], // RFC1918
  ['192.0.0.0', 24], // IETF special registry
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay (deprecated)
  ['192.168.0.0', 16], // RFC1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved (incl. broadcast)
];

function isPrivateIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return IPV4_PRIVATE_RANGES.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (value & mask) === (ipv4ToInt(network) & mask);
  });
}

function expandIpv6(ip: string): number[] | null {
  let address = ip.toLowerCase();
  // IPv4-mapped/compatible tail (e.g. ::ffff:127.0.0.1).
  const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (v4Tail) {
    const v4 = ipv4ToInt(v4Tail[1]);
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    address = `${address.slice(0, v4Tail.index)}${hi}:${lo}`;
  }
  const [head, tail] = address.split('::');
  const headParts = head ? head.split(':').filter(Boolean) : [];
  const tailParts = tail !== undefined && tail ? tail.split(':').filter(Boolean) : [];
  if (tail === undefined && headParts.length !== 8) return null;
  const missing = 8 - headParts.length - tailParts.length;
  if (missing < 0) return null;
  const groups = [
    ...headParts,
    ...new Array(missing).fill('0'),
    ...tailParts,
  ].map((part) => Number.parseInt(part, 16));
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : null;
}

function isPrivateIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  // ::ffff:a.b.c.d — judge by the embedded IPv4 address.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateIpv4(`${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`);
  }
  if (groups.every((g) => g === 0)) return true; // :: unspecified
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
    return true; // ::1 loopback
  }
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard
  if (g0 === 0x0064 && g1 === 0xff9b) return true; // 64:ff9b::/96 NAT64
  return false;
}

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

export interface HostGuardResult {
  allowed: boolean;
  reason?: 'private_ip' | 'dns_failed' | 'bad_host';
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home', '.lan', '.corp'];

/**
 * SSRF host guard: only public hosts may be fetched. IP literals are
 * checked directly; names are DNS-resolved and rejected when ANY
 * answer is private/loopback/link-local (defeats round-robin
 * rebinding to internal addresses at guard time).
 */
export async function assertPublicHost(
  hostname: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<HostGuardResult> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return { allowed: false, reason: 'bad_host' };
  }
  if (isIP(host)) {
    return isPrivateIp(host) ? { allowed: false, reason: 'private_ip' } : { allowed: true };
  }
  let addresses: string[];
  try {
    addresses = await lookupFn(host);
  } catch {
    return { allowed: false, reason: 'dns_failed' };
  }
  if (addresses.length === 0) return { allowed: false, reason: 'dns_failed' };
  if (addresses.some((address) => isPrivateIp(address))) {
    return { allowed: false, reason: 'private_ip' };
  }
  return { allowed: true };
}

export interface UrlResolution {
  /** True when a final response was reached. */
  ok: boolean;
  finalUrl: string;
  /** Every URL visited, starting with the original. */
  chain: string[];
  status: number | null;
  blockedPrivate?: boolean;
  error?: 'too_many_redirects' | 'unreachable' | 'blocked_private' | 'bad_url';
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface ResolveDeps {
  fetchFn?: FetchFn;
  lookupFn?: DnsLookupFn;
  maxRedirects?: number;
  timeoutMs?: number;
}

const defaultFetch: FetchFn = (url, init) => fetch(url, init);

/**
 * Resolves redirects server-side with strict SSRF guards: http/https
 * only, every hop DNS-checked against private ranges, max 3
 * redirects, 4s timeout, headers only (HEAD; GET fallback cancels
 * the body immediately). Note: a residual DNS-rebinding TOCTOU window
 * exists between guard resolution and fetch resolution; the guard
 * still blocks all statically-private targets.
 */
export async function resolveRedirects(
  startUrl: string,
  deps: ResolveDeps = {},
): Promise<UrlResolution> {
  const fetchFn = deps.fetchFn ?? defaultFetch;
  const lookupFn = deps.lookupFn ?? defaultDnsLookup;
  const maxRedirects = deps.maxRedirects ?? 3;
  const timeoutMs = deps.timeoutMs ?? 4000;

  let current: URL;
  try {
    current = new URL(startUrl);
  } catch {
    return { ok: false, finalUrl: startUrl, chain: [startUrl], status: null, error: 'bad_url' };
  }
  const chain = [current.href];

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') {
      return { ok: false, finalUrl: current.href, chain, status: null, error: 'bad_url' };
    }
    // Port allowlist: only the default web ports may be fetched, so a
    // checked URL can never probe internal/non-web services.
    if (current.port && current.port !== '80' && current.port !== '443') {
      return { ok: false, finalUrl: current.href, chain, status: null, error: 'bad_url' };
    }
    if (current.username || current.password) {
      return { ok: false, finalUrl: current.href, chain, status: null, error: 'bad_url' };
    }
    const guard = await assertPublicHost(current.hostname, lookupFn);
    if (!guard.allowed) {
      return {
        ok: false,
        finalUrl: current.href,
        chain,
        status: null,
        blockedPrivate: guard.reason === 'private_ip',
        error: guard.reason === 'private_ip' ? 'blocked_private' : 'unreachable',
      };
    }

    let response: Response;
    try {
      response = await fetchFn(current.href, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'MiniBazaarScamCheck/2.0' },
      });
      if (response.status === 405 || response.status === 501) {
        response = await fetchFn(current.href, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'user-agent': 'MiniBazaarScamCheck/2.0', range: 'bytes=0-0' },
        });
        await response.body?.cancel().catch(() => undefined);
      }
    } catch {
      return { ok: false, finalUrl: current.href, chain, status: null, error: 'unreachable' };
    }

    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      if (hop === maxRedirects) {
        return {
          ok: false,
          finalUrl: current.href,
          chain,
          status: response.status,
          error: 'too_many_redirects',
        };
      }
      try {
        current = new URL(location, current);
      } catch {
        return { ok: false, finalUrl: current.href, chain, status: response.status, error: 'bad_url' };
      }
      chain.push(current.href);
      continue;
    }

    return { ok: true, finalUrl: current.href, chain, status: response.status };
  }

  return { ok: false, finalUrl: current.href, chain, status: null, error: 'too_many_redirects' };
}

// ---------------------------------------------------------------------------
// Risk providers
// ---------------------------------------------------------------------------

/** Catalog facts the engine needs about one listed app. */
export interface CatalogEntryFacts {
  slug: string;
  name: string;
  username: string;
  greenCheck: boolean;
  category: string;
}

export interface AssessContext {
  parsed: ParsedCheckInput;
  catalog: CatalogEntryFacts[];
  catalogMatch: CatalogEntryFacts | null;
  /** Confirmed (admin-approved) report count for the username. */
  reportCount: number;
  /** Legacy v1 result for telegram inputs, when available. */
  legacyScore: number | null;
  legacyFactors: ScamRiskFactor[];
  legacyImpersonation: { target: string; distance: number; isBrand: boolean } | null;
  lookalike: LookalikeMatch | null;
  exactBrand: boolean;
  walletBlocklisted: boolean;
  urlResolution: UrlResolution | null;
  now: number;
}

/** Internal factor: the public shape plus scoring provenance. */
export interface InternalFactor extends ScamCheckFactorV2 {
  /** 'legacy' factors are already counted in the legacy base score. */
  source: 'legacy' | 'v2';
  /** Forces 'risk-indicators' regardless of score (never 'confirmed-scam' without confirmed reports). */
  hardDanger?: boolean;
  /** Positive signal shown to the user; never subtracts from risk indicators. */
  positiveEvidence?: boolean;
}

export interface RiskProvider {
  name: string;
  assess(ctx: AssessContext): Promise<InternalFactor[]>;
}

function factor(
  id: string,
  severity: ScamFactorSeverity,
  points: number,
  detail: string,
  extra: Partial<InternalFactor> = {},
): InternalFactor {
  return {
    id,
    severity,
    detail,
    key: id,
    points,
    source: 'v2',
    ...extra,
    ...(extra.data ? { data: extra.data } : {}),
  };
}

const LEGACY_FACTOR_DETAILS: Record<string, (data: Record<string, string | number>) => string> = {
  confirmed_report: (d) => `${d.count ?? 1} confirmed scam report(s) on file (category: ${d.category ?? 'other'}).`,
  in_catalog: () => 'Listed in the MiniBazaar catalog after security review.',
  green_check: () => 'Passes every MiniBazaar security check (green check).',
  no_green_check: () => 'Listed without passing every MiniBazaar security check.',
  many_reviews: (d) => `${d.count ?? 0} approved user reviews.`,
  no_reviews: () => 'No approved user reviews yet.',
  high_rating: (d) => `High average review rating (${d.rating ?? ''}).`,
  low_rating: (d) => `Low average review rating (${d.rating ?? ''}).`,
  established_listing: (d) => `Listed for ${d.days ?? 0} days.`,
  new_listing: (d) => `Listed only ${d.days ?? 0} days ago.`,
  large_user_base: (d) => `Large reported user base (${d.users ?? 0} monthly users).`,
  not_in_catalog: () => 'Not listed in MiniBazaar and no confirmed reports on file. Absence from the catalog is not evidence of risk — or of safety.',
  impersonates_brand: (d) => `Closely imitates the known brand @${d.target ?? ''}.`,
  impersonates_app: (d) => `Closely imitates the catalog app @${d.target ?? ''}.`,
  risky_tokens: (d) => `Username contains scam-associated tokens: ${d.tokens ?? ''}.`,
  many_digits: (d) => `Username contains ${d.count ?? 0} digits.`,
  many_underscores: (d) => `Username contains ${d.count ?? 0} underscores.`,
  long_username: (d) => `Unusually long username (${d.length ?? 0} characters).`,
};

function legacySeverity(legacy: ScamRiskFactor): ScamFactorSeverity {
  if (legacy.key === 'confirmed_report') return 'danger';
  if (legacy.key.startsWith('impersonates_')) return 'danger';
  if (legacy.key === 'in_catalog') return 'info';
  if (legacy.key === 'not_in_catalog') return 'info'; // absence of a listing is not a warning
  if (legacy.points >= 10) return 'warn';
  return 'info';
}

function convertLegacyFactors(legacyFactors: ScamRiskFactor[]): InternalFactor[] {
  return legacyFactors.map((legacy) => {
    const detailFn = LEGACY_FACTOR_DETAILS[legacy.key];
    return {
      id: legacy.key,
      severity: legacySeverity(legacy),
      detail: detailFn ? detailFn(legacy.data ?? {}) : legacy.key,
      key: legacy.key,
      points: legacy.points,
      ...(legacy.data ? { data: legacy.data } : {}),
      source: 'legacy' as const,
      ...(legacy.key === 'confirmed_report' ? { hardDanger: true } : {}),
    };
  });
}

function findBrandWord(foldedUsername: string): string | null {
  for (const brand of BRAND_WORDS) {
    if (foldedUsername.includes(foldConfusable(brand))) return brand;
  }
  return null;
}

function findComboToken(foldedUsername: string): string | null {
  for (const token of COMBO_TOKENS) {
    if (foldedUsername.includes(token)) return token;
  }
  return null;
}

const OFFICIAL_HOSTS = new Set([
  'telegram.org',
  't.me',
  'telegram.me',
  'telegram.dog',
  'minibazaar.app',
  'www.minibazaar.app',
]);

function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split('.').filter(Boolean);
  return labels.length <= 2 ? host.toLowerCase() : labels.slice(-2).join('.');
}

/** The built-in heuristic provider: all v2 pattern analysis. */
export class HeuristicProvider implements RiskProvider {
  name = 'heuristic';

  async assess(ctx: AssessContext): Promise<InternalFactor[]> {
    switch (ctx.parsed.inputType) {
      case 'telegram':
        return this.assessTelegram(ctx);
      case 'url':
        return this.assessUrl(ctx);
      case 'wallet-ton':
      case 'wallet-evm':
      case 'wallet-solana':
        return this.assessWallet(ctx);
      default:
        return this.assessUnknown(ctx);
    }
  }

  private assessTelegram(ctx: AssessContext): InternalFactor[] {
    const username = ctx.parsed.telegramUsername ?? ctx.parsed.normalized;
    const factors: InternalFactor[] = convertLegacyFactors(ctx.legacyFactors);
    const folded = foldConfusable(username);
    const inCatalog = ctx.catalogMatch !== null;

    // No legacy base (homoglyph inputs never inherit catalog trust).
    // Not being listed adds no points; the homoglyph factor below
    // carries the actual evidence.
    if (ctx.legacyScore === null && ctx.reportCount === 0) {
      factors.push(
        factor('not_in_catalog', 'info', 0, 'Not listed in MiniBazaar and no confirmed reports on file.'),
      );
    }

    if (ctx.reportCount > 0) return factors; // confirmed report dominates

    if (inCatalog && ctx.catalogMatch) {
      factors.push(
        ctx.catalogMatch.greenCheck
          ? factor('catalog_green_check', 'info', 0, 'Passes all 6 MiniBazaar green-check security steps.', {
              positiveEvidence: true,
            })
          : factor('catalog_no_green_check', 'info', 0, 'Listed in MiniBazaar but does not pass every green-check security step.'),
      );
      return factors;
    }

    if (ctx.exactBrand) {
      factors.push(
        factor('exact_brand_match', 'info', 0, `@${username} is the genuine handle of a known brand.`, {
          positiveEvidence: true,
        }),
      );
      return factors;
    }

    // Impersonation found by v2 lookalike but not by the legacy pass.
    if (ctx.lookalike && !ctx.legacyImpersonation) {
      factors.push(
        factor(
          ctx.lookalike.kind === 'brand' ? 'impersonates_brand' : 'impersonates_app',
          'danger',
          30,
          `Closely imitates @${ctx.lookalike.similarTo} (similarity ${ctx.lookalike.similarity}).`,
          { data: { target: ctx.lookalike.similarTo, distance: ctx.lookalike.distance } },
        ),
      );
    }

    if (ctx.parsed.homoglyph) {
      factors.push(
        factor('homoglyph_username', 'danger', 20, 'Username uses lookalike (homoglyph) characters to clone a Latin-letter name.'),
      );
    }

    const brand = findBrandWord(folded);
    const comboToken = findComboToken(folded);
    if (brand && comboToken) {
      factors.push(
        factor(
          'brand_suffix_combo',
          'danger',
          25,
          `Combines the brand "${brand}" with "${comboToken}", a pattern used by fake support/giveaway accounts.`,
          { data: { brand, token: comboToken } },
        ),
      );
    }

    const trailingDigits = /(\d+)$/.exec(username)?.[1].length ?? 0;
    const digitStuffing = trailingDigits >= 3;
    if (digitStuffing) {
      factors.push(
        factor('digit_stuffing', 'warn', 8, `Username ends with ${trailingDigits} digits, typical of throwaway impersonation accounts.`, {
          data: { count: trailingDigits },
        }),
      );
    }

    if (username.includes('__')) {
      factors.push(
        factor('underscore_stuffing', 'warn', 5, 'Username contains double underscores, used to clone names whose plain form is taken.'),
      );
    }

    const botSuffix = folded.endsWith('bot');
    if (botSuffix && brand) {
      factors.push(
        factor(
          'bot_suffix_brand_misuse',
          'warn',
          15,
          `A non-catalog bot username claiming the brand "${brand}".`,
          { data: { brand } },
        ),
      );
    }

    if (digitStuffing && botSuffix && comboToken) {
      factors.push(
        factor('throwaway_pattern', 'warn', 10, 'Brand token + bot suffix + trailing digits: a throwaway-account pattern.'),
      );
    }

    return factors;
  }

  private assessUrl(ctx: AssessContext): InternalFactor[] {
    const url = ctx.parsed.url;
    if (!url) return this.assessUnknown(ctx);
    const factors: InternalFactor[] = [];
    const resolution = ctx.urlResolution;
    let finalUrl = url;
    if (resolution?.ok) {
      try {
        finalUrl = new URL(resolution.finalUrl);
      } catch {
        finalUrl = url;
      }
    }
    const host = finalUrl.hostname.toLowerCase();
    const unicodeHost = domainToUnicode(host).toLowerCase();
    const official = OFFICIAL_HOSTS.has(host);

    if (official) {
      factors.push(
        factor('url_known_official', 'info', 0, `${host} is an official Telegram/MiniBazaar host.`, {
          positiveEvidence: true,
        }),
      );
    } else {
      factors.push(
        factor('url_unknown_baseline', 'info', 0, 'Link host is not a known official Telegram or MiniBazaar host. That alone is not evidence of a scam; the checks below look for actual deception signals.'),
      );
    }

    if (ctx.parsed.inviteLink) {
      factors.push(
        factor('url_telegram_invite_link', 'warn', 20, 'Telegram invite link: the destination group/channel cannot be identified from the link.'),
      );
    }

    if (URL_SHORTENER_HOSTS.has(url.hostname.toLowerCase())) {
      factors.push(
        factor('url_shortener', 'warn', 15, 'URL shortener hides the real destination.'),
      );
    }

    if (host.includes('xn--')) {
      factors.push(
        factor('url_punycode_host', 'warn', 15, 'Punycode (internationalized) host name, often used for visual spoofing.'),
      );
    }

    const foldedHost = foldConfusable(unicodeHost);
    const homoglyphOf = [...OFFICIAL_HOSTS].find(
      (officialHost) => officialHost !== host && foldConfusable(officialHost) === foldedHost,
    );
    if (homoglyphOf) {
      factors.push(
        factor('url_homoglyph_host', 'danger', 40, `Host visually clones ${homoglyphOf} using lookalike characters.`, {
          data: { target: homoglyphOf },
        }),
      );
    } else if (!official) {
      const hostLabels = unicodeHost.split('.').join('');
      const brand = BRAND_WORDS.find((word) => foldConfusable(hostLabels).includes(foldConfusable(word)));
      const subdomainTrick = host.startsWith('t.me.') || host.startsWith('telegram.');
      if (brand || subdomainTrick) {
        factors.push(
          factor(
            'url_impersonates_brand',
            'danger',
            40,
            subdomainTrick
              ? 'Host uses a Telegram-looking subdomain on an unrelated domain.'
              : `Host name trades on the brand "${brand}" without being its official site.`,
            brand ? { data: { brand } } : {},
          ),
        );
      }
    }

    if (finalUrl.username || url.username) {
      factors.push(
        factor('url_userinfo_trick', 'danger', 30, 'URL contains userinfo (text before @) that disguises the real host.'),
      );
    }

    if (isIP(host)) {
      factors.push(factor('url_ip_literal_host', 'warn', 15, 'Link points at a raw IP address instead of a domain name.'));
    }

    if (finalUrl.protocol === 'http:') {
      factors.push(factor('url_http_not_https', 'warn', 10, 'Link uses plain HTTP, not HTTPS.'));
    }

    if (resolution) {
      if (resolution.blockedPrivate) {
        factors.push(
          factor('url_private_ip_blocked', 'danger', 45, 'Host resolves to a private/internal IP address; the link was not followed.', {
            hardDanger: true,
          }),
        );
      } else if (!resolution.ok) {
        factors.push(
          factor('url_unreachable', 'info', 0, 'The link could not be reached to verify its destination.'),
        );
      }
      const redirects = Math.max(0, resolution.chain.length - 1);
      if (redirects > 0) {
        factors.push(
          factor('url_redirect_chain', 'info', 0, `Link redirects ${redirects} time(s) before reaching its destination.`, {
            data: { count: redirects },
          }),
        );
        if (registrableDomain(host) !== registrableDomain(url.hostname.toLowerCase())) {
          factors.push(
            factor('url_redirects_elsewhere', 'warn', 10, 'Link redirects to a different domain than the one shown.'),
          );
        }
      }
    }

    return factors;
  }

  private assessWallet(ctx: AssessContext): InternalFactor[] {
    const factors: InternalFactor[] = [];
    const wallet = ctx.parsed.wallet ?? { valid: false, zeroAddress: false, burnAddress: false };
    const chain =
      ctx.parsed.inputType === 'wallet-ton' ? 'TON' : ctx.parsed.inputType === 'wallet-evm' ? 'EVM' : 'Solana';

    if (ctx.walletBlocklisted) {
      factors.push(
        factor('wallet_blocklisted', 'danger', 100, 'This address appears in MiniBazaar\'s confirmed scam blocklist.', {
          hardDanger: true,
        }),
      );
      return factors;
    }

    factors.push(
      factor('wallet_no_history', 'info', 0, 'No on-chain history or reputation data is available for this address; format checks only.'),
    );
    if (wallet.valid) {
      factors.push(factor('wallet_format_valid', 'info', 0, `Address is a correctly formatted ${chain} address.`));
    } else {
      factors.push(
        factor('wallet_format_invalid', 'warn', 25, `Address does not pass ${chain} format validation (length/checksum).`),
      );
    }
    if (wallet.zeroAddress) {
      factors.push(factor('wallet_zero_address', 'info', 5, 'This is the all-zero address; funds sent here are unrecoverable.'));
    }
    if (wallet.burnAddress) {
      factors.push(factor('wallet_burn_address', 'info', 5, 'This looks like a burn address; funds sent here are unrecoverable.'));
    }
    return factors;
  }

  private assessUnknown(ctx: AssessContext): InternalFactor[] {
    if (ctx.parsed.seedPhraseLike) {
      return [
        factor(
          'possible_seed_phrase',
          'danger',
          85,
          'This input looks like a wallet seed phrase. Never share a seed phrase with any site, bot or person; MiniBazaar did not store it.',
          { hardDanger: true },
        ),
      ];
    }
    return [
      factor(
        'unrecognized_input',
        'info',
        0,
        'Input is not a recognizable Telegram username/link, URL or wallet address.',
      ),
    ];
  }
}

// The Webacy (DD.xyz) external risk provider lives in webacy.ts
// (WebacyProvider). It is registered by app.ts only when
// WEBACY_API_KEY is configured; without a key the engine runs on
// HeuristicProvider alone, exactly as before.

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface ScamCheckDeps {
  catalog: CatalogEntryFacts[];
  /** Legacy v1 scoring for telegram inputs (store.checkScam). */
  legacyCheck?: (username: string) =>
    | {
        score: number;
        factors: ScamRiskFactor[];
        reportCount: number;
        impersonation?: { target: string; distance: number; isBrand: boolean };
      }
    | Promise<{
        score: number;
        factors: ScamRiskFactor[];
        reportCount: number;
        impersonation?: { target: string; distance: number; isBrand: boolean };
      }>;
  walletBlocklisted?: (
    normalized: string,
    inputType: ScamCheckInputType,
  ) => boolean | Promise<boolean>;
  resolveUrl?: (url: string) => Promise<UrlResolution>;
  providers?: RiskProvider[];
  now?: () => number;
}

export interface ScamCheckAssessment {
  parsed: ParsedCheckInput;
  normalized: string;
  slug: string;
  score: number;
  verdict: ScamVerdict;
  factors: ScamCheckFactorV2[];
  catalogMatch: ScamCheckCatalogMatch | null;
  impersonation: ScamCheckImpersonation | null;
  checkedAt: string;
  reportCount: number;
  /** Final URL after redirects (url inputs), when resolution ran. */
  resolvedUrl?: string;
}

/**
 * Three-state verdict (11 Dec 2026 trust pass):
 * - 'confirmed-scam' only with confirmed evidence (approved reports
 *   or a blocklisted wallet) — never from heuristics alone.
 * - 'risk-indicators' when any evidence factor scored points (or a
 *   hard-danger factor fired).
 * - 'no-known-reports' otherwise. This is explicitly NOT a safety
 *   claim; the UI copy says so.
 */
export function verdictForScore(
  score: number,
  options: { confirmed: boolean; hardDanger: boolean; inputType: ScamCheckInputType },
): ScamVerdict {
  if (options.confirmed) return 'confirmed-scam';
  if (options.hardDanger || score > 0) return 'risk-indicators';
  return 'no-known-reports';
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function toPublicFactor(internal: InternalFactor): ScamCheckFactorV2 {
  const { source: _source, hardDanger: _hard, positiveEvidence: _positive, ...publicFactor } = internal;
  return publicFactor;
}

/**
 * Runs one v2 assessment. Pure with respect to injected deps (the
 * store supplies catalog/legacy/blocklist facts and persistence).
 */
export async function assessScamCheck(
  rawInput: string,
  deps: ScamCheckDeps,
): Promise<ScamCheckAssessment> {
  const now = deps.now?.() ?? Date.now();
  const checkedAt = new Date(now).toISOString();
  let parsed = parseCheckInput(rawInput);
  const providers = deps.providers ?? [new HeuristicProvider()];

  // URL inputs: resolve redirects first; a chain landing on t.me is
  // assessed as that Telegram username (with the URL factors kept).
  let urlResolution: UrlResolution | null = null;
  let urlFactors: InternalFactor[] = [];
  if (parsed.inputType === 'url' && parsed.url) {
    const resolveUrl = deps.resolveUrl ?? ((url: string) => resolveRedirects(url));
    urlResolution = await resolveUrl(parsed.url.href);
    if (urlResolution.ok) {
      const finalParsed = parseTelegramUsername(urlResolution.finalUrl);
      if (finalParsed.ok) {
        const urlCtx: AssessContext = {
          parsed,
          catalog: deps.catalog,
          catalogMatch: null,
          reportCount: 0,
          legacyScore: null,
          legacyFactors: [],
          legacyImpersonation: null,
          lookalike: null,
          exactBrand: false,
          walletBlocklisted: false,
          urlResolution,
          now,
        };
        urlFactors = (await new HeuristicProvider().assess(urlCtx)).filter(
          (f) => f.id !== 'url_unknown_baseline' && f.id !== 'url_known_official',
        );
        urlFactors.push(
          factor('url_redirects_to_telegram', 'info', 0, `Link ultimately leads to Telegram @${finalParsed.username}.`, {
            data: { username: finalParsed.username },
          }),
        );
        parsed = {
          inputType: 'telegram',
          normalized: finalParsed.username,
          telegramUsername: finalParsed.username,
        };
      }
    }
  }

  const catalogUsernames = deps.catalog.map((entry) => entry.username.toLowerCase());
  let catalogMatch: CatalogEntryFacts | null = null;
  let legacy: Awaited<ReturnType<NonNullable<ScamCheckDeps['legacyCheck']>>> | null = null;
  let lookalike: LookalikeMatch | null = null;
  let exactBrand = false;
  let reportCount = 0;

  if (parsed.inputType === 'telegram') {
    const username = parsed.telegramUsername ?? parsed.normalized;
    // A homoglyph clone is never the genuine account: it must not
    // inherit the catalog match, the exact-brand pass, or the legacy
    // catalog score of the name it imitates.
    catalogMatch = parsed.homoglyph
      ? null
      : (deps.catalog.find((entry) => entry.username.toLowerCase() === username) ?? null);
    legacy = !parsed.homoglyph && deps.legacyCheck ? await deps.legacyCheck(username) : null;
    reportCount = legacy?.reportCount ?? 0;
    exactBrand = !parsed.homoglyph && !catalogMatch && BRAND_TARGETS.includes(username);
    if (parsed.homoglyph) {
      const imitatedCatalog = deps.catalog.find(
        (entry) => entry.username.toLowerCase() === username,
      );
      lookalike = imitatedCatalog
        ? { similarTo: username, similarity: 1, kind: 'catalog', distance: 0 }
        : BRAND_TARGETS.includes(username)
          ? { similarTo: username, similarity: 1, kind: 'brand', distance: 0 }
          : findLookalike(username, catalogUsernames);
    } else {
      lookalike = catalogMatch || exactBrand ? null : findLookalike(username, catalogUsernames);
    }
  }

  const walletBlocklisted =
    parsed.inputType.startsWith('wallet-') && deps.walletBlocklisted
      ? await deps.walletBlocklisted(parsed.normalized, parsed.inputType)
      : false;

  const ctx: AssessContext = {
    parsed,
    catalog: deps.catalog,
    catalogMatch,
    reportCount,
    legacyScore: legacy?.score ?? null,
    legacyFactors: legacy?.factors ?? [],
    legacyImpersonation: legacy?.impersonation ?? null,
    lookalike,
    exactBrand,
    walletBlocklisted,
    urlResolution,
    now,
  };

  const internalFactors: InternalFactor[] = [...urlFactors];
  for (const provider of providers) {
    internalFactors.push(...(await provider.assess(ctx)));
  }

  // Telegram scores build on the legacy base; everything else sums.
  // Only risk-indicator points count toward the score: positive
  // factors (catalog match, green check, known-official domain) are
  // displayed but never subtract from real indicators.
  let score: number;
  if (parsed.inputType === 'telegram' && legacy) {
    const delta = internalFactors
      .filter((f) => f.source === 'v2')
      .reduce((sum, f) => sum + Math.max(0, f.points), 0);
    score = clampScore(legacy.score + delta);
  } else {
    score = clampScore(internalFactors.reduce((sum, f) => sum + Math.max(0, f.points), 0));
  }
  if (reportCount > 0 || walletBlocklisted) score = 100;

  const hardDanger = internalFactors.some((f) => f.hardDanger);
  const verdict = verdictForScore(score, {
    confirmed: reportCount > 0 || walletBlocklisted,
    hardDanger,
    inputType: parsed.inputType,
  });

  let impersonation: ScamCheckImpersonation | null = null;
  if (parsed.inputType === 'telegram' && !catalogMatch && !exactBrand) {
    if (lookalike) {
      impersonation = {
        similarTo: lookalike.similarTo,
        similarity: lookalike.similarity,
        kind: lookalike.kind,
        target: lookalike.similarTo,
        distance: lookalike.distance,
        isBrand: lookalike.kind === 'brand',
      };
    } else if (legacy?.impersonation) {
      const username = parsed.telegramUsername ?? parsed.normalized;
      impersonation = {
        similarTo: legacy.impersonation.target,
        similarity: foldedSimilarity(username, legacy.impersonation.target),
        kind: legacy.impersonation.isBrand ? 'brand' : 'catalog',
        target: legacy.impersonation.target,
        distance: legacy.impersonation.distance,
        isBrand: legacy.impersonation.isBrand,
      };
    }
  }

  const normalized =
    parsed.inputType === 'url' && urlResolution?.ok
      ? normalizeUrlForCheck(new URL(urlResolution.finalUrl))
      : parsed.normalized;
  const slug = slugForCheck(
    { ...parsed, normalized },
    catalogMatch?.slug,
    // Cache/slug identity includes scheme+port+query (hashed), so
    // URLs differing only there never share a verdict or slug.
    parsed.url ? urlCacheKey(parsed.url) : undefined,
  );
  const safeResolvedUrl = urlResolution
    ? (() => {
        try {
          const u = new URL(urlResolution.finalUrl);
          u.search = '';
          u.hash = '';
          u.username = '';
          u.password = '';
          return u.href;
        } catch {
          return undefined;
        }
      })()
    : undefined;

  return {
    parsed,
    normalized,
    slug,
    score,
    verdict,
    factors: internalFactors.map(toPublicFactor),
    catalogMatch: catalogMatch
      ? { slug: catalogMatch.slug, name: catalogMatch.name, greenCheck: catalogMatch.greenCheck }
      : null,
    impersonation,
    checkedAt,
    reportCount,
    ...(safeResolvedUrl ? { resolvedUrl: safeResolvedUrl } : {}),
  };
}
