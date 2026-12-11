/**
 * App profile enrichment (Workstream 7): validation for the
 * developer-editable profile fields (release date, developer display
 * name, official website, intro video, Telegram Mini App short name)
 * and the Telegram deep-link builder shared by API payloads.
 *
 * Every validator follows the same contract: an empty/whitespace
 * string (or null) means "clear the field" and yields `value: null`;
 * a non-empty value must pass the field rules or the edit is
 * rejected with a machine-readable error code. Lengths are capped
 * here so no caller can store an unbounded value.
 */

export type ProfileValidation<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; messageFa: string };

export const MAX_DEVELOPER_NAME_LENGTH = 120;
export const MAX_PROFILE_URL_LENGTH = 500;
export const MAX_APP_SHORT_NAME_LENGTH = 64;

/** Telegram usernames: 5–64 chars, letters/digits/underscore. */
const USERNAME_PATTERN = /^[A-Za-z0-9_]{5,64}$/;
/** Mini App short names (BotFather): letters/digits/underscore. */
const SHORT_NAME_PATTERN = /^[A-Za-z0-9_]{1,64}$/;
/** Release dates are stored as plain YYYY-MM-DD calendar dates. */
const RELEASE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Nothing on Telegram predates 2013; earlier dates are typos. */
const EARLIEST_RELEASE_DATE = '2013-01-01';

/** Bare Telegram username: trimmed, one leading @ stripped. */
export function bareUsername(username: string): string {
  return username.trim().replace(/^@/, '');
}

export function isValidBotUsername(username: string): boolean {
  return USERNAME_PATTERN.test(bareUsername(username));
}

/**
 * Builds the "Open in Telegram" deep link for an app.
 *
 * With a Mini App short name the link opens the Mini App directly
 * and carries the `minibazaar` startapp attribution; without one it
 * opens the bot chat with the `minibazaar` start parameter. An
 * unusable username falls back to the catalog `link` so the button
 * never points at a malformed t.me URL.
 */
export function buildTelegramDeepLink(input: {
  username: string;
  appShortName?: string | null;
  link?: string;
}): string {
  const username = bareUsername(input.username ?? '');
  if (!USERNAME_PATTERN.test(username)) {
    return (input.link ?? '').trim();
  }
  const shortName = (input.appShortName ?? '').trim();
  if (shortName && SHORT_NAME_PATTERN.test(shortName)) {
    return `https://t.me/${encodeURIComponent(username)}/${encodeURIComponent(shortName)}?startapp=minibazaar`;
  }
  return `https://t.me/${encodeURIComponent(username)}?start=minibazaar`;
}

/**
 * Derives the Mini App short name from a catalog link of the form
 * https://t.me/<bot>/<shortname>. Returns null for plain bot links
 * or links whose second segment is not a plausible short name for
 * this bot. Used only to backfill from existing catalog data — the
 * value comes from the link the catalog already publishes.
 */
export function appShortNameFromLink(link: string, username: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== 't.me' && host !== 'telegram.me' && host !== 'www.t.me') return null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length !== 2) return null;
  const [botSegment, shortSegment] = segments;
  if (botSegment.toLowerCase() !== bareUsername(username).toLowerCase()) return null;
  return SHORT_NAME_PATTERN.test(shortSegment) ? shortSegment : null;
}

/** Release date: YYYY-MM-DD, a real calendar date, not in the future. */
export function validateReleaseDate(
  input: unknown,
  now: Date = new Date(),
): ProfileValidation<string | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== 'string') {
    return { ok: false, error: 'invalid_release_date', messageFa: 'تاریخ انتشار اپ معتبر نیست.' };
  }
  const value = input.trim();
  if (!value) return { ok: true, value: null };
  if (!RELEASE_DATE_PATTERN.test(value)) {
    return {
      ok: false,
      error: 'invalid_release_date',
      messageFa: 'تاریخ انتشار باید به شکل YYYY-MM-DD باشد.',
    };
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { ok: false, error: 'invalid_release_date', messageFa: 'تاریخ انتشار اپ معتبر نیست.' };
  }
  // One day of slack absorbs timezone differences between the
  // developer's clock and the server's UTC date.
  const latest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  if (parsed > latest || value < EARLIEST_RELEASE_DATE) {
    return {
      ok: false,
      error: 'invalid_release_date',
      messageFa: 'تاریخ انتشار نمی‌تواند در آینده باشد.',
    };
  }
  return { ok: true, value };
}

/** Developer display name: free text, length-capped, empty clears. */
export function validateDeveloperName(input: unknown): ProfileValidation<string | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== 'string') {
    return { ok: false, error: 'invalid_developer_name', messageFa: 'نام توسعه‌دهنده معتبر نیست.' };
  }
  const value = input.replace(/\s+/g, ' ').trim();
  if (!value) return { ok: true, value: null };
  if (value.length > MAX_DEVELOPER_NAME_LENGTH) {
    return {
      ok: false,
      error: 'invalid_developer_name',
      messageFa: `نام توسعه‌دهنده حداکثر ${MAX_DEVELOPER_NAME_LENGTH} نویسه می‌تواند باشد.`,
    };
  }
  return { ok: true, value };
}

/**
 * Shared http/https URL rules for profile links: parseable, public
 * hostname, no embedded credentials. Returns the normalized href.
 */
function validateHttpUrl(
  input: unknown,
  error: string,
  messageFa: string,
): ProfileValidation<string | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== 'string') return { ok: false, error, messageFa };
  const raw = input.trim();
  if (!raw) return { ok: true, value: null };
  if (raw.length > MAX_PROFILE_URL_LENGTH) return { ok: false, error, messageFa };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error, messageFa };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error, messageFa };
  }
  if (!url.hostname.includes('.')) return { ok: false, error, messageFa };
  if (url.username || url.password) return { ok: false, error, messageFa };
  return { ok: true, value: url.href };
}

/** Official website: an http/https URL on a public host. */
export function validateOfficialWebsite(input: unknown): ProfileValidation<string | null> {
  return validateHttpUrl(
    input,
    'invalid_official_website',
    'وب‌سایت رسمی باید یک نشانی http یا https معتبر باشد.',
  );
}

export type IntroVideoKind = 'youtube' | 'vimeo' | 'mp4' | 'link';

/**
 * Classifies an intro-video URL for rendering: YouTube and Vimeo
 * get privacy-friendly embeds, direct mp4 files a native player,
 * anything else a plain external link.
 */
export function classifyIntroVideoUrl(url: string): { kind: IntroVideoKind; embedUrl: string | null } {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { kind: 'link', embedUrl: null };
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' && segments.length >= 1 && /^[\w-]{6,20}$/.test(segments[0])) {
    return { kind: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${segments[0]}?rel=0` };
  }
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    const watchId = parsed.searchParams.get('v') ?? '';
    const pathId =
      segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0]) ? segments[1] : '';
    const id = /^[\w-]{6,20}$/.test(watchId) ? watchId : pathId;
    if (/^[\w-]{6,20}$/.test(id)) {
      return { kind: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
    }
    return { kind: 'link', embedUrl: null };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = segments.find((segment) => /^\d{5,15}$/.test(segment)) ?? '';
    if (id) {
      return { kind: 'vimeo', embedUrl: `https://player.vimeo.com/video/${id}?dnt=1` };
    }
    return { kind: 'link', embedUrl: null };
  }
  if (/\.mp4$/i.test(parsed.pathname)) {
    return { kind: 'mp4', embedUrl: null };
  }
  return { kind: 'link', embedUrl: null };
}

/** Intro video: an http/https URL (YouTube/Vimeo/mp4 embed or link). */
export function validateIntroVideoUrl(input: unknown): ProfileValidation<string | null> {
  return validateHttpUrl(
    input,
    'invalid_intro_video_url',
    'لینک ویدیوی معرفی باید یک نشانی http یا https معتبر باشد (یوتیوب، ویمیو یا فایل mp4).',
  );
}

/** Mini App short name: BotFather charset, empty clears. */
export function validateAppShortName(input: unknown): ProfileValidation<string | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== 'string') {
    return { ok: false, error: 'invalid_app_short_name', messageFa: 'نام کوتاه مینی‌اپ معتبر نیست.' };
  }
  const value = input.trim();
  if (!value) return { ok: true, value: null };
  if (value.length > MAX_APP_SHORT_NAME_LENGTH || !SHORT_NAME_PATTERN.test(value)) {
    return {
      ok: false,
      error: 'invalid_app_short_name',
      messageFa: 'نام کوتاه مینی‌اپ فقط می‌تواند شامل حرف انگلیسی، عدد و زیرخط باشد.',
    };
  }
  return { ok: true, value };
}

/** The five developer-editable profile fields (Workstream 7). */
export interface AppProfileFields {
  releaseDate: string | null;
  developerName: string | null;
  officialWebsite: string | null;
  introVideoUrl: string | null;
  appShortName: string | null;
}

export const PROFILE_FIELD_KEYS = [
  'releaseDate',
  'developerName',
  'officialWebsite',
  'introVideoUrl',
  'appShortName',
] as const;

export type ProfileFieldKey = (typeof PROFILE_FIELD_KEYS)[number];

/**
 * Validates every profile field present in an edit payload.
 * Absent keys stay absent (untouched); present keys yield a value
 * or null (clear). Returns the first validation failure.
 */
export function validateProfileEdit(
  body: Record<string, unknown>,
  now: Date = new Date(),
): ProfileValidation<Partial<AppProfileFields>> {
  const edit: Partial<AppProfileFields> = {};
  if (body.releaseDate !== undefined) {
    const result = validateReleaseDate(body.releaseDate, now);
    if (!result.ok) return result;
    edit.releaseDate = result.value;
  }
  if (body.developerName !== undefined) {
    const result = validateDeveloperName(body.developerName);
    if (!result.ok) return result;
    edit.developerName = result.value;
  }
  if (body.officialWebsite !== undefined) {
    const result = validateOfficialWebsite(body.officialWebsite);
    if (!result.ok) return result;
    edit.officialWebsite = result.value;
  }
  if (body.introVideoUrl !== undefined) {
    const result = validateIntroVideoUrl(body.introVideoUrl);
    if (!result.ok) return result;
    edit.introVideoUrl = result.value;
  }
  if (body.appShortName !== undefined) {
    const result = validateAppShortName(body.appShortName);
    if (!result.ok) return result;
    edit.appShortName = result.value;
  }
  return { ok: true, value: edit };
}

/** True when an edit payload touches any profile field. */
export function touchesProfileFields(edit: Partial<AppProfileFields>): boolean {
  return PROFILE_FIELD_KEYS.some((key) => edit[key] !== undefined);
}
