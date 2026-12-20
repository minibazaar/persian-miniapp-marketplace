// Same-origin API proxy: minibazaar.app/api/* -> Render server.
// Keeps browsers talking only to Cloudflare edge (avoids onrender.com
// reachability issues on some VPN/ISP routes) and removes CORS.
// Header hygiene: the origin trusts one proxy hop and rate-limits
// on X-Forwarded-For, so client-supplied forwarding headers must
// never pass through (spoofable cf-*/x-forwarded-* would let a
// caller mint a fresh rate-limit identity per request). The only
// forwarding facts forwarded are the ones Cloudflare itself
// attests: cf-connecting-ip becomes the single XFF entry.
// The origin is directly reachable, so XFF alone is spoofable
// there: when PROXY_SHARED_SECRET is set on this Pages project
// (and the same value on Render), the proxy attests itself with
// x-proxy-secret and the origin trusts XFF only with that header.
// Any client-supplied copy is stripped below, never forwarded.
function sanitizedHeaders(request, env) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'forwarded' ||
      lower === 'x-real-ip' ||
      lower === 'x-proxy-secret' ||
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
  const proxySecret = typeof env?.PROXY_SHARED_SECRET === 'string'
    ? env.PROXY_SHARED_SECRET.trim()
    : '';
  if (proxySecret) headers.set('x-proxy-secret', proxySecret);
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
  const path = safePath(params);
  if (path === null) return new Response('Bad Request', { status: 400, headers: { 'cache-control': 'no-store' } });
  const url = new URL(request.url);
  const target = `https://minibazaar-server-production.up.railway.app/api/${path}${url.search}`;
  const headers = sanitizedHeaders(request, context.env);
  const init = { method: request.method, headers, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(request.method)) {
    init.body = await request.arrayBuffer();
  }
  const resp = await fetch(target, init);
  const out = new Headers(resp.headers);
  out.delete('content-encoding');
  out.delete('content-length');
  return new Response(resp.body, { status: resp.status, headers: out });
}
