# Release checks — instant updates cut both ways

MiniBazaar is a Telegram Mini App: there is no store review queue, so
every deploy reaches every user immediately — including a buggy one.
That makes our own regression gate the only review queue we have,
especially for Stars payment and subscription flows, where a bad
release breaks checkout silently. (Point raised by TeleTop on X,
14 Dec 2026; adopted as policy.)

## Pre-deploy gate (every push, no exceptions)

1. **Server tests green** — `cd server && npm test`
   Includes `src/payment-regression.test.ts`, which pins:
   - Stars invoice payload (XTR currency, server-side amount,
     Telegram length limits)
   - Telegram webhook secret rejection (forged settlement never pays)
   - Amount/currency mismatch rejection; exact settlement once;
     replayed `successful_payment` is idempotent (grant not extended)
   - Pre-checkout approval only for exact pending Stars payments
   - TON verification: exact memo + covering amount only;
     underpayment and wrong memo rejected; Toncenter errors surface
   - `confirmPaidPayment` double-confirm applies once; failed
     payments cannot confirm
   - Fast-track payment sets submission priority, never approves
   - Admin endpoints require the admin token
   All external calls (Telegram Bot API, Toncenter) are mocked in
   tests. No real payments, no secrets in test code.
2. **Typecheck** — `npm run typecheck` (client + server workspaces)
3. **Client build** — `npm run build:client`
   After any `client/src/styles.css` edit, run
   `node scripts/extract-critical.mjs` in `client/` and commit the
   regenerated critical CSS with the change.
4. **Deploy path** — client deploys by git push only (Cloudflare
   Pages is git-connected; a ZIP upload lacks production env vars
   and blanks the homepage). Server deploys are manual on Render;
   a server change is not live until that deploy is done and
   `/api/health` returns 200.
5. **Post-deploy smoke** — fa/ar/en homepages 200, `/api/health`
   200, catalog API responds, one Stars invoice can be created
   (do not pay it), keep-alive cron next run succeeds.

## Payment-flow rules the gate protects

- Amounts always come from server-side package definitions, never
  from the client.
- Settlement is pending→paid check-and-set exactly once; webhook
  retries and replays must never double-grant or extend a window.
- A provider reference (Telegram charge id, TON tx hash, Stripe /
  PayPal capture) settles exactly one payment row.
- Payment buys placement or queue priority only — never approval,
  never a badge, never rank in organic results.
- Refund revokes the grant the payment bought.
