# Proxy shared secret (origin XFF attestation)

15 Dec 2026 Medium audit fix. The Render origin is directly
reachable, so `X-Forwarded-For` alone is spoofable there and a
direct caller could mint fresh rate-limit identities.

## How it works

- The Cloudflare Pages proxy (`functions/api/[[path]].js`) strips
  any client-supplied `x-proxy-secret`, and when the Pages project
  env `PROXY_SHARED_SECRET` is set, sends it as `x-proxy-secret`
  alongside the attested `x-forwarded-for` (cf-connecting-ip).
- The server trusts the forwarded IP for rate limiting, the
  semantic budget, visitor hashing and admin-failure throttling
  only when `PROXY_SHARED_SECRET` is set on Render **and** the
  header matches (timing-safe). Direct callers without the secret
  are keyed on their socket address. Webhooks and health checks
  keep working direct; they do not depend on forwarded IPs.
- Until the secret is set on **both** sides the server keeps the
  legacy behaviour (trust one proxy hop), so rollout order does
  not break proxied users.

## Rollout (operator, once)

1. Generate a long random secret (>= 32 chars). Never commit it,
   paste it in chat, or log it.
2. Set `PROXY_SHARED_SECRET` on the Cloudflare Pages project
   (production environment) and redeploy the frontend (git push).
3. Set the same `PROXY_SHARED_SECRET` on the Render service and
   redeploy/restart the server.
4. Verify: site/API work through minibazaar.app; repeated direct
   requests to the Render origin with rotating `X-Forwarded-For`
   no longer reset a rate limit (e.g. auth strict limit), while
   the same through minibazaar.app still keys per real client IP.
5. Rotation: set the new value on Pages, redeploy, then on Render,
   redeploy. During the gap, proxied requests fall back to socket
   (Cloudflare egress) keying — stricter, not open.
