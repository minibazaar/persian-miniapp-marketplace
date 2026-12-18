# Mixpanel analytics (privacy-first)

MiniBazaar sends a small set of aggregate events to Mixpanel's EU
ingestion endpoint. No Mixpanel browser SDK is loaded: no
autocapture, no session replay, no cookies, no user profiles, no
`identify()`.

## Enable

Set on Cloudflare Pages (production), then redeploy:

```
NEXT_PUBLIC_MIXPANEL_TOKEN=<project token>
# optional, EU default:
VITE_MIXPANEL_API_HOST=https://api-eu.mixpanel.com
```

The project token is a public client token, but keep it out of git.
When `NEXT_PUBLIC_MIXPANEL_TOKEN` is absent, analytics is fully disabled
and no request is made. The Mixpanel project must use EU data
residency to match the default host; events sent to the wrong
region are not ingested.

## Events

| Event | When | Properties |
|---|---|---|
| `page_view` | route change (private routes excluded) | `language`, `route`, optional `category` / `app_slug` |
| `search` | committed search query in URL | `language`, optional `category` |
| `app_view` | app detail loaded | `language`, `app_slug`, `category` |
| `submit_start` | first interaction with submit form | `language` |

Never sent: search text, form values, names, emails, Telegram ids,
wallet addresses, or IP-based geolocation (`ip=0`; Mixpanel still sees the request IP at network level, as any server does). Per-tab ids intentionally inflate unique-visitor counts versus persistent ids — the privacy trade-off. The project token is public in client JS, so event spoofing is possible; treat counts as directional, with first-party counters as source of truth. The `distinct_id` is a
random per-tab session id (sessionStorage only), never tied to an
account and never persisted across visits.

## Opt-out

Honored automatically: the Privacy-page opt-out toggle
(`mb-analytics-opt-out` in localStorage), Do Not Track, and Global
Privacy Control.

## Verify after enabling

1. Open minibazaar.app, browse/search/open an app.
2. In Mixpanel Live View (EU project), confirm `page_view`,
   `search`, `app_view` arrive with only the properties above.
3. Toggle opt-out on /privacy, reload, confirm no new events.
