// Public trust-badge proxy: minibazaar.app/badge/<slug>.svg ->
// Render server /api/badge/... (AI-tool badges removed 13 Dec 2026).
// Cloudflare Pages _redirects cannot proxy to an external origin
// (200 rewrites are same-site only), so this Function does it —
// same pattern as functions/api/[[path]].js. Query string (?lang=)
// is preserved; status, content-type (image/svg+xml) and the
// server's Cache-Control pass through untouched, so unknown slugs
// stay an honest 404.
// Header hygiene: the origin trusts one proxy hop and rate-limits
// on X-Forwarded-For, so client-supplied forwarding headers must
// never pass through (spoofable cf-*/x-forwarded-* would let a
// caller mint a fresh rate-limit identity per request). The only
// forwarding facts forwarded are the ones Cloudflare itself
// attests: cf-connecting-ip becomes the single XFF entry.
function sanitizedHeaders(request) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'forwarded' ||
      lower === 'x-real-ip' ||
      lower.startsWith('cf-') ||
      lower.startsWith('x-forwarded-')
    ) {
      continue;
    }
    headers.set(name, value);
  }
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) headers.set('x-forwarded-for', clientIp);
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-host', new URL(request.url).host);
  return headers;
}

export async function onRequest(context) {
  const { request, params } = context;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const path = Array.isArray(params.path) ? params.path.join('/') : params.path || '';
  if (path === 'ai' || path.startsWith('ai/')) {
    return Response.redirect(new URL('/', request.url), 301);
  }
  const url = new URL(request.url);
  const target = `https://minibazaar-server.onrender.com/api/badge/${path}${url.search}`;
  const headers = sanitizedHeaders(request);
  const resp = await fetch(target, { method: request.method, headers, redirect: 'manual' });
  const out = new Headers(resp.headers);
  out.delete('content-encoding');
  out.delete('content-length');
  // Dynamic status: keep browser/edge caching short so a downgrade
  // shows up quickly (server already sends max-age=300).
  out.set('cache-control', 'public, max-age=300, must-revalidate');
  return new Response(resp.body, { status: resp.status, headers: out });
}
