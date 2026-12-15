# MongoDB primary backup, retention, diagnostics (15 Dec 2026 audit fixes)

The 15 Dec 2026 audit found the MongoDB primary had **no current-data
backup**: `replica_*` is the frozen pre-cutover import source and
PostgreSQL is a stale rollback target. This document describes the
$0 backup that now runs inside the existing Atlas M0 database, plus
event retention, diagnostics and the transaction self-test. Service
code: `server/src/mongo-primary.ts` (`MongoPrimaryService`), tests:
`server/src/mongo-backup.test.ts`.

## What the backup is — and is not

- **Is:** a verified snapshot copy of all 26 primary tables plus
  `_sequences` and `_primary_meta`, stored in the same database as
  `backup__docs` (one wrapped document per source document, tagged
  `_backup: { runId, table }`, original BSON types preserved) with a
  manifest in `backup__meta` (run id, state, timestamps, consistency
  mode, per-table row counts + checksums, total rows). Manifests and
  every status/log surface carry counts/checksums only — never row
  data, emails, payment references or secrets.
- **Protects against:** accidental deletes, bad imports/refreshes,
  application bugs that corrupt or drop rows, a bad deploy writing
  junk. Restore is one admin call under maintenance freeze.
- **Does not protect against:** Atlas cluster/database loss,
  account compromise, or deletion of the whole database — primary
  and backups share one M0 cluster. That gap is covered by the
  off-cluster copy below: a daily snapshot into the existing
  PostgreSQL (independent provider, $0), verified against the
  snapshot. A paid Atlas backup tier remains an optional upgrade;
  the $500 Inspire credits cover a future tier, no payment method is
  on file, and nothing here starts billing.
- **Not included:** `app_embeddings` (regenerable — re-run semantic
  sync after a restore) and `replica_*` (frozen import source,
  superseded by these backups). PostgreSQL is never written by a
  backup, so the rollback target is untouched.
- **Size:** ~4,900 documents per run at audit scale; keeping 7
  verified runs is ~35k small documents, well inside M0's 512 MB.
  Watch `backup.documents` in diagnostics as event tables grow.

## Consistency semantics

- With a transaction runner (production `createMongoPrimary`), all
  tables are read inside one snapshot-read transaction: the copy is
  a single point in time (`consistency: "snapshot"` in the manifest).
- If the snapshot read fails (e.g. transaction lifetime on a slow
  cluster), the backup falls back to per-table reads and the
  manifest says `per-table-fallback`. Per-table copies can skew
  across tables under live writes (a payment copied without its
  later state, an event row without its app update). Daily backups
  accept this; run under `MAINTENANCE_MODE=1` when an exact
  cross-table snapshot matters.
- A run is marked `verified` only after the copies are read back
  and every table's count + checksum matches the manifest. A failed
  run's partial copies are deleted immediately (they hold the same
  PII as the primary) and never displace older verified runs.
- Retention runs after each successful backup: newest `keep`
  verified runs stay (default **7**, allowed 1–30), older verified
  runs' documents + manifests are deleted. Concurrent runs are
  refused (in-process flag + fresh `running` manifest check); a
  `running` manifest older than 30 minutes is treated as abandoned,
  its partial copies dropped, and the new backup proceeds.

## Admin endpoints

Registered in `server/src/app.ts` beside the other
`/api/admin/mongodb-primary/*` routes, all behind `adminGuard`
(responses carry counts/checksums only):

- `POST /api/admin/mongodb-primary/backup` — create + verify a
  backup (`{ "keep": 7 }` optional).
- `GET /api/admin/mongodb-primary/backup/status`
- `POST /api/admin/mongodb-primary/backup/verify` — `{ "runId": "..." }`
- `POST /api/admin/mongodb-primary/backup/restore` —
  `{ "runId": "...", "confirm": "restore-mongo-backup:<runId>" }`,
  maintenance freeze required.
- `POST /api/admin/mongodb-primary/off-cluster-copy` —
  `{ "confirm": "off-cluster-copy-mongo-to-pg" }`: starts the
  off-cluster copy as an async job and returns `202` with a
  `jobId` (or the already-running job). The job snapshot-reads
  Mongo (transaction when available, labelled fallback otherwise),
  upserts + delete-syncs into PostgreSQL in one PG transaction
  (batched multi-row statements — the first live run timed out at
  the client's 180s abort with one INSERT per row), and verifies
  PG read-back counts/checksums against the snapshot. Before
  writing, the PG target schema is synced additively
  (`CREATE TABLE`/`ADD COLUMN IF NOT EXISTS` with curated
  defaults — PG migrations do not run while Mongo is primary,
  so columns added after cutover, e.g. `reviews.user_id`, would
  otherwise fail the copy; existing PG rows are preserved).
  No
  maintenance freeze (copy, not a rollback flip; live writes
  after the snapshot land in the next daily copy). This keeps the
  PostgreSQL rollback target current instead of stale.
- `GET /api/admin/mongodb-primary/off-cluster-copy/status` — job
  state `idle|running|verified|failed` with counts only. Job
  state is in-memory: after a restart it reports `idle`, so a
  vanished job is an unknown outcome — re-run (idempotent).
- `POST /api/admin/mongodb-primary/retention` — dry-run by default;
  delete needs `{ "dryRun": false, "confirm": "prune-mongo-event-retention" }`.
- `GET /api/admin/mongodb-primary/diagnostics`
- `POST /api/admin/mongodb-primary/transaction-self-test`

`reverse-sync`, forced `import`, and backup `restore` refuse
without the maintenance freeze (`MAINTENANCE_MODE=1`); the API and
`mongo-cutover.ts` CLI both pass `maintenanceConfirmed` from config.

## Daily cron (parent sets this up after deploy)

Once the endpoints above are deployed, schedule **daily**:

1. `POST /api/admin/mongodb-primary/backup` with header
   `x-admin-token: <ADMIN_TOKEN>` and body `{}` (keep = 7). Or run
   `ADMIN_TOKEN=... node scripts/mongo-backup.mjs` — same call,
   prints counts only, exits non-zero if not verified. The token
   comes from the repo `.admin-token` / Render env, is sent only as
   the header, and is never logged or pasted into chat.
2. `GET /api/admin/mongodb-primary/backup/status` (or
   `scripts/mongo-backup.mjs --status`): alert if
   `latestVerified.finishedAt` is older than 26 hours or the newest
   run state is `failed`.
3. Render free tier sleeps: allow ~3 minutes for the first request,
   retry **once** after 60s on timeout/502, never run two backups
   in parallel (the service refuses, but retries just add noise).
   A quiet hour (e.g. ~03:10 Tehran) keeps snapshot reads fast.

Daily after the backup: `scripts/mongo-backup.mjs
--off-cluster-copy` (same admin-token handling; starts the job,
polls status every 5s for up to 15 minutes, non-zero exit when
the copy does not verify or the job vanishes). Weekly: `POST .../backup/verify` for the latest run
(`scripts/mongo-backup.mjs --verify=<runId>`) and a retention
dry-run (`scripts/mongo-backup.mjs --retention-dry-run`) reviewed
before any actual prune. Do **not** schedule restore drills against
production — restore is destructive; verify + diagnostics are the
drill. A real restore happens only in a deliberate maintenance
window (below).

## Restore runbook

1. Deploy/restart with `DB_MODE=mongo` + `MAINTENANCE_MODE=1`
   (admin endpoints stay up, public writes freeze).
2. `GET .../backup/status`, pick the run, `POST .../backup/verify`
   with `{ "runId": "..." }` — require `verified: true`.
3. `POST .../backup/restore` with
   `{ "runId": "...", "confirm": "restore-mongo-backup:<runId>" }`.
   The service re-verifies, takes a safety backup of the current
   (damaged) primary first — retention skipped, so it can never
   prune the run being restored — replaces tables, then
   `_sequences`, then `_primary_meta`, repairs sequences, and
   verifies counts/checksums. It is not atomic across tables; if it
   fails mid-restore, re-run the same restore (idempotent) or
   restore the safety backup.
4. Re-run semantic sync (embeddings are not in the backup), smoke
   test catalog/detail/search, then remove `MAINTENANCE_MODE` and
   redeploy/restart — the restart also clears in-process caches
   that may hold pre-restore data.

## Event retention

`pruneEventRetention()` is **dry-run by default**; deleting needs
`dryRun: false` + `confirm: "prune-mongo-event-retention"`.

- Default policy: `security_scans` only — rows older than **180
  days** beyond the newest **20 per app** are eligible; the latest
  scan per app is always preserved (enforced minimum 1), because it
  drives last-checked / green-check context. The user-visible
  "checked N times" count becomes the retained count, not lifetime
  — honest, but expect it to drop after the first prune.
- `app_views`, `app_clicks`, `scam_checks`, `discovery_events` are
  opt-in per call (`policies: { app_views: { maxAgeDays: 365,
  keepLatestPerGroup: 0 } }`, `false` disables a table). Their
  lifetime totals feed view/click/check counters, so pruning lowers
  those totals — decide per table, with a dry-run first.
- Configurable per table: `maxAgeDays`, `keepLatestPerGroup`,
  `maxRows` (newest-N cap; keep-latest may exceed it). Rows with
  missing/unparseable timestamps are never deleted.
- Recommended cadence: weekly dry-run report; actual prune manually
  approved, at most monthly, after a fresh verified backup exists.
  Never run against production without that sequence.

## Diagnostics

`GET .../diagnostics` returns counts/names only: primary status
(incl. unwrapped `_primary_meta.totalRows`), every collection with
kind (`primary`/`replica`/`backup`/`embeddings`/…) and document
count, per-table expected vs actual index counts + names (actual is
`null` where the driver surface is unavailable), identity sequences
with current max id and a `lagging` flag, embeddings count + Atlas
search-index state (`null` when unavailable), replica manifest
summary, and backup run/document summary. This closes the audit's
observability gap without exposing row data.

## Transaction self-test

`POST .../transaction-self-test` proves multi-document transactions
on the real cluster with zero product impact: it upserts a dedicated
`_tx_selftest` document inside a transaction and aborts (must roll
back), upserts again and commits (must be visible), then deletes
it. Upserts keep the callback idempotent under driver retries; a
leftover from a crashed run self-cleans on the next run. Run it
once after deploy (audit runbook step 6) and after any Atlas tier /
topology change. Expected: `{ ok: true, rollbackVerified: true,
commitVerified: true, cleanedUp: true }`.
