#!/usr/bin/env node
/**
 * Runs every rendered screen check (scripts/product/rendered/*.mjs) several at a time, for the cloud checks
 * (cloudbuild/checks.yaml, docs/deployment.md). Locally, `node scripts/product/check-design-screens.mjs` runs them one
 * after another; this runs exactly the same checks, each through that same runner with DESIGN_SCREEN_CHECKS=<one file>,
 * so each keeps its time limit, its Vite log and its failure report. Only the order and the number at once differ.
 *
 *   node scripts/ci/screens.mjs [--jobs N] [--shard I/N]
 *     --jobs N     N at once (default: a quarter of the cores, at least 2)
 *     --shard I/N  only part I of N (the cloud runs the parts on separate machines: cloudbuild/checks.yaml runs part
 *                  1 beside verify.mjs, cloudbuild/screens.yaml part 2); the parts together are every check, once
 *
 * Every file in the folder runs exactly once (across the parts) and any failure fails the run; nothing is retried or
 * skipped, and no check's own time limits change. Each check's Vite keeps its prebundled dependencies in a folder of its own
 * (DESIGN_VITE_CACHE_DIR, read by vite.config.ts), so one server optimising again never changes another's files. Those
 * folders start as copies of one cache built once before the checks (`vite optimize`), so sixty servers do not each
 * bundle the same dependencies at the same moment. Vite records each dependency's source relative to the cache, so
 * every cache folder sits directly in node_modules, as Vite's own does (node_modules/.vite-screen-<check>).
 * The slowest checks start first (SLOW below: seconds measured on the cloud machine), a few seconds apart, so the run
 * ends close to the slowest single check.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');
const runner = join(root, 'scripts', 'product', 'check-design-screens.mjs');

/**
 * Seconds on the cloud machine (E2_HIGHCPU_32, several at once; build c5a1bc9e, 6 Dec 2026); unknown checks count as
 * 120. They decide only the order and which part a check runs in, never whether it runs.
 */
export const SLOW = {
  'marketing-controls.mjs': 684, 'legal.mjs': 700, 'shell.mjs': 344, 'dashboards.mjs': 341,
  'inventory-nested.mjs': 311, 'chats.mjs': 300, 'setup.mjs': 271, 'public-pages.mjs': 257, 'property.mjs': 250,
  'people-plan.mjs': 208, 'procurement-depth.mjs': 194, 'marketing.mjs': 179, 'account.mjs': 175,
  'finance-payees.mjs': 173, 'clientpage.mjs': 169, 'website.mjs': 168, 'company-admin.mjs': 154,
  'calling-onboarding.mjs': 153, 'hr-settings.mjs': 149, 'workspace-settings.mjs': 147, 'finance-costs.mjs': 143,
  'home.mjs': 142, 'files.mjs': 134, 'hr-pay.mjs': 133, 'finance.mjs': 132, 'hr-availability.mjs': 132,
  'finance-exports.mjs': 126, 'forms.mjs': 120, 'followups.mjs': 113, 'finance-controls.mjs': 113,
  'settings.mjs': 110, 'hr-time-leave.mjs': 109, 'brokers.mjs': 102, 'hr-home-access.mjs': 96,
  'procurementframe.mjs': 85, 'pm-lease.mjs': 73, 'clientboard.mjs': 69, 'salesreports.mjs': 68, 'financing.mjs': 67,
  'finance-home.mjs': 65, 'assistant.mjs': 63, 'documents.mjs': 62, 'whatsapp-line-order.mjs': 61, 'hr.mjs': 56,
  'file-ai-settings.mjs': 54, 'shared.mjs': 51, 'property-buildings.mjs': 49, 'procurement.mjs': 48,
  'inventory.mjs': 46, 'studio.mjs': 40, 'pm-money.mjs': 38, 'whatsapp-official-s2.mjs': 36, 'managerboard.mjs': 34,
  'mywork.mjs': 33, 'inventory-fullscreen.mjs': 29, 'linkedin-comments.mjs': 12,
};

/** Each part's share of the work: part 1 runs beside verify.mjs, so it takes less. */
export const SHARES = { 1: [1], 2: [0.4, 0.6] };

/** The checks in the order to start them: slowest first, then by name. */
export function order(names, slow = SLOW) {
  const seconds = (name) => slow[name] ?? 120;
  return [...names].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));
}

/** --shard I/N: { index, count }, or null for every check. */
export function shardFrom(args) {
  const i = args.indexOf('--shard');
  if (i === -1) return null;
  const match = String(args[i + 1] ?? '').match(/^(\d+)\/(\d+)$/);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || !SHARES[count] || index < 1 || index > count) throw new Error(`--shard takes I/N with N in ${Object.keys(SHARES).join(', ')}.`);
  return { index, count };
}

/**
 * The checks of part `index` of `count`: the slowest first, each to the part with the least work for its share (a tie
 * goes to the bigger share). The same names always give the same parts, and the parts together are every name once.
 */
export function shardOf(names, index, count, slow = SLOW) {
  const shares = SHARES[count];
  const load = shares.map(() => 0);
  const parts = shares.map(() => []);
  for (const name of order(names, slow)) {
    const seconds = slow[name] ?? 120;
    let best = 0;
    for (let p = 1; p < shares.length; p++) {
      const ratio = load[p] / shares[p] - load[best] / shares[best];
      if (ratio < 0 || (ratio === 0 && shares[p] > shares[best])) best = p;
    }
    load[best] += seconds;
    parts[best].push(name);
  }
  return parts[index - 1];
}

/** Each check's own Vite cache folder: directly in node_modules, beside Vite's own. */
export const cacheFor = (name) => join(root, 'node_modules', `.vite-screen-${name.replace(/\.mjs$/, '')}`);
const WARM = join(root, 'node_modules', '.vite-screen-warm');
const STAGGER_MS = 3000;

/** Builds the dependency cache the checks start from; returns seconds taken. */
function warmCache() {
  const started = Date.now();
  rmSync(WARM, { recursive: true, force: true });
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const result = spawnSync(process.execPath, [vite, 'optimize'], { cwd: root, env: { ...process.env, DESIGN_VITE_CACHE_DIR: WARM }, encoding: 'utf8' });
  if (result.status !== 0 || !existsSync(join(WARM, 'deps', '_metadata.json'))) {
    throw new Error(`Could not build the shared Vite dependency cache:\n${(result.stderr || result.stdout || '').trim()}`);
  }
  return (Date.now() - started) / 1000;
}

export function jobsFrom(args, cores = cpus().length) {
  const i = args.indexOf('--jobs');
  const jobs = i === -1 ? Math.max(2, Math.floor(cores / 4)) : Number(args[i + 1]);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs takes a whole number from 1 up.');
  return jobs;
}

function runOne(name) {
  const cacheDir = cacheFor(name);
  rmSync(cacheDir, { recursive: true, force: true });
  cpSync(WARM, cacheDir, { recursive: true });
  return new Promise((resolve) => {
    const started = Date.now();
    const env = { ...process.env, DESIGN_SCREEN_CHECKS: name, DESIGN_VITE_CACHE_DIR: cacheDir };
    const child = spawn(process.execPath, [runner], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const finish = (result) => { rmSync(cacheDir, { recursive: true, force: true }); resolve(result); };
    child.once('error', (error) => finish({ name, ok: false, seconds: (Date.now() - started) / 1000, output: `${output}\n${error.message}` }));
    child.once('close', (code, signal) => finish({ name, ok: code === 0, seconds: (Date.now() - started) / 1000, output: output + (code === 0 ? '' : `\nexit ${code ?? signal}`) }));
  });
}

async function main(args) {
  const jobs = jobsFrom(args);
  const shard = shardFrom(args);
  const every = order(readdirSync(folder).filter((name) => name.endsWith('.mjs')));
  if (!every.length) throw new Error('No checks found in scripts/product/rendered.');
  const names = shard ? shardOf(every, shard.index, shard.count) : every;
  console.log(`${names.length} screen checks${shard ? ` (part ${shard.index} of ${shard.count}; ${every.length} in all)` : ''}, ${jobs} at a time on ${cpus().length} cores.`);
  console.log(`Shared Vite dependency cache built in ${warmCache().toFixed(1)} s.`);
  const started = Date.now();
  const queue = [...names];
  const results = [];
  try {
    await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async (_, slot) => {
      await new Promise((resolve) => setTimeout(resolve, slot * STAGGER_MS));
      for (let name = queue.shift(); name; name = queue.shift()) {
        const result = await runOne(name);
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
    rmSync(WARM, { recursive: true, force: true });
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
