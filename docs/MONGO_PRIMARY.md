# MongoDB primary database (DB_MODE=mongo)

MongoDB Atlas can be the **real primary read/write database** for
MiniBazaar. This document is the architecture note + cutover/rollback
runbook. Phase 1 (verified replica) is `docs/MONGO_REPLICATION.md`;
semantic search is `docs/SEMANTIC_SEARCH.md`.

**Default behaviour is unchanged.** Without `DB_MODE=mongo` the server
runs on PostgreSQL (`DB_MODE=pg`, production today) or SQLite exactly
as before. Nothing flips production by itself: cutover is an explicit
operator sequence below.

## Architecture

- `server/src/mongo-db.ts` — `MongoDb` adapter implementing the shared
  `Db` interface (`query/get/run/exec/transaction/close`). The store
  and auth layers keep writing the same bounded SQLite-flavoured SQL;
  the adapter compiles it to native MongoDB operations. Anything
  outside the supported grammar throws `UnsupportedSqlError` loudly —
  a query is never silently mistranslated.
- `server/src/mongo-schema.ts` — table/column/index metadata mirroring
  `schema.ts` (PG layout + migrated columns). A drift test fails when
  `schema.ts` changes without updating this file.
- `server/src/mongo-primary.ts` — import from the verified replica,
  SQL↔Mongo parity verification, reverse-sync Mongo→PostgreSQL.
- `server/src/mongo-fake.ts` — in-memory fake of the narrow MongoDB
  surface for tests (no mongod binary download). It enforces
  unique/sparse indexes and transaction rollback.

Primary collections are clean table-named collections (`apps`,
`payments`, `users`, … — all 26 tables), plus two internal ones:

- `_sequences` — per-table identity counters, allocated with atomic
  `$inc`. Explicit imported ids bump the sequence; ids burned by a
  rolled-back transaction are acceptable (same as PG identity).
- `_primary_meta` — one document (`_id: "primary"`) recording import
  state and, after the first `DB_MODE=mongo` server boot, `live: true`
  with `firstLiveAt`. A live primary refuses replica re-import unless
  forced with an explicit confirmation string.

Documents carry fields named exactly like SQL columns, with correct
BSON types (Int32/Long/Double/string/null), a deterministic `_id`
derived from table + primary key (same formula as the replica), PK
unique indexes, unique-column indexes (sparse for nullable uniques so
many NULLs are allowed — nulls are stored as missing fields and read
back as `null`), and every schema index. Reads fill the complete row
shape from metadata defaults/nulls. `changes` is matched-count
semantics (conditional state transitions like payment
pending→paid report 1/0 exactly as SQL), and `lastInsertRowid`
returns the allocated identity id.

Transactions use MongoDB sessions with `withTransaction`
(snapshot read concern, majority write concern) on the Atlas replica
set. The store's payment settlement/refund, subscription, report
confirmation, submission approval, seeding and auth account-merge
transactions run inside them.

### Supported SQL subset

SELECT (`*`, columns, `lower(col)`, COUNT/COUNT DISTINCT/AVG/SUM/
MIN/MAX, `SUM(CASE WHEN … THEN 1 ELSE 0 END)` with optional
`COALESCE(…,0)`), single table + alias, WHERE with AND/OR/parentheses,
comparisons vs params/literals/NULL/columns, `IS [NOT] NULL`
(including `? IS NOT NULL` identity patterns), `[NOT] IN` lists,
`GROUP BY` column/`lower(col)`, `ORDER BY`, `LIMIT`/`OFFSET`;
INSERT [OR IGNORE] with explicit columns and
`ON CONFLICT(col) DO UPDATE` (`EXCLUDED.col`, `col + n`); UPDATE from
param/literal/NULL/column/`col ± value`; DELETE; `exec` DDL
(CREATE TABLE/INDEX ensures collections+indexes, ALTER ADD COLUMN is a
no-op when the column is in metadata, otherwise loud);
`PRAGMA table_info` from metadata.

Joins, correlated subqueries and EXISTS were refactored in `store.ts`
into simple queries plus JavaScript aggregation (app review
aggregates, analytics windows, admin KPIs incl. Trusted Discovery
Rate, slot reservations, app-report names, scam-warning counts, review
helpful counts). Behaviour is identical on SQLite/PostgreSQL/MongoDB
and covered by the existing test suite.

Known semantic notes:

- MongoDB `$toLower` is Unicode-aware; SQLite `lower()` is ASCII-only
  (PostgreSQL is Unicode-aware). Usernames are ASCII, so risk is low.
- String ordering is binary: correct for ISO timestamps and ASCII
  slugs; no locale collation is promised for Persian text ordering.
- Aggregate without GROUP BY returns one row on empty input
  (COUNT 0, AVG/MIN/MAX null), matching SQL.
- No continuous dual-write/shadow mode: ordering and failure
  semantics make dual-write riskier than a short final-sync cutover
  with parity gates and reverse-sync rollback (below).

## Environment

| Variable | Meaning |
|---|---|
| `DB_MODE` | `sqlite` (default), `pg`, or `mongo`. Unknown non-empty values throw at startup — a typo must never silently become SQLite. |
| `MONGODB_URI` | Required for `DB_MODE=mongo` (fails closed when missing; no SQLite fallback). Never log or commit it. |
| `MONGODB_DATABASE` | Default `minibazaar`. Primary, replica and `app_embeddings` collections share it. |
| `DATABASE_URL` | PostgreSQL. Keep set during/after cutover: parity and reverse-sync use it even in mongo mode. |
| `MONGODB_REPLICA_PREFIX` | Default `replica_`. |

`render.yaml` declares `DB_MODE`/`DATABASE_URL`/`MONGODB_URI` as
`sync: false` (values live in the Render dashboard only) and
`MONGODB_DATABASE=minibazaar`. It does **not** set production
`DB_MODE=mongo`.

## Admin endpoints (admin-token guarded)

Responses carry counts/checksums only, never row data.

- `GET  /api/admin/mongodb-primary/status`
- `POST /api/admin/mongodb-primary/import` — body
  `{ "mode": "initial" | "refresh", "force": false, "confirm": "…" }`.
  Initial refuses non-empty primary collections. Refresh over a live
  primary requires `force: true` and
  `confirm: "overwrite-live-mongo-primary"`.
- `POST /api/admin/mongodb-primary/parity` — per-table counts +
  checksums, SQL vs Mongo.
- `POST /api/admin/mongodb-primary/reverse-sync` — body
  `{ "confirm": "reverse-sync-mongo-to-pg" }`. PostgreSQL target only.

CLI equivalents (same env vars, no deploy/env changes):

```bash
npm run mongo:primary --workspace=server -- status
npm run mongo:primary --workspace=server -- import --refresh
npm run mongo:primary --workspace=server -- parity
npm run mongo:primary --workspace=server -- reverse-sync --confirm=reverse-sync-mongo-to-pg
```

Import verifies, before writing anything: replica manifest exists and
`verified: true`; per-table counts match the manifest; every replica
document's checksum recomputes from stored data + column types; every
`_id` matches the deterministic derivation; no unknown columns.
Missing migrated columns are filled with defaults/nulls. After
writing, primary counts and checksum sets are read back and verified,
sequences are set to max imported ids, and `_primary_meta` records
the import (`live: false` until the first mongo-mode server boot).

## Cutover runbook

Preconditions: this code deployed and healthy with `DB_MODE=pg`;
`MONGODB_URI` + `DATABASE_URL` present in Render env; Atlas cluster
reachable from Render.

1. Verify the pg-mode deploy is healthy (catalog, app detail, admin).
2. Run a final SQL→Mongo replication
   (`POST /api/admin/mongodb-replication/run`, wait for `verified`).
3. Import the replica into primary collections
   (`POST /api/admin/mongodb-primary/import` with
   `{ "mode": "refresh" }`, or `initial` when primary is empty).
   Require `verified: true`.
4. Run parity (`POST /api/admin/mongodb-primary/parity`).
   Require `match: true` for every table. **Do not flip on mismatch.**
5. Immediately set Render `DB_MODE=mongo` and redeploy/restart.
   Steps 2–5 back-to-back minimize the cutover gap: writes landing in
   PostgreSQL between the final replication and the flip exist only
   in PostgreSQL unless reconciled (parity after the flip will show
   them; reverse-sync would overwrite them — reconcile manually if
   the gap was not near-zero).
6. Smoke test: health/catalog, app detail, lexical + semantic
   search, auth/session, a submission/payment-safe read path, admin
   stats/KPIs, slot availability, reviews. Watch Render logs for
   `MongoDB primary database (DB_MODE=mongo)` and Atlas metrics.
   Confirm a transaction-backed flow works on the real cluster
   (e.g. admin report confirm or a test payment state transition) —
   multi-document transactions are the one behaviour the fake cannot
   prove against Atlas M0.
7. Keep PostgreSQL untouched as the rollback target. Daily
   SQL→Mongo replication auto-disables in mongo mode (the endpoint
   reports disabled; `replicate:mongo` CLI refuses). Semantic sync
   keeps working and reads the Mongo primary.
8. Monitor Atlas M0 limits (below) for the first days.

## Rollback

- **Before any Mongo-primary writes matter:** set `DB_MODE=pg`,
  redeploy. PostgreSQL still holds the pre-cutover state.
- **After Mongo-primary writes:** first reverse-sync
  (`POST /api/admin/mongodb-primary/reverse-sync` with the confirm
  string, or the CLI). It upserts every Mongo row into PostgreSQL by
  primary key, deletes PostgreSQL rows whose PKs no longer exist in
  Mongo, resets PG identity sequences, and returns a parity result —
  require `parity.match: true`. Then set `DB_MODE=pg` and redeploy.
  Writes that land in Mongo *during* reverse-sync are not captured;
  flip immediately after, or re-run reverse-sync. There is no
  SQLite rollback target: reverse-sync is PostgreSQL-only, and
  rolling back to SQLite would lose Mongo-primary writes.

## Atlas M0 limits and risks

- Free M0: 512 MB storage, shared vCPU/RAM, connection and throughput
  caps, no point-in-time backup. The catalog-scale dataset (thousands
  of rows) fits comfortably; event tables (`app_views`, `app_clicks`,
  `discovery_events`, `scam_checks`) are the growth risk — monitor
  storage and consider rollups/retention before they dominate.
- Network access is `0.0.0.0/0` because Render egress IPs are
  dynamic. The database user is read/write scoped to the `minibazaar`
  database only. Narrow the allowlist if static egress becomes
  available; rotate the database password if it ever leaks.
- Replica + primary + embeddings share one database/cluster: a
  cluster outage affects primary, backup copy and semantic search
  together. PostgreSQL retention during the initial period is the
  independent fallback.
- `$500` MongoDB Inspire credits (activated 15 Dec 2026, expire
  15 Dec 2027) cover a future paid tier if M0 limits bite; no payment
  method is on file, so nothing can silently start billing.
