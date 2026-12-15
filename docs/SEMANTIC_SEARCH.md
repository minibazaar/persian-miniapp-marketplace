# Semantic search (Voyage + MongoDB Atlas)

Optional hybrid search for MiniBazaar. The primary catalog stays in
SQLite/PostgreSQL (`DB_MODE`); MongoDB Atlas only stores listing
embeddings. Without the env vars below, search behaves exactly as
before (client + server lexical matching, fa/ar/en).

## How it works

- `GET /api/apps?search=<query>` returns existing lexical matches
  first, then semantic-only matches (score ≥ `SEMANTIC_MIN_SCORE`),
  respecting the same category/lang/origin/persian filters. The
  response gains `search: { mode: "hybrid" | "lexical", semantic }`;
  the `apps` array shape is unchanged.
- Browse (`/search?q=…`) keeps instant lexical filtering and merges
  in the server hybrid order for the submitted query. Any failure
  (provider down, Atlas down, rate budget exhausted, index still
  building) silently falls back to lexical results.
- Embeddings: Voyage `voyage-4-lite` (multilingual, 1024 dims) over
  trilingual listing text (names, shorts, descriptions, features,
  editor notes, category, developer, languages).
- Storage: Atlas database `minibazaar`, collection
  `app_embeddings`, vector index `app_embeddings_vector`
  (cosine, filter fields: model/category/origin/languages).
  Queries use exact `$vectorSearch` when the index is queryable.
  On M0/shared tiers or with a readWrite-only DB user, index
  list/create may be unavailable: sync still stores embeddings
  (index reported as `unavailable:<code>`) and search falls back
  to exact in-process cosine over at most 5,000 stored vectors
  (60s cache), so semantic search works without Atlas Search.

## Environment variables (server only)

| Var | Required | Default | Notes |
| --- | --- | --- | --- |
| `VOYAGE_API_KEY` | yes | — | Atlas model API key (`al-…`, uses free Voyage tokens) or direct Voyage key (`pa-…`). Endpoint auto-selected by prefix. |
| `MONGODB_URI` | yes | — | Atlas connection string for a DB user scoped to `minibazaar`. |
| `VOYAGE_MODEL` | no | `voyage-4-lite` | Changing model/dimensions requires a re-sync (old-model docs are kept but filtered out). |
| `VOYAGE_DIMENSIONS` | no | `1024` | 256/512/1024/2048. Must match the vector index; changing it needs index recreation in Atlas. |
| `VOYAGE_API_BASE_URL` | no | auto | e.g. `https://eu.ai.mongodb.com/v1` for EU-scoped Atlas keys. |
| `MONGODB_DATABASE` | no | `minibazaar` | |
| `MONGODB_COLLECTION` | no | `app_embeddings` | |
| `SEMANTIC_MIN_SCORE` | no | `0.35` | Cosine threshold for semantic-only hits. |
| `SEMANTIC_SYNC_BATCH_SIZE` | no | `12` | Max listings per Voyage document request. |
| `SEMANTIC_SYNC_MAX_BATCH_CHARS` | no | `7000` | Max embedding-text chars per request (approx. token guard); long listings shrink batches. |
| `SEMANTIC_SYNC_DELAY_MS` | no | `21000` | Delay between document requests (<3 RPM). |
| `SEMANTIC_SYNC_MAX_RETRIES` | no | `5` | Retries per batch on 429/502/503/504. |
| `SEMANTIC_SYNC_RETRY_BASE_DELAY_MS` | no | `21000` | Exponential backoff base; `Retry-After` wins when larger. |
| `SEMANTIC_QUERY_COOLDOWN_MS` | no | `60000` | After a query-embedding 429, public search is lexical-only for this long. |

Never put these in the client build or commit real values.

## Deployment steps

1. In Atlas: create a free/shared cluster in the MiniBazaar
   project, a database user with read/write on `minibazaar`, and
   network access for Render egress (or `0.0.0.0/0` with a strong
   password — Render free tier has no static egress IP).
2. In Atlas → AI Model APIs, create a Voyage model API key.
3. Set `VOYAGE_API_KEY` and `MONGODB_URI` on the Render service
   (`minibazaar-server`); `render.yaml` already declares the names.
   Redeploy the server.
4. Sync embeddings (creates the collection + vector index; index
   builds asynchronously). Sync runs as a **background job** —
   Voyage's no-payment tier (3 RPM / 10K TPM, even with free
   tokens) means ~150 listings take several minutes of paced
   batches, far beyond an HTTP timeout:

   ```bash
   # Start (202; alreadyRunning:true if a job is in flight)
   curl -X POST https://<server>/api/admin/semantic-search/sync \
     -H "x-admin-token: $ADMIN_TOKEN"
   # Poll until status is "succeeded" or "failed"
   curl https://<server>/api/admin/semantic-search/sync/status \
     -H "x-admin-token: $ADMIN_TOKEN"
   ```

   Status reports `startedAt/finishedAt`, live `progress`
   (`phase/total/changed/embedded/batchesCompleted/batchesTotal`),
   the final `result` (`total/embedded/unchanged/deleted/index`),
   or a sanitized `diagnostic` on failure. Or locally with the
   same env: `npm run sync:semantic --workspace=server` (progress
   to stderr). Sync is incremental (content-hash skip; batches
   already stored survive a later failure) and prunes removed
   apps; re-run after bulk catalog edits.
5. Verify: `GET /api/apps?search=مدیریت گروه` should return
   `search.mode: "hybrid"` once the index is ready; before that it
   returns lexical results with `mode: "lexical"`.

## Cost/rate guardrails

- **No-payment Voyage limits (3 RPM / 10K TPM)** apply even though
  the 200M free tokens cover cost; the 429 message asks for a
  payment method to unlock standard limits. Defaults therefore
  pace sync batches ≥21s apart, cap each request at 12 listings /
  7,000 chars of capped trilingual text (≤2,400 chars/listing),
  and retry 429s with exponential backoff honoring `Retry-After`.
  Only raise `SEMANTIC_SYNC_*` pacing after adding a payment
  method. A full ~150-listing sync takes roughly 5–10 minutes.
- Query embeddings are cached 60s per exact query (service cache +
  app-list cache) and capped at 300 uncached semantic
  queries/IP/hour. During a sync, and for
  `SEMANTIC_QUERY_COOLDOWN_MS` after a query 429, public search is
  lexical-only instead of competing for the 3 RPM budget; any
  provider failure likewise falls back to lexical. Catalog sync
  embeds only changed listings.
- Rollback: unset `VOYAGE_API_KEY` or `MONGODB_URI` and redeploy —
  search returns to pure lexical with no data loss.
