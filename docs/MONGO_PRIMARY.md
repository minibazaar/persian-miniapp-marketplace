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
  SQL↔Mongo parity verification, reverse-sync Mongo→PostgreSQL, plus
  current-data backup/restore, event retention, diagnostics and the
  transaction self-test (`docs/MONGO_BACKUP.md`).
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
| `MAINTENANCE_MODE` | `1` or `true` freezes the API for cutover: every API request returns 503 maintenance except `GET /api/health` and admin endpoints under `/api/admin/` (admin guard still applies). Public writes and Telegram/Stripe/PayPal webhooks therefore cannot write; providers retry webhooks after the freeze. Startup bot re-verification (which appends `security_scans`) and PG boot seeding are also skipped. |

`render.yaml` declares
`DB_MODE`/`MAINTENANCE_MODE`/`DATABASE_URL`/`MONGODB_URI` as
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
  The service refuses unless the caller asserts the maintenance
  freeze (`maintenanceConfirmed`, wired from `config.maintenanceMode`);
  force-overwriting a live primary via import requires the same.
- Backup / retention / diagnostics / transaction self-test endpoints
  (`/backup`, `/backup/status`, `/backup/verify`, `/backup/restore`,
  `/retention`, `/diagnostics`, `/transaction-self-test`) — see
  `docs/MONGO_BACKUP.md` for endpoints, cron and restore runbook,
  daily-cron instructions and the restore runbook.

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

Preconditions: `MONGODB_URI` + `DATABASE_URL` present in Render env;
Atlas cluster reachable from Render. Exact parity requires a write
freeze: live traffic (and the startup bot sweep) appends rows such as
`security_scans` during replication/import, so an unfrozen final sync
can verify cleanly and still mismatch parity seconds later.

1. Deploy this code to Render with `DB_MODE=pg` and
   `MAINTENANCE_MODE=1` in the same env save/deploy. Verify
   `GET /api/health` is 200, a public catalog request is 503
   maintenance, and an admin status request works only with the admin
   token. PostgreSQL is still primary, but public traffic and
   webhooks can no longer write.
2. Run a final SQL→Mongo replication
   (`POST /api/admin/mongodb-replication/run`, wait for `verified`).
3. Import the replica into primary collections
   (`POST /api/admin/mongodb-primary/import` with
   `{ "mode": "refresh" }`, or `initial` when primary is empty).
   Require `verified: true`.
4. Run parity (`POST /api/admin/mongodb-primary/parity`).
   Require `match: true` for every table. **Do not flip on mismatch.**
   If parity mismatches, stay in `DB_MODE=pg` + maintenance, diagnose,
   and repeat steps 2–4; do not unfreeze between attempts.
5. Immediately, in one Render env save/deploy, set `DB_MODE=mongo`
   and remove `MAINTENANCE_MODE` (or set it to `0`). Do not deploy
   Mongo primary while maintenance is still on unless deliberately
   extending the freeze, and do not unfreeze PostgreSQL after exact
   parity has been established.
6. Smoke test: health/catalog, app detail, lexical + semantic
   search, auth/session, a submission/payment-safe read path, admin
   stats/KPIs, slot availability, reviews. Watch Render logs for
   `MongoDB primary database (DB_MODE=mongo)` and Atlas metrics.
   Confirm transactions work on the real cluster with
   `POST /api/admin/mongodb-primary/transaction-self-test` (dedicated
   `_tx_selftest` document, rollback + commit + cleanup, no product
   data) — multi-document transactions are the one behaviour the
   fake cannot prove against Atlas M0.
7. Keep PostgreSQL untouched as the rollback target. Daily
   SQL→Mongo replication auto-disables in mongo mode (the endpoint
   reports disabled; `replicate:mongo` CLI refuses). Semantic sync
   keeps working and reads the Mongo primary.
8. Monitor Atlas M0 limits (below) for the first days.

## Rollback

- **Abort before the flip:** while still `DB_MODE=pg` +
  `MAINTENANCE_MODE=1`, simply remove/disable maintenance and
  redeploy. PostgreSQL remained primary throughout; the imported
  Mongo primary is inert and can be refreshed on the next attempt.
- **Before any Mongo-primary writes matter:** set `DB_MODE=pg` and
  remove/disable `MAINTENANCE_MODE` in the same env save/deploy.
  PostgreSQL still holds the pre-cutover state.
- **After Mongo-primary writes:** first deploy `DB_MODE=mongo` +
  `MAINTENANCE_MODE=1` to freeze writes while admin endpoints remain
  available. Then reverse-sync
  (`POST /api/admin/mongodb-primary/reverse-sync` with the confirm
  string, or the CLI). It upserts every Mongo row into PostgreSQL by
  primary key, deletes PostgreSQL rows whose PKs no longer exist in
  Mongo, resets PG identity sequences, and returns a parity result —
  require `parity.match: true`. Then set `DB_MODE=pg` and
  remove/disable maintenance in the same env save/deploy. There is
  no SQLite rollback target: reverse-sync is PostgreSQL-only, and
  rolling back to SQLite would lose Mongo-primary writes.

## Atlas M0 limits and risks

- Free M0: 512 MB storage, shared vCPU/RAM, connection and throughput
  caps, no point-in-time backup. Current-data backup is the
  service-level snapshot in `docs/MONGO_BACKUP.md` (daily, keep 7
  verified, same cluster — protects against deletes/bad writes, not
  cluster loss). Event tables (`security_scans` above all, plus
  `app_views`, `app_clicks`, `discovery_events`, `scam_checks`) are
  the growth risk; retention pruning is dry-run-first and preserves
  the latest scan per app (`docs/MONGO_BACKUP.md`).
- Network access is `0.0.0.0/0` because Render egress IPs are
  dynamic. The database user is read/write scoped to the `minibazaar`
  database only. Narrow the allowlist if static egress becomes
  available; rotate the database password if it ever leaks.
- Replica + primary + embeddings + backups share one
  database/cluster: a cluster outage affects all of them together.
  PostgreSQL (kept current only by reverse-sync under freeze) is the
  independent fallback; a paid Atlas tier or off-cluster export is
  the upgrade if cluster-loss risk must be covered.
- `$500` MongoDB Inspire credits (activated 15 Dec 2026, expire
  15 Dec 2027) cover a future paid tier if M0 limits bite; no payment
  method is on file, so nothing can silently start billing.
