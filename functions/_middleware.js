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
//
// SEO neutralization (audit 15 Dec 2026, P1): the fallback shell is
// the prerendered HOME page. Serving it verbatim for an unknown or
// newly approved /app/<slug>, /developer/<slug> or /check/<username>
// claimed the home canonical + hreflang set, index,follow robots and
// the home OG/Twitter cards — every such URL looked like a duplicate
// of the homepage. The _redirects rewrites (/app/* /index.html 200)
// mean context.next() usually answers these with a 200 home shell,
// not a 404, so a 200 HTML response under an SPA prefix whose
// canonical does not match the requested path is treated as the
// fallback shell and neutralized: no canonical, no hreflang, no home
// description/OG/Twitter, robots noindex,nofollow in the shell meta.
// A real 404 for unknown slugs would need a live API lookup at the
// edge (Render cold starts would 404 or stall newly approved apps),
// so this is the conservative route: the shell itself is noindex
// with no canonical, and the client flips meta to index + self
// canonical only when the app/developer/check actually resolves
// (unknown slugs keep the client's noindex state). No X-Robots-Tag
// header on the SPA fallback for the same reason — a header cannot
// be flipped by the client and would keep new apps out of the index
// until the next prerender build. Private routes keep the header.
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

const BRAND = {
  fa: 'مینی‌بازار',
  ar: 'ميني بازار',
  en: 'MiniBazaar',
};

const OG_LOCALE = {
  fa: 'fa_IR',
  ar: 'ar_AR',
  en: 'en_US',
};

function localeOf(pathname) {
  if (pathname.startsWith('/ar/') || pathname === '/ar') return 'ar';
  if (pathname.startsWith('/en/') || pathname === '/en') return 'en';
  return 'fa';
}

// One <link>/<meta> tag, tolerating quoted attribute values that
// contain '>' and any attribute order/quoting style.
const HEAD_TAG = /<(link|meta)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

function parseAttrs(tag) {
  const attrs = {};
  const pattern = /([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match;
  while ((match = pattern.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

/** Canonical pathname claimed by an HTML document, or null. */
function canonicalPathname(html, baseUrl) {
  for (const match of html.matchAll(HEAD_TAG)) {
    if (match[1].toLowerCase() !== 'link') continue;
    const attrs = parseAttrs(match[0]);
    const rel = (attrs.rel || '').toLowerCase().split(/\s+/);
    if (!rel.includes('canonical') || !attrs.href) continue;
    try {
      const url = new URL(attrs.href, baseUrl);
      // A canonical on another host never describes this request.
      return url.host === new URL(baseUrl).host ? url.pathname : null;
    } catch {
      return null;
    }
  }
  return null;
}

function withTrailingSlash(pathname) {
  if (pathname === '/' || pathname.endsWith('/')) return pathname;
  return `${pathname}/`;
}

/**
 * dist/index.html is the prerendered HOME shell: serving it verbatim
 * for /signin, /account, /settings or an unknown /app/<slug> painted
 * the home page's static body (and embedded home data) first, then
 * React replaced it — the mixed/blank first paint in the 15 Dec
 * audit. Strip the static body + embedded snapshot and serve a
 * neutral, locale-correct loading skeleton instead; the client
 * router renders the real page into #root on boot.
 *
 * The head is neutralized the same way: canonical, hreflang
 * alternates, description and every og:/twitter:/article: tag from
 * the home shell are removed and replaced with a brand-only set
 * (robots noindex,nofollow; no canonical, no og:url/description/
 * image). The client meta stack then owns the tags for the real
 * route — index + self canonical for a resolved app/developer/
 * check, noindex for an unknown slug or a private page.
 */
function neutralizeShell(html, pathname) {
  const locale = localeOf(pathname);
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const brand = BRAND[locale];
  const skeleton =
    `<div id="root"><main class="container page-main" aria-busy="true">` +
    `<div class="state-card"><p>${SKELETON_TEXT[locale]}</p></div></main></div>`;
  let out = html.replace(/<html lang="[^"]*" dir="[^"]*"/, `<html lang="${locale}" dir="${dir}"`);
  out = out.replace(/<title>[^<]*<\/title>/, `<title>${brand}</title>`);
  out = out.replace(HEAD_TAG, (tag, kind) => {
    const attrs = parseAttrs(tag);
    if (kind.toLowerCase() === 'link') {
      const rel = (attrs.rel || '').toLowerCase().split(/\s+/);
      if (rel.includes('canonical')) return '';
      if (rel.includes('alternate') && 'hreflang' in attrs) return '';
      return tag;
    }
    const name = (attrs.name || attrs.property || '').toLowerCase();
    if (
      name === 'description' ||
      name === 'robots' ||
      name === 'keywords' ||
      name.startsWith('og:') ||
      name.startsWith('twitter:') ||
      name.startsWith('article:')
    ) {
      return '';
    }
    return tag;
  });
  const neutralMeta =
    `<meta name="robots" content="noindex,nofollow" />\n` +
    `    <meta property="og:type" content="website" />\n` +
    `    <meta property="og:site_name" content="${brand}" />\n` +
    `    <meta property="og:locale" content="${OG_LOCALE[locale]}" />\n` +
    `    <meta property="og:title" content="${brand}" />\n` +
    `    <meta name="twitter:card" content="summary" />\n` +
    `    <meta name="twitter:site" content="@minibazaarapp" />\n` +
    `    <meta name="twitter:title" content="${brand}" />`;
  if (/<meta\s+charset=[^>]*>/i.test(out)) {
    out = out.replace(/(<meta\s+charset=[^>]*>)/i, `$1\n    ${neutralMeta}`);
  } else if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/(<head[^>]*>)/i, `$1\n    ${neutralMeta}`);
  } else if (/<title>/i.test(out)) {
    out = out.replace(/<title>/i, `${neutralMeta}\n    <title>`);
  } else {
    out = `${neutralMeta}\n${out}`;
  }
  // Vite hoists the module script into <head>; #root runs to the
  // embedded-data script / </body> at the end of the document.
  out = out.replace(/<div id="root">[\s\S]*?(?=<script id="mb-prerender"|<\/body>)/, `${skeleton}\n    `);
  out = out.replace(/<script id="mb-prerender" type="application\/json">[\s\S]*?<\/script>/, '');
  out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  return out;
}

async function serveShell(context, { privateRoute = false, shellHtml = null, shellHeaders = null } = {}) {
  const { pathname } = new URL(context.request.url);
  let html = shellHtml;
  let headers;
  if (html === null) {
    const shell = await context.env.ASSETS.fetch(new URL('/index.html', context.request.url));
    html = await shell.text();
    headers = new Headers(shell.headers);
  } else {
    headers = new Headers(shellHeaders || undefined);
  }
  const body = neutralizeShell(html, pathname);
  headers.delete('content-length');
  // The body no longer matches the home shell's validator.
  headers.delete('etag');
  if (privateRoute) {
    headers.set('x-robots-tag', 'noindex, nofollow');
    headers.set('cache-control', 'private, no-store');
  } else {
    // Revalidate so a slug that gains a prerendered shell (or a new
    // deploy's hashed assets) is picked up instead of a cached
    // neutral shell. No X-Robots-Tag here: see the header comment.
    headers.set('cache-control', 'public, max-age=0, must-revalidate');
  }
  return new Response(body, { status: 200, headers });
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const { pathname } = url;
  const method = context.request.method;

  // Duplicate-host canonicalisation (17 Dec 2026, Search Console
  // "Duplicate, Google chose different canonical" on the legacy
  // minibazaar.netlify.app copy): the same build is reachable on
  // minibazaar.pages.dev and www.minibazaar.app, so every page
  // exists on three hosts and only the canonical tag argues for
  // minibazaar.app. Permanently redirect the duplicate production
  // hosts to the canonical host, preserving path + query.
  // Preview deployments (*.minibazaar.pages.dev) are left alone for
  // QA; Netlify's copy is handled by the domain redirect in
  // netlify.toml. GET/HEAD only so no API POST is ever bounced.
  if (
    (method === 'GET' || method === 'HEAD') &&
    (url.hostname === 'minibazaar.pages.dev' || url.hostname === 'www.minibazaar.app')
  ) {
    return Response.redirect(`https://minibazaar.app${pathname}${url.search}`, 301);
  }

  const alias = APPS_ALIAS[pathname];
  if (alias) {
    return Response.redirect(new URL(`${alias}${url.search}`, url), 301);
  }

  if (PRIVATE_ROUTE.test(pathname) && (method === 'GET' || method === 'HEAD')) {
    return serveShell(context, { privateRoute: true });
  }

  const response = await context.next();
  if (!SPA_PREFIX.test(pathname)) return response;
  if (method !== 'GET' && method !== 'HEAD') return response;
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
    return response;
  }
  if (response.status !== 200 || method !== 'GET') return response;
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html')) return response;
  // A prerendered shell for this exact route claims its own
  // canonical and passes through untouched. Anything else under an
  // SPA prefix is the _redirects rewrite serving the home shell
  // (unknown/new app, developer or check slug): neutralize it
  // instead of letting it claim the home canonical/index.
  const html = await response.clone().text();
  const canonical = canonicalPathname(html, url);
  if (canonical !== null && withTrailingSlash(canonical) === withTrailingSlash(pathname)) {
    return response;
  }
  return serveShell(context, { shellHtml: html, shellHeaders: response.headers });
}
