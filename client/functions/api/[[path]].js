// Same-origin API proxy: minibazaar.app/api/* -> Render server.
// Keeps browsers talking only to Cloudflare edge (avoids onrender.com
// reachability issues on some VPN/ISP routes) and removes CORS.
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
  const path = Array.isArray(params.path) ? params.path.join('/') : params.path || '';
  const url = new URL(request.url);
  const target = `https://minibazaar-server.onrender.com/api/${path}${url.search}`;
  const headers = sanitizedHeaders(request);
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
