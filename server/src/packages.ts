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

export function packageById(id: string): PromotionPackage | undefined {
  if (id === FAST_TRACK_PACKAGE.id) return FAST_TRACK_PACKAGE;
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
