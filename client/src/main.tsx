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

// Register promptly (not after a 6s delay) and bypass the HTTP
// cache for the worker script itself: returning clients must pick
// up cache-rule fixes on this visit, not hours later. _headers
// also marks /sw.js no-store at the edge.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadingForWorker = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First install claiming the page is not an update. A later
    // controller swap means this document may be running assets
    // from the previous worker; reload once so HTML, chunks and
    // cache rules agree. Session guard prevents reload loops.
    if (!hadController || reloadingForWorker) return;
    try {
      if (sessionStorage.getItem('mb-sw-reloaded') === '1') return;
      sessionStorage.setItem('mb-sw-reloaded', '1');
    } catch {
      /* storage unavailable: the in-memory guard still applies */
    }
    reloadingForWorker = true;
    window.location.reload();
  });
  navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => registration.update())
    .catch(() => undefined);
}

/**
 * Deep links to lazy pages (search, sign-in, account, …) used to
 * paint the thin prerender shell, then a blank/loading main while
 * the page chunk downloaded, then the page. Start the chunk fetch
 * in parallel with the dictionary preload so the first React paint
 * is already the real page; the shared 1.2s cap below still bounds
 * the wait, and Suspense remains the fallback past it.
 */
function preloadRouteChunk(pathname: string): Promise<unknown> {
  const bare = pathname.replace(/^\/(ar|en)(?=\/|$)/, '') || '/';
  if (/^\/(search|browse|category)(\/|$)/.test(bare)) return import('./pages/Browse');
  if (/^\/signin(\/|$)/.test(bare)) return import('./pages/SignIn');
  if (/^\/(account|settings)(\/|$)/.test(bare)) return import('./pages/Account');
  if (/^\/app\//.test(bare)) return import('./pages/AppDetail');
  return Promise.resolve();
}

function renderApp() {
  // Let the prerendered shell paint first (it is the LCP content);
  // React then mounts on the next frame instead of racing the
  // first paint and pushing LCP behind JS download/eval. The locale
  // dictionary preloads in parallel (capped at 1.2s) so the first
  // React paint is already in the page language instead of flashing
  // fa fallback strings over the localized shell.
  const dictReady = Promise.race([
    Promise.all([
      preloadLocaleDict(window.location.pathname, window.location.search),
      preloadRouteChunk(window.location.pathname).catch(() => undefined),
    ]).then(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
  ]).catch(() => undefined);
  // One frame is enough for the shell to paint; the second frame
  // only prolonged the static-shell flash on cold loads.
  requestAnimationFrame(() => {
    void dictReady.then(mountApp);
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
