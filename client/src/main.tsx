import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { preloadLocaleDict } from './i18n';
import { scheduleFullCss } from './lib/loadFullCss';
import './styles.css';

// PWA: register the hand-written service worker in production only,
// so dev and prerender always see fresh assets.
scheduleFullCss();

// Register the SW on idle so its install work stays out of the
// first-paint main-thread budget.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  };
  const idleWindow = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
  };
  window.setTimeout(() => {
    if (idleWindow.requestIdleCallback) {
      idleWindow.requestIdleCallback(register, { timeout: 3000 });
    } else {
      register();
    }
  }, 6000);
}

function renderApp() {
  // Let the prerendered shell paint first (it is the LCP content);
  // React then mounts on the next frame instead of racing the
  // first paint and pushing LCP behind JS download/eval. The locale
  // dictionary preloads in parallel (capped at 1.2s) so the first
  // React paint is already in the page language instead of flashing
  // fa fallback strings over the localized shell.
  const dictReady = Promise.race([
    preloadLocaleDict(window.location.pathname, window.location.search),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
  ]).catch(() => undefined);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      void dictReady.then(mountApp);
    });
  });
}

function mountApp() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}

/**
 * The Telegram bridge script is only needed inside the Telegram
 * webview, where it provides the signed initData the API client
 * forwards. Loading it synchronously in <head> blocked first paint
 * for every plain-web visitor, so it now loads on demand — and only
 * when a Telegram webview is actually detected. Inside Telegram we
 * wait for it (briefly) before first render so initData is present
 * for the first API calls; on the plain web nothing is fetched.
 */
function isTelegramWebView(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return (
    window.location.hash.includes('tgWebAppData') ||
    'TelegramWebviewProxy' in w ||
    'TelegramWebView' in w ||
    'TelegramWebview' in w
  );
}

if (isTelegramWebView()) {
  const script = document.createElement('script');
  script.src = 'https://telegram.org/js/telegram-web-app.js';
  script.async = true;
  let rendered = false;
  const renderOnce = () => {
    if (!rendered) {
      rendered = true;
      renderApp();
    }
  };
  script.onload = renderOnce;
  script.onerror = renderOnce;
  window.setTimeout(renderOnce, 1200);
  document.head.appendChild(script);
} else {
  renderApp();
}
