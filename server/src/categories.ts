export interface CategoryDefinition {
  name: string;
  slug: string;
  icon: string;
  descriptionFa: string;
}

export const CATEGORIES: CategoryDefinition[] = [
  { name: 'بازی', slug: 'games', icon: '🎮', descriptionFa: 'بازی‌های رقابتی، کلمه‌ای و سرگرم‌کننده داخل تلگرام' },
  { name: 'ابزار', slug: 'tools', icon: '🧰', descriptionFa: 'ابزارهای سریع برای کارهای روزانه، فایل و یادآوری' },
  { name: 'آموزش', slug: 'education', icon: '📚', descriptionFa: 'یادگیری زبان، مطالعه و برنامه‌ریزی درسی' },
  { name: 'ابزار مدیریت', slug: 'admin-tools', icon: '🛡️', descriptionFa: 'مدیریت گروه، قرعه‌کشی، نظرسنجی و ضداسپم' },
  { name: 'سرگرمی', slug: 'entertainment', icon: '✨', descriptionFa: 'فال، جوک، شعر و محتوای سبک برای اوقات فراغت' },
  { name: 'دستیار', slug: 'assistants', icon: '🤖', descriptionFa: 'دستیارهای روزانه برای آب‌وهوا، تقویم و کارهای شخصی' },
  { name: 'هوش مصنوعی', slug: 'ai', icon: '🧠', descriptionFa: 'چت‌بات‌ها و ابزارهای مبتنی بر هوش مصنوعی داخل تلگرام' },
  { name: 'موسیقی', slug: 'music', icon: '🎵', descriptionFa: 'پیدا کردن و گوش دادن به موسیقی در تلگرام' },
  { name: 'اخبار', slug: 'news', icon: '📰', descriptionFa: 'خبرها و اطلاع‌رسانی سریع فارسی' },
  { name: 'مالی', slug: 'finance', icon: '💹', descriptionFa: 'قیمت ارز، طلا و داده‌های مالی لحظه‌ای' },
  { name: 'وب۳ و دیفای', slug: 'web3-defi', icon: '⛓️', descriptionFa: 'کیف پول‌ها و ابزارهای وب۳ و دیفای روی شبکه‌های بلاک‌چین' },
];

export function categoryByName(name: string): CategoryDefinition | undefined {
  return CATEGORIES.find((category) => category.name === name);
}

export function categoryBySlug(slug: string): CategoryDefinition | undefined {
  return CATEGORIES.find((category) => category.slug === slug);
}
