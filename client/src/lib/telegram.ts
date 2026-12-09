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
export function getTelegramInitData(): string | null {
  const initData = webApp()?.initData;
  return initData ? initData : null;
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
  return webApp()?.initDataUnsafe?.user?.language_code ?? null;
}

/** Opens a Stars invoice inside Telegram. Returns false on plain web. */
export function openTelegramInvoice(invoiceLink: string): boolean {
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
  const app = webApp();
  if (app?.openLink) {
    app.openLink(url);
    return;
  }
  window.location.href = url;
}
