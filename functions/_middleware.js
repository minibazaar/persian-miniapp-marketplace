// SPA fallback for routes that cannot be prerendered (audit 13 Dec 2026):
// account/settings/signin (private), /app/<new-slug> approved after the
// last build, /developer/<new>, /check/<arbitrary-username>. The old
// _redirects catch-all made every unknown URL a 200 soft-404.
//
// Private routes are intercepted BEFORE context.next(): on a direct
// load/refresh without a trailing slash (/signin, /en/account, ...)
// Pages answered 308 to the homepage (the _redirects 200-rewrite to
// /index.html canonicalises to /), losing the route. Serving the shell
// here keeps the requested URL, and the client router renders the
// private page. The shell itself carries no per-user data; the
// noindex/no-store headers keep it out of indexes and shared caches.
//
// Legacy "/apps" aliases (the FA homepage "See all apps" link pointed
// at /fa/apps in the 15 Dec audit) permanently redirect to the real
// localized catalog route instead of 404ing. _redirects carries the
// same rules; this copy fires even if redirect processing order
// changes (the /fa/* rescue rule would otherwise eat /fa/apps first).
const SPA_PREFIX = /^\/(ar\/|en\/)?(account|settings|signin|app|check|developer)(\/|$)/;
const PRIVATE_ROUTE = /^\/(ar\/|en\/)?(account|settings|signin)\/?$/;
const APPS_ALIAS = {
  '/apps': '/search/',
  '/apps/': '/search/',
  '/fa/apps': '/search/',
  '/fa/apps/': '/search/',
  '/ar/apps': '/ar/search/',
  '/ar/apps/': '/ar/search/',
  '/en/apps': '/en/search/',
  '/en/apps/': '/en/search/',
};

const SKELETON_TEXT = {
  fa: 'در حال بارگذاری…',
  ar: 'جارٍ التحميل…',
  en: 'Loading…',
};

/**
 * dist/index.html is the prerendered HOME shell: serving it verbatim
 * for /signin, /account, /settings or an unknown /app/<slug> painted
 * the home page's static body (and embedded home data) first, then
 * React replaced it — the mixed/blank first paint in the 15 Dec
 * audit. Strip the static body + embedded snapshot and serve a
 * neutral, locale-correct loading skeleton instead; the client
 * router renders the real page into #root on boot.
 */
function neutralizeShell(html, pathname) {
  const locale = pathname.startsWith('/ar/') || pathname === '/ar'
    ? 'ar'
    : pathname.startsWith('/en/') || pathname === '/en'
      ? 'en'
      : 'fa';
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const skeleton =
    `<div id="root"><main class="container page-main" aria-busy="true">` +
    `<div class="state-card"><p>${SKELETON_TEXT[locale]}</p></div></main></div>`;
  let out = html.replace(/<html lang="[^"]*" dir="[^"]*"/, `<html lang="${locale}" dir="${dir}"`);
  out = out.replace(/<title>[^<]*<\/title>/, `<title>${locale === 'en' ? 'MiniBazaar' : locale === 'ar' ? 'ميني بازار' : 'مینی‌بازار'}</title>`);
  // Vite hoists the module script into <head>; #root runs to the
  // embedded-data script / </body> at the end of the document.
  out = out.replace(/<div id="root">[\s\S]*?(?=<script id="mb-prerender"|<\/body>)/, `${skeleton}\n    `);
  out = out.replace(/<script id="mb-prerender" type="application\/json">[\s\S]*?<\/script>/, '');
  out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  return out;
}

async function serveShell(context, { privateRoute = false } = {}) {
  const shell = await context.env.ASSETS.fetch(new URL('/index.html', context.request.url));
  const { pathname } = new URL(context.request.url);
  const body = neutralizeShell(await shell.text(), pathname);
  const headers = new Headers(shell.headers);
  headers.delete('content-length');
  if (privateRoute) {
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.set('cache-control', 'private, no-store');
  }
  return new Response(body, { status: 200, headers });
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const { pathname } = url;

  const alias = APPS_ALIAS[pathname];
  if (alias) {
    return Response.redirect(new URL(`${alias}${url.search}`, url), 301);
  }

  if (PRIVATE_ROUTE.test(pathname)) {
    return serveShell(context, { privateRoute: true });
  }

  const response = await context.next();
  if (!SPA_PREFIX.test(pathname)) return response;
  if (response.status === 404) return serveShell(context);
  // Pages canonicalisation can also answer a bare SPA path with a
  // redirect home; rescue those, but let real trailing-slash
  // redirects (/app/<known> -> /app/<known>/) through untouched.
  if ([301, 302, 307, 308].includes(response.status)) {
    const location = response.headers.get('location');
    if (location) {
      const target = new URL(location, url);
      if (['/', '/ar/', '/en/'].includes(target.pathname)) return serveShell(context);
    }
  }
  return response;
}
