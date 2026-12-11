/**
 * @minibazaar_bot forward-check: a user forwards a suspicious message
 * (or sends a username / t.me link / URL / wallet) and the bot replies
 * with the scam-check verdict and a link to the full /check report.
 *
 * Scoring is NOT duplicated here: the handler calls the same
 * store.runScamCheck the website uses, so bot and site verdicts can
 * never drift apart. This module only extracts the check target from
 * a Telegram update, picks a reply language (fa/ar/en), and formats
 * the verdict as a chat message.
 */
import type { Config } from './config.js';
import type { ScamCheckFactorV2, ScamCheckResponse, ScamVerdict } from './types.js';

export type BotLanguage = 'fa' | 'ar' | 'en';

// ---------------------------------------------------------------------------
// Telegram update shapes (only the fields this handler reads).
// ---------------------------------------------------------------------------

export interface TelegramBotUser {
  id: number;
  is_bot?: boolean;
  username?: string;
  language_code?: string;
}

export interface TelegramBotChat {
  id: number;
  type?: string;
  username?: string;
}

export type TelegramForwardOrigin =
  | { type: 'user'; sender_user?: TelegramBotUser }
  | { type: 'hidden_user'; sender_user_name?: string }
  | { type: 'chat'; sender_chat?: TelegramBotChat }
  | { type: 'channel'; chat?: TelegramBotChat };

export interface TelegramBotMessage {
  message_id?: number;
  from?: TelegramBotUser;
  chat?: TelegramBotChat;
  text?: string;
  caption?: string;
  entities?: Array<{ type: string; offset: number; length: number; url?: string }>;
  caption_entities?: Array<{ type: string; offset: number; length: number; url?: string }>;
  forward_origin?: TelegramForwardOrigin;
  /** Legacy pre-Bot-API-7.0 forward fields. */
  forward_from?: TelegramBotUser;
  forward_from_chat?: TelegramBotChat;
  successful_payment?: unknown;
}

export interface TelegramBotUpdate {
  message?: TelegramBotMessage;
}

// ---------------------------------------------------------------------------
// Target extraction.
// ---------------------------------------------------------------------------

export type CheckTarget =
  | { kind: 'input'; input: string }
  | { kind: 'help' }
  | { kind: 'hidden-origin' }
  | { kind: 'none' };

const TME_LINK_RE = /(?:https?:\/\/)?(?:t\.me|telegram\.me|telegram\.dog)\/[^\s<>()"']+/i;
const MENTION_RE = /@([a-z][a-z0-9_]{3,31})\b/i;
const URL_RE = /https?:\/\/[^\s<>()"']+/i;
const WALLET_RE =
  /\b(?:0x[0-9a-fA-F]{40}|(?:EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}|-?\d+:[0-9a-fA-F]{64})\b/;
const BARE_USERNAME_RE = /^[a-z][a-z0-9_]{4,31}$/i;

/** Username of the account/chat a message was forwarded from, if visible. */
export function forwardOriginUsername(message: TelegramBotMessage): string | null {
  const origin = message.forward_origin;
  if (origin) {
    if (origin.type === 'user') return origin.sender_user?.username ?? null;
    if (origin.type === 'chat') return origin.sender_chat?.username ?? null;
    if (origin.type === 'channel') return origin.chat?.username ?? null;
    return null; // hidden_user: Telegram withholds the identity.
  }
  return message.forward_from?.username ?? message.forward_from_chat?.username ?? null;
}

function isForwarded(message: TelegramBotMessage): boolean {
  return Boolean(
    message.forward_origin || message.forward_from || message.forward_from_chat,
  );
}

/**
 * Finds the first checkable token in free text: t.me link, @mention,
 * URL, wallet address, or (only when the whole text is one token) a
 * bare username. Random sentences never become checks. Bare-username
 * matching is disabled for forwarded text: a one-word forwarded
 * message ("hello") is the suspect's content, not a handle.
 */
export function extractInputFromText(
  text: string,
  options: { allowBareUsername?: boolean } = {},
): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const tme = trimmed.match(TME_LINK_RE);
  if (tme) return tme[0].replace(/[.,!?;:]+$/, '');

  const mention = trimmed.match(MENTION_RE);
  if (mention) return `@${mention[1]}`;

  const url = trimmed.match(URL_RE);
  if (url) return url[0].replace(/[.,!?;:]+$/, '');

  const wallet = trimmed.match(WALLET_RE);
  if (wallet) return wallet[0];

  if (
    options.allowBareUsername !== false &&
    !/\s/.test(trimmed) &&
    BARE_USERNAME_RE.test(trimmed.replace(/^@+/, ''))
  ) {
    return trimmed;
  }
  return null;
}

/** Entity-aware extraction: text_link URLs and @mentions Telegram marked. */
function extractInputFromEntities(message: TelegramBotMessage): string | null {
  const text = message.text ?? message.caption ?? '';
  const entities = message.entities ?? message.caption_entities ?? [];
  for (const entity of entities) {
    if (entity.type === 'text_link' && entity.url) return entity.url;
    if (entity.type === 'url' || entity.type === 'mention') {
      const slice = text.slice(entity.offset, entity.offset + entity.length);
      if (slice) return slice;
    }
  }
  return null;
}

/**
 * Decides what (if anything) to scam-check for one incoming message.
 * Forwarded messages check the original sender when Telegram exposes
 * it; hidden forwards fall back to tokens inside the forwarded text.
 */
export function extractCheckTarget(message: TelegramBotMessage): CheckTarget {
  const text = (message.text ?? message.caption ?? '').trim();

  // Commands: /start and /help show usage; /check <target> checks.
  const command = text.match(/^\/(start|help|check)(?:@\w+)?(?:\s+([\s\S]+))?$/i);
  if (command) {
    const name = command[1].toLowerCase();
    if (name === 'start' || name === 'help') return { kind: 'help' };
    const arg = (command[2] ?? '').trim();
    const input = arg ? extractInputFromText(arg) ?? arg : null;
    return input ? { kind: 'input', input } : { kind: 'help' };
  }

  if (isForwarded(message)) {
    const originUsername = forwardOriginUsername(message);
    if (originUsername) return { kind: 'input', input: `@${originUsername}` };
    const fromText =
      extractInputFromEntities(message) ??
      extractInputFromText(text, { allowBareUsername: false });
    if (fromText) return { kind: 'input', input: fromText };
    return { kind: 'hidden-origin' };
  }

  const input = extractInputFromEntities(message) ?? extractInputFromText(text);
  return input ? { kind: 'input', input } : { kind: 'none' };
}

// ---------------------------------------------------------------------------
// Reply language.
// ---------------------------------------------------------------------------

/** Persian-specific letters (پ چ گ ژ) and fa forms of ی/ک. */
const PERSIAN_CHARS_RE = /[\u067E\u0686\u06AF\u0698\u06CC\u06A9]/;
const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const LATIN_RE = /[A-Za-z]/;

function languageFromCode(code: string | undefined): BotLanguage | null {
  if (!code) return null;
  const prefix = code.toLowerCase().slice(0, 2);
  return prefix === 'fa' || prefix === 'ar' || prefix === 'en' ? prefix : null;
}

/**
 * Reply language: script of the message text wins for messages the
 * user typed; for forwards the sender's Telegram language_code wins
 * (the forwarded text is the suspect's words, not the user's). Bare
 * usernames/links carry no script signal, so language_code decides.
 * Default: fa.
 */
export function detectBotLanguage(message: TelegramBotMessage): BotLanguage {
  const text = message.text ?? message.caption ?? '';
  const fromCode = languageFromCode(message.from?.language_code);

  if (isForwarded(message) && fromCode) return fromCode;

  if (PERSIAN_CHARS_RE.test(text)) return 'fa';
  if (ARABIC_SCRIPT_RE.test(text)) return 'ar';
  // Latin script only counts as English when the text is more than a
  // bare username/link token (those are Latin by construction).
  const words = text.replace(/https?:\/\/\S+/gi, ' ').split(/\s+/).filter(Boolean);
  const proseWords = words.filter((word) => LATIN_RE.test(word) && !word.startsWith('@'));
  if (proseWords.length >= 2) return 'en';

  return fromCode ?? 'fa';
}

// ---------------------------------------------------------------------------
// Verdict formatting.
// ---------------------------------------------------------------------------

const VERDICT_LABEL: Record<BotLanguage, Record<ScamVerdict, string>> = {
  fa: {
    'no-known-reports': 'گزارش تأییدشده‌ای نیست — به معنی امن بودن نیست',
    'risk-indicators': 'نشانه‌های ریسک پیدا شد — احتیاط کنید',
    'confirmed-scam': 'کلاهبرداری تأییدشده — استفاده نکنید',
  },
  ar: {
    'no-known-reports': 'لا توجد بلاغات مؤكدة — لا يعني أنه آمن',
    'risk-indicators': 'وُجدت مؤشرات خطر — توخَّ الحذر',
    'confirmed-scam': 'احتيال مؤكد — لا تستخدمه',
  },
  en: {
    'no-known-reports': 'No known reports — not a safety guarantee',
    'risk-indicators': 'Risk indicators found — use caution',
    'confirmed-scam': 'Confirmed scam reports — do not use',
  },
};

const VERDICT_EMOJI: Record<ScamVerdict, string> = {
  'no-known-reports': '⚪',
  'risk-indicators': '🟡',
  'confirmed-scam': '🔴',
};

/**
 * Localized factor lines for the ids the checker emits. `{key}`
 * placeholders interpolate factor.data. Unknown ids fall back to the
 * factor's English `detail`, so a new server factor never breaks the
 * bot reply.
 */
const FACTOR_TEXT: Record<BotLanguage, Record<string, string>> = {
  fa: {
    confirmed_report: '{count} گزارش کلاهبرداری تأییدشده در مینی‌بازار ثبت شده است',
    impersonates_app: 'شبیه‌سازی نزدیک اپ @{target} در مینی‌بازار',
    impersonates_brand: 'شبیه‌سازی نزدیک برند @{target}',
    brand_suffix_combo: 'ترکیب برند «{brand}» با «{token}»؛ الگوی حساب‌های پشتیبانی/هدیه جعلی',
    bot_suffix_brand_misuse: 'ربات خارج از کاتالوگ که نام برند «{brand}» را ادعا می‌کند',
    homoglyph_username: 'نام کاربری با نویسه‌های شبیه‌ساز (هم‌نما) ساخته شده است',
    digit_stuffing: 'نام کاربری با عددهای پایانی زیاد؛ الگوی حساب‌های یک‌بارمصرف',
    underscore_stuffing: 'نام کاربری با زیرخط‌های دوتایی برای شبیه‌سازی نام اصلی',
    throwaway_pattern: 'الگوی حساب یک‌بارمصرف: برند + پسوند ربات + عدد',
    risky_tokens: 'نام کاربری شامل واژه‌های پرخطر است: {tokens}',
    many_digits: 'نام کاربری {count} رقم دارد',
    many_underscores: 'نام کاربری {count} زیرخط دارد',
    long_username: 'نام کاربری غیرعادی طولانی است',
    not_in_catalog: 'در مینی‌بازار ثبت نشده و گزارش کلاهبرداری تأییدشده‌ای ندارد؛ نبودن در کاتالوگ نشانه ریسک یا امنیت نیست',
    in_catalog: 'در کاتالوگ مینی‌بازار ثبت و بررسی امنیتی شده است',
    catalog_green_check: 'هر ۶ مرحله بررسی امنیتی مینی‌بازار را گذرانده است',
    catalog_no_green_check: 'در مینی‌بازار ثبت شده اما همه مراحل امنیتی را نگذرانده است',
    green_check: 'هر ۶ مرحله بررسی امنیتی مینی‌بازار را گذرانده است (چک سبز)',
    no_green_check: 'همه مراحل بررسی امنیتی مینی‌بازار را نگذرانده است',
    exact_brand_match: 'این همان نام کاربری واقعی برند شناخته‌شده است',
    url_impersonates_brand: 'دامنه لینک خود را جای برند «{brand}» جا می‌زند',
    url_homoglyph_host: 'دامنه لینک با نویسه‌های شبیه‌ساز، سایت دیگری را تقلید می‌کند',
    url_userinfo_trick: 'لینک با بخش کاربری (@) دامنه واقعی را پنهان می‌کند',
    url_shortener: 'لینک کوتاه‌شده مقصد واقعی را پنهان می‌کند',
    url_telegram_invite_link: 'لینک دعوت تلگرام است؛ مقصد از روی لینک مشخص نیست',
    url_unknown_baseline: 'دامنه لینک، دامنه رسمی شناخته‌شده تلگرام یا مینی‌بازار نیست؛ این به‌تنهایی نشانه کلاهبرداری نیست',
    url_known_official: 'دامنه لینک رسمی است',
    url_punycode_host: 'دامنه پانی‌کد دارد؛ گاهی برای شبیه‌سازی دیداری استفاده می‌شود',
    url_ip_literal_host: 'لینک به‌جای دامنه به نشانی IP خام اشاره می‌کند',
    url_http_not_https: 'لینک از HTTP ناامن استفاده می‌کند',
    url_private_ip_blocked: 'دامنه به نشانی داخلی اشاره می‌کند؛ لینک دنبال نشد',
    url_unreachable: 'لینک در دسترس نبود تا مقصدش بررسی شود',
    url_redirects_elsewhere: 'لینک به دامنه دیگری هدایت می‌شود',
    url_redirects_to_telegram: 'لینک به تلگرام هدایت می‌شود',
    wallet_blocklisted: 'این نشانی در فهرست کلاهبرداری تأییدشده مینی‌بازار است',
    wallet_no_history: 'برای این نشانی سابقه یا داده اعتباری در دسترس نیست',
    wallet_format_valid: 'قالب نشانی کیف پول معتبر است',
    wallet_format_invalid: 'قالب نشانی کیف پول معتبر نیست',
    wallet_burn_address: 'نشانی سوزاندن (burn) است',
    wallet_zero_address: 'نشانی صفر است',
    established_listing: '{days} روز است در مینی‌بازار ثبت شده',
    new_listing: 'به‌تازگی در مینی‌بازار ثبت شده است',
    high_rating: 'امتیاز کاربران بالاست ({rating})',
    low_rating: 'امتیاز کاربران پایین است ({rating})',
    many_reviews: '{count} نظر تأییدشده کاربر دارد',
    no_reviews: 'هنوز نظر تأییدشده‌ای ندارد',
    large_user_base: 'پایگاه کاربری بزرگی دارد',
    webacy_address_high_risk: 'Webacy این نشانی را پرخطر می‌داند (امتیاز {score} از ۱۰۰؛ {high} مورد پرخطر)',
    webacy_address_medium_risk: 'Webacy این نشانی را با ریسک متوسط می‌داند (امتیاز {score} از ۱۰۰)',
    webacy_address_low_risk: 'Webacy این نشانی را کم‌خطر می‌داند (امتیاز {score} از ۱۰۰)',
    webacy_contract_high_risk: 'Webacy این قرارداد را پرخطر می‌داند (امتیاز {score} از ۱۰۰)',
    webacy_contract_medium_risk: 'Webacy این قرارداد را با ریسک متوسط می‌داند (امتیاز {score} از ۱۰۰)',
    webacy_contract_low_risk: 'Webacy این قرارداد را کم‌خطر می‌داند (امتیاز {score} از ۱۰۰)',
    webacy_url_phishing: 'Webacy این لینک را فیشینگ شناخته‌شده یا در فهرست سیاه می‌داند',
    webacy_url_lookalike: 'Webacy این لینک را شبیه‌سازی احتمالی دامنه یک پروژه شناخته‌شده می‌داند',
    webacy_url_known_site: 'Webacy این لینک را سایت شناخته‌شده یک پروژه می‌داند',
    webacy_url_no_verdict: 'Webacy برای این لینک حکمی ندارد؛ این به معنای امن بودن نیست',
  },
  ar: {
    confirmed_report: 'يوجد {count} تقرير احتيال مؤكّد مسجّل في ميني بازار',
    impersonates_app: 'ينتحل بشكل قريب تطبيق @{target} في ميني بازار',
    impersonates_brand: 'ينتحل بشكل قريب العلامة @{target}',
    brand_suffix_combo: 'يجمع العلامة «{brand}» مع «{token}»؛ نمط حسابات الدعم/الهدايا المزيفة',
    bot_suffix_brand_misuse: 'بوت خارج الكتالوج يدّعي اسم العلامة «{brand}»',
    homoglyph_username: 'اسم المستخدم مبني بأحرف مشابهة بصريًا (homoglyph)',
    digit_stuffing: 'اسم المستخدم ينتهي بأرقام كثيرة؛ نمط الحسابات المؤقتة',
    underscore_stuffing: 'اسم المستخدم فيه شرطات سفلية مزدوجة لانتحال الاسم الأصلي',
    throwaway_pattern: 'نمط حساب مؤقت: علامة + لاحقة بوت + أرقام',
    risky_tokens: 'اسم المستخدم يحتوي كلمات خطرة: {tokens}',
    many_digits: 'اسم المستخدم فيه {count} أرقام',
    many_underscores: 'اسم المستخدم فيه {count} شرطات سفلية',
    long_username: 'اسم المستخدم طويل بشكل غير معتاد',
    not_in_catalog: 'غير مسجّل في ميني بازار ولا بلاغات احتيال مؤكّدة عنه؛ غيابه عن الكتالوج ليس دليل خطر ولا أمان',
    in_catalog: 'مسجّل في كتالوج ميني بازار واجتاز المراجعة الأمنية',
    catalog_green_check: 'اجتاز خطوات الفحص الأمني الست في ميني بازار',
    catalog_no_green_check: 'مسجّل في ميني بازار لكنه لم يجتز كل الخطوات الأمنية',
    green_check: 'اجتاز خطوات الفحص الأمني الست في ميني بازار (العلامة الخضراء)',
    no_green_check: 'لم يجتز كل خطوات الفحص الأمني في ميني بازار',
    exact_brand_match: 'هذا هو اسم المستخدم الحقيقي لعلامة معروفة',
    url_impersonates_brand: 'نطاق الرابط ينتحل العلامة «{brand}»',
    url_homoglyph_host: 'نطاق الرابط يقلّد موقعًا آخر بأحرف مشابهة بصريًا',
    url_userinfo_trick: 'الرابط يخفي النطاق الحقيقي بجزء المستخدم (@)',
    url_shortener: 'رابط مختصر يخفي الوجهة الحقيقية',
    url_telegram_invite_link: 'رابط دعوة تيليغرام؛ الوجهة غير معروفة من الرابط',
    url_unknown_baseline: 'نطاق الرابط ليس نطاقًا رسميًا معروفًا لتيليغرام أو ميني بازار؛ وهذا وحده ليس دليل احتيال',
    url_known_official: 'نطاق الرابط رسمي',
    url_punycode_host: 'النطاق بصيغة Punycode؛ يُستخدم أحيانًا للانتحال البصري',
    url_ip_literal_host: 'الرابط يشير إلى عنوان IP خام بدل نطاق',
    url_http_not_https: 'الرابط يستخدم HTTP غير الآمن',
    url_private_ip_blocked: 'النطاق يشير إلى عنوان داخلي؛ لم يُتَّبع الرابط',
    url_unreachable: 'تعذّر الوصول إلى الرابط للتحقق من وجهته',
    url_redirects_elsewhere: 'الرابط يحوّل إلى نطاق آخر',
    url_redirects_to_telegram: 'الرابط يحوّل إلى تيليغرام',
    wallet_blocklisted: 'هذا العنوان في قائمة الاحتيال المؤكّدة في ميني بازار',
    wallet_no_history: 'لا توجد بيانات سجل أو سمعة لهذا العنوان',
    wallet_format_valid: 'صيغة عنوان المحفظة صحيحة',
    wallet_format_invalid: 'صيغة عنوان المحفظة غير صحيحة',
    wallet_burn_address: 'هذا عنوان حرق (burn)',
    wallet_zero_address: 'هذا هو العنوان الصفري',
    established_listing: 'مسجّل في ميني بازار منذ {days} يومًا',
    new_listing: 'سُجّل حديثًا في ميني بازار',
    high_rating: 'تقييم المستخدمين مرتفع ({rating})',
    low_rating: 'تقييم المستخدمين منخفض ({rating})',
    many_reviews: 'لديه {count} مراجعة مستخدم معتمدة',
    no_reviews: 'لا مراجعات معتمدة بعد',
    large_user_base: 'لديه قاعدة مستخدمين كبيرة',
    webacy_address_high_risk: 'يعتبر Webacy هذا العنوان عالي الخطر (الدرجة {score} من 100؛ {high} نتائج عالية الخطورة)',
    webacy_address_medium_risk: 'يعتبر Webacy هذا العنوان متوسط الخطر (الدرجة {score} من 100)',
    webacy_address_low_risk: 'يعتبر Webacy هذا العنوان منخفض الخطر (الدرجة {score} من 100)',
    webacy_contract_high_risk: 'يعتبر Webacy هذا العقد عالي الخطر (الدرجة {score} من 100)',
    webacy_contract_medium_risk: 'يعتبر Webacy هذا العقد متوسط الخطر (الدرجة {score} من 100)',
    webacy_contract_low_risk: 'يعتبر Webacy هذا العقد منخفض الخطر (الدرجة {score} من 100)',
    webacy_url_phishing: 'يعتبر Webacy هذا الرابط تصيّدًا معروفًا أو مدرجًا في القائمة السوداء',
    webacy_url_lookalike: 'يعتبر Webacy هذا الرابط انتحالًا محتملًا لنطاق مشروع معروف',
    webacy_url_known_site: 'يتعرّف Webacy على هذا الرابط كموقع مشروع معروف',
    webacy_url_no_verdict: 'ليس لدى Webacy حكم على هذا الرابط؛ وهذا لا يعني أنه آمن',
  },
  en: {},
};

function interpolate(template: string, data: Record<string, string | number> | undefined): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = data?.[key];
    return value === undefined ? '' : String(value);
  }).replace(/\s+/g, ' ').trim();
}

function factorLine(factor: ScamCheckFactorV2, lang: BotLanguage): string {
  const template = FACTOR_TEXT[lang][factor.id];
  if (template) return interpolate(template, factor.data);
  return factor.detail;
}

const SEVERITY_ORDER: Record<ScamCheckFactorV2['severity'], number> = {
  danger: 0,
  warn: 1,
  info: 2,
};

const REPORT_LINK_LABEL: Record<BotLanguage, string> = {
  fa: 'گزارش کامل بررسی:',
  ar: 'تقرير الفحص الكامل:',
  en: 'Full check report:',
};

const DISCLAIMER: Record<BotLanguage, string> = {
  fa: 'بررسی خودکار است و تضمین قطعی نیست؛ پیش از پرداخت یا اتصال کیف پول، گزارش کامل را بخوانید.',
  ar: 'هذا فحص تلقائي وليس ضمانًا قاطعًا؛ اقرأ التقرير الكامل قبل الدفع أو ربط محفظتك.',
  en: 'Automated check, not a guarantee — read the full report before paying or connecting a wallet.',
};

/** Locale-prefixed /check report URL (fa is the unprefixed default). */
export function checkReportUrl(siteUrl: string, lang: BotLanguage, slug: string): string {
  const prefix = lang === 'fa' ? '' : `/${lang}`;
  return `${siteUrl}${prefix}/check/${encodeURIComponent(slug)}`;
}

/** Formats a scam-check result as a bot reply in the given language. */
export function formatVerdictReply(
  result: ScamCheckResponse,
  lang: BotLanguage,
  siteUrl: string,
): string {
  const target =
    result.inputType === 'telegram' ? `@${result.normalized}` : result.normalized;
  const scoreLabel = lang === 'fa' ? 'امتیاز ریسک' : lang === 'ar' ? 'درجة الخطر' : 'Risk score';
  const lines: string[] = [
    `${VERDICT_EMOJI[result.verdict]} ${target}`,
    `${VERDICT_LABEL[lang][result.verdict]} — ${scoreLabel}: ${result.score}/100`,
  ];

  const factors = [...result.factors]
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .slice(0, 3);
  for (const factor of factors) {
    lines.push(`• ${factorLine(factor, lang)}`);
  }

  if (result.catalogMatch) {
    const catalogLine =
      lang === 'fa'
        ? `در مینی‌بازار ثبت شده است: ${result.catalogMatch.name}${result.catalogMatch.greenCheck ? ' (نشان سبز امنیتی دارد)' : ''}`
        : lang === 'ar'
          ? `مسجّل في ميني بازار: ${result.catalogMatch.name}${result.catalogMatch.greenCheck ? ' (يحمل الشارة الخضراء الأمنية)' : ''}`
          : `Listed on MiniBazaar: ${result.catalogMatch.name}${result.catalogMatch.greenCheck ? ' (security green check)' : ''}`;
    lines.push(`• ${catalogLine}`);
  }

  lines.push('');
  lines.push(`${REPORT_LINK_LABEL[lang]} ${checkReportUrl(siteUrl, lang, result.slug)}`);
  lines.push(DISCLAIMER[lang]);
  return lines.join('\n');
}

export const BOT_HELP_TEXT: Record<BotLanguage, string> = {
  fa: [
    'سلام! من ربات بررسی کلاهبرداری مینی‌بازارم. 🛡️',
    '',
    'برای بررسی یک ربات یا حساب مشکوک:',
    '• پیامش را برای من فوروارد کنید، یا',
    '• نام کاربری، لینک t.me، لینک سایت یا نشانی کیف پول را بفرستید.',
    '',
    'نتیجه بررسی و لینک گزارش کامل را همین‌جا می‌فرستم.',
  ].join('\n'),
  ar: [
    'مرحبًا! أنا بوت فحص الاحتيال في ميني بازار. 🛡️',
    '',
    'لفحص بوت أو حساب مشبوه:',
    '• أعد توجيه رسالته إليّ، أو',
    '• أرسل اسم المستخدم أو رابط t.me أو رابط موقع أو عنوان محفظة.',
    '',
    'سأرسل لك نتيجة الفحص ورابط التقرير الكامل هنا.',
  ].join('\n'),
  en: [
    'Hi! I am the MiniBazaar scam-check bot. 🛡️',
    '',
    'To check a suspicious bot or account:',
    '• Forward its message to me, or',
    '• Send a username, t.me link, website link, or wallet address.',
    '',
    'I will reply with the verdict and a link to the full report.',
  ].join('\n'),
};

export const BOT_HIDDEN_ORIGIN_TEXT: Record<BotLanguage, string> = {
  fa: 'این پیام از حسابی فوروارد شده که تلگرام هویتش را پنهان کرده و در متن پیام هم نام کاربری یا لینکی پیدا نکردم. نام کاربری یا لینک t.me آن حساب را بفرستید تا بررسی کنم.',
  ar: 'أُعيد توجيه هذه الرسالة من حساب يخفي تيليغرام هويته، ولم أجد اسم مستخدم أو رابطًا في نص الرسالة. أرسل اسم مستخدم ذلك الحساب أو رابط t.me الخاص به لأفحصه.',
  en: 'This message was forwarded from an account whose identity Telegram hides, and the message text contains no username or link I can check. Send that account\u2019s username or t.me link and I will check it.',
};

export const BOT_RATE_LIMIT_TEXT: Record<BotLanguage, string> = {
  fa: 'درخواست‌های زیادی فرستاده‌اید؛ لطفاً یک دقیقه صبر کنید و دوباره تلاش کنید.',
  ar: 'لقد أرسلت طلبات كثيرة؛ انتظر دقيقة ثم حاول مجددًا.',
  en: 'Too many requests — please wait a minute and try again.',
};

// ---------------------------------------------------------------------------
// Handler.
// ---------------------------------------------------------------------------

export interface BotCheckDeps {
  runScamCheck: (input: string) => Promise<ScamCheckResponse>;
  sendMessage: (chatId: number, text: string, replyToMessageId?: number) => Promise<void>;
  siteUrl: string;
  /** Bot username (no @), used to gate group replies to mentions/commands. */
  botUsername: string;
  now?: () => number;
}

const RATE_LIMIT_MAX = 12;
const RATE_LIMIT_WINDOW_MS = 60_000;

/** Sliding-window limiter keyed by Telegram user id. */
export class BotRateLimiter {
  private hits = new Map<number, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  allow(userId: number): boolean {
    const now = this.now();
    const recent = (this.hits.get(userId) ?? []).filter(
      (at) => now - at < RATE_LIMIT_WINDOW_MS,
    );
    if (recent.length >= RATE_LIMIT_MAX) {
      this.hits.set(userId, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(userId, recent);
    return true;
  }
}

/**
 * Handles one Telegram update's message: scam-checks forwards and
 * username/link messages and replies with the verdict. Returns true
 * when a reply was sent. Payment updates (successful_payment) are
 * settled by the webhook's payment branch and ignored here.
 */
export async function handleBotMessage(
  update: TelegramBotUpdate,
  deps: BotCheckDeps,
  limiter: BotRateLimiter = new BotRateLimiter(deps.now),
): Promise<boolean> {
  const message = update.message;
  if (!message?.chat?.id || message.successful_payment) return false;
  if (message.from?.is_bot) return false;

  const chatType = message.chat.type ?? 'private';
  const text = message.text ?? message.caption ?? '';
  if (chatType !== 'private') {
    // In groups the bot only answers when addressed: a command for
    // this bot or an @mention of it. Forwards in groups stay silent
    // unless addressed, to avoid spamming shared chats.
    const addressed =
      new RegExp(`^/\\w+@${deps.botUsername}\\b`, 'i').test(text.trim()) ||
      new RegExp(`@${deps.botUsername}\\b`, 'i').test(text);
    if (!addressed) return false;
  }

  const target = extractCheckTarget(message);
  if (target.kind === 'none') return false;

  const lang = detectBotLanguage(message);
  const userId = message.from?.id ?? message.chat.id;
  if (!limiter.allow(userId)) {
    await deps.sendMessage(message.chat.id, BOT_RATE_LIMIT_TEXT[lang], message.message_id);
    return true;
  }

  if (target.kind === 'help') {
    await deps.sendMessage(message.chat.id, BOT_HELP_TEXT[lang], message.message_id);
    return true;
  }
  if (target.kind === 'hidden-origin') {
    await deps.sendMessage(message.chat.id, BOT_HIDDEN_ORIGIN_TEXT[lang], message.message_id);
    return true;
  }

  const result = await deps.runScamCheck(target.input);
  await deps.sendMessage(
    message.chat.id,
    formatVerdictReply(result, lang, deps.siteUrl),
    message.message_id,
  );
  return true;
}

/**
 * Sends a plain-text Telegram message via the Bot API. No-op without
 * a bot token (demo mode), mirroring answerPreCheckoutQuery.
 */
export async function sendTelegramMessage(
  config: Config,
  chatId: number,
  text: string,
  replyToMessageId?: number,
): Promise<void> {
  if (!config.botToken) return;
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4096),
      link_preview_options: { is_disabled: true },
      ...(replyToMessageId ? { reply_parameters: { message_id: replyToMessageId } } : {}),
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
  };
  if (!response.ok || !data.ok) {
    throw new Error(data.description ?? 'sendMessage failed');
  }
}
