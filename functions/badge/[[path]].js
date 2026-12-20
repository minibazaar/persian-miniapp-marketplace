// Public trust-badge proxy: minibazaar.app/badge/<slug>.svg ->
// Render server /api/badge/... (AI-tool badges removed 13 Dec 2026).
// Cloudflare Pages _redirects cannot proxy to an external origin
// (200 rewrites are same-site only), so this Function does it —
// same pattern as functions/api/[[path]].js. Query string (?lang=)
// is preserved; status and content-type (image/svg+xml) pass
// through untouched, so unknown slugs stay an honest 404. Cache
// headers are set here, not inherited: a valid badge may cache
// briefly, an error must not (a cached 404 would keep hiding a
// badge after the app is approved, and a cached 5xx would pin a
// transient outage into every embed).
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
      lower === 'cookie' ||
      lower === 'authorization' ||
      lower === 'x-admin-token' ||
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


function safePath(params) {
  const parts = Array.isArray(params.path) ? params.path : [params.path || ''];
  const out = [];
  for (const raw of parts) {
    for (const seg of String(raw).split('/')) {
      if (!seg) continue;
      let dec; try { dec = decodeURIComponent(seg); } catch { return null; }
      if (dec === '.' || dec === '..' || dec.includes('/') || dec.includes('\\') || dec.includes('\0')) return null;
      out.push(encodeURIComponent(dec));
    }
  }
  return out.join('/');
}

export async function onRequest(context) {
  const { request, params } = context;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' },
    });
  }
  const path = safePath(params);
  if (path === null) return new Response('Bad Request', { status: 400, headers: { 'cache-control': 'no-store' } });
  if (path === 'ai' || path.startsWith('ai/')) {
    return Response.redirect(new URL('/', request.url), 301);
  }
  const url = new URL(request.url);
  const target = `https://minibazaar-server-production.up.railway.app/api/badge/${path}${url.search}`;
  const headers = sanitizedHeaders(request);
  const resp = await fetch(target, { method: request.method, headers, redirect: 'manual' });
  const out = new Headers(resp.headers);
  out.delete('content-encoding');
  out.delete('content-length');
  // Dynamic status: keep browser/edge caching short so a downgrade
  // shows up quickly. Only a valid badge (200) is cacheable; 404
  // and every other status are no-store so approval/outage
  // recovery is never masked by a cached error.
  out.set(
    'cache-control',
    resp.status === 200 ? 'public, max-age=300, must-revalidate' : 'no-store',
  );
  return new Response(resp.body, { status: resp.status, headers: out });
}
