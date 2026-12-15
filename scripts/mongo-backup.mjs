#!/usr/bin/env node
/**
 * Daily MongoDB-primary backup trigger (docs/MONGO_BACKUP.md).
 *
 * Calls the admin backup endpoint on the deployed server; the
 * snapshot itself is taken server-side into backup__meta/backup__docs
 * in the existing Atlas database. This script never sees row data —
 * the endpoint returns counts/checksums only — and never prints the
 * admin token.
 *
 * Usage:
 *   ADMIN_TOKEN=... node scripts/mongo-backup.mjs            # run backup
 *   ADMIN_TOKEN=... node scripts/mongo-backup.mjs --status   # latest runs
 *   ADMIN_TOKEN=... node scripts/mongo-backup.mjs --verify=<runId>
 *   ADMIN_TOKEN=... node scripts/mongo-backup.mjs --retention-dry-run
 *
 * Env:
 *   MINIBAZAAR_API_URL  default https://minibazaar-server.onrender.com
 *   ADMIN_TOKEN         required (same value as the server's)
 *   BACKUP_KEEP         verified runs to retain (default: server default 7)
 *
 * Exit code is non-zero when the backup is not verified, when the
 * latest verified backup is older than 26h (--status), or on any
 * HTTP/network error — so a cron wrapper can alert on failure.
 * Render free tier sleeps: the first request may take ~1 minute.
 */
const baseUrl = (process.env.MINIBAZAAR_API_URL ?? 'https://minibazaar-server.onrender.com')
  .replace(/\/+$/, '');
const adminToken = (process.env.ADMIN_TOKEN ?? '').trim();
if (!adminToken) {
  console.error('ADMIN_TOKEN env var is required (value is never printed).');
  process.exit(2);
}
const args = process.argv.slice(2);
const headers = { 'x-admin-token': adminToken, 'content-type': 'application/json' };

async function call(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error body: report status only, never echo bodies */
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${path} ${json?.error ?? ''}`.trim());
  }
  return json;
}

function summarize(run) {
  if (!run) return 'none';
  return `${run.runId} state=${run.state} verified=${run.verified} rows=${run.totalRows} ` +
    `consistency=${run.consistency ?? '-'} finished=${run.finishedAt ?? '-'}`;
}

try {
  if (args.includes('--status')) {
    const status = await call('GET', '/api/admin/mongodb-primary/backup/status');
    console.log(`latest verified: ${summarize(status.latestVerified)}`);
    for (const run of (status.runs ?? []).slice(0, 10)) console.log(`  ${summarize(run)}`);
    const finished = status.latestVerified?.finishedAt
      ? Date.parse(status.latestVerified.finishedAt)
      : NaN;
    if (!Number.isFinite(finished) || Date.now() - finished > 26 * 60 * 60 * 1000) {
      console.error('STALE: no verified backup within the last 26 hours.');
      process.exit(1);
    }
  } else if (args.some((arg) => arg.startsWith('--verify='))) {
    const runId = args.find((arg) => arg.startsWith('--verify=')).slice('--verify='.length);
    const result = await call('POST', '/api/admin/mongodb-primary/backup/verify', { runId });
    console.log(`verify ${runId}: verified=${result.verified} tables=${result.tables?.length ?? 0}`);
    if (!result.verified) process.exit(1);
  } else if (args.includes('--off-cluster-copy')) {
    // Async job: POST starts it (202), then poll status. The first
    // live run held one request open and aborted at 180s with the
    // outcome unknown; polling keeps every request short and the
    // result explicit. A job that vanishes (server restart =>
    // state idle / different jobId) is an unknown outcome: fail
    // loudly so the cron wrapper alerts and the next run re-copies
    // (the copy is idempotent).
    const started = await call('POST', '/api/admin/mongodb-primary/off-cluster-copy', {
      confirm: 'off-cluster-copy-mongo-to-pg',
    });
    const jobId = started.jobId;
    console.log(`off-cluster copy job ${jobId} state=${started.state}; polling…`);
    const deadline = Date.now() + 15 * 60 * 1000;
    let job = started;
    while (job.state === 'running') {
      if (Date.now() > deadline) {
        console.error(`Off-cluster copy job ${jobId} still running after 15 minutes.`);
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
      job = await call('GET', '/api/admin/mongodb-primary/off-cluster-copy/status');
      if (job.jobId !== jobId) {
        console.error(
          `Off-cluster copy job ${jobId} vanished (server restart?); outcome unknown, re-run.`,
        );
        process.exit(1);
      }
    }
    const result = job.result;
    if (job.state !== 'verified' || !result?.verified) {
      console.error(
        `Off-cluster copy did not verify (state=${job.state} error=${job.errorCode ?? '-'}).`,
      );
      process.exit(1);
    }
    console.log(
      `off-cluster copy: consistency=${result.consistency} upserted=${result.totalUpserted} ` +
        `deleted=${result.totalDeleted} verified=${result.verified}`,
    );
  } else if (args.includes('--retention-dry-run')) {
    const result = await call('POST', '/api/admin/mongodb-primary/retention', { dryRun: true });
    for (const table of result.tables ?? []) {
      console.log(
        `${table.table}: scanned=${table.scanned} eligible=${table.eligible} ` +
          `preservedLatest=${table.preservedLatest} cutoff=${table.cutoff ?? '-'}`,
      );
    }
    console.log(`dry-run only: ${result.totalEligible} rows eligible, 0 deleted.`);
  } else {
    const keep = Number.parseInt(process.env.BACKUP_KEEP ?? '', 10);
    const result = await call('POST', '/api/admin/mongodb-primary/backup', {
      ...(Number.isInteger(keep) ? { keep } : {}),
    });
    console.log(`backup: ${summarize(result)}`);
    if (result.prunedRunIds?.length) {
      console.log(`pruned old runs: ${result.prunedRunIds.join(', ')}`);
    }
    if (!result.verified) {
      console.error('Backup did not verify.');
      process.exit(1);
    }
  }
} catch (error) {
  console.error(`mongo-backup failed: ${error instanceof Error ? error.message : 'unknown'}`);
  process.exit(1);
}
