#!/usr/bin/env node
/**
 * Prints the outside-backup plan by default; --apply runs it only behind the owner's explicit switches.
 * --restore-test selects the monthly company and rehearses its newest dump in a local throwaway Postgres.
 * Built to the published spec, not observed live. No client data or credential is printed or uploaded to GitHub.
 */
import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { readOnly } from './lib/apply.mjs';
import { countDumpTables, exportCompany, monthlyRestorePick, restoreOutsideAndCompare } from './lib/backup.mjs';
import { command } from './lib/deploy.mjs';
import {
  copyStorageToTar, DEFAULT_RETENTION_DAYS, downloadS3Object, dumpCommand, dumpEnvironment,
  fetchStorageServiceKey, listS3Objects, deleteS3Object, missingBackupEnv, nightlyPlan, poolerUrl,
  runNightly, uploadTo,
} from './lib/outsideBackup.mjs';
import { controlRunner, literal, readRegistry, REGISTRY_FILE } from './lib/registry.mjs';
import { readCompanySecretsAsync } from './lib/secrets.mjs';
import { api, hostedOrigin, runSql } from './lib/supabase.mjs';

const option = (args, name) => { const index = args.indexOf(`--${name}`); return index === -1 ? undefined : args[index + 1]; };

/** pg_dump's stdout is the only data path. Stderr is discarded, never copied into logs or records. */
export function runDump({ argv, env, spawnImpl = spawn, baseEnv = process.env }) {
  const child = spawnImpl(argv[0], argv.slice(1), {
    env: { ...baseEnv, ...env }, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let settle;
  const completion = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  completion.catch(() => {});
  child.stderr.on('data', () => {});
  child.once('error', () => {
    const error = new Error('pg_dump could not start; provider detail redacted.');
    settle.reject(error);
    child.stdout.destroy(error);
  });
  child.once('close', (code) => {
    if (code === 0) { settle.resolve(); return; }
    const error = new Error('pg_dump failed; provider detail redacted.');
    settle.reject(error);
    child.stdout.destroy(error);
  });
  return { stream: child.stdout, completion };
}

/** One psql session holds the exported snapshot while its own connection supplies every table count. */
export async function openCompanyDumpSnapshot({ company, password, spawnImpl = spawn, baseEnv = process.env }) {
  const marker = `wassel-snapshot-${randomBytes(12).toString('hex')}:`;
  const child = spawnImpl('psql', [
    '--dbname', poolerUrl(company.ref, company.region, company.poolerHost ?? null), '--no-psqlrc', '--tuples-only', '--no-align',
    '--quiet', '--set=ON_ERROR_STOP=1', '--set=VERBOSITY=terse',
  ], {
    env: { ...baseEnv, ...dumpEnvironment(password) }, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = [];
  let input = '';
  let ended = false;
  let finishExit;
  let closeRequested = false;
  const exited = new Promise((resolve) => { finishExit = resolve; });
  const error = () => new Error('The database snapshot session failed; provider detail redacted.');
  const stop = () => {
    if (ended) return;
    ended = true;
    while (pending.length) pending.shift().reject(error());
  };

  child.stderr.on('data', () => {});
  child.stdin.on('error', stop);
  child.once('error', () => { stop(); finishExit(); });
  child.once('close', () => { stop(); finishExit(); });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    input += chunk;
    let newline;
    while ((newline = input.indexOf('\n')) !== -1) {
      const line = input.slice(0, newline).trim();
      input = input.slice(newline + 1);
      if (!line.startsWith(marker)) continue;
      const next = pending.shift();
      if (!next) continue;
      try { next.resolve(JSON.parse(line.slice(marker.length))); } catch { stop(); }
    }
  });

  function read(sql, begin = false) {
    return new Promise((resolve, reject) => {
      if (ended) { reject(error()); return; }
      pending.push({ resolve, reject });
      const statement = sql.trim().replace(/;$/, '');
      const wrapped = `SELECT '${marker}' || coalesce(json_agg(fleet_rows)::text, '[]') FROM (\n${statement}\n) fleet_rows;`;
      try {
        child.stdin.write(`${begin ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n' : ''}${wrapped}\n`);
      } catch { stop(); }
    });
  }

  async function close() {
    const clean = !ended;
    stop();
    if (!closeRequested) {
      closeRequested = true;
      try { child.stdin.end(clean ? 'ROLLBACK;\n' : undefined); } catch { /* The process may already have exited. */ }
    }
    await exited;
  }

  try {
    const [snapshot] = await read('SELECT pg_export_snapshot() AS id', true);
    if (typeof snapshot?.id !== 'string' || !snapshot.id) throw error();
    const counts = await countDumpTables(read);
    return { id: snapshot.id, counts, close };
  } catch {
    await close();
    throw error();
  }
}

function storageClient(company, serviceKey, createClientImpl) {
  return createClientImpl(hostedOrigin(company.ref), serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { 'x-wassel-service': 'scripts:fleet-backup-nightly', 'x-wassel-build': 'fleet-outside-backup', 'x-wassel-instance': 'owner-run' },
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
    },
  });
}

/** Lists every folder page and downloads each object through the Supabase Storage client. */
export function copyCompanyStorage({ company, plans, serviceKey }, createClientImpl = createClient) {
  const client = storageClient(company, serviceKey, createClientImpl);
  async function list(bucket) {
    const names = [];
    async function walk(prefix) {
      let offset = 0;
      for (;;) {
        const { data, error } = await client.storage.from(bucket).list(prefix, {
          limit: 1000, offset, sortBy: { column: 'name', order: 'asc' },
        });
        if (error) throw new Error(`Storage list failed for ${bucket}; provider detail redacted.`);
        for (const entry of data ?? []) {
          const name = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.id === null) await walk(name);
          else names.push(name);
        }
        if ((data ?? []).length < 1000) return;
        offset += 1000;
      }
    }
    await walk('');
    return names;
  }
  async function download(bucket, name) {
    const { data, error } = await client.storage.from(bucket).download(name);
    if (error) throw new Error(`Storage download failed for ${bucket}; provider detail redacted.`);
    return data;
  }
  return copyStorageToTar(plans, { list, download });
}

async function recordControl(run, record) {
  await run(`INSERT INTO public.fleet_backups
    (slug, kind, started_at, finished_at, ok, size_bytes, checksum, location, detail)
    VALUES (${literal(record.slug)}, ${literal(record.kind)}, now(), now(), ${record.ok},
      ${record.sizeBytes ?? 'NULL'}, ${record.checksum ? literal(record.checksum) : 'NULL'},
      ${record.location ? literal(record.location) : 'NULL'}, ${literal(JSON.stringify(record.detail ?? {}))}::jsonb)`);
}

async function listBuckets(company) {
  const rows = await readOnly((sql) => runSql(company.ref, sql))('SELECT id AS bucket FROM storage.buckets ORDER BY id');
  return rows.map((row) => row.bucket);
}

/**
 * Restores into a server bound only to its own temporary Unix socket, exports that database, and
 * removes the dump, export, logs and data directory afterwards. Requires the local Postgres server tools.
 */
export async function restoreLocalDump({ company, dump, log, exec = command }) {
  const root = mkdtempSync(join(tmpdir(), 'fleet-outside-restore-'));
  const data = join(root, 'data');
  const socket = join(root, 'socket');
  const dumpPath = join(root, 'db.dump');
  const out = join(root, 'export');
  const port = randomInt(54_000, 60_000);
  let started = false;
  let cleaned = false;
  const connection = ['--host', socket, '--port', String(port), '--username', 'postgres'];
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    if (started) await exec('pg_ctl', ['--pgdata', data, '--wait', '--mode', 'fast', 'stop']).catch(() => {});
    rmSync(root, { recursive: true, force: true });
  };
  try {
    mkdirSync(socket);
    await pipeline(dump, createWriteStream(dumpPath, { mode: 0o600 }));
    await exec('initdb', ['--pgdata', data, '--username', 'postgres', '--auth', 'trust', '--no-locale', '--encoding', 'UTF8']);
    await exec('pg_ctl', ['--pgdata', data, '--log', join(root, 'postgres.log'), '--wait', '--options', `-k ${socket} -h '' -p ${port}`, 'start']);
    started = true;
    await exec('pg_restore', [...connection, '--dbname', 'postgres', '--no-owner', '--no-acl', '--exit-on-error', dumpPath]);
    const read = async (sql) => {
      const query = `SELECT coalesce(json_agg(row_to_json(fleet_rows)), '[]'::json) AS rows FROM (${sql.trim().replace(/;$/, '')}) fleet_rows`;
      const result = await exec('psql', [...connection, '--dbname', 'postgres', '--no-psqlrc', '--tuples-only', '--no-align', '--quiet', '--set=ON_ERROR_STOP=1', '--command', query]);
      return JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '[]');
    };
    await exportCompany({ read, out, ref: company.ref, log });
    return { dir: out, cleanup };
  } catch {
    await cleanup();
    throw new Error('The throwaway local restore failed; provider detail redacted.');
  }
}

async function latestDatabaseObject(target, company) {
  const objects = await listS3Objects(target, { prefix: `${company.slug}/` });
  const candidates = objects.filter((object) => object.key.endsWith('/db.dump.enc'))
    .sort((a, b) => Date.parse(b.lastModified) - Date.parse(a.lastModified) || b.key.localeCompare(a.key));
  if (!candidates.length) throw new Error(`No outside database dump exists for ${company.slug}.`);
  return candidates[0].key;
}

function applyMissing(env, restoreTest) {
  const missing = missingBackupEnv(env);
  for (const name of ['FLEET_CONTROL_REF', 'SUPABASE_ACCESS_TOKEN']) if (!env[name]) missing.push(name);
  if (env.FLEET_REGISTRY !== 'control') missing.push('FLEET_REGISTRY');
  if (env.FLEET_SECRETS !== 'control') missing.push('FLEET_SECRETS');
  if (restoreTest && !env.FLEET_BACKUP_PRIVATE_KEY) missing.push('FLEET_BACKUP_PRIVATE_KEY');
  return [...new Set(missing)];
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const env = deps.env ?? process.env;
  const apply = args.includes('--apply');
  const restoreTest = args.includes('--restore-test');
  const now = deps.now ?? new Date();
  if (apply) {
    const missing = applyMissing(env, restoreTest);
    if (missing.length) {
      console.error(`Refusing to apply outside backups. Missing or disabled: ${missing.join(', ')}`);
      return 1;
    }
  }
  const registry = deps.registry ?? await readRegistry({
    file: option(args, 'registry') ?? REGISTRY_FILE,
    source: env.FLEET_REGISTRY === 'control' ? 'control' : 'file',
    allowFileFallback: !apply,
  });
  const plan = nightlyPlan(registry, { now, log: console.log });
  if (!apply) {
    console.log('DRY-RUN: outside backups are built and OFF; no provider calls, bucket creation or uploads.');
    for (const company of plan) {
      console.log(`${company.slug}: database -> ${company.databaseKey}; files -> ${company.filesKey}; retention ${DEFAULT_RETENTION_DAYS} days`);
    }
    if (restoreTest) {
      const company = monthlyRestorePick(registry, deps.history ?? [], now);
      console.log(company ? `Monthly restore test: ${company.slug}; decrypt, restore locally, compare, then clean up.` : 'Monthly restore test: no eligible company.');
    }
    return 0;
  }

  const target = { env, fetchImpl: deps.fetchImpl, now: () => now };
  const runControl = deps.runControl ?? controlRunner({ env });
  const record = deps.record ?? ((value) => recordControl(runControl, value));
  const publicKey = env.FLEET_BACKUP_PUBLIC_KEY;
  const report = await runNightly({
    registry, plan, now: () => now, target, publicKey, record,
    readSecrets: deps.readSecrets ?? ((slug) => readCompanySecretsAsync(slug, { source: 'control', run: runControl })),
    fetchServiceKey: deps.fetchServiceKey ?? ((company) => fetchStorageServiceKey(company, { apiImpl: deps.apiImpl ?? api })),
    listBuckets: deps.listBuckets ?? listBuckets,
    openDumpSnapshot: deps.openDumpSnapshot ?? openCompanyDumpSnapshot,
    dump: deps.dump ?? runDump,
    copyStorage: deps.copyStorage ?? ((input) => copyCompanyStorage(input, deps.createClient ?? createClient)),
    upload: deps.upload ?? uploadTo,
    listObjects: deps.listObjects ?? listS3Objects,
    deleteObject: deps.deleteObject ?? deleteS3Object,
  });
  for (const failure of report.failures) console.error(failure.alert);

  let restoreFailed = false;
  if (restoreTest) {
    const history = deps.history ?? await runControl("SELECT slug, kind, started_at, finished_at, ok, location, detail FROM public.fleet_backups WHERE kind IN ('nightly', 'restore_test')");
    const restored = await restoreOutsideAndCompare({
      registry, history, now, record, privateKey: env.FLEET_BACKUP_PRIVATE_KEY,
      download: deps.download ?? (async ({ company }) => downloadS3Object(target, await latestDatabaseObject(target, company))),
      restoreDump: deps.restoreDump ?? ((input) => restoreLocalDump({ ...input, exec: deps.exec ?? command, log: deps.log })),
      compare: deps.compare, decrypt: deps.decrypt, log: deps.log,
    });
    if (restored.alert) console.error(restored.alert.message);
    else if (!restored.skipped) console.log(`${restored.company.slug}: monthly restore test matches.`);
    restoreFailed = !restored.ok;
  }
  return report.failures.length || restoreFailed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch(() => {
    console.error('Stopped: outside backup could not start; provider detail redacted.');
    process.exitCode = 1;
  });
}
