/**
 * Server-message → dictionary-key mapping and package feature keys.
 * Loaded lazily with the fa-rest chunk: only needed once a lazy page
 * (pricing, promote, submit flows) translates a server message, so
 * it stays out of the first-paint bundle.
 */
import type { MessageKey } from './fa';

/** Exact server messageFa strings → dictionary keys (see server/src/app.ts). */
export const SERVER_MESSAGE_KEYS: Array<[string, MessageKey]> = [
  ['درخواست ثبت اپ شما دریافت شد و پس از بررسی در مینی‌بازار منتشر می‌شود.', 'server.msg.submitReceived'],
  ['این درخواست به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی، وعده سود تضمینی یا دو برابر کردن پول) رد شد.', 'server.msg.scamRejected'],
  ['برای این نام کاربری گزارش کلاهبرداری ثبت شده است و امکان ثبت آن در مینی‌بازار وجود ندارد.', 'server.msg.blocklisted'],
  ['این اپ قبلاً در مینی‌بازار ثبت شده یا در حال بررسی است.', 'server.msg.duplicate'],
  ['لینک ارسال‌شده در فهرست لینک‌های خطرناک (بدافزار یا فیشینگ) قرار دارد و درخواست رد شد.', 'server.msg.badLink'],
  ['رباتی با این نام کاربری در تلگرام پیدا نشد. نام کاربری و لینک را بررسی کنید.', 'server.msg.botNotFound'],
  ['نام، امتیاز (۱ تا ۵ ستاره) و متن نظر (حداکثر ۵۰۰ نویسه) را کامل کنید.', 'server.msg.reviewFields'],
  ['این نظر به دلیل نشانه‌های کلاهبرداری رد شد.', 'server.msg.reviewScam'],
  ['شما قبلاً برای این اپ نظر ثبت کرده‌اید.', 'server.msg.reviewDuplicate'],
  ['نظر شما ثبت شد و پس از بررسی منتشر می‌شود.', 'server.msg.reviewPending'],
  ['نظر شما منتشر شد. ممنون از مشارکتتان!', 'server.msg.reviewPublished'],
  ['فاکتور نمایشی استارز ساخته شد. در حالت دمو هیچ مبلغ واقعی پرداخت نمی‌شود.', 'server.msg.starsDemo'],
  ['لینک پرداخت استارز ساخته شد. پس از پرداخت، وضعیت پرداخت برای تأیید نهایی بررسی می‌شود.', 'server.msg.starsReal'],
  ['ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.', 'server.msg.starsFailed'],
  ['پرداخت شما ثبت شد و در وضعیت «در انتظار بررسی» قرار گرفت.', 'server.msg.claimed'],
  ['این پرداخت قبلاً تأیید شده است.', 'server.msg.alreadyVerified'],
  ['اعتبارسنجی ورود تلگرام ناموفق بود. لطفاً مینی‌اپ را دوباره باز کنید.', 'server.msg.authFailed'],
  ['برای مدیریت اپ‌هایتان، مینی‌بازار را از داخل تلگرام (ربات @minibazaar_bot) باز کنید.', 'server.msg.devAuth'],
  ['ظرفیت این اسلات تکمیل است. پس از پایان دوره نمایش فعلی دوباره تلاش کنید.', 'server.msg.slotFull'],
  ['لطفاً همه فیلدها را کامل کنید؛ اپ باید فارسی یا دارای پشتیبانی فارسی باشد و نام کاربری، لینک تلگرام و دسته‌بندی باید معتبر باشند. لینک باید دقیقاً به همین نام کاربری در t.me اشاره کند.', 'server.msg.invalidSubmission'],
  ['برای بررسی سریع، پرداخت را با استارز یا TON کامل کنید تا درخواست شما در ابتدای صف بررسی قرار بگیرد. تأیید نهایی همچنان پس از بررسی امنیتی انجام می‌شود.', 'server.msg.fastTrackOffer'],
  ['درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.', 'server.msg.tonDemo'],
  ['درخواست پرداخت TON ساخته شد. مبلغ دقیق را با همین یادداشت پرداخت کنید.', 'server.msg.tonReal'],
  ['پرداخت بررسی سریع تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.', 'server.msg.demoConfirmedSubmission'],
  ['پرداخت نمایشی تأیید شد و اثر پکیج روی اپ اعمال شد.', 'server.msg.demoConfirmed'],
  ['پرداخت TON تأیید شد؛ درخواست شما در ابتدای صف بررسی قرار گرفت.', 'server.msg.tonConfirmedSubmission'],
  ['پرداخت TON روی شبکه تأیید شد و اثر پکیج روی اپ اعمال شد.', 'server.msg.tonConfirmed'],
  ['پرداخت TON هنوز روی شبکه پیدا نشد. اگر پرداخت را انجام داده‌اید، چند دقیقه صبر کنید و دوباره بررسی کنید؛ مبلغ و یادداشت پرداخت باید دقیقاً مطابق درخواست باشد.', 'server.msg.tonNotFound'],
  ['ویرایش شما ثبت شد و پس از بررسی مدیریت منتشر می‌شود. تا آن زمان نسخه فعلی اپ نمایش داده می‌شود.', 'server.msg.editPending'],
  ['تغییرات اپ شما منتشر شد.', 'server.msg.editPublished'],
  ['این ویرایش به دلیل نشانه‌های کلاهبرداری (مانند درخواست عبارت بازیابی یا وعده سود تضمینی) رد شد.', 'server.msg.editScam'],
  ['یکی از لینک‌های اسکرین‌شات در فهرست لینک‌های خطرناک قرار دارد و ویرایش رد شد.', 'server.msg.editBadLink'],
  ['لینک اسکرین‌شات‌ها معتبر نیست.', 'server.msg.screenshotsInvalid'],
  ['درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.', 'server.msg.rateLimited'],
  ['این اپ در مینی‌بازار پیدا نشد.', 'server.err.app_not_found'],
  ['اپ یا پکیج پیدا نشد.', 'server.err.app_or_package_not_found'],
  ['اپ و پکیج معتبر را انتخاب کنید.', 'server.err.invalid_payment'],
  ['پکیج رایگان نیازی به پرداخت ندارد.', 'server.err.free_package'],
  ['این پرداخت پیدا نشد.', 'server.err.payment_not_found'],
  ['این درخواست ثبت پیدا نشد.', 'server.err.submission_not_found'],
  ['این درخواست قبلاً بررسی شده و بررسی سریع برای آن ممکن نیست.', 'server.err.submission_not_pending'],
  ['بررسی سریع برای این درخواست قبلاً فعال شده است.', 'server.err.already_fast_tracked'],
  ['ثبت ادعای پرداخت فقط برای TON است.', 'server.err.claim_not_supported'],
  ['بررسی روی شبکه فقط برای پرداخت‌های TON است.', 'server.err.verify_not_supported'],
  ['تأیید نمایشی فقط برای پرداخت‌های دمو فعال است.', 'server.err.demo_confirm_unavailable'],
  ['این پرداخت قابل تأیید نمایشی نیست.', 'server.err.payment_not_confirmable'],
  ['بررسی واقعی TON فقط برای پرداخت‌های غیردمو فعال است.', 'server.err.verify_unavailable_demo'],
  ['این پرداخت ناموفق ثبت شده و قابل بررسی نیست.', 'server.err.payment_failed'],
  ['بررسی پرداخت TON در حال حاضر ممکن نیست. لطفاً کمی بعد دوباره تلاش کنید.', 'server.err.ton_verify_failed'],
  ['نام کاربری تلگرام را وارد کنید.', 'server.err.username_required'],
  ['فقط توسعه‌دهنده‌ای که این اپ را ثبت کرده می‌تواند آن را ویرایش کند.', 'server.err.not_owner'],
  ['توضیح فارسی اپ نمی‌تواند خالی باشد.', 'server.err.invalid_edit'],
  ['دسته‌بندی انتخاب‌شده معتبر نیست.', 'server.err.invalid_category'],
  ['هیچ تغییری برای ذخیره ارسال نشده است.', 'server.err.empty_edit'],
];

export const PACKAGE_FEATURE_KEYS: Record<string, MessageKey[]> = {
  free: ['pkg.free.f1', 'pkg.free.f2', 'pkg.free.f3'],
  featured: ['pkg.featured.f1', 'pkg.featured.f2', 'pkg.featured.f3', 'pkg.featured.f4'],
  verified: ['pkg.verified.f1', 'pkg.verified.f2', 'pkg.verified.f3'],
  hero: ['pkg.hero.f1', 'pkg.hero.f2', 'pkg.hero.f3', 'pkg.hero.f4'],
  'category-top': ['pkg.category-top.f1', 'pkg.category-top.f2', 'pkg.category-top.f3'],
  'fast-track': ['pkg.fast-track.f1', 'pkg.fast-track.f2'],
};

