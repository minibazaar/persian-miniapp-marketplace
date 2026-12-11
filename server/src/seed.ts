import type { AppRow } from './types.js';
import { deriveAppNetwork } from './network.js';
import { appShortNameFromLink, buildTelegramDeepLink } from './app-profile.js';
import { GENERIC_DEVELOPER_NAMES } from './data-safety.js';

export type SeedApp = Omit<
  AppRow,
  | 'id'
  | 'origin'
  | 'supportsPersian'
  | 'featuredUntil'
  | 'heroUntil'
  | 'categoryTopUntil'
  | 'verifiedUntil'
  | 'reviewCount'
  | 'reviewAverage'
  | 'screenshots'
  | 'updatedAt'
  | 'descriptionEn'
  | 'shortEn'
  | 'nameAr'
  | 'shortAr'
  | 'descriptionAr'
  | 'featuresAr'
  | 'featuresEn'
  | 'security'
  | 'dataSafety'
  | 'greenCheckSteps'
  | 'developerSlug'
  | 'developerVerified'
  | 'securityStatus'
  | 'openReportCount'
  | 'securityCheckedAt'
  | 'securityScanCount'
  | 'editorChoice'
  | 'usefulPick'
  | 'priorityReview'
  | 'network'
  | 'views7d'
  | 'clicks7d'
  | 'views30d'
  | 'clicks30d'
  | 'viewCount'
  | 'clickCount'
  | 'releaseDate'
  | 'lastUpdatedAt'
  | 'developerName'
  | 'officialWebsite'
  | 'introVideoUrl'
  | 'appShortName'
  | 'deepLink'
  | 'editorNoteFa'
  | 'editorNoteEn'
  | 'editorNoteAr'
  | 'hasPayments'
  | 'beginnerFriendly'
> &
  Partial<
    Pick<
      AppRow,
      | 'origin'
      | 'supportsPersian'
      | 'featuredUntil'
      | 'heroUntil'
      | 'categoryTopUntil'
      | 'verifiedUntil'
      | 'editorChoice'
      | 'usefulPick'
      | 'priorityReview'
      | 'editorNoteFa'
      | 'editorNoteEn'
      | 'editorNoteAr'
      | 'hasPayments'
      | 'beginnerFriendly'
      | 'screenshots'
      | 'updatedAt'
      | 'descriptionEn'
      | 'shortEn'
      | 'nameAr'
      | 'shortAr'
      | 'descriptionAr'
      | 'featuresAr'
  | 'featuresEn'
      | 'releaseDate'
      | 'lastUpdatedAt'
      | 'developerName'
      | 'officialWebsite'
      | 'introVideoUrl'
      | 'appShortName'
    >
  >;

/**
 * Starter catalogue for the MVP. Monthly-user figures are rounded,
 * curator-editable estimates for demo/seed data — not audited analytics.
 * The marketplace owner should replace them with verified figures over time.
 */
const PERSIAN_MADE_SEED_APPS: SeedApp[] = [
  {
    slug: 'kalameh',
    nameFa: 'کلمه',
    nameEn: 'Kalameh',
    username: 'kalameh_game_bot',
    link: 'https://t.me/kalameh_game_bot/kalameh',
    category: 'بازی',
    shortFa: 'بازی روزانه حدس کلمه فارسی؛ هر روز یک چالش تازه و شش فرصت برای پیدا کردن کلمه.',
    descriptionFa: 'کلمه یک بازی مینی‌اپ فارسی برای عاشقان واژه‌هاست. هر روز کلمه‌ای تازه انتخاب می‌شود و با شش حدس باید آن را پیدا کنید؛ رنگ هر خانه نشان می‌دهد حرف درست، جای درست یا حرف اشتباه را انتخاب کرده‌اید. نتیجه را با دوستانتان به اشتراک بگذارید و زنجیره بردهای روزانه‌تان را حفظ کنید.',
    featuresFa: ['کلمه تازه در هر روز', 'شش فرصت حدس با راهنمای رنگی', 'کیبورد فارسی و تجربه راست‌چین', 'اشتراک‌گذاری نتیجه و حفظ زنجیره روزانه'],
    nameAr: 'كلمة',
    shortAr: 'لعبة تخمين الكلمات اليومية؛ تحدٍّ جديد كل يوم وست محاولات لاكتشاف الكلمة.',
    descriptionAr: 'كلمة لعبة مصغّرة لمحبي الكلمات. تُختار كلمة جديدة كل يوم وعليك اكتشافها في ست محاولات؛ يوضّح لون كل خانة ما إذا كان الحرف صحيحًا وفي مكانه أو في مكان آخر أو غير موجود. شارك نتيجتك مع أصدقائك وحافظ على سلسلة انتصاراتك اليومية.',
    featuresAr: ['كلمة جديدة كل يوم', 'ست محاولات مع إرشاد بالألوان', 'تجربة كاملة من اليمين إلى اليسار', 'مشاركة النتيجة والحفاظ على السلسلة اليومية'],
    iconEmoji: '🔤',
    iconColor: '#16a34a',
    monthlyUsers: 85000,
    rating: 4.8,
    upvotes: 1240,
    verified: true,
    isMiniApp: true,
    featured: true,
    editorChoice: true,
    languages: 'fa,en,ar,tr,es',
    developer: 'نیما مدرس',
    screenshots: ['/screenshots/kalameh-1.png', '/screenshots/kalameh-2.png'],
    createdAt: '2026-12-04T10:00:00.000Z',
  },
  {
    slug: 'admin-tools',
    nameFa: 'ابزارهای مدیریت',
    nameEn: 'Admin Tools',
    username: 'grouptoolkitbot',
    link: 'https://t.me/grouptoolkitbot/admintools',
    category: 'ابزار مدیریت',
    shortFa: 'مجموعه کامل مدیریت گروه تلگرام: انتخاب برنده، نظرسنجی، رویداد، ضداسپم و آمار.',
    descriptionFa: 'ابزارهای مدیریت یک مینی‌اپ فارسی‌محور برای مدیران گروه‌های تلگرام است. انتخاب برنده شفاف و قابل بررسی، نظرسنجی و آزمون، ثبت‌نام رویداد با ظرفیت و لیست انتظار، ضداسپم و مدیریت خودکار، پیام خوشامد، پاسخ خودکار، آمار گروه و عضویت پولی با استارز را در یک داشبورد ساده کنار هم قرار می‌دهد.',
    featuresFa: ['انتخاب برنده شفاف با نتیجه قابل بررسی', 'نظرسنجی، آزمون و جدول برترین‌ها', 'رویداد با ظرفیت، لیست انتظار و یادآوری', 'ضداسپم، کلمات ممنوعه و قفل ضدحمله', 'آمار گروه و اطلاعیه زمان‌بندی‌شده'],
    nameAr: 'أدوات الإدارة',
    shortAr: 'مجموعة متكاملة لإدارة مجموعات تيليغرام: سحوبات واستطلاعات وفعاليات ومكافحة إزعاج وإحصاءات.',
    descriptionAr: 'أدوات الإدارة تطبيق مصغّر لمديري مجموعات تيليغرام. يجمع سحوبات شفافة قابلة للتحقق، واستطلاعات واختبارات، وتسجيل فعاليات بسعة وقائمة انتظار، ومكافحة إزعاج وإدارة تلقائية، ورسائل ترحيب وردودًا تلقائية، وإحصاءات المجموعة وعضوية مدفوعة بالنجوم، كلّها في لوحة تحكم بسيطة واحدة.',
    featuresAr: ['سحوبات شفافة بنتائج قابلة للتحقق', 'استطلاعات واختبارات وجداول صدارة', 'فعاليات بسعة وقائمة انتظار وتذكير', 'مكافحة إزعاج وكلمات محظورة وقفل ضد الهجمات', 'إحصاءات المجموعة وإعلانات مجدولة'],
    iconEmoji: '🛠️',
    iconColor: '#2563eb',
    monthlyUsers: 42000,
    rating: 4.9,
    upvotes: 980,
    verified: true,
    isMiniApp: true,
    featured: true,
    editorChoice: true,
    languages: 'fa,en,ar,tr,es,ru,zh,hi',
    developer: 'نیما مدرس',
    screenshots: [
      '/screenshots/admin-tools-1.png',
      '/screenshots/admin-tools-2.png',
      '/screenshots/admin-tools-3.png',
    ],
    createdAt: '2026-12-05T10:00:00.000Z',
  },
  {
    slug: 'persian-flash',
    nameFa: 'فلش فارسی',
    nameEn: 'Persian Flash',
    username: 'persianflashbot',
    link: 'https://t.me/persianflashbot',
    category: 'آموزش',
    shortFa: 'یادگیری و مرور لغات با فلش‌کارت‌های ساده و حس دفترچه یادداشت.',
    descriptionFa: 'فلش فارسی برای یادگیری واژگان و مرور منظم لغات ساخته شده است. کارت‌ها را ورق بزنید، معنی را حدس بزنید و لغت‌هایی را که بلد نیستید بیشتر تمرین کنید تا حافظه‌تان قدم‌به‌قدم قوی‌تر شود.',
    featuresFa: ['فلش‌کارت تعاملی', 'مرور هدفمند لغات دشوار', 'مناسب یادگیری زبان', 'رابط ساده و سریع داخل تلگرام'],
    iconEmoji: '🃏',
    iconColor: '#f59e0b',
    monthlyUsers: 28000,
    rating: 4.6,
    upvotes: 430,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa,en',
    developer: 'تله‌ران',
    createdAt: '2026-11-18T09:00:00.000Z',
  },
  {
    slug: 'puzzle-baza',
    nameFa: 'پازل بازا',
    nameEn: 'Puzzle Baza',
    username: 'puzzlebazabot',
    link: 'https://t.me/puzzlebazabot',
    category: 'بازی',
    shortFa: 'بازی پازل آنلاین و رقابتی؛ سرعت و دقتت را با بازیکنان دیگر بسنج.',
    descriptionFa: 'پازل بازا یک بازی فکری رقابتی در تلگرام است. بدون نصب برنامه جدا وارد مسابقه شوید، قطعه‌ها را سریع کنار هم بچینید و با بازیکنان دیگر برای امتیاز بیشتر رقابت کنید.',
    featuresFa: ['رقابت آنلاین با بازیکنان دیگر', 'تمرکز بر سرعت و دقت', 'بدون نیاز به نصب برنامه', 'مناسب مسابقه‌های کوتاه'],
    iconEmoji: '🧩',
    iconColor: '#8b5cf6',
    monthlyUsers: 61000,
    rating: 4.5,
    upvotes: 720,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa',
    developer: 'تله‌ران',
    createdAt: '2026-11-20T09:00:00.000Z',
  },
  {
    slug: 'nabard-darya',
    nameFa: 'نبرد دریا',
    nameEn: 'Sea Battle',
    username: 'nabardedaryabot',
    link: 'https://t.me/nabardedaryabot',
    category: 'بازی',
    shortFa: 'نسخه تلگرامی بازی کلاسیک کشتی جنگی؛ ناوگانت را بچین و شلیک کن.',
    descriptionFa: 'نبرد دریا بازی کلاسیک Battleship را به تلگرام آورده است. کشتی‌ها را روی صفحه بچینید، جای ناوهای حریف را حدس بزنید و پیش از آنکه ناوگان شما غرق شود، برنده شوید.',
    featuresFa: ['گیم‌پلی کلاسیک کشتی جنگی', 'اجرای مستقیم در مینی‌اپ', 'رقابت نوبتی و هیجانی', 'رابط فارسی و ساده'],
    iconEmoji: '⚓',
    iconColor: '#0284c7',
    monthlyUsers: 47000,
    rating: 4.4,
    upvotes: 510,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa',
    developer: 'تله‌ران',
    createdAt: '2026-11-21T09:00:00.000Z',
  },
  {
    slug: 'study-yar',
    nameFa: 'همیار آموزشی',
    nameEn: 'Study Yar',
    username: 'studyyarbot',
    link: 'https://t.me/studyyarbot',
    category: 'آموزش',
    shortFa: 'برنامه‌ریز درسی و مدیر کارهای شخصی برای مطالعه منظم‌تر.',
    descriptionFa: 'همیار آموزشی به دانش‌آموزان و دانشجویان کمک می‌کند برنامه مطالعه، کارها و هدف‌هایشان را مرتب کنند. کارهای امروز را مشخص کنید، پیشرفت را ببینید و عادت مطالعه روزانه بسازید.',
    featuresFa: ['برنامه‌ریزی مطالعه', 'مدیریت کارها و هدف‌ها', 'پیگیری پیشرفت روزانه', 'مناسب دانش‌آموز و دانشجو'],
    iconEmoji: '📚',
    iconColor: '#0d9488',
    monthlyUsers: 19000,
    rating: 4.3,
    upvotes: 260,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa',
    developer: 'تله‌ران',
    createdAt: '2026-11-22T09:00:00.000Z',
  },
  {
    slug: 'qr-code',
    nameFa: 'ساخت QR کد',
    nameEn: 'QR Code Maker',
    username: 'irqrcodebot',
    link: 'https://t.me/irqrcodebot',
    category: 'ابزار',
    shortFa: 'از متن یا لینک در چند ثانیه QR کد بساز و به اشتراک بگذار.',
    descriptionFa: 'این ابزار ساده متن، لینک یا اطلاعات تماس شما را به QR کد تبدیل می‌کند. برای اشتراک‌گذاری سریع لینک کانال، سایت، وای‌فای یا هر متن دیگری کافی است آن را ارسال کنید و تصویر آماده را تحویل بگیرید.',
    featuresFa: ['ساخت سریع QR از متن و لینک', 'مناسب اشتراک‌گذاری کانال و سایت', 'بدون نیاز به ثبت‌نام', 'خروجی تصویری آماده ارسال'],
    iconEmoji: '🔳',
    iconColor: '#334155',
    monthlyUsers: 33000,
    rating: 4.2,
    upvotes: 310,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa,en',
    developer: 'تله‌ران',
    createdAt: '2026-11-23T09:00:00.000Z',
  },
  {
    slug: 'blur-game',
    nameFa: 'چالش عکس تار',
    nameEn: 'Blur Challenge',
    username: 'blurgamebot',
    link: 'https://t.me/blurgamebot',
    category: 'بازی',
    shortFa: 'عکس تار را حدس بزن؛ هرچه سریع‌تر جواب بدهی امتیاز بیشتری می‌گیری.',
    descriptionFa: 'در چالش عکس تار باید از روی تصویر محو حدس بزنید موضوع عکس چیست. تصویر کم‌کم واضح‌تر می‌شود و سرعت حدس شما روی امتیازتان اثر می‌گذارد؛ یک بازی کوتاه و اعتیادآور برای رقابت با دوستان.',
    featuresFa: ['حدس تصویر و کلمه', 'امتیاز بر اساس سرعت', 'مرحله‌های کوتاه و متنوع', 'مناسب بازی با دوستان'],
    iconEmoji: '🖼️',
    iconColor: '#db2777',
    monthlyUsers: 54000,
    rating: 4.6,
    upvotes: 640,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa',
    developer: 'تله‌ران',
    createdAt: '2026-11-24T09:00:00.000Z',
  },
  {
    slug: 'reminder',
    nameFa: 'ربات یادآور',
    nameEn: 'Reminder Bot',
    username: 'botyadbot',
    link: 'https://t.me/botyadbot',
    category: 'ابزار',
    shortFa: 'پیام‌ها و کارهای مهم را با تقویم فارسی سر وقت به خودت یادآوری کن.',
    descriptionFa: 'ربات یادآور کمک می‌کند کارها، قرارها و پیام‌های مهم را فراموش نکنید. زمان یادآوری را با تقویم فارسی تنظیم کنید تا ربات درست سر وقت به شما خبر بدهد.',
    featuresFa: ['یادآوری پیام و کار', 'تقویم فارسی', 'مناسب قرارها و سررسیدها', 'استفاده ساده در چت تلگرام'],
    iconEmoji: '⏰',
    iconColor: '#ea580c',
    monthlyUsers: 22000,
    rating: 4.1,
    upvotes: 230,
    verified: false,
    isMiniApp: true,
    featured: false,
    languages: 'fa',
    developer: 'تله‌ران',
    createdAt: '2026-11-25T09:00:00.000Z',
  },
  {
    slug: 'fale-hafez',
    nameFa: 'فال حافظ',
    nameEn: 'Fale Hafez',
    username: 'FaleHafezBot',
    link: 'https://t.me/FaleHafezBot',
    category: 'سرگرمی',
    shortFa: 'نیت کن و فال حافظ بگیر؛ غزل و تفسیر آن را همان لحظه بخوان.',
    descriptionFa: 'فال حافظ برای لحظه‌هایی است که دلتان یک غزل و یک نشانه می‌خواهد. نیت کنید، فال بگیرید و متن غزل را همراه با تفسیر ساده آن بخوانید و برای دوستانتان بفرستید.',
    featuresFa: ['فال حافظ با غزل کامل', 'تفسیر ساده و خوانا', 'اشتراک‌گذاری آسان', 'تجربه‌ای سبک و شاعرانه'],
    iconEmoji: '📜',
    iconColor: '#7c2d12',
    monthlyUsers: 120000,
    rating: 4.7,
    upvotes: 1500,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-10-12T09:00:00.000Z',
  },
  {
    slug: 'emad-khan',
    nameFa: 'عماد خان',
    nameEn: 'Emad Khan',
    username: 'EmadBot',
    link: 'https://t.me/EmadBot',
    category: 'دستیار',
    shortFa: 'دستیار همه‌کاره روزانه: تاریخ و ساعت ایران، نرخ ارز، شعر، فال و پیشنهاد غذا.',
    descriptionFa: 'عماد خان یک دستیار فارسی همه‌کاره در تلگرام است؛ از تاریخ و ساعت ایران و نرخ ارز گرفته تا بیت شعر، فال حافظ، پیشنهاد غذا و ابزارهای کوچک متنی. برای کارهای سریع روزانه لازم نیست از تلگرام بیرون بروید.',
    featuresFa: ['تاریخ و ساعت ایران', 'نرخ ارز و اطلاعات روزانه', 'شعر، فال و پیشنهاد غذا', 'ابزارهای کوچک متنی'],
    iconEmoji: '🧑‍💼',
    iconColor: '#0369a1',
    monthlyUsers: 98000,
    rating: 4.5,
    upvotes: 890,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'عماد قاسمی',
    createdAt: '2026-10-15T09:00:00.000Z',
  },
  {
    slug: 'joke-bot',
    nameFa: 'ربات جوک',
    nameEn: 'Joke Bot',
    username: 'jokobot',
    link: 'https://t.me/jokobot',
    category: 'سرگرمی',
    shortFa: 'هر وقت حوصله‌ات سر رفت، یک جوک تازه بگیر و بخند.',
    descriptionFa: 'ربات جوک برای خنده‌های سریع ساخته شده است. هر بار که بخواهید یک جوک تازه می‌گیرید و می‌توانید آن را برای دوستان یا گروهتان بفرستید؛ ساده، سبک و همیشه در دسترس.',
    featuresFa: ['جوک تازه در هر درخواست', 'اشتراک‌گذاری سریع در گروه', 'بدون نیاز به عضویت در کانال', 'مناسب سرگرمی کوتاه'],
    iconEmoji: '😂',
    iconColor: '#ca8a04',
    monthlyUsers: 76000,
    rating: 4.0,
    upvotes: 520,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-10-18T09:00:00.000Z',
  },
  {
    slug: 'persian-quote',
    nameFa: 'نقل‌قول فارسی',
    nameEn: 'Persian Quote',
    username: 'PersianQuoteBot',
    link: 'https://t.me/PersianQuoteBot',
    category: 'سرگرمی',
    shortFa: 'آرشیوی از سخن بزرگان، شعر و داستان‌های کوتاه فارسی.',
    descriptionFa: 'نقل‌قول فارسی مجموعه‌ای از سخنان بزرگان ایران و جهان، شعرهای ماندگار و داستان‌های کوتاه را در تلگرام در دسترس می‌گذارد؛ برای خواندن روزانه و اشتراک‌گذاری جمله‌هایی که به دل می‌نشینند.',
    featuresFa: ['نقل‌قول بزرگان', 'شعر فارسی', 'داستان کوتاه', 'مناسب اشتراک‌گذاری روزانه'],
    iconEmoji: '✒️',
    iconColor: '#581c87',
    monthlyUsers: 44000,
    rating: 4.4,
    upvotes: 410,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-10-20T09:00:00.000Z',
  },
  {
    slug: 'melobit',
    nameFa: 'ملوبیت',
    nameEn: 'Melobit',
    username: 'melobot',
    link: 'https://t.me/melobot',
    category: 'موسیقی',
    shortFa: 'موسیقی فارسی را پیدا کن، گوش بده و برای دوستانت بفرست.',
    descriptionFa: 'ملوبیت دسترسی به موسیقی و آهنگ‌های تازه را داخل تلگرام ساده می‌کند. نام خواننده یا آهنگ را جستجو کنید، نتیجه را بشنوید و فایل یا لینک آن را با دیگران به اشتراک بگذارید.',
    featuresFa: ['جستجوی آهنگ و خواننده', 'دسترسی سریع به موسیقی تازه', 'اشتراک‌گذاری آسان', 'مناسب علاقه‌مندان موسیقی فارسی'],
    iconEmoji: '🎵',
    iconColor: '#be185d',
    monthlyUsers: 180000,
    rating: 4.6,
    upvotes: 1320,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'ملوبیت',
    createdAt: '2026-10-22T09:00:00.000Z',
  },
  {
    slug: 'khabar-fori',
    nameFa: 'خبرفوری',
    nameEn: 'Khabar Fori',
    username: 'khabarfoori',
    link: 'https://t.me/khabarfoori',
    category: 'اخبار',
    shortFa: 'مهم‌ترین خبرهای روز را سریع و خلاصه در تلگرام دنبال کن.',
    descriptionFa: 'خبرفوری برای دنبال کردن سریع خبرهای مهم ایران و جهان در تلگرام است. خبرهای داغ و به‌روزرسانی‌های مهم را بدون جستجوی طولانی در سایت‌های مختلف دریافت کنید.',
    featuresFa: ['خبرهای مهم و فوری', 'به‌روزرسانی سریع', 'خلاصه و قابل مرور', 'مناسب دنبال کردن رویدادهای روز'],
    iconEmoji: '📰',
    iconColor: '#b91c1c',
    monthlyUsers: 350000,
    rating: 4.3,
    upvotes: 2100,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'رسانه خبری مستقل',
    createdAt: '2026-10-25T09:00:00.000Z',
  },
  {
    slug: 'currency-gold-price',
    nameFa: 'قیمت ارز و طلا',
    nameEn: 'Currency & Gold Price',
    username: 'TGJUbot',
    link: 'https://t.me/TGJUbot',
    category: 'مالی',
    shortFa: 'قیمت لحظه‌ای دلار، طلا، سکه و ارزهای مهم را سریع ببین.',
    descriptionFa: 'این ربات قیمت‌های مهم بازار ایران را در تلگرام نشان می‌دهد؛ دلار، طلا، سکه و ارزهای پرکاربرد را سریع بررسی کنید و تغییرات بازار را بدون باز کردن چند سایت دنبال کنید.',
    featuresFa: ['قیمت دلار و ارزهای مهم', 'قیمت طلا و سکه', 'دسترسی سریع در تلگرام', 'مناسب پیگیری روزانه بازار'],
    iconEmoji: '💹',
    iconColor: '#15803d',
    monthlyUsers: 260000,
    rating: 4.5,
    upvotes: 1760,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-10-28T09:00:00.000Z',
  },
  {
    slug: 'file-tools',
    nameFa: 'ابزار فایل',
    nameEn: 'File Tools',
    username: 'FileToolsBot',
    link: 'https://t.me/FileToolsBot',
    category: 'ابزار',
    shortFa: 'فایل‌ها را تبدیل، فشرده و آماده ارسال کن؛ مستقیم در تلگرام.',
    descriptionFa: 'ابزار فایل کارهای رایج روی فایل‌ها را ساده می‌کند: تبدیل قالب، فشرده‌سازی و آماده‌سازی فایل برای ارسال. برای وقتی که لپ‌تاپ دم دست نیست و باید سریع فایل را در تلگرام مدیریت کنید.',
    featuresFa: ['تبدیل قالب فایل', 'فشرده‌سازی سریع', 'آماده‌سازی برای ارسال', 'بدون نصب برنامه جدا'],
    iconEmoji: '🗂️',
    iconColor: '#475569',
    monthlyUsers: 39000,
    rating: 4.1,
    upvotes: 340,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa,en',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-11-02T09:00:00.000Z',
  },
  {
    slug: 'iran-weather',
    nameFa: 'آب‌وهوای ایران',
    nameEn: 'Iran Weather',
    username: 'IranWeatherBot',
    link: 'https://t.me/IranWeatherBot',
    category: 'دستیار',
    shortFa: 'هوای شهرهای ایران و پیش‌بینی چند روز آینده را سریع بررسی کن.',
    descriptionFa: 'آب‌وهوای ایران وضعیت فعلی و پیش‌بینی شهرهای ایران را در تلگرام نشان می‌دهد. پیش از سفر یا برنامه روزانه، دما و شرایط هوا را سریع ببینید و آماده‌تر تصمیم بگیرید.',
    featuresFa: ['وضعیت فعلی هوا', 'پیش‌بینی چند روز آینده', 'پوشش شهرهای ایران', 'مناسب برنامه‌ریزی سفر و روزمره'],
    iconEmoji: '🌤️',
    iconColor: '#0284c7',
    monthlyUsers: 57000,
    rating: 4.2,
    upvotes: 470,
    verified: false,
    isMiniApp: false,
    featured: false,
    languages: 'fa',
    developer: 'توسعه‌دهنده مستقل',
    createdAt: '2026-11-05T09:00:00.000Z',
  },
];

/**
 * Well-known global Mini Apps included because the catalogue claims Persian
 * localization/support for Iranian users. These are demo seed entries for the
 * marketplace owner to curate and re-verify before public launch.
 */
const GLOBAL_PERSIAN_SEED_APPS: SeedApp[] = [
  {
    slug: 'telegram-wallet',
    nameFa: 'کیف پول تلگرام',
    nameEn: 'Telegram Wallet',
    username: 'wallet',
    link: 'https://t.me/wallet',
    category: 'وب۳ و دیفای',
    shortFa: 'کیف پول رسمی داخل تلگرام برای نگهداری و انتقال دارایی‌های دیجیتال، با پشتیبانی فارسی.',
    descriptionFa: 'کیف پول تلگرام یکی از شناخته‌شده‌ترین مینی‌اپ‌های جهانی تلگرام است و برای کاربران ایرانی به دلیل پشتیبانی فارسی در کاتالوگ مینی‌بازار آمده است. پیش از هر تراکنش، کارمزد، شبکه انتقال و ریسک دارایی دیجیتال را با دقت بررسی کنید و هرگز اطلاعات محرمانه کیف پول خود را با کسی به اشتراک نگذارید.',
    featuresFa: ['رابط فارسی برای کاربران ایرانی', 'مدیریت دارایی دیجیتال داخل تلگرام', 'انتقال و دریافت در محیط تلگرام', 'دسترسی سریع بدون نصب برنامه جدا'],
    nameAr: 'محفظة تيليغرام',
    shortAr: 'المحفظة الرسمية داخل تيليغرام لحفظ الأصول الرقمية وتحويلها، مع دعم العربية.',
    descriptionAr: 'محفظة تيليغرام من أشهر التطبيقات المصغّرة العالمية في تيليغرام، وهي مدرجة في ميني بازار لدعمها العربية. قبل أي معاملة تحقّق بعناية من الرسوم وشبكة التحويل ومخاطر الأصول الرقمية، ولا تشارك معلومات محفظتك السرية مع أي شخص.',
    featuresAr: ['واجهة عربية للمستخدمين العرب', 'إدارة الأصول الرقمية داخل تيليغرام', 'إرسال واستقبال داخل تيليغرام', 'وصول سريع دون تثبيت تطبيق منفصل'],
    iconEmoji: '👛',
    iconColor: '#229ed9',
    monthlyUsers: 3000000,
    rating: 4.7,
    upvotes: 5200,
    verified: false,
    isMiniApp: true,
    featured: true,
    supportsPersian: true,
    origin: 'global',
    languages: 'fa,en,ru,es,ar,tr',
    developer: 'Telegram Wallet',
    createdAt: '2026-12-06T09:00:00.000Z',
  },
  {
    slug: 'notcoin',
    nameFa: 'نات‌کوین',
    nameEn: 'Notcoin',
    username: 'notcoin_bot',
    link: 'https://t.me/notcoin_bot',
    category: 'بازی',
    shortFa: 'بازی جهانی تپ‌کردن در تلگرام با پشتیبانی فارسی؛ ساده، رقابتی و اجتماعی.',
    descriptionFa: 'نات‌کوین از مشهورترین بازی‌های مینی‌اپ تلگرام است و به دلیل پشتیبانی فارسی برای کاربران ایرانی در مینی‌بازار فهرست شده است. گیم‌پلی آن بر تپ‌کردن، مأموریت و رقابت اجتماعی بنا شده؛ هرگونه پاداش یا توکن را قطعی فرض نکنید و پیش از اتصال کیف پول، شرایط را بررسی کنید.',
    featuresFa: ['پشتیبانی فارسی در کاتالوگ مینی‌بازار', 'گیم‌پلی ساده تپ‌کردن', 'مأموریت و رقابت اجتماعی', 'اجرای مستقیم داخل تلگرام'],
    iconEmoji: '🪙',
    iconColor: '#111827',
    monthlyUsers: 450000,
    rating: 4.4,
    upvotes: 3100,
    verified: false,
    isMiniApp: true,
    featured: false,
    supportsPersian: true,
    origin: 'global',
    languages: 'fa,en,ru,es,tr',
    developer: 'Notcoin',
    createdAt: '2026-12-06T10:00:00.000Z',
  },
  {
    slug: 'hamster-kombat',
    nameFa: 'همستر کامبت',
    nameEn: 'Hamster Kombat',
    username: 'hamster_kombat_bot',
    link: 'https://t.me/hamster_kombat_bot',
    category: 'بازی',
    shortFa: 'بازی مدیریتی جهانی تلگرام با پشتیبانی فارسی؛ صرافی خیالی‌ات را بزرگ کن.',
    descriptionFa: 'همستر کامبت یک بازی مینی‌اپ جهانی با میلیون‌ها کاربر در دوره اوج خود بود و برای کاربران ایرانی به دلیل پشتیبانی فارسی در این کاتالوگ قرار گرفته است. در بازی، یک صرافی خیالی را مدیریت می‌کنید و کارت‌ها و ارتقاها را جمع می‌کنید؛ پاداش‌های احتمالی را تضمین‌شده در نظر نگیرید.',
    featuresFa: ['پشتیبانی فارسی در کاتالوگ مینی‌بازار', 'مدیریت صرافی خیالی', 'کارت، ارتقا و مأموریت روزانه', 'رقابت و لیگ بازیکنان'],
    nameAr: 'هامستر كومبات',
    shortAr: 'لعبة إدارة عالمية في تيليغرام مع دعم العربية؛ كبّر منصّتك الافتراضية.',
    descriptionAr: 'هامستر كومبات لعبة مصغّرة عالمية وصلت إلى ملايين المستخدمين في ذروتها، وهي مدرجة في ميني بازار لدعمها العربية. في اللعبة تدير منصّة تداول افتراضية وتجمع البطاقات والترقيات؛ تعامل مع أي عوائد محتملة على أنها غير مؤكدة.',
    featuresAr: ['دعم العربية في كتالوج ميني بازار', 'إدارة منصّة تداول افتراضية', 'بطاقات وترقيات ومهام يومية', 'منافسات ودوريات لاعبين'],
    iconEmoji: '🐹',
    iconColor: '#d97706',
    monthlyUsers: 1200000,
    rating: 4.2,
    upvotes: 3900,
    verified: false,
    isMiniApp: true,
    featured: false,
    supportsPersian: true,
    origin: 'global',
    languages: 'fa,en,ru,es,tr,ar',
    developer: 'Hamster Kombat',
    createdAt: '2026-12-06T11:00:00.000Z',
  },
  {
    slug: 'blum',
    nameFa: 'بلوم',
    nameEn: 'Blum',
    username: 'BlumCryptoBot',
    link: 'https://t.me/BlumCryptoBot',
    category: 'وب۳ و دیفای',
    shortFa: 'مینی‌اپ جهانی بازی و ابزار کریپتو با پشتیبانی فارسی در کاتالوگ مینی‌بازار.',
    descriptionFa: 'بلوم یک مینی‌اپ جهانی تلگرام با بخش‌های بازی و ابزارهای کریپتو است و برای کاربران ایرانی به دلیل پشتیبانی فارسی فهرست شده است. پیش از هر خرید، اتصال کیف پول یا شرکت در فعالیت‌های مالی، ریسک و شرایط را مستقل بررسی کنید؛ مینی‌بازار هیچ سود یا پاداشی را تضمین نمی‌کند.',
    featuresFa: ['پشتیبانی فارسی در کاتالوگ مینی‌بازار', 'بازی و فعالیت روزانه', 'ابزارهای کریپتو داخل تلگرام', 'رابط موبایل‌محور و سریع'],
    iconEmoji: '🌸',
    iconColor: '#65a30d',
    monthlyUsers: 270000,
    rating: 4.1,
    upvotes: 1800,
    verified: false,
    isMiniApp: true,
    featured: false,
    supportsPersian: true,
    origin: 'global',
    languages: 'fa,en,ru,es,tr',
    developer: 'Blum',
    createdAt: '2026-12-06T12:00:00.000Z',
  },
  {
    slug: 'catizen',
    nameFa: 'کتیزن',
    nameEn: 'Catizen',
    username: 'CatizenBot',
    link: 'https://t.me/CatizenBot',
    category: 'بازی',
    shortFa: 'بازی گربه‌ای جهانی تلگرام با پشتیبانی فارسی؛ گربه‌ها را ترکیب کن و کافه‌ات را بزرگ کن.',
    descriptionFa: 'کتیزن یک بازی مینی‌اپ جهانی با فضای گربه‌ای و گیم‌پلی ترکیب‌کردن است که برای کاربران ایرانی به دلیل پشتیبانی فارسی در مینی‌بازار آمده است. گربه‌ها را ترکیب کنید، کافه را توسعه دهید و مأموریت‌ها را انجام دهید؛ هر پاداش احتمالی را قطعی فرض نکنید.',
    featuresFa: ['پشتیبانی فارسی در کاتالوگ مینی‌بازار', 'گیم‌پلی ترکیب گربه‌ها', 'مأموریت و پیشرفت کافه', 'فضای رنگی و مناسب موبایل'],
    iconEmoji: '🐱',
    iconColor: '#f97316',
    monthlyUsers: 300000,
    rating: 4.3,
    upvotes: 2100,
    verified: false,
    isMiniApp: true,
    featured: false,
    supportsPersian: true,
    origin: 'global',
    languages: 'fa,en,ru,es,tr,zh',
    developer: 'Catizen',
    createdAt: '2026-12-06T13:00:00.000Z',
  },
];

/**
 * Profile-enrichment defaults for seed rows, derived only from
 * data the catalog already holds: the developer display name is
 * the curated `developer` value (generic placeholders stay null),
 * the Mini App short name comes from t.me/<bot>/<short> links,
 * and lastUpdatedAt mirrors the listing update time. Release
 * dates, websites and intro videos are never invented.
 */
function seedProfile(app: SeedApp): Pick<
  AppRow,
  'releaseDate' | 'lastUpdatedAt' | 'developerName' | 'officialWebsite' | 'introVideoUrl' | 'appShortName' | 'deepLink'
> {
  const developer = app.developer.trim();
  const appShortName = app.appShortName ?? appShortNameFromLink(app.link, app.username);
  return {
    releaseDate: app.releaseDate ?? null,
    lastUpdatedAt: app.lastUpdatedAt ?? app.updatedAt ?? app.createdAt,
    developerName:
      app.developerName ??
      (developer && !GENERIC_DEVELOPER_NAMES.has(developer.toLowerCase()) ? developer : null),
    officialWebsite: app.officialWebsite ?? null,
    introVideoUrl: app.introVideoUrl ?? null,
    appShortName,
    deepLink: buildTelegramDeepLink({ username: app.username, appShortName, link: app.link }),
  };
}

export const SEED_APPS: Array<
  Omit<
    AppRow,
    | 'id'
    | 'security'
    | 'dataSafety'
    | 'greenCheckSteps'
    | 'developerSlug'
    | 'developerVerified'
    | 'securityStatus'
    | 'openReportCount'
    | 'securityCheckedAt'
    | 'securityScanCount'
  >
> = [
  ...PERSIAN_MADE_SEED_APPS.map((app) => ({
    ...app,
    featuredUntil: app.featuredUntil ?? null,
    heroUntil: app.heroUntil ?? null,
    categoryTopUntil: app.categoryTopUntil ?? null,
    verifiedUntil: app.verifiedUntil ?? null,
    supportsPersian: app.supportsPersian ?? true,
    origin: app.origin ?? 'iran',
    descriptionEn: app.descriptionEn ?? '',
    shortEn: app.shortEn ?? '',
    nameAr: app.nameAr ?? '',
    shortAr: app.shortAr ?? '',
    descriptionAr: app.descriptionAr ?? '',
    featuresAr: app.featuresAr ?? [],
    featuresEn: app.featuresEn ?? [],
    screenshots: app.screenshots ?? [],
    updatedAt: app.updatedAt ?? app.createdAt,
    ...seedProfile(app),
    editorChoice: app.editorChoice ?? false,
    usefulPick: app.usefulPick ?? false,
    priorityReview: app.priorityReview ?? false,
    editorNoteFa: app.editorNoteFa ?? '',
    editorNoteEn: app.editorNoteEn ?? '',
    editorNoteAr: app.editorNoteAr ?? '',
    hasPayments: app.hasPayments ?? 'unknown',
    beginnerFriendly: app.beginnerFriendly ?? false,
    network: deriveAppNetwork(app),
    views7d: 0,
    clicks7d: 0,
    views30d: 0,
    clicks30d: 0,
    viewCount: 0,
    clickCount: 0,
    reviewCount: 0,
    reviewAverage: null,
  })),
  ...GLOBAL_PERSIAN_SEED_APPS.map((app) => ({
    ...app,
    featuredUntil: app.featuredUntil ?? null,
    heroUntil: app.heroUntil ?? null,
    categoryTopUntil: app.categoryTopUntil ?? null,
    verifiedUntil: app.verifiedUntil ?? null,
    supportsPersian: app.supportsPersian ?? true,
    origin: app.origin ?? 'global',
    descriptionEn: app.descriptionEn ?? '',
    shortEn: app.shortEn ?? '',
    nameAr: app.nameAr ?? '',
    shortAr: app.shortAr ?? '',
    descriptionAr: app.descriptionAr ?? '',
    featuresAr: app.featuresAr ?? [],
    featuresEn: app.featuresEn ?? [],
    screenshots: app.screenshots ?? [],
    updatedAt: app.updatedAt ?? app.createdAt,
    ...seedProfile(app),
    editorChoice: app.editorChoice ?? false,
    usefulPick: app.usefulPick ?? false,
    priorityReview: app.priorityReview ?? false,
    editorNoteFa: app.editorNoteFa ?? '',
    editorNoteEn: app.editorNoteEn ?? '',
    editorNoteAr: app.editorNoteAr ?? '',
    hasPayments: app.hasPayments ?? 'unknown',
    beginnerFriendly: app.beginnerFriendly ?? false,
    network: deriveAppNetwork(app),
    views7d: 0,
    clicks7d: 0,
    views30d: 0,
    clicks30d: 0,
    viewCount: 0,
    clickCount: 0,
    reviewCount: 0,
    reviewAverage: null,
  })),
];

export const SEED_SCAM_REPORTS = [
  {
    username: 'example_scam_bot',
    reason: 'نمونه آموزشی برای نمایش هشدار: ادعای جایزه و درخواست پرداخت مشکوک.',
    createdAt: '2026-12-01T09:00:00.000Z',
  },
  {
    username: 'fake_prize_claim',
    reason: 'نمونه آموزشی برای نمایش هشدار: قرعه‌کشی جعلی و درخواست اطلاعات حساس.',
    createdAt: '2026-12-02T09:00:00.000Z',
  },
];
