import express, { type NextFunction, type Request, type Response } from 'express';
import { CATEGORIES } from './categories.js';
import type { Config } from './config.js';
import { isPackageId, packageById, PROMOTION_PACKAGES } from './packages.js';
import {
  buildStarsInvoicePayload,
  createRealStarsInvoiceLink,
  makePaymentMemo,
  tonAmountNano,
  tonWalletForConfig,
} from './payments.js';
import { normalizeUsername, type MiniBazaarStore } from './store.js';
import type { AppOrigin, PackageId, SortMode, SubmissionInput } from './types.js';

function asyncHandler(
  handler: (req: Request, res: Response) => Promise<void> | void,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function parseSort(value: unknown): SortMode {
  return value === 'new' || value === 'users' ? value : 'top';
}

function parseBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === '1';
}

function parseOrigin(value: unknown): AppOrigin | undefined {
  return value === 'iran' || value === 'global' ? value : undefined;
}

function parsePaymentBody(body: Record<string, unknown>): { appSlug: string; packageId: PackageId } | null {
  const appSlug = cleanText(body.appSlug, 160);
  if (!appSlug || !isPackageId(body.packageId)) return null;
  return { appSlug, packageId: body.packageId };
}

function parsePaymentId(value: string | string[] | undefined): number | null {
  const id = Number.parseInt(routeParam(value), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function isValidTelegramLink(link: string): boolean {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && (url.hostname === 't.me' || url.hostname === 'telegram.me');
  } catch {
    return false;
  }
}

function parseSubmission(body: Record<string, unknown>): SubmissionInput | null {
  const name = cleanText(body.name, 120);
  const username = normalizeUsername(cleanText(body.username, 120));
  const link = cleanText(body.link, 300);
  const category = cleanText(body.category, 80);
  const description = cleanText(body.description, 1200);
  const contact = cleanText(body.contact, 200);
  const origin = parseOrigin(body.origin) ?? 'iran';
  const supportsPersian = body.supportsPersian === true;

  if (!name || !username || !link || !category || !description || !contact) return null;
  if (!supportsPersian) return null;
  if (!/^[a-z0-9_]{3,64}$/.test(username)) return null;
  if (!isValidTelegramLink(link)) return null;
  if (!CATEGORIES.some((item) => item.name === category)) return null;

  return { name, username, link, category, description, contact, origin, supportsPersian };
}

export function createApp(config: Config, store: MiniBazaarStore): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.use((req, res, next) => {
    const origin = req.header('origin');
    const allowed =
      config.corsOrigins.length === 0 ||
      (origin !== undefined && config.corsOrigins.includes(origin));
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(allowed ? 204 : 403).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'minibazaar' });
  });

  app.get(
    '/api/apps',
    asyncHandler((req, res) => {
      const apps = store.listApps({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        sort: parseSort(req.query.sort),
        supportsPersian: parseBoolean(req.query.supportsPersian ?? req.query.persian),
        origin: parseOrigin(req.query.origin),
      });
      res.json({ apps });
    }),
  );

  app.get(
    '/api/apps/:slug',
    asyncHandler((req, res) => {
      const appDetail = store.getApp(routeParam(req.params.slug));
      if (!appDetail) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ app: appDetail });
    }),
  );

  app.post(
    '/api/apps/:slug/upvote',
    asyncHandler((req, res) => {
      const appRow = store.upvoteApp(routeParam(req.params.slug));
      if (!appRow) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'این اپ در مینی‌بازار پیدا نشد.' });
        return;
      }
      res.json({ ok: true, upvotes: appRow.upvotes, app: appRow });
    }),
  );

  app.get('/api/categories', (req, res) => {
    res.json({ categories: store.listCategories(parseBoolean(req.query.supportsPersian ?? req.query.persian)) });
  });

  app.post(
    '/api/submit',
    asyncHandler((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const submission = parseSubmission(body);
      if (!submission) {
        res.status(400).json({
          error: 'invalid_submission',
          messageFa: 'لطفاً همه فیلدها را کامل کنید؛ اپ باید فارسی یا دارای پشتیبانی فارسی باشد و نام کاربری، لینک تلگرام و دسته‌بندی باید معتبر باشند.',
        });
        return;
      }
      const id = store.createSubmission(submission);
      res.status(201).json({
        ok: true,
        id,
        status: 'pending',
        messageFa: 'درخواست ثبت اپ شما دریافت شد و پس از بررسی در مینی‌بازار منتشر می‌شود.',
      });
    }),
  );

  app.get('/api/packages', (_req, res) => {
    res.json({
      packages: PROMOTION_PACKAGES,
      paymentModes: {
        starsDemo: !config.botToken,
        tonDemo: !config.tonWalletAddress,
      },
    });
  });

  app.post(
    '/api/payments/stars-invoice',
    asyncHandler(async (req, res) => {
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const appDetail = store.getApp(parsed.appSlug);
      const pkg = packageById(parsed.packageId);
      if (!appDetail || !pkg) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'اپ یا پکیج پیدا نشد.' });
        return;
      }
      if (pkg.id === 'free') {
        res.status(400).json({ error: 'free_package', messageFa: 'پکیج رایگان نیازی به پرداخت ندارد.' });
        return;
      }

      const demo = !config.botToken;
      const memo = makePaymentMemo(appDetail.slug, pkg.id, 'stars');
      const invoicePayload = buildStarsInvoicePayload(appDetail, pkg, memo);
      let payment = store.createPayment({
        appSlug: appDetail.slug,
        packageId: pkg.id,
        method: 'stars',
        amount: pkg.starsAmount,
        currency: 'XTR',
        memo,
        demo,
      });

      if (demo) {
        payment = store.updatePayment(payment.id, { providerRef: `DEMO-STARS-${payment.id}` }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: true,
          payment,
          invoiceRef: payment.providerRef,
          invoicePayload,
          messageFa: 'فاکتور نمایشی استارز ساخته شد. در حالت دمو هیچ مبلغ واقعی پرداخت نمی‌شود.',
        });
        return;
      }

      try {
        const invoiceLink = await createRealStarsInvoiceLink(config, invoicePayload);
        payment = store.updatePayment(payment.id, { providerRef: invoiceLink }) ?? payment;
        res.status(201).json({
          ok: true,
          demo: false,
          payment,
          invoiceLink,
          invoicePayload,
          messageFa: 'لینک پرداخت استارز ساخته شد. پس از پرداخت، وضعیت پرداخت برای تأیید نهایی بررسی می‌شود.',
        });
      } catch (error) {
        payment = store.updatePayment(payment.id, { status: 'failed' }) ?? payment;
        console.error('[minibazaar] Stars invoice creation failed:', error instanceof Error ? error.message : error);
        res.status(502).json({
          error: 'stars_invoice_failed',
          payment,
          messageFa: 'ساخت لینک پرداخت استارز انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }
    }),
  );

  app.post(
    '/api/payments/ton-intent',
    asyncHandler((req, res) => {
      const parsed = parsePaymentBody((req.body ?? {}) as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'invalid_payment', messageFa: 'اپ و پکیج معتبر را انتخاب کنید.' });
        return;
      }
      const appDetail = store.getApp(parsed.appSlug);
      const pkg = packageById(parsed.packageId);
      if (!appDetail || !pkg) {
        res.status(404).json({ error: 'app_not_found', messageFa: 'اپ یا پکیج پیدا نشد.' });
        return;
      }
      if (pkg.id === 'free') {
        res.status(400).json({ error: 'free_package', messageFa: 'پکیج رایگان نیازی به پرداخت ندارد.' });
        return;
      }

      const wallet = tonWalletForConfig(config);
      const memo = makePaymentMemo(appDetail.slug, pkg.id, 'ton');
      const payment = store.createPayment({
        appSlug: appDetail.slug,
        packageId: pkg.id,
        method: 'ton',
        amount: pkg.tonAmount,
        currency: 'TON',
        memo,
        demo: wallet.demo,
        providerRef: wallet.address,
      });

      res.status(201).json({
        ok: true,
        demo: wallet.demo,
        payment,
        walletAddress: wallet.address,
        amountTon: pkg.tonAmount,
        amountNano: tonAmountNano(pkg.tonAmount),
        memo,
        messageFa: wallet.demo
          ? 'درخواست پرداخت نمایشی TON ساخته شد. آدرس نمایشی است و نباید پول واقعی به آن ارسال شود.'
          : 'درخواست پرداخت TON ساخته شد. مبلغ دقیق را با همین یادداشت پرداخت کنید.',
      });
    }),
  );

  app.get(
    '/api/payments/:id',
    asyncHandler((req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      res.json({ payment });
    }),
  );

  app.post(
    '/api/payments/:id/claim',
    asyncHandler((req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (payment.method !== 'ton') {
        res.status(400).json({ error: 'claim_not_supported', messageFa: 'ثبت ادعای پرداخت فقط برای TON است.' });
        return;
      }
      const claimed = store.claimPayment(payment.id) ?? payment;
      res.json({
        ok: true,
        payment: claimed,
        messageFa: 'پرداخت شما ثبت شد و در وضعیت «در انتظار بررسی» قرار گرفت.',
      });
    }),
  );

  app.post(
    '/api/payments/:id/demo-confirm',
    asyncHandler((req, res) => {
      const id = parsePaymentId(req.params.id);
      const payment = id ? store.getPayment(id) : null;
      if (!payment) {
        res.status(404).json({ error: 'payment_not_found', messageFa: 'این پرداخت پیدا نشد.' });
        return;
      }
      if (!payment.demo) {
        res.status(403).json({ error: 'demo_confirm_unavailable', messageFa: 'تأیید نمایشی فقط برای پرداخت‌های دمو فعال است.' });
        return;
      }
      const confirmed = store.demoConfirmPayment(payment.id);
      if (!confirmed) {
        res.status(409).json({ error: 'payment_not_confirmable', messageFa: 'این پرداخت قابل تأیید نمایشی نیست.' });
        return;
      }
      res.json({
        ok: true,
        payment: confirmed.payment,
        app: confirmed.app,
        messageFa: 'پرداخت نمایشی تأیید شد و اثر پکیج روی اپ اعمال شد.',
      });
    }),
  );

  app.get(
    '/api/scam-check',
    asyncHandler((req, res) => {
      const username = typeof req.query.username === 'string' ? req.query.username : '';
      if (!normalizeUsername(username)) {
        res.status(400).json({ error: 'username_required', messageFa: 'نام کاربری تلگرام را وارد کنید.' });
        return;
      }
      res.json(store.checkScam(username));
    }),
  );

  app.get('/api/stats', (_req, res) => {
    res.json(store.stats());
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', messageFa: 'مسیر درخواستی پیدا نشد.' });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[minibazaar] request failed:', error);
    res.status(500).json({ error: 'server_error', messageFa: 'خطایی در سرور رخ داد. لطفاً دوباره تلاش کنید.' });
  });

  return app;
}
