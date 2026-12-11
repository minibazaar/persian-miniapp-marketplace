/**
 * Honest Reviews — MiniBazaar editorial short reviews.
 *
 * Written by the MiniBazaar editors from the public listings and
 * the apps' public behaviour. Unpaid: no developer paid for a
 * review, and payment never buys a better verdict. Every review
 * lists real pros AND real cons, is dated, and links to the app
 * page where the current security status lives. Verdicts describe
 * the app as listed on the review date; the security badge on
 * the app page is always the current source of truth.
 */

export interface HonestReviewText {
  verdict: string;
  pros: string[];
  cons: string[];
}

export interface HonestReview {
  slug: string;
  /** ISO date the review was written/last checked. */
  reviewedAt: string;
  fa: HonestReviewText;
  en: HonestReviewText;
  ar: HonestReviewText;
}

export const HONEST_REVIEWS: HonestReview[] = [
  {
    slug: 'admin-tools',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'یکی از کامل‌ترین ابزارهای مدیریت گروه در تلگرام است: ضداسپم، پیام خوشامد، نظرسنجی، انتخاب برنده و آمار گروه را در یک داشبورد جمع کرده و رابط فارسی دارد. برای گروه‌های فعال فارسی‌زبان انتخاب عملی‌ای است، ولی قدرت کاملش رایگان نیست.',
      pros: [
        'رابط فارسی و هفت زبان دیگر، بدون نیاز به نصب جدا',
        'ضداسپم، اخطار و مدیریت خودکار در کنار نظرسنجی و رویداد',
        'انتخاب برنده شفاف و قابل بررسی برای قرعه‌کشی گروهی',
      ],
      cons: [
        'نسخه Pro پولی است (با استارز) و بعضی قابلیت‌های پیشرفته پشت آن است',
        'برای کار کردن باید در گروه دسترسی مدیر داشته باشد؛ در گروه‌های دیگران بدون اجازه مدیر کاربردی ندارد',
        'برای گروه‌های کوچک و کم‌فعالیت، امکاناتش بیش از نیاز است',
      ],
    },
    en: {
      verdict:
        'One of the most complete group-management tools on Telegram: anti-spam, welcome messages, polls, winner picking and group stats in one dashboard, with a Persian interface. A practical choice for active Persian-speaking groups — but its full power is not free.',
      pros: [
        'Persian interface plus seven other languages, no separate install',
        'Anti-spam, warnings and auto-moderation alongside polls and events',
        'Transparent, verifiable winner picking for group giveaways',
      ],
      cons: [
        'The Pro tier costs Stars, and some advanced features sit behind it',
        'It needs admin rights in your group; useless in groups you do not run',
        'Overkill for small, quiet groups',
      ],
    },
    ar: {
      verdict:
        'من أكمل أدوات إدارة المجموعات على تيليغرام: مكافحة الرسائل المزعجة ورسائل الترحيب والاستطلاعات واختيار الفائزين وإحصائيات المجموعة في لوحة واحدة، مع واجهة عربية. خيار عملي للمجموعات النشطة، لكن قوته الكاملة ليست مجانية.',
      pros: [
        'واجهة عربية وسبع لغات أخرى دون تثبيت منفصل',
        'مكافحة سبام وتحذيرات وإشراف تلقائي مع الاستطلاعات والفعاليات',
        'اختيار فائزين شفاف وقابل للتحقق لسحوبات المجموعة',
      ],
      cons: [
        'نسخة Pro مدفوعة بالنجوم وبعض الميزات المتقدمة خلفها',
        'يحتاج صلاحيات مشرف في مجموعتك؛ لا يفيد في مجموعات لا تديرها',
        'مبالغ فيه للمجموعات الصغيرة الهادئة',
      ],
    },
  },
  {
    slug: 'kalameh',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'نسخه فارسی و تمیز بازی حدس کلمه روزانه است: هر روز یک کلمه، شش حدس و زنجیره برد روزانه. ساده، سریع و بدون پرداخت درون‌برنامه‌ای؛ دقیقاً همان چیزی که وعده می‌دهد، نه بیشتر.',
      pros: [
        'کاملاً فارسی و روان داخل تلگرام، بدون ثبت‌نام جدا',
        'بدون پرداخت درون‌برنامه‌ای و بدون تبلیغ آزاردهنده در فهرستش',
        'اشتراک‌گذاری نتیجه و حفظ زنجیره روزانه، انگیزه برگشتن می‌سازد',
      ],
      cons: [
        'فقط یک کلمه در روز؛ بعد از تمام شدنش چیز دیگری برای بازی نیست',
        'حالت تمرینی یا چندنفره ندارد',
        'اگر زنجیره روزانه‌تان قطع شود، راهی برای برگرداندنش نیست',
      ],
    },
    en: {
      verdict:
        'A clean Persian take on the daily word-guessing game: one word a day, six tries, and a streak to protect. Simple, fast, and free of in-app payments — it does exactly what it promises, nothing more.',
      pros: [
        'Fully Persian and smooth inside Telegram, no separate signup',
        'No in-app payments and no intrusive ads in its listing',
        'Shareable results and a daily streak that brings you back',
      ],
      cons: [
        'Only one word per day; nothing else to play once it is done',
        'No practice mode or multiplayer',
        'A broken streak cannot be restored',
      ],
    },
    ar: {
      verdict:
        'نسخة فارسية نظيفة من لعبة تخمين الكلمة اليومية: كلمة واحدة في اليوم وست محاولات وسلسلة انتصارات تحافظ عليها. بسيطة وسريعة وخالية من المدفوعات داخل التطبيق — تفعل بالضبط ما تعد به، لا أكثر.',
      pros: [
        'فارسية بالكامل وسلسة داخل تيليغرام دون تسجيل منفصل',
        'لا مدفوعات داخل التطبيق ولا إعلانات مزعجة في صفحتها',
        'نتائج قابلة للمشاركة وسلسلة يومية تعيدك كل يوم',
      ],
      cons: [
        'كلمة واحدة فقط في اليوم؛ لا شيء آخر بعد انتهائها',
        'لا وضع تدريب ولا لعب جماعي',
        'السلسلة المنقطعة لا يمكن استعادتها',
      ],
    },
  },
  {
    slug: 'tonkeeper-bot',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'شناخته‌شده‌ترین کیف پول شبکه TON است و برای نگهداری و جابه‌جایی توکن‌های TON رابط تمیزی دارد. اما کیف پول یعنی مسئولیت کامل دارایی با خودتان است: مینی‌بازار کد منبع آن را بررسی نکرده و نشان سبز ما به معنی تأیید امنیت کیف پول نیست.',
      pros: [
        'رابط ساده برای نگهداری Toncoin و توکن‌های TON و تعویض دارایی',
        'دسترسی سریع از داخل تلگرام در کنار اپ موبایل',
        'نام و سابقه شناخته‌شده در اکوسیستم TON',
      ],
      cons: [
        'کیف پول خودحضانتی است: گم‌کردن کلمات بازیابی یعنی از دست رفتن دارایی، و هیچ پشتیبانی‌ای آن را برنمی‌گرداند',
        'رابط فارسی ندارد (انگلیسی و روسی)',
        'مینی‌بازار امنیت داخلی کیف پول را ممیزی نکرده؛ فقط از لینک‌های رسمی استفاده کنید و کلمات بازیابی را هرگز در هیچ سایتی وارد نکنید',
      ],
    },
    en: {
      verdict:
        'The best-known TON wallet, with a clean interface for holding and swapping TON assets. But a wallet means full responsibility for your funds: MiniBazaar has not reviewed its source code, and our green check is not a security audit of the wallet itself.',
      pros: [
        'Clean interface for Toncoin and TON tokens, with built-in swaps',
        'Quick access from inside Telegram alongside the mobile app',
        'A well-known name with a long track record in the TON ecosystem',
      ],
      cons: [
        'Self-custody: lose your recovery words and the funds are gone — no support can restore them',
        'No Persian interface (English and Russian)',
        'MiniBazaar has not audited the wallet internals; use only official links and never type your recovery words into any website',
      ],
    },
    ar: {
      verdict:
        'أشهر محفظة على شبكة TON، بواجهة نظيفة لحفظ أصول TON وتبديلها. لكن المحفظة تعني مسؤولية كاملة عن أموالك: ميني‌بازار لم يراجع كودها المصدري، وعلامتنا الخضراء ليست تدقيقاً أمنياً للمحفظة نفسها.',
      pros: [
        'واجهة نظيفة لعملة Toncoin ورموز TON مع تبديل مدمج',
        'وصول سريع من داخل تيليغرام إلى جانب تطبيق الهاتف',
        'اسم معروف وسجل طويل في منظومة TON',
      ],
      cons: [
        'حضانة ذاتية: فقدان كلمات الاسترداد يعني فقدان الأموال نهائياً',
        'لا واجهة عربية أو فارسية (الإنجليزية والروسية)',
        'ميني‌بازار لم يدقق داخل المحفظة؛ استخدم الروابط الرسمية فقط ولا تكتب كلمات الاسترداد في أي موقع',
      ],
    },
  },
  {
    slug: 'limzorobot',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'رباتی پرزبان برای گروه‌هاست، اما یک نکته مهم دارد: توضیح فارسی فهرستش از «مدیریت و آمار گروه» می‌گوید، درحالی‌که توضیح انگلیسی همان فهرست آن را ابزار «پیام ناشناس و بازخورد» معرفی می‌کند. این ناهماهنگی را قبل از استفاده در خود ربات بررسی کنید؛ ما آن را در فهرست پنهان نکرده‌ایم.',
      pros: [
        'رابط فارسی و عربی در کنار دوازده زبان دیگر',
        'نشان سبز بررسی مینی‌بازار را دارد و نشانه کلاهبرداری در بررسی ما دیده نشد',
        'شروع کارش ساده است و برای آزمودن هزینه‌ای ندارد',
      ],
      cons: [
        'توضیح فارسی و انگلیسی فهرست با هم نمی‌خوانند؛ قابلیت واقعی را داخل ربات تأیید کنید',
        'اگر برای پیام ناشناس استفاده می‌کنید، پیام‌های ناشناس همیشه خوشایند نیستند و کنترل کمی روی فرستنده دارید',
        'برای آمار و مدیریت گروه، ابزارهای تخصصی‌تر مثل Admin Tools کامل‌ترند',
      ],
    },
    en: {
      verdict:
        'A widely translated bot, with one important caveat: its Persian listing describes group management and statistics, while the English text of the same listing presents it as an anonymous-message and feedback tool. Check which it really is inside the bot before relying on it — we are flagging the mismatch, not hiding it.',
      pros: [
        'Persian and Arabic interfaces among fourteen languages',
        'Carries MiniBazaar\u2019s green check; our scan found no scam patterns',
        'Free and simple to try',
      ],
      cons: [
        'The Persian and English listings disagree; verify the real feature set in the bot',
        'If you use it for anonymous messages, anonymous notes are not always kind and you control little about senders',
        'For group stats and moderation, dedicated tools like Admin Tools go deeper',
      ],
    },
    ar: {
      verdict:
        'بوت متعدد اللغات، مع ملاحظة مهمة: وصفه الفارسي يتحدث عن إدارة المجموعات وإحصائياتها، بينما يقدمه النص الإنجليزي في الصفحة نفسها كأداة رسائل مجهولة وملاحظات. تحقق من حقيقته داخل البوت قبل الاعتماد عليه — نحن نبرز هذا التعارض ولا نخفيه.',
      pros: [
        'واجهتان عربية وفارسية ضمن أربع عشرة لغة',
        'يحمل علامة ميني‌بازار الخضراء ولم يجد فحصنا أنماط احتيال',
        'مجاني وبسيط للتجربة',
      ],
      cons: [
        'الوصفان الفارسي والإنجليزي متعارضان؛ تحقق من الميزات الحقيقية داخل البوت',
        'إن استخدمته للرسائل المجهولة، فليست كل الرسائل لطيفة وتحكمك بالمرسلين محدود',
        'لإحصائيات المجموعات وإشرافها، أدوات متخصصة مثل Admin Tools أعمق',
      ],
    },
  },
  {
    slug: 'quizzy-chatbot',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'از یک موضوع، آزمون چندگزینه‌ای با هوش مصنوعی می‌سازد؛ برای معلم‌ها و خودآموزها ابزار سریعی است. اما خروجی هوش مصنوعی را باید خودتان بررسی کنید و بخشی از قابلیت‌ها پولی است — در فهرست خودش هم همین را گفته است.',
      pros: [
        'ساخت سریع آزمون تمرینی از هر موضوعی، بدون آماده‌سازی دستی',
        'رابط و پرسش عربی دارد و برای کلاس‌های عربی‌زبان کاربردی است',
        'اشتراک‌گذاری آزمون با دانش‌آموزان و دوستان ساده است',
      ],
      cons: [
        'رابط فارسی ندارد؛ فهرست فارسی‌اش فقط توضیح است',
        'پرسش‌های ساخته هوش مصنوعی ممکن است غلط باشند؛ قبل از استفاده در کلاس بررسی‌شان کنید',
        'برخی قابلیت‌ها پولی است، پس نسخه رایگان را سقف امکانات ندانید',
      ],
    },
    en: {
      verdict:
        'Builds multiple-choice tests from a topic with AI — a fast tool for teachers and self-learners. But AI output needs your own review, and some features are paid, as its own listing states.',
      pros: [
        'Generates practice tests on any topic without manual prep',
        'Arabic interface and questions, useful for Arabic-speaking classes',
        'Easy to share a test with students or friends',
      ],
      cons: [
        'No Persian interface; the Persian text is only the listing description',
        'AI-written questions can be wrong — check them before classroom use',
        'Some features are paid, so the free tier is not the full tool',
      ],
    },
    ar: {
      verdict:
        'يبني اختبارات متعددة الخيارات من أي موضوع بالذكاء الاصطناعي — أداة سريعة للمعلمين والمتعلمين ذاتياً. لكن مخرجات الذكاء الاصطناعي تحتاج مراجعتك، وبعض الميزات مدفوعة كما تقول صفحته نفسها.',
      pros: [
        'ينشئ اختبارات تدريبية في أي موضوع دون إعداد يدوي',
        'واجهة وأسئلة عربية مفيدة للفصول الناطقة بالعربية',
        'مشاركة الاختبار مع الطلاب أو الأصدقاء سهلة',
      ],
      cons: [
        'لا واجهة فارسية؛ النص الفارسي مجرد وصف في الصفحة',
        'أسئلة الذكاء الاصطناعي قد تخطئ — راجعها قبل الاستخدام في الفصل',
        'بعض الميزات مدفوعة، فالنسخة المجانية ليست الأداة الكاملة',
      ],
    },
  },
  {
    slug: 'qr-code',
    reviewedAt: '2026-12-11',
    fa: {
      verdict:
        'ابزار تک‌منظوره و سریعی برای ساخت QR کد از متن یا لینک است و کارش را خوب انجام می‌دهد. بااین‌حال در بررسی امنیتی مینی‌بازار نشان سبز نگرفته است (نشانه جعل هویت در بررسی ما دیده شد)، پس قبل از باز کردنش صفحه‌اش را ببینید و لینک‌های حساس را در آن نسازید.',
      pros: [
        'ساخت QR در چند ثانیه از متن، لینک یا اطلاعات تماس',
        'رابط فارسی و انگلیسی، بدون پرداخت در فهرستش',
        'پیش‌نمایش و اشتراک‌گذاری مستقیم در چت',
      ],
      cons: [
        'در بررسی مینی‌بازار نشان سبز نگرفته است؛ دلیلش روی صفحه اپ نوشته شده',
        'تک‌منظوره است: نه اسکن می‌کند، نه QRهای ساخته‌شده را نگه می‌دارد',
        'برای QRهای حساس (مثل وای‌فای خانه) بهتر است از ابزار آفلاین شناخته‌شده استفاده کنید',
      ],
    },
    en: {
      verdict:
        'A fast, single-purpose QR maker that does its one job well. However, it did not earn MiniBazaar\u2019s green check (our scan flagged an impersonation signal), so read its app page before opening it and avoid building sensitive codes with it.',
      pros: [
        'Creates a QR code from text, a link or contact info in seconds',
        'Persian and English interface, no payments in its listing',
        'Preview and share straight into a chat',
      ],
      cons: [
        'No green check in MiniBazaar\u2019s review; the reason is shown on its app page',
        'Single-purpose: it does not scan codes or keep a history',
        'For sensitive codes (like home Wi-Fi), prefer a well-known offline tool',
      ],
    },
    ar: {
      verdict:
        'أداة سريعة أحادية الغرض لصنع رموز QR وتؤدي عملها الواحد جيداً. لكنها لم تحصل على علامة ميني‌بازار الخضراء (رصد فحصنا إشارة انتحال هوية)، فاقرأ صفحتها قبل فتحها وتجنب صنع رموز حساسة بها.',
      pros: [
        'يصنع رمز QR من نص أو رابط أو بيانات اتصال في ثوانٍ',
        'واجهة فارسية وإنجليزية، ولا مدفوعات في صفحته',
        'معاينة ومشاركة مباشرة في المحادثة',
      ],
      cons: [
        'لا علامة خضراء في مراجعة ميني‌بازار؛ والسبب معروض في صفحته',
        'أحادي الغرض: لا يمسح الرموز ولا يحتفظ بسجل',
        'للرموز الحساسة (مثل واي فاي المنزل) فضّل أداة معروفة تعمل دون اتصال',
      ],
    },
  },
];

export function honestReviewText(review: HonestReview, locale: 'fa' | 'en' | 'ar'): HonestReviewText {
  return review[locale];
}
