#!/usr/bin/env node
/**
 * Runs every rendered screen check (scripts/product/rendered/*.mjs) several at a time, for the cloud checks
 * (cloudbuild/checks.yaml, docs/deployment.md). Locally, `node scripts/product/check-design-screens.mjs` runs them one
 * after another; this runs exactly the same checks, each through that same runner with DESIGN_SCREEN_CHECKS=<one file>,
 * so each keeps its time limit, its Vite log and its failure report. Only the order and the number at once differ.
 *
 *   node scripts/ci/screens.mjs [--jobs N]     N at once (default: a quarter of the cores, at least 2)
 *
 * Every file in the folder runs exactly once and any failure fails the run; nothing is retried or skipped. Each
 * check's Vite keeps its prebundled dependencies in a folder of its own (DESIGN_VITE_CACHE_DIR, read by vite.config.ts),
 * so one server optimising again never changes another's files. The slowest checks start first (SLOW below: seconds
 * measured on the cloud machine), so the run ends close to the slowest single check.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');
const runner = join(root, 'scripts', 'product', 'check-design-screens.mjs');

/** Seconds on the cloud machine (E2_HIGHCPU_32, several at once); unknown checks count as 120. Order only. */
export const SLOW = {
  'legal.mjs': 900,
};

/** The checks in the order to start them: slowest first, then by name. */
export function order(names, slow = SLOW) {
  const seconds = (name) => slow[name] ?? 120;
  return [...names].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));
}

export function jobsFrom(args, cores = cpus().length) {
  const i = args.indexOf('--jobs');
  const jobs = i === -1 ? Math.max(2, Math.floor(cores / 4)) : Number(args[i + 1]);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs takes a whole number from 1 up.');
  return jobs;
}

function runOne(name, cacheRoot) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = { ...process.env, DESIGN_SCREEN_CHECKS: name, DESIGN_VITE_CACHE_DIR: join(cacheRoot, name.replace(/\.mjs$/, '')) };
    const child = spawn(process.execPath, [runner], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', (error) => resolve({ name, ok: false, seconds: (Date.now() - started) / 1000, output: `${output}\n${error.message}` }));
    child.once('close', (code, signal) => resolve({ name, ok: code === 0, seconds: (Date.now() - started) / 1000, output: output + (code === 0 ? '' : `\nexit ${code ?? signal}`) }));
  });
}

async function main(args) {
  const jobs = jobsFrom(args);
  const names = order(readdirSync(folder).filter((name) => name.endsWith('.mjs')));
  if (!names.length) throw new Error('No checks found in scripts/product/rendered.');
  const cacheRoot = mkdtempSync(join(tmpdir(), 'screens-vite-'));
  console.log(`${names.length} screen checks, ${jobs} at a time on ${cpus().length} cores.`);
  const started = Date.now();
  const queue = [...names];
  const results = [];
  try {
    await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const result = await runOne(name, cacheRoot);
        results.push(result);
        const minutes = ((Date.now() - started) / 60_000).toFixed(1);
        if (result.ok) {
          console.log(`ok   ${name} (${result.seconds.toFixed(0)} s, ${results.length}/${names.length} done at ${minutes} min)`);
        } else {
          console.log(`FAIL ${name} (${result.seconds.toFixed(0)} s, ${results.length}/${names.length} done at ${minutes} min)\n----- ${name} -----\n${result.output.trim()}\n----- end ${name} -----`);
        }
      }
    }));
  } finally {
    rmSync(cacheRoot, { recursive: true, force: true });
  }
  const ran = results.map((r) => r.name).sort();
  if (ran.length !== names.length || ran.some((name, i) => name !== [...names].sort()[i])) {
    throw new Error('Not every screen check ran exactly once.');
  }
  console.log(`Seconds per check: ${JSON.stringify(Object.fromEntries(results.map((r) => [r.name, Math.round(r.seconds)]).sort((a, b) => b[1] - a[1])))}`);
  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  const total = ((Date.now() - started) / 60_000).toFixed(1);
  if (failed.length) {
    console.error(`FAIL design screen checks: ${failed.length} of ${names.length} failed in ${total} min: ${failed.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Design screen checks passed (${names.length}) in ${total} min.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
