# MiniBazaar payments

How MiniBazaar takes money, what each rail needs to go live, and how to
activate PayPal. All rails settle through the same server path
(`store.confirmPaidPayment`), so fulfillment — featured/hero/category-top
slots, the verified badge, fast-track priority, and paid audit orders —
behaves identically no matter how the buyer paid. Prices live in
`server/src/packages.ts` and are always taken from the server side;
clients never send amounts.

## Products and prices

| Product | Stars | TON | EUR (Stripe / PayPal) |
| --- | ---: | ---: | ---: |
| Featured (7 days) | 250 | 1.5 | €5 |
| Verified badge | 500 | 3 | €9 |
| Hero slot (7 days) | 1,000 | 6 | €19 |
| Category-top slot (7 days) | 600 | 3.5 | €11 |
| Fast-track review | 100 | 0.6 | €2 |
| Security audit | 2,500 | 15 | €49 |

Monthly subscriptions (Stripe only) are €4 / €7 / €15 / €9 for
featured / verified / hero / category-top.

## Rails

### Telegram Stars (XTR)

- Env: `BOT_TOKEN` (+ `PUBLIC_URL` for webhook registration).
- `POST /api/payments/stars-invoice` creates a Telegram invoice link;
  settlement arrives on the Telegram webhook
  (`pre_checkout_query` + `successful_payment`).
- Without a bot token the rail runs in demo mode (clearly labelled,
  no real charge).

### TON

- Env: `TON_WALLET_ADDRESS`.
- `POST /api/payments/ton-intent` returns the wallet, exact amount and
  memo; the server verifies the transfer on-chain via Toncenter
  (memo + amount match) on status reads and on
  `POST /api/payments/:id/verify-ton`.
- Without a wallet address the rail runs in demo mode with a clearly
  marked placeholder address.

### Stripe (EUR cards + subscriptions)

- Env: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- One-off: `POST /api/payments/stripe-checkout` → hosted Checkout;
  settlement via `POST /api/payments/stripe-webhook`
  (`checkout.session.completed`, signature-verified, amount-checked).
- Subscriptions: `POST /api/payments/stripe-subscription-checkout`,
  renewed by `invoice.paid` events; `POST /api/payments/stripe-portal`
  opens the billing portal.
- Audit orders pay EUR through `POST /api/audit/orders` with
  `currency: "eur"`.
- Without the secret key the endpoints return
  `503 stripe_not_configured` and the client hides the card option.

### PayPal (EUR, one-off)

- Env: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`,
  `PAYPAL_ENV` (`sandbox` default, or `live`).
- `GET /api/payments/config` → `{ paypal: { enabled, env, clientId } }`
  (the client ID is public-safe; the secret never leaves the server).
- Promotions + fast-track: `POST /api/payments/paypal/create-order`
  with the same body as Stripe checkout (`{appSlug, packageId}` or
  `{submissionId, packageId: "fast-track"}`) creates a local payment
  (`method: "paypal"`, pending, `provider_ref` = PayPal order ID) and
  a PayPal order (intent CAPTURE) at the server-side EUR price.
- Audit: `POST /api/audit/orders` with `currency: "paypal"` creates
  the €49 order plus its PayPal order.
- The browser approves with the PayPal JS SDK; then
  `POST /api/payments/paypal/capture { orderId }` captures server-side
  and verifies status `COMPLETED` plus exact amount/currency against
  the local payment before fulfilling. `provider_ref` becomes the
  capture ID.
- `POST /api/payments/paypal/webhook` verifies each delivery through
  PayPal's verify-webhook-signature API and settles
  `PAYMENT.CAPTURE.COMPLETED` the same way. Fulfillment is guarded by
  a pending→paid check-and-set, so capture + webhook racing (or
  redeliveries) fulfill exactly once.
- Without client ID + secret the endpoints return
  `503 paypal_not_configured` and the client hides the PayPal option.
  Without `PAYPAL_WEBHOOK_ID` only the webhook 503s; capture-on-return
  still settles.
- PayPal is a web surface: inside Telegram the PayPal tab/option is
  hidden and Stars stays primary. Subscriptions remain Stripe-only;
  PayPal covers one-off purchases.

## Activating PayPal (owner steps)

Do this in sandbox first, test end to end, then repeat with live
credentials. The client ID is public; **the secret must never be
pasted into chat, the repo, or any file** — it goes only into the
Render environment.

1. Go to <https://developer.paypal.com>, sign in with the PayPal
   account that will receive the money, and open **Apps & Credentials**.
2. Under **Sandbox**, create a REST app (e.g. "MiniBazaar"). Copy its
   **Client ID** and **Secret**.
3. In Render, open the `minibazaar-server` service → **Environment**
   and add:
   - `PAYPAL_CLIENT_ID` = sandbox client ID
   - `PAYPAL_CLIENT_SECRET` = sandbox secret
   - `PAYPAL_ENV` = `sandbox`
   Save and let the service redeploy.
4. Back in the PayPal app page, add a **webhook**:
   - URL: `https://minibazaar-server.onrender.com/api/payments/paypal/webhook`
   - Event: **Payment capture completed** (`PAYMENT.CAPTURE.COMPLETED`)
   Copy the **Webhook ID** and add it in Render as
   `PAYPAL_WEBHOOK_ID`, then redeploy again.
5. Sandbox test purchase:
   - Open minibazaar.app → Promote (or the audit page) in a desktop
     browser. A **PayPal** tab/option should now be visible.
   - Pay with a sandbox personal account (developer.paypal.com →
     Testing Tools → Sandbox Accounts; the default personal account
     works). Buy the €5 Featured package for a test app.
   - Confirm: the page shows the payment as paid and the app gains
     the featured slot; the audit flow (€49) flips the order to paid.
   - In the PayPal app page, check the webhook deliveries show a
     `200` response. Also test closing the tab right after approving —
     the webhook should still settle the payment within a minute.
6. Go live: create (or switch to) the **Live** REST app in
   Apps & Credentials, copy the live Client ID/Secret, create the
   same webhook on the live app, and update the four Render env vars
   (`PAYPAL_ENV` = `live`). Redeploy and make one small real purchase
   (e.g. fast-track €2) to confirm settlement and payout details in
   the PayPal account.

## PayPal fees (approximate)

Per PayPal's EEA merchant-fee schedule (updated 4 Nov 2026; verify on
the Hungary fees page before relying on these):

- Standard commercial payment from a PayPal account (EEA buyer):
  **3.4% + €0.35**.
- Card payment without a PayPal account (guest checkout):
  **1.9% + €0.35**.
- International surcharges: +1.29% (UK buyers), +1.99% (buyers outside
  the EEA/UK).

What that means at MiniBazaar prices (standard rate): the €49 audit
nets ≈ €46.98; the €5 Featured package nets ≈ €4.48; the €2
fast-track nets ≈ €1.58. The fixed €0.35 dominates small tickets —
prices are unchanged for now, but fast-track margin is worth
revisiting if PayPal volume grows.

## Safety rules (all rails)

- Amounts are always server-side package prices; a client-sent amount
  is ignored.
- Settlement verifies provider status **and** amount/currency against
  the local payment row before fulfilling; mismatches never fulfill.
- Fulfillment is idempotent (pending→paid check-and-set): webhook
  redeliveries and capture/webhook races apply a package once.
- Secrets (`STRIPE_SECRET_KEY`, `PAYPAL_CLIENT_SECRET`, bot token,
  admin token) live only in Render env vars — never in the repo,
  chat, or client code. Public identifiers (Stripe publishable-style
  IDs, `PAYPAL_CLIENT_ID`) are the only payment values sent to
  browsers.
