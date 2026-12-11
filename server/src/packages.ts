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
    id: 'verified',
    nameFa: 'تأییدشده',
    descriptionFa: 'نشان تأیید مینی‌بازار پس از بررسی لینک، هویت و امنیت اپ.',
    starsAmount: 500,
    tonAmount: 3,
    eurAmount: 900,
    monthlyEurAmount: 700,
    durationDays: null,
    featuresFa: ['نشان تأییدشده روی کارت و صفحه اپ', 'اعتماد بیشتر در ابزار بررسی کلاهبرداری', 'اولویت در بررسی و به‌روزرسانی صفحه'],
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

/** Premium slot inventory limits (concurrently active placements). */
export const HERO_SLOT_LIMIT = 3;
export const CATEGORY_TOP_SLOT_LIMIT = 2;

/**
 * Fast-track review: paid priority in the admin queue. Sold per
 * submission (not per listed app), so it is kept out of
 * PROMOTION_PACKAGES; payment endpoints accept it with a submissionId.
 */
export const FAST_TRACK_PACKAGE: PromotionPackage = {
  id: 'fast-track',
  nameFa: 'بررسی سریع',
  descriptionFa: 'درخواست ثبت اپ شما جلوتر از صف عادی بررسی می‌شود؛ تأیید نهایی همچنان پس از بررسی امنیتی انجام می‌شود.',
  starsAmount: 100,
  tonAmount: 0.6,
  eurAmount: 200,
  monthlyEurAmount: 0,
  durationDays: null,
  featuresFa: ['اولویت در صف بررسی', 'بدون تأیید خودکار؛ بررسی امنیتی همچنان انجام می‌شود'],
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
 * (hero €19 = 1000 Stars = 6 TON; verified €9 = 500 Stars = 3 TON;
 * featured €5 = 250 Stars = 1.5 TON), i.e. €1 ≈ 52.6 Stars and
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
  'rounded to 2500 Stars / 15 TON. Set 11 Dec 2026; pending owner review.';

export function packageById(id: string): PromotionPackage | undefined {
  if (id === FAST_TRACK_PACKAGE.id) return FAST_TRACK_PACKAGE;
  if (id === AUDIT_PACKAGE.id) return AUDIT_PACKAGE;
  return PROMOTION_PACKAGES.find((item) => item.id === id);
}

export function isPackageId(value: unknown): value is PackageId {
  return (
    value === 'free' ||
    value === 'featured' ||
    value === 'verified' ||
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
  const pkg = packageById(id);
  return !!pkg && pkg.monthlyEurAmount > 0;
}
