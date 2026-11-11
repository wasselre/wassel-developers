#!/usr/bin/env node
/**
 * One-off import of the JSON registry and rebuilding of release records from company ledgers.
 * Both modes are dry-run unless --apply is present; --releases selects release rebuilding.
 */
import { pathToFileURL } from 'node:url';
import { readOnly } from './lib/apply.mjs';
import { controlRecords } from './lib/release.mjs';
import { controlRunner, readRegistry, upsertCompany } from './lib/registry.mjs';
import { runSql } from './lib/supabase.mjs';

const RELEASES_SQL = `SELECT id, sha, started_at AS "startedAt", finished_at AS "finishedAt",
  result, files, schema_digest AS "schemaDigest", detail FROM fleet.releases ORDER BY started_at, id`;
const APPLIED_SQL = `SELECT file, sha256, applied_at AS "appliedAt", release_id AS "releaseId"
  FROM fleet.applied ORDER BY file`;

const iso = (value) => value ? new Date(value).toISOString() : null;

export async function importCompanies({ registry, apply = false, upsert, log = console.log }) {
  for (const company of Object.values(registry.companies ?? {})) {
    if (!apply) { log(`Would upsert ${JSON.stringify(company)}`); continue; }
    await upsert(company);
    log(`Upserted ${company.slug}`);
  }
}

function mergeRelease(records, company, row, applied) {
  const startedAt = iso(row.startedAt);
  const finishedAt = iso(row.finishedAt);
  const record = records.get(row.id) ?? {
    id: row.id, sha: row.sha, startedAt, releasedAt: finishedAt,
    stage: 'released', source: 'rebuilt', companies: {}, events: [], decisions: [],
  };
  if (startedAt && (!record.startedAt || startedAt < record.startedAt)) record.startedAt = startedAt;
  if (finishedAt && (!record.releasedAt || finishedAt > record.releasedAt)) record.releasedAt = finishedAt;
  let appliedNow = applied.filter((entry) => entry.releaseId === row.id).map((entry) => entry.file);
  if (!appliedNow.length && Array.isArray(row.files)) appliedNow = row.files;
  const detail = row.detail ?? {};
  const entry = {
    ref: company.ref,
    result: row.result === 'applied' ? 'ok' : 'failed',
    at: finishedAt ?? startedAt,
    migrated: {
      at: finishedAt, result: row.result, appliedNow,
      failed: detail.failed ? { file: detail.failed, error: detail.error ?? null } : null,
    },
  };
  if (row.schemaDigest) {
    entry.readBack = { at: finishedAt, fingerprint: { digest: row.schemaDigest, counts: detail.counts ?? {} }, problems: [] };
  }
  record.companies[company.slug] = entry;
  record.events.push({ at: finishedAt ?? startedAt, what: `rebuilt ${company.slug} from fleet.releases and fleet.applied` });
  records.set(row.id, record);
}

export async function rebuildReleases({ registry, runFor, apply = false, save, log = console.log }) {
  const records = new Map();
  for (const company of Object.values(registry.companies ?? {})) {
    const read = readOnly(runFor(company));
    const releases = await read(RELEASES_SQL);
    const applied = await read(APPLIED_SQL);
    for (const row of releases) mergeRelease(records, company, row, applied);
  }
  for (const record of [...records.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!apply) { log(`Would save ${JSON.stringify(record)}`); continue; }
    await save(record);
    log(`Saved ${record.id}`);
  }
  return [...records.values()];
}

export async function main(args = process.argv.slice(2)) {
  const apply = args.includes('--apply');
  const releases = args.includes('--releases');
  const registry = await readRegistry({ source: 'file', allowFileFallback: false });
  const run = apply ? controlRunner() : null;
  if (releases) {
    await rebuildReleases({
      registry, apply, runFor: (company) => (sql) => runSql(company.ref, sql),
      save: apply ? (record) => controlRecords(run).save(record) : undefined,
    });
  } else {
    await importCompanies({
      registry, apply,
      upsert: apply ? (company) => upsertCompany(company, { source: 'control', run }) : undefined,
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
