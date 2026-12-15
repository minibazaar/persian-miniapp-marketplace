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
   builds asynchronously, usually under a few minutes):

   ```bash
   curl -X POST https://<server>/api/admin/semantic-search/sync \
     -H "x-admin-token: <ADMIN_TOKEN>"
   ```

   Or locally with the same env: `npm run sync:semantic --workspace=server`.
   Sync is incremental (content-hash skip) and prunes removed apps;
   re-run after bulk catalog edits. Response reports
   `total/embedded/unchanged/deleted/index`.
5. Verify: `GET /api/apps?search=مدیریت گروه` should return
   `search.mode: "hybrid"` once the index is ready; before that it
   returns lexical results with `mode: "lexical"`.

## Cost/rate guardrails

- Query embeddings are cached 60s per exact query (app-list cache)
  and capped at 300 uncached semantic queries/IP/hour; beyond that,
  lexical fallback. Catalog sync embeds only changed listings.
- Rollback: unset `VOYAGE_API_KEY` or `MONGODB_URI` and redeploy —
  search returns to pure lexical with no data loss.
