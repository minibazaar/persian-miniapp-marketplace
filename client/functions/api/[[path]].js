// Same-origin API proxy: minibazaar.app/api/* -> Render server.
// Keeps browsers talking only to Cloudflare edge (avoids onrender.com
// reachability issues on some VPN/ISP routes) and removes CORS.
export async function onRequest(context) {
  const { request, params } = context;
  const path = Array.isArray(params.path) ? params.path.join('/') : params.path || '';
  const url = new URL(request.url);
  const target = `https://minibazaar-server.onrender.com/api/${path}${url.search}`;
  const headers = new Headers(request.headers);
  headers.delete('host');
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
