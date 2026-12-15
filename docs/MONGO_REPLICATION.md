# MongoDB replica of the primary database (phase 1)

Verified copy of **all** MiniBazaar site data in MongoDB Atlas.
While `DB_MODE` is `sqlite`/`pg`, the SQL database stays authoritative
for every read and write and nothing in the app reads the replica.
The replica is the import source for the MongoDB primary migration —
see `docs/MONGO_PRIMARY.md` for the adapter, cutover and rollback
runbook. In `DB_MODE=mongo` this SQL→Mongo replication is disabled
(Mongo is primary; use reverse-sync for rollback).

## What gets copied

Every user table found in the primary database at run time
(dynamic inventory, so new tables are included automatically).
At the time of writing that is 26 tables:

`apps`, `submissions`, `reviews`, `review_helpful`, `scam_reports`,
`scam_report_submissions`, `scam_checks`, `payments`, `audit_orders`,
`subscriptions`, `dev_subscriptions`, `stripe_events`,
`security_scans`, `trust_counters`, `store_meta`, `users`,
`sessions`, `magic_tokens`, `user_wishlist`, `user_recent_views`,
`app_reports`, `user_developer_follows`, `app_views`, `app_clicks`,
`discovery_events`, `app_upvotes`.

Each table lands in collection `replica_<table>` in the
`MONGODB_DATABASE` database (default `minibazaar`, alongside the
semantic-search `app_embeddings` collection). A run manifest
(counts/checksums only) is written to `replica__meta`
(`_id: "latest"` plus one doc per run id) **only after every table
verifies**.

Document shape:

```jsonc
{
  "_id": "<sha256 of table + primary key>",   // stable across runs
  "data": { /* row, BSON types from source column types:
               Int32/Long/Double/Decimal128/Binary/Date/string/bool/null */ },
  "_replica": {
    "version": 1,
    "table": "apps",
    "primaryKey": { "id": 1 },
    "columnTypes": { "id": "integer", "slug": "text", "...": "..." },
    "rowChecksum": "<sha256>",
    "sourceMode": "pg",
    "runId": "<uuid>",
    "replicatedAt": "<snapshot time>"
  }
}
```

Tables without a primary key (none today) use row-content identity
plus an occurrence index, so exact duplicates still replicate.

## How a run works

1. **Snapshot read** — one transaction on the primary. PostgreSQL:
   `REPEATABLE READ READ ONLY` on a dedicated client, so live writes
   continue and are simply not in this copy. SQLite: rows are
   collected inside the read transaction; Mongo writes happen after
   it closes.
2. **Write** — idempotent `replaceOne` upserts in batches
   (`MONGODB_REPLICA_BATCH_SIZE`, default 500), then stale managed
   documents (rows deleted from the primary) are pruned per table.
   Foreign documents without `_replica` metadata are never touched.
3. **Verify** — each collection is read back; row checksums are
   recomputed from the stored `data` (the stored checksum field is
   not trusted) and compared with the source count + table checksum
   (SHA-256 over the schema fingerprint and sorted row checksums).
   Any mismatch fails the run and no manifest is written.
4. **Report** — per-table source/replica counts, deleted-stale
   counts and checksums. Row data and connection strings never
   appear in responses or logs; diagnostics are sanitized.

A failure mid-run can leave earlier tables updated; re-running is
idempotent and converges. Concurrent primary writes after the
snapshot are picked up by the next run — schedule runs (or run after
bulk edits) to keep the replica fresh. It is a point-in-time copy,
not continuous replication.

## Environment variables (server only)

| Var | Required | Default | Notes |
| --- | --- | --- | --- |
| `MONGODB_URI` | yes | — | Same Atlas user as semantic search (read/write on `minibazaar`). Without it the endpoints return 503 and the site is unaffected. |
| `MONGODB_DATABASE` | no | `minibazaar` | Replica collections live beside `app_embeddings`. |
| `MONGODB_REPLICA_PREFIX` | no | `replica_` | Collection prefix; manifest is `<prefix>_meta`. |
| `MONGODB_REPLICA_BATCH_SIZE` | no | `500` | Rows per read/write batch (1–2000). |

No Voyage key is needed for replication.

## Run it

Admin-only background job (same pattern as semantic sync):

```bash
# Start (202; alreadyRunning:true if a job is in flight)
curl -X POST https://<server>/api/admin/mongodb-replication/run \
  -H "x-admin-token: <ADMIN_TOKEN>"
# Poll until status is "succeeded" or "failed"
curl https://<server>/api/admin/mongodb-replication/status \
  -H "x-admin-token: <ADMIN_TOKEN>"
```

Status reports `startedAt/finishedAt`, live `progress`
(`phase/tablesTotal/tablesCompleted/currentTable/rowsRead/rowsWritten`),
the final `result` (per-table counts + checksums, `verified`), or a
sanitized `diagnostic` on failure.

Or locally with the same env (progress to stderr, result JSON to
stdout; the CLI never boot-seeds a fresh primary):

```bash
npm run replicate:mongo --workspace=server
```

## Safety / rollback

- Primary reads/writes are untouched; disabling is unsetting
  `MONGODB_URI` (semantic search also stops) or simply not running
  the job. Replica collections can be dropped in Atlas at any time
  with zero site impact.
- The replica contains **sensitive data** (user emails, password
  hashes, session/magic-token hashes, payment references) exactly
  because it is a full copy. Keep the Atlas DB user scoped to the
  `minibazaar` database, keep network access as narrow as Render
  egress allows, and never expose replica collections through any
  public API.
- Atlas free-tier storage (512 MB on M0) is shared with embeddings;
  watch `app_views`/`app_clicks`/`discovery_events` growth.
- A future primary cutover still needs dual-write/shadow-read
  testing and a rollback plan; this phase only proves the copy.
