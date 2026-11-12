#!/usr/bin/env node
/**
 * Runs one daily or weekly fleet report slot without a shell. Missing scripts are skipped,
 * failures are collected, and environment values are never printed. Tests inject execution.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SLOTS = Object.freeze(['daily', 'weekly']);

export const JOB_TABLE = Object.freeze([
  {
    slot: 'daily',
    name: 'billing-report',
    command: ['node', 'scripts/fleet/billing-report.mjs'],
    needs: ['SUPABASE_ACCESS_TOKEN'],
    exists: 'scripts/fleet/billing-report.mjs',
  },
  {
    slot: 'weekly',
    name: 'defaults-report',
    command: ['node', 'scripts/fleet/defaults-report.mjs'],
    needs: ['SUPABASE_ACCESS_TOKEN'],
    exists: 'scripts/fleet/defaults-report.mjs',
  },
]);

export function jobsForSlot(slot, { jobs = JOB_TABLE } = {}) {
  return jobs.filter((job) => job.slot === slot).map((job) => ({
    ...job,
    command: [...job.command],
    needs: [...job.needs],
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
  jobs = JOB_TABLE,
  exec = execFile,
  fileExists = existsSync,
  log = console.log,
} = {}) {
  const failed = [];
  for (const job of jobsForSlot(slot, { jobs })) {
    if (!fileExists(resolve(cwd, job.exists))) {
      log(`${job.name}: not available yet; skipped (${job.exists})`);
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
  if (failed.length) log(`Failed jobs: ${failed.join(', ')}`);
  return failed.length ? 1 : 0;
}

const USAGE = 'Usage: node scripts/fleet/ops-schedule.mjs --slot daily|weekly [--dry-run]';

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
    } else throw new Error(USAGE);
  }
  if (!help && !SLOTS.includes(slot)) throw new Error(USAGE);
  return { slot, dryRun, help };
}

export async function main(args = process.argv.slice(2), deps = {}) {
  const options = parseOpsArguments(args);
  if (options.help) {
    (deps.log ?? console.log)(USAGE);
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
