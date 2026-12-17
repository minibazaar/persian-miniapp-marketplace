<p align="center"><img src="client/public/icon-512.png" alt="MiniBazaar logo" width="120" height="120" /></p>

# مینی‌بازار | MiniBazaar

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/minibazaar/persian-miniapp-marketplace/badge)](https://scorecard.dev/viewer/?uri=github.com/minibazaar/persian-miniapp-marketplace)

**[minibazaar.app](https://minibazaar.app)** · [نسخه عربی](https://minibazaar.app/ar/)

Powered by [Enzonic](https://enzonic.com) — persistent PostgreSQL for MiniBazaar.

مینی‌بازار یک مارکت‌پلیس و دایرکتوری فارسی برای مینی‌اپ‌ها و ربات‌های تلگرام است؛ شبیه Tongram اما فقط برای کاربران ایرانی. کاتالوگ شامل اپ‌های فارسیِ ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی است. کاربران می‌توانند بر اساس دسته‌بندی، امتیاز، تعداد کاربر و تازگی کشف کنند، نشان‌های اعتماد را ببینند، رأی بدهند و نام کاربری را با ابزار بررسی کلاهبرداری چک کنند.

MiniBazaar is a Persian-first Telegram Mini App marketplace for Iranian users. It lists Iranian-made Persian apps plus global Mini Apps with Persian localization. Developers can list for free and buy Featured/Verified promotion with Telegram Stars or TON (no rial, no bank cards).

## قابلیت‌های MVP

- صفحه اصلی فارسی و راست‌چین با پیام «مینی‌اپ‌های فارسی و فارسی‌زبان، برای کاربران ایرانی»
- فیلتر «فقط پشتیبانی فارسی» و نشان‌های «پشتیبانی فارسی» و «ساخته‌شده در ایران»
- دسته‌بندی، جستجو، مرتب‌سازی، ویژه‌ها، برترین‌ها و تازه‌ها
- صفحه اختصاصی هر اپ با توضیحات، قابلیت‌ها، خاستگاه، پشتیبانی فارسی، رأی کاربران و اپ‌های مشابه
- فرم «ثبت اپ» با اعلام خاستگاه (`iran` یا `global`) و پشتیبانی فارسی؛ درخواست‌ها `pending` ذخیره می‌شوند
- ابزار «بررسی کلاهبرداری» با سه نتیجه: تأییدشده، هشدار، ناشناخته
- درآمدزایی با استارز/TON: پکیج رایگان، ویژه (۲۵۰ استارز یا ۱٫۵ TON برای ۷ روز)، تأییدشده (۵۰۰ استارز یا ۳ TON)
- صفحه «ارتقای اپ» با انتخاب اپ و پکیج، فاکتور استارز و درخواست پرداخت TON
- فونت وزیرمتن به‌صورت محلی در `client/public/fonts` (بدون وابستگی به Google Fonts در زمان اجرا)
- API با Express و SQLite داخلی Node (`node:sqlite`)؛ در حالت پیش‌فرض بدون پول واقعی و بدون سرویس پولی

## ساختار پروژه

```text
persian-miniapp-marketplace/
  client/                 React 19 + Vite + TypeScript (Persian RTL UI)
    public/fonts/         Local Vazirmatn woff2 files
    src/pages/            Home, Browse, AppDetail, Submit, Promote, ScamCheck, About
    src/components/       Header, Footer, AppCard, PricingCards, states
    src/lib/              API client + Persian formatting helpers
  server/                 Express 5 + TypeScript + node:sqlite
    src/app.ts            API routes
    src/store.ts          SQLite schema, queries, seeding, payments
    src/seed.ts           Starter catalogue (23 apps)
    src/packages.ts       Stars/TON promotion packages
    src/payments.ts       Stars invoice + TON intent helpers
    src/categories.ts     Persian category definitions
    data/minibazaar.db    Created automatically on first server run
```

## اجرای محلی

نیازمندی: Node.js 22 یا جدیدتر.

```bash
cd ~/workspace/projects/persian-miniapp-marketplace
npm install
```

ترمینال اول — سرور API روی پورت 3000:

```bash
npm run dev:server
```

ترمینال دوم — کلاینت روی پورت 5173:

```bash
npm run dev:client
```

سپس مرورگر را باز کنید:

```text
http://localhost:5173
```

در حالت توسعه، Vite درخواست‌های `/api` را به `http://localhost:3000` پروکسی می‌کند.

## بررسی سریع API

```bash
curl http://localhost:3000/api/stats
curl "http://localhost:3000/api/apps?sort=top"
curl "http://localhost:3000/api/apps?supportsPersian=true&origin=global"
curl http://localhost:3000/api/apps/telegram-wallet
curl http://localhost:3000/api/categories
curl "http://localhost:3000/api/scam-check?username=grouptoolkitbot"
curl http://localhost:3000/api/packages
curl -X POST http://localhost:3000/api/payments/stars-invoice \
  -H 'Content-Type: application/json' \
  -d '{"appSlug":"kalameh","packageId":"featured"}'
curl -X POST http://localhost:3000/api/payments/ton-intent \
  -H 'Content-Type: application/json' \
  -d '{"appSlug":"kalameh","packageId":"verified"}'
```

## پرداخت استارز و TON

| پکیج | استارز | TON | اثر |
|---|---:|---:|---|
| رایگان | ۰ | ۰ | لیست استاندارد |
| ویژه | ۲۵۰ ⭐ | ۱٫۵ TON | نمایش ویژه در خانه و بالای دسته‌بندی برای ۷ روز |
| تأییدشده | ۵۰۰ ⭐ | ۳ TON | نشان تأیید پس از بررسی |

- `POST /api/payments/stars-invoice` فاکتور Telegram Stars می‌سازد. اگر `BOT_TOKEN` تنظیم نشده باشد، پاسخ با `demo: true` و مرجع `DEMO-STARS-...` برمی‌گردد و هیچ مبلغ واقعی کسر نمی‌شود. با تنظیم `BOT_TOKEN`، سرور لینک واقعی فاکتور را از Bot API می‌سازد.
- `POST /api/payments/ton-intent` آدرس کیف پول، مبلغ دقیق TON، مقدار nanoTON و memo یکتا برمی‌گرداند. اگر `TON_WALLET_ADDRESS` تنظیم نشده باشد، آدرس نمایشی `DEMO_TON_WALLET_ADDRESS_NOT_FOR_PAYMENT` استفاده می‌شود و نباید پول واقعی ارسال شود.
- جدول `payments` وضعیت‌های `pending`، `paid` و `failed` را نگه می‌دارد. دکمه «پرداخت کردم» برای TON ادعای پرداخت را ثبت می‌کند و وضعیت را در انتظار بررسی می‌گذارد.
- `POST /api/payments/:id/demo-confirm` فقط برای پرداخت‌های دمو فعال است؛ پس از تأیید نمایشی، پکیج ویژه یا تأییدشده روی اپ اعمال می‌شود تا اثرش در UI دیده شود.
- برای تسویه واقعی در نسخه عمومی، علاوه بر `BOT_TOKEN` و `TON_WALLET_ADDRESS` باید webhook پرداخت موفق استارز و بررسی خودکار تراکنش TON (بر اساس memo) اضافه شود.

## بیلد

```bash
npm run typecheck
npm run build
```

یا جداگانه:

```bash
npm run build --workspace=client
npm run build --workspace=server
```

## داده اولیه (Seed)

سرور در اولین اجرا، اگر جدول `apps` خالی باشد، ۲۳ اپ و ربات را از `server/src/seed.ts` وارد پایگاه داده می‌کند: ۱۸ اپ/ربات فارسیِ ایرانی و ۵ مینی‌اپ جهانیِ فارسی‌زبان (Telegram Wallet، Notcoin، Hamster Kombat، Blum و Catizen). همچنین دو گزارش هشدار نمونه برای ابزار بررسی کلاهبرداری ساخته می‌شود.

- اعداد «کاربر ماهانه» برآوردهای گرد و قابل ویرایش‌اند و آمار حسابرسی‌شده محسوب نمی‌شوند.
- پشتیبانی فارسی اپ‌های جهانی در seed، ادعای کاتالوگ برای شروع MVP است؛ مالک بازار باید پیش از انتشار عمومی هر مورد را دوباره بررسی و curated کند.
- گزارش‌های هشدار نمونه (`example_scam_bot` و `fake_prize_claim`) فقط برای نمایش رفتار ابزار هستند؛ پیش از انتشار عمومی باید با گزارش‌های واقعی و بررسی‌شده جایگزین شوند.
- برای شروع دوباره با داده اولیه، سرور را متوقف کنید و فایل `server/data/minibazaar.db` را حذف کنید؛ در اجرای بعدی دوباره ساخته و seed می‌شود.

## استقرار

### کلاینت روی Netlify

- Base directory: `client`
- Build command: `npm run build`
- Publish directory: `dist`
- Environment variable: `VITE_API_URL=https://your-minibazaar-server.onrender.com`

فایل `client/public/_redirects` برای مسیریابی SPA در Netlify آماده است.

### سرور روی Render

- Root directory: ریشه مخزن (یا پوشه پروژه)
- Build command: `npm install && npm run build --workspace=server`
- Start command: `npm run start --workspace=server`
- Environment variables:
  - `PORT` توسط Render تنظیم می‌شود.
  - `CORS_ORIGINS=https://minibazaar.pages.dev` (اختیاری)
  - `BOT_TOKEN` برای فاکتور واقعی استارز (اختیاری؛ بدون آن دمو)
  - `TON_WALLET_ADDRESS` برای دریافت واقعی TON (اختیاری؛ بدون آن دمو)
  - `STRIPE_SECRET_KEY` و `STRIPE_WEBHOOK_SECRET` برای پرداخت کارتی یورویی (اختیاری؛ بدون آن‌ها غیرفعال)
  - `PAYPAL_CLIENT_ID`، `PAYPAL_CLIENT_SECRET`، `PAYPAL_WEBHOOK_ID` و `PAYPAL_ENV` برای پرداخت PayPal (اختیاری؛ بدون آن‌ها غیرفعال) — راهنمای کامل: `docs/PAYMENTS.md`

نکته مهم: دیسک رایگان Render موقتی است و با ری‌استارت یا دیپلوی دوباره ممکن است SQLite پاک شود. برای MVP قابل قبول است، اما برای نسخه عمومی بهتر است از دیسک پایدار Render یا پایگاه داده مدیریت‌شده استفاده شود.

## API

| مسیر | توضیح |
|---|---|
| `GET /api/apps?search=&category=&sort=top\|new\|users&supportsPersian=true&origin=iran\|global` | فهرست اپ‌ها با جستجو، دسته‌بندی، مرتب‌سازی، فیلتر فارسی و خاستگاه |
| `GET /api/apps/:slug` | جزئیات اپ + اپ‌های مشابه |
| `POST /api/apps/:slug/upvote` | ثبت رأی و برگرداندن تعداد جدید |
| `GET /api/categories?supportsPersian=true` | دسته‌بندی‌ها همراه با تعداد اپ |
| `POST /api/submit` | ثبت درخواست انتشار اپ با وضعیت pending |
| `GET /api/scam-check?username=` | بررسی تأیید/هشدار/ناشناخته بودن نام کاربری |
| `GET /api/stats` | آمار صفحه اصلی شامل اپ‌های فارسی، ایرانی و جهانی |
| `GET /api/packages` | پکیج‌های ارتقا با قیمت استارز و TON |
| `POST /api/payments/stars-invoice` | ساخت فاکتور استارز یا فاکتور نمایشی |
| `POST /api/payments/ton-intent` | ساخت درخواست پرداخت TON با آدرس، مبلغ و memo |
| `GET /api/payments/:id` | وضعیت پرداخت |
| `POST /api/payments/:id/claim` | ثبت ادعای پرداخت TON توسط توسعه‌دهنده |
| `POST /api/payments/:id/demo-confirm` | تأیید نمایشی پرداخت و اعمال اثر پکیج |
| `GET /api/apps/:slug/reviews` | نظرهای تأییدشده + تعداد و میانگین امتیاز |
| `POST /api/apps/:slug/reviews` | ثبت نظر (بررسی امنیتی؛ نظر مشکوک در صف بررسی می‌ماند) |
| `GET /api/dev/apps` | اپ‌های توسعه‌دهنده (نیازمند ورود تلگرام) |
| `PATCH /api/dev/apps/:slug` | ویرایش اپ توسط صاحب آن (ویرایش مشکوک در صف بررسی مدیریت) |
| `GET /api/admin/reviews?status=pending` | صف بررسی نظرها (توکن مدیریت) |
| `POST /api/admin/reviews/:id/approve` \| `reject` | تأیید/رد نظر |
| `GET /api/admin/apps/pending-edits` | ویرایش‌های در انتظار بررسی |
| `POST /api/admin/apps/:slug/approve-edit` \| `reject-edit` | تأیید/رد ویرایش توسعه‌دهنده |

## سئو و پیش‌رندر (Prerender)

بعد از `vite build` اسکریپت `client/scripts/prerender.mjs` برای هر اپ یک پوسته HTML ایستا در
`dist/app/<slug>/index.html` با عنوان، توضیح متا و تگ‌های Open Graph می‌سازد و `sitemap.xml` و
`robots.txt` را تولید می‌کند. داده این اسکریپت از `client/prerender-data.json` خوانده می‌شود؛ این
فایل یک عکس (snapshot) از داده seed سرور (`server/src/seed.ts`) است. هر وقت اپ‌های seed تغییر
کردند، snapshot را با دستور زیر بازتولید و دوباره build کنید تا اپ‌های جدید هم پوسته سئو بگیرند:

```bash
npm run build:server
node --input-type=module -e "import { MiniBazaarStore } from './server/dist/store.js'; import { CATEGORIES } from './server/dist/categories.js'; import { writeFileSync } from 'node:fs'; const s = new MiniBazaarStore(); const apps = s.listApps({}).map(a => ({ slug: a.slug, nameFa: a.nameFa, nameEn: a.nameEn, shortFa: a.shortFa, descriptionFa: a.descriptionFa, category: a.category, iconEmoji: a.iconEmoji })); writeFileSync('client/prerender-data.json', JSON.stringify({ apps, categories: CATEGORIES.map(c => c.name) }, null, 2) + '\n'); s.close();"
npm run build:client
```

## قدم‌های بعدی پیشنهادی

1. افزودن اسکرین‌شات واقعی برای بقیه اپ‌های کاتالوگ (گالری و اعتبارسنجی لینک آماده است).
2. ساخت پنل مدیریت برای تأیید/رد درخواست‌های ثبت، ویرایش کاتالوگ و بررسی پرداخت‌ها.
3. افزودن webhook پرداخت موفق Telegram Stars و راستی‌آزمایی خودکار تراکنش‌های TON با memo.
4. سیستم گزارش کلاهبرداری عمومی با صف بررسی (نظر کاربران و صف بررسی آن پیاده‌سازی شده است).
5. اتصال آمار واقعی کاربران ماهانه از منابع قابل بررسی و به‌روزرسانی دوره‌ای.
6. بررسی حقوقی تحریم‌ها و مدل درآمدی پیش از انتشار عمومی برای کاربران داخل ایران.
