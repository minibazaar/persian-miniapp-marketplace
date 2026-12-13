// SPA fallback for routes that cannot be prerendered (audit 13 Dec 2026):
// account/settings/signin (private), /app/<new-slug> approved after the
// last build, /developer/<new>, /check/<arbitrary-username>. The old
// _redirects catch-all made every unknown URL a 200 soft-404; Pages
// 200-rewrites in _redirects do not fire for these prefixes, so this
// middleware serves the SPA shell only when no static asset matched
// (404) AND the path is a known SPA prefix. Everything else keeps
// the true 404. Client renders not-found + noindex for unknown slugs.
const SPA_PREFIX = /^\/(ar\/|en\/)?(account|settings|signin|app|check|developer)(\/|$)/;

export async function onRequest(context) {
  const response = await context.next();
  if (response.status !== 404) return response;
  const { pathname } = new URL(context.request.url);
  if (!SPA_PREFIX.test(pathname)) return response;
  return context.env.ASSETS.fetch(new URL('/index.html', context.request.url));
}
