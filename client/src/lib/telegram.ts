import { safeExternalUrl } from './safety';

/**
 * Telegram Mini App bridge helpers.
 *
 * When MiniBazaar runs inside Telegram (via @minibazaar_bot), the
 * telegram-web-app.js script exposes window.Telegram.WebApp with the
 * signed initData string. The API client forwards it as the
 * x-telegram-init-data header; the server verifies its HMAC before
 * trusting the caller identity (reviews, submissions, dev edits).
 * On the plain web these helpers return null and the site works
 * anonymously, exactly as before.
 */

interface TelegramWebAppUser {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

interface TelegramWebApp {
  initData?: string;
  initDataUnsafe?: { user?: TelegramWebAppUser };
  openInvoice?: (url: string) => void;
  openLink?: (url: string) => void;
  ready?: () => void;
}

function webApp(): TelegramWebApp | undefined {
  return (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
}

/** Signed initData string, or null outside Telegram. */
let cachedInitData: string | null | undefined;
export function getTelegramInitData(): string | null {
  if (cachedInitData !== undefined) return cachedInitData;
  const initData = webApp()?.initData;
  if (initData) { cachedInitData = initData; stripLaunchHash(); return initData; }
  // Fallback before telegram-web-app.js loads (main.tsx gives it up to
  // 1200ms, then renders anyway): the Mini App launch hash carries the
  // same signed initData as tgWebAppData. This is the raw signed
  // string — the server verifies its HMAC before trusting it — so it
  // is safe for identity, unlike initDataUnsafe.
  try {
    const hash = window.location.hash.replace(/^#/, '');
    const value = new URLSearchParams(hash).get('tgWebAppData') || null;
    cachedInitData = value;
    if (value) stripLaunchHash();
    return value;
  } catch {
    return null;
  }
}
function stripLaunchHash(): void {
  try {
    if (window.location.hash.includes('tgWebAppData')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  } catch { /* non-fatal */ }
}

/** True when the page is running as a Telegram Mini App. */
export function isTelegramMiniApp(): boolean {
  return getTelegramInitData() !== null;
}

/** Display name of the Telegram user, for pre-filling forms. */
export function getTelegramDisplayName(): string {
  const user = webApp()?.initDataUnsafe?.user;
  if (!user) return '';
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return name || user.username || '';
}

/** Telegram UI language code (e.g. "ar", "fa"), or null outside Telegram. */
export function getTelegramLanguageCode(): string | null {
  const fromWebApp = webApp()?.initDataUnsafe?.user?.language_code;
  if (fromWebApp) return fromWebApp;
  // Fallback before telegram-web-app.js loads: the launch hash carries
  // tgWebAppData with the same (unsigned) user object. Used only for
  // language detection, never for identity.
  try {
    const hash = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(hash);
    const raw = params.get('tgWebAppData');
    if (!raw) return null;
    const userJson = new URLSearchParams(raw).get('user');
    if (!userJson) return null;
    const user = JSON.parse(userJson) as TelegramWebAppUser;
    return user.language_code ?? null;
  } catch {
    return null;
  }
}

/** Opens a Stars invoice inside Telegram. Returns false on plain web. */
export function openTelegramInvoice(invoiceLink: string): boolean {
  if (!safeExternalUrl(invoiceLink, { telegramOnly: true })) return false;
  const app = webApp();
  if (app?.openInvoice) {
    app.openInvoice(invoiceLink);
    return true;
  }
  return false;
}

/**
 * Opens an external checkout URL (e.g. Stripe). Inside Telegram the
 * link opens in the system browser so the Mini App stays put; on the
 * plain web it navigates the current tab.
 */
export function openExternalCheckout(url: string): void {
  const safe = safeExternalUrl(url);
  if (!safe) return;
  const app = webApp();
  if (app?.openLink) {
    app.openLink(safe);
    return;
  }
  window.location.href = safe;
}
