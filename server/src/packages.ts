import type { PackageId, PromotionPackage } from './types.js';

export const PROMOTION_PACKAGES: PromotionPackage[] = [
  {
    id: 'free',
    nameFa: 'رایگان',
    descriptionFa: 'لیست استاندارد در مینی‌بازار برای اپ‌های فارسی یا دارای پشتیبانی فارسی.',
    starsAmount: 0,
    tonAmount: 0,
    eurAmount: 0,
    monthlyEurAmount: 0,
    durationDays: null,
    featuresFa: ['صفحه اختصاصی اپ', 'نمایش در دسته‌بندی و جستجو', 'امتیاز و رأی کاربران'],
  },
  {
    id: 'featured',
    nameFa: 'ویژه',
    descriptionFa: 'نمایش ویژه در خانه و بالای دسته‌بندی به مدت ۷ روز.',
    starsAmount: 250,
    tonAmount: 1.5,
    eurAmount: 500,
    monthlyEurAmount: 400,
    durationDays: 7,
    featuresFa: ['جایگاه ویژه در صفحه اصلی', 'اولویت نمایش در دسته‌بندی', 'نشان «ویژه» روی کارت اپ', 'فعال به مدت ۷ روز'],
  },
  {
    id: 'hero',
    nameFa: 'اسلات صفحه اصلی',
    descriptionFa: 'نمایش در ویترین اصلی صفحه خانه مینی‌بازار به مدت ۷ روز؛ فقط ۳ جایگاه هم‌زمان.',
    starsAmount: 1000,
    tonAmount: 6,
    eurAmount: 1900,
    monthlyEurAmount: 1500,
    durationDays: 7,
    featuresFa: ['جایگاه در ویترین صفحه اصلی', 'اولویت بالاتر از پکیج ویژه', 'نشان «ویترین» روی کارت اپ', 'فعال به مدت ۷ روز'],
  },
  {
    id: 'category-top',
    nameFa: 'اسلات بالای دسته‌بندی',
    descriptionFa: 'نمایش در بالای فهرست دسته‌بندی اپ به مدت ۷ روز؛ فقط ۲ جایگاه در هر دسته‌بندی.',
    starsAmount: 600,
    tonAmount: 3.5,
    eurAmount: 1100,
    monthlyEurAmount: 900,
    durationDays: 7,
    featuresFa: ['رتبه اول دسته‌بندی اپ شما', 'نشان «اسلات ویژه» روی کارت اپ', 'فعال به مدت ۷ روز'],
  },
];

/**
 * The former purchasable "verified badge" package, retired 11 Dec
 * 2026: verification cannot be bought (MiniBazaar Promise). It is no
 * longer in PROMOTION_PACKAGES and isPackageId rejects it, so no new
 * payment can buy it. Kept resolvable via packageById only so
 * historical payment rows still display a name; a legacy payment that
 * settles grants Priority Review (apps.priority_review), never a
 * badge. The `verified` flag on apps is now earned-only (editorial
 * identity review / seed curation).
 */
export const LEGACY_VERIFIED_PACKAGE: PromotionPackage = {
  id: 'verified',
  nameFa: 'نشان تأییدشده (متوقف‌شده)',
  descriptionFa: 'این پکیج متوقف شده است؛ نشان تأیید قابل خرید نیست و فقط با بررسی به دست می‌آید.',
  starsAmount: 500,
  tonAmount: 3,
  eurAmount: 900,
  monthlyEurAmount: 700,
  durationDays: null,
  featuresFa: [],
};

/** Premium slot inventory limits (concurrently active placements). */
export const HERO_SLOT_LIMIT = 3;
export const CATEGORY_TOP_SLOT_LIMIT = 2;

/**
 * Priority Review (formerly "fast-track"): paid priority in the
 * admin review queue. It buys queue position only — it never
 * guarantees approval, a listing, or any badge; the full security
 * review still decides. Sold per submission (not per listed app),
 * so it is kept out of PROMOTION_PACKAGES; payment endpoints accept
 * it with a submissionId.
 */
export const FAST_TRACK_PACKAGE: PromotionPackage = {
  id: 'fast-track',
  nameFa: 'بررسی اولویت‌دار',
  descriptionFa: 'درخواست ثبت اپ شما جلوتر از صف عادی بررسی می‌شود. این خرید فقط اولویت صف است و تأیید، انتشار یا هیچ نشانی را تضمین نمی‌کند؛ تصمیم نهایی پس از بررسی امنیتی کامل گرفته می‌شود.',
  starsAmount: 100,
  tonAmount: 0.6,
  eurAmount: 200,
  monthlyEurAmount: 0,
  durationDays: null,
  featuresFa: ['اولویت در صف بررسی', 'بدون تضمین تأیید یا نشان؛ بررسی امنیتی کامل همچنان انجام می‌شود'],
};

/**
 * Security audit (the €49 audit sold on /audit), as a package so the
 * existing Stars/TON/Stripe settlement machinery can price and settle
 * it. It is deliberately NOT part of PROMOTION_PACKAGES and NOT
 * accepted by isPackageId: promotion endpoints must never sell it.
 * Audit orders go through POST /api/audit/orders instead.
 *
 * Pricing basis (11 Dec 2026, flagged for owner review): the EUR
 * price is the established €49. Stars/TON equivalents follow the
 * house ratios already used by the promotion packages above
 * (hero €19 = 1000 Stars = 6 TON; featured €5 = 250 Stars = 1.5 TON;
 * the retired verified package was €9 = 500 Stars = 3 TON), i.e.
 * €1 ≈ 52.6 Stars and
 * €1 ≈ 0.316 TON (≈ €3.17 per TON). €49 × 52.6 ≈ 2,579 Stars →
 * rounded to 2,500 Stars; €49 × 0.316 ≈ 15.5 TON → rounded to
 * 15 TON. Revisit if the TON market price moves far from €3.17.
 */
export const AUDIT_PACKAGE: PromotionPackage = {
  id: 'audit',
  nameFa: 'ممیزی امنیتی',
  descriptionFa: 'ممیزی امنیتی کامل ربات یا مینی‌اپ تلگرام با گزارش مکتوب.',
  starsAmount: 2500,
  tonAmount: 15,
  eurAmount: 4900,
  monthlyEurAmount: 0,
  durationDays: null,
  featuresFa: ['بررسی امنیتی لینک، هویت و رفتار ربات', 'گزارش مکتوب با سطح ریسک و اقدام‌های اصلاحی'],
};

/** Conversion basis for the audit Stars/TON prices, for API display. */
export const AUDIT_PRICE_BASIS =
  '€49 base. Stars/TON equivalents use the house ratios of the promotion packages ' +
  '(€19 = 1000 Stars = 6 TON): €1 ≈ 52.6 Stars, €1 ≈ 0.316 TON (≈€3.17/TON), ' +
  'rounded to 2500 Stars / 15 TON. Set 11 Dec 2026; approved by the owner 11 Dec 2026.';

/** What each audit tier actually reviews. The issued report and any
 * badge list ONLY the areas that were really reviewed — advanced
 * scope is never claimed for a standard audit. */
export const AUDIT_STANDARD_SCOPE = [
  'bot_identity_and_token_hygiene',
  'initdata_validation',
  'payment_flow_review',
  'scam_pattern_scan',
  'privacy_and_permissions',
  'written_report_with_fixes',
] as const;

export const AUDIT_ADVANCED_SCOPE = [
  ...AUDIT_STANDARD_SCOPE,
  'deeper_server_side_review',
  'api_security_review',
  'payment_flow_testing',
  'remediation_guidance',
] as const;

/**
 * Advanced security audit (€129, inside the €99–149 band from the
 * 11 Dec trust review): everything in the standard audit plus a
 * deeper server-side review, permissions/API security review,
 * payment-flow testing, and remediation guidance. Stars/TON at the
 * house ratios: €129 × 52.6 ≈ 6,785 → 6,800 Stars; €129 × 0.316
 * ≈ 40.8 → 41 TON. Sold only via POST /api/audit/orders with
 * tier=advanced; never via promotion endpoints.
 */
export const AUDIT_ADVANCED_PACKAGE: PromotionPackage = {
  id: 'audit-advanced',
  nameFa: 'ممیزی امنیتی پیشرفته',
  descriptionFa: 'همه بررسی‌های ممیزی استاندارد، به‌علاوه بازبینی عمیق‌تر سمت سرور، بررسی مجوزها و امنیت API، تست جریان پرداخت و راهنمای اصلاح گام‌به‌گام.',
  starsAmount: 6800,
  tonAmount: 41,
  eurAmount: 12900,
  monthlyEurAmount: 0,
  durationDays: null,
  featuresFa: [
    'همه موارد ممیزی استاندارد',
    'بازبینی عمیق‌تر سمت سرور و مجوزها',
    'بررسی امنیت API و تست جریان پرداخت',
    'گزارش مکتوب با راهنمای اصلاح اولویت‌بندی‌شده',
  ],
};

export const AUDIT_ADVANCED_PRICE_BASIS =
  '€129 base. Stars/TON equivalents use the house ratios (€1 ≈ 52.6 Stars, €1 ≈ 0.316 TON), ' +
  'rounded to 6800 Stars / 41 TON. Set 11 Dec 2026.';

export function auditPackageForTier(tier: 'standard' | 'advanced'): PromotionPackage {
  return tier === 'advanced' ? AUDIT_ADVANCED_PACKAGE : AUDIT_PACKAGE;
}

/**
 * Developer Pro (€9/month): advanced developer analytics — 90-day
 * history, per-app comparison, CSV export. Stripe sells it as a
 * true monthly subscription; Stars/TON sell a one-time 30-day pass
 * (475 Stars / 3 TON at the house ratios) that the developer renews
 * manually — the UI labels it a 30-day pass, never auto-renewing.
 * Sold only via POST /api/dev/pro/checkout; never via promotion
 * endpoints. Pro buys analytics depth only — never ranking,
 * badges, or review outcomes.
 */
export const DEV_PRO_PACKAGE: PromotionPackage = {
  id: 'dev-pro',
  nameFa: 'حرفه‌ای توسعه‌دهنده',
  descriptionFa: 'آمار پیشرفته برای توسعه‌دهندگان: تاریخچه ۹۰ روزه، مقایسه اپ‌ها و خروجی CSV.',
  starsAmount: 475,
  tonAmount: 3,
  eurAmount: 900,
  monthlyEurAmount: 900,
  durationDays: 30,
  featuresFa: ['تاریخچه آمار ۹۰ روزه', 'مقایسه عملکرد اپ‌ها', 'خروجی CSV آمار'],
};

export const DEV_PRO_PASS_DAYS = 30;

export function packageById(id: string): PromotionPackage | undefined {
  if (id === FAST_TRACK_PACKAGE.id) return FAST_TRACK_PACKAGE;
  if (id === AUDIT_PACKAGE.id) return AUDIT_PACKAGE;
  if (id === AUDIT_ADVANCED_PACKAGE.id) return AUDIT_ADVANCED_PACKAGE;
  if (id === DEV_PRO_PACKAGE.id) return DEV_PRO_PACKAGE;
  if (id === LEGACY_VERIFIED_PACKAGE.id) return LEGACY_VERIFIED_PACKAGE;
  return PROMOTION_PACKAGES.find((item) => item.id === id);
}

/**
 * Purchasable package ids. 'verified' is deliberately absent: the
 * verified badge was retired as a product (verification is earned,
 * never bought), so new payments for it are rejected.
 */
export function isPackageId(value: unknown): value is PackageId {
  return (
    value === 'free' ||
    value === 'featured' ||
    value === 'hero' ||
    value === 'category-top' ||
    value === 'fast-track'
  );
}

export function isSlotPackage(id: PackageId): id is 'hero' | 'category-top' {
  return id === 'hero' || id === 'category-top';
}

/** Days of promotion granted per paid subscription period. */
export const SUBSCRIPTION_PERIOD_DAYS = 30;

/** True when the package can be bought as a monthly subscription. */
export function isSubscriptionPackage(id: PackageId): boolean {
  // Purchasable only: the retired verified package must not start
  // new subscriptions even though its legacy definition prices one.
  if (!isPackageId(id)) return false;
  const pkg = packageById(id);
  return !!pkg && pkg.monthlyEurAmount > 0;
}
