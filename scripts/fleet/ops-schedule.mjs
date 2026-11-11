#!/usr/bin/env node
/**
 * Runs one fleet routine-check slot without a shell. Future job scripts are skipped until they
 * exist, failures are collected after every available job has run, and environment values are
 * never printed. Execution and file checks are injectable so tests stay offline.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SLOTS = Object.freeze(['hourly', 'daily', 'weekly', 'monthly']);

export const JOB_TABLE = Object.freeze([
  {
    slot: 'hourly',
    name: 'ai-report',
    command: ['node', 'scripts/fleet/ai-report.mjs', '--alert', '--send'],
    needs: ['SUPABASE_ACCESS_TOKEN', 'RESEND_API_KEY', 'FLEET_ONCALL_EMAIL'],
    exists: 'scripts/fleet/ai-report.mjs',
  },
  {
    slot: 'daily',
    name: 'billing-report',
    command: ['node', 'scripts/fleet/billing-report.mjs'],
    needs: ['SUPABASE_ACCESS_TOKEN'],
    exists: 'scripts/fleet/billing-report.mjs',
  },
  {
    slot: 'daily',
    name: 'backup-nightly',
    command: ['node', 'scripts/fleet/backup-nightly.mjs', '--apply'],
    needs: [
      'FLEET_BACKUPS_ENABLED', 'SUPABASE_ACCESS_TOKEN', 'FLEET_CONTROL_REF',
      'FLEET_REGISTRY', 'FLEET_SECRETS', 'FLEET_BACKUP_PUBLIC_KEY',
      'FLEET_BACKUP_S3_ENDPOINT', 'FLEET_BACKUP_S3_BUCKET', 'FLEET_BACKUP_S3_REGION',
      'FLEET_BACKUP_S3_ACCESS_KEY_ID', 'FLEET_BACKUP_S3_SECRET_ACCESS_KEY',
    ],
    exists: 'scripts/fleet/backup-nightly.mjs',
  },
  {
    slot: 'weekly',
    name: 'defaults-report',
    command: ['node', 'scripts/fleet/defaults-report.mjs'],
    needs: ['SUPABASE_ACCESS_TOKEN'],
    exists: 'scripts/fleet/defaults-report.mjs',
  },
  {
    slot: 'monthly',
    name: 'inventory',
    command: ['node', 'scripts/fleet/inventory.mjs', '--out', '<tmp>'],
    needs: [],
    exists: 'scripts/fleet/inventory.mjs',
  },
  {
    slot: 'monthly',
    name: 'costs',
    command: ['node', 'scripts/fleet/costs.mjs', '--month', '<previous month>'],
    needs: [],
    exists: 'scripts/fleet/costs.mjs',
  },
]);

export function previousMonth(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

export function jobsForSlot(slot, {
  now = new Date(),
  inventoryOut = join(tmpdir(), `fleet-inventory-${process.pid}-${randomUUID()}.md`),
  jobs = JOB_TABLE,
} = {}) {
  return jobs.filter((job) => job.slot === slot).map((job) => ({
    ...job,
    command: job.command.map((argument) => {
      if (argument === '<tmp>') return inventoryOut;
      if (argument === '<previous month>') return previousMonth(now);
      return argument;
    }),
  }));
}

function execute(exec, job, { cwd, env }) {
  return new Promise((finished) => {
    const done = (error) => finished(!error);
    try {
      exec(job.command[0], job.command.slice(1), {
        cwd, env, shell: false, stdio: 'inherit',
      }, done);
    } catch {
      done(new Error('command could not start'));
    }
  });
}

export async function runOpsSchedule({
  slot,
  dryRun = false,
  env = process.env,
  cwd = ROOT,
  now = new Date(),
  inventoryOut,
  jobs = JOB_TABLE,
  exec = execFile,
  fileExists = existsSync,
  log = console.log,
} = {}) {
  const ownInventoryOut = inventoryOut === undefined;
  const output = inventoryOut ?? join(tmpdir(), `fleet-inventory-${process.pid}-${randomUUID()}.md`);
  const failed = [];
  try {
    for (const job of jobsForSlot(slot, { now, inventoryOut: output, jobs })) {
      if (!fileExists(resolve(cwd, job.exists))) {
        log(`${job.name}: not available yet; skipped (${job.exists})`);
        continue;
      }
      if (job.name === 'backup-nightly' && env.FLEET_BACKUPS_ENABLED !== '1') {
        log(`${job.name}: skipped (FLEET_BACKUPS_ENABLED is not 1)`);
        continue;
      }
      if (dryRun) {
        log(`DRY RUN ${job.name}: ${job.command.join(' ')}`);
        continue;
      }
      const missing = job.needs.filter((name) => !String(env[name] ?? '').trim());
      if (missing.length) {
        log(`${job.name}: missing required environment names: ${missing.join(', ')}`);
        failed.push(job.name);
        continue;
      }
      log(`RUN ${job.name}: ${job.command.join(' ')}`);
      if (!await execute(exec, job, { cwd, env })) {
        log(`FAILED ${job.name}`);
        failed.push(job.name);
      }
    }
  } finally {
    if (ownInventoryOut) rmSync(output, { force: true });
  }
  if (failed.length) log(`Failed jobs: ${failed.join(', ')}`);
  return failed.length ? 1 : 0;
}

export function parseOpsArguments(args) {
  let slot;
  let dryRun = false;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--dry-run') dryRun = true;
    else if (argument === '--help') help = true;
    else if (argument === '--slot') {
      slot = args[index + 1];
      index += 1;
    } else throw new Error('Usage: node scripts/fleet/ops-schedule.mjs --slot hourly|daily|weekly|monthly [--dry-run]');
  }
  if (!help && !SLOTS.includes(slot)) {
    throw new Error('Usage: node scripts/fleet/ops-schedule.mjs --slot hourly|daily|weekly|monthly [--dry-run]');
  }
  return { slot, dryRun, help };
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const options = parseOpsArguments(args);
  if (options.help) {
    (deps.log ?? console.log)('Usage: node scripts/fleet/ops-schedule.mjs --slot hourly|daily|weekly|monthly [--dry-run]');
    return 0;
  }
  return runOpsSchedule({ ...options, ...deps });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((status) => {
    process.exitCode = status;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}
