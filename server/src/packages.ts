import type { PackageId, PromotionPackage } from './types.js';

export const PROMOTION_PACKAGES: PromotionPackage[] = [
  {
    id: 'free',
    nameFa: 'رایگان',
    descriptionFa: 'لیست استاندارد در مینی‌بازار برای اپ‌های فارسی یا دارای پشتیبانی فارسی.',
    starsAmount: 0,
    tonAmount: 0,
    durationDays: null,
    featuresFa: ['صفحه اختصاصی اپ', 'نمایش در دسته‌بندی و جستجو', 'امتیاز و رأی کاربران'],
  },
  {
    id: 'featured',
    nameFa: 'ویژه',
    descriptionFa: 'نمایش ویژه در خانه و بالای دسته‌بندی به مدت ۷ روز.',
    starsAmount: 250,
    tonAmount: 1.5,
    durationDays: 7,
    featuresFa: ['جایگاه ویژه در صفحه اصلی', 'اولویت نمایش در دسته‌بندی', 'نشان «ویژه» روی کارت اپ', 'فعال به مدت ۷ روز'],
  },
  {
    id: 'verified',
    nameFa: 'تأییدشده',
    descriptionFa: 'نشان تأیید مینی‌بازار پس از بررسی لینک، هویت و امنیت اپ.',
    starsAmount: 500,
    tonAmount: 3,
    durationDays: null,
    featuresFa: ['نشان تأییدشده روی کارت و صفحه اپ', 'اعتماد بیشتر در ابزار بررسی کلاهبرداری', 'اولویت در بررسی و به‌روزرسانی صفحه'],
  },
];

export function packageById(id: string): PromotionPackage | undefined {
  return PROMOTION_PACKAGES.find((item) => item.id === id);
}

export function isPackageId(value: unknown): value is PackageId {
  return value === 'free' || value === 'featured' || value === 'verified';
}
