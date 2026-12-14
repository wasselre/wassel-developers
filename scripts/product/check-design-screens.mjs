#!/usr/bin/env node
/**
 * Runs every screen's rendered check in scripts/product/rendered/*.mjs, one after another (each starts its own
 * Vite and browser), and exits 1 if any of them fails. Every check still runs when an earlier one fails, so one
 * run reports them all.
 *
 * Each check's Vite writes its messages to a log of its own (DESIGN_VITE_LOG, read by vite.config.ts). Before each
 * check this prints the machine's free disk, free memory and load; after it, any Vite message about optimising
 * dependencies, reloading or an error; and when a check fails, the free disk and memory again with the end of its
 * Vite log. CI's rendered checks failed with bare timeouts that never happen on a developer's machine, and one of
 * those runs (43477553868) also warned that the runner had 1 MB of disk left: the next failure says which it was.
 *
 * Each check has a time limit (DESIGN_CHECK_TIMEOUT_MS, 45 minutes by default). The slowest check that passes on CI,
 * legal.mjs, took 26-28 minutes there (runs 46893928647 and 46893937928); most take 1-4. Past the limit the check is
 * stopped together with everything it started (its Vite and browser), reported as failed by name, and the next
 * check runs. Without a limit, nothing but GitHub's 6-hour job limit stops a check that never ends.
 * `--checks a.mjs,b.mjs` (or DESIGN_SCREEN_CHECKS=a.mjs,b.mjs) runs only those checks; a name that is not a check fails.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync } from 'node:fs';
import { freemem, loadavg, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');

export const CHECK_TIMEOUT_MS = Number(process.env.DESIGN_CHECK_TIMEOUT_MS) || 45 * 60_000;

/** Stops a process and everything it started. */
function stopTree(pid) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL'); // the check leads its own process group (detached below)
  } catch {
    // Already gone.
  }
}

/**
 * Runs one check to its end, or stops it and everything it started after timeoutMs.
 * Resolves { status, signal, timedOut, error }.
 */
export function runCheck(file, { env = process.env, timeoutMs = CHECK_TIMEOUT_MS, cwd = root } = {}) {
  // With DESIGN_EVIDENCE_DIR (scripts/ci/screens.mjs --evidence): pictures of the screens the check passes, taken by
  // scripts/ci/screen-evidence.mjs, which changes nothing the check does.
  const evidence = env.DESIGN_EVIDENCE_DIR ? ['--import', pathToFileURL(join(root, 'scripts', 'ci', 'screen-evidence.mjs')).href] : [];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...evidence, file], { cwd, env, stdio: 'inherit', detached: process.platform !== 'win32' });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stopTree(child.pid); }, timeoutMs);
    child.once('error', (error) => { clearTimeout(timer); resolve({ status: null, signal: null, timedOut, error }); });
    child.once('exit', (status, signal) => { clearTimeout(timer); resolve({ status, signal, timedOut }); });
  });
}

const MB = 1024 * 1024;

function freeDisk(path) {
  try {
    const stats = statfsSync(path);
    return `${Math.round((stats.bavail * stats.bsize) / MB)} MB`;
  } catch (error) {
    return `unknown (${error.code ?? error.message})`;
  }
}

/** One line: free disk where the checks and the browser write, free memory and load. */
function machine() {
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  return `disk free ${freeDisk(root)} (checkout), ${freeDisk(tmpdir())} (${tmpdir()}); memory free ${Math.round(freemem() / MB)} of ${Math.round(totalmem() / MB)} MB; load ${load}`;
}

function viteLines(file) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

async function main() {
  const at = process.argv.indexOf('--checks');
  const only = (at === -1 ? process.env.DESIGN_SCREEN_CHECKS ?? '' : process.argv[at + 1] ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  const files = readdirSync(folder).filter((name) => name.endsWith('.mjs'));
  const unknown = only.filter((name) => !files.includes(name));
  if (unknown.length) {
    console.error(`FAIL design screen checks: not a check in scripts/product/rendered: ${unknown.join(', ')}`);
    process.exit(1);
  }
  const checks = files.filter((name) => !only.length || only.includes(name)).sort();

  if (!checks.length) {
    console.error('FAIL design screen checks: no checks found in scripts/product/rendered');
    process.exit(1);
  }

  const logs = mkdtempSync(join(tmpdir(), 'design-screens-'));
  const failed = [];
  try {
    for (const name of checks) {
      console.log(`== ${name} (${machine()})`);
      const viteLog = join(logs, `${name}.vite.log`);
      const started = Date.now();
      const result = await runCheck(join(folder, name), { env: { ...process.env, DESIGN_VITE_LOG: viteLog } });
      const lines = viteLines(viteLog);
      const notable = lines.filter((line) => /optimi[sz]|reload|outdated|error|failed/i.test(line));
      if (notable.length) console.log(`note ${name}: Vite said meanwhile:\n  ${notable.slice(-20).join('\n  ')}`);
      if (result.timedOut) {
        const limit = CHECK_TIMEOUT_MS >= 60_000 ? `${Math.round(CHECK_TIMEOUT_MS / 60_000)} minutes` : `${Math.round(CHECK_TIMEOUT_MS / 1000)} s`;
        failed.push(`${name} (no result after ${limit}: stopped with its Vite and browser)`);
        console.log(`after the stopped ${name} (${Math.round((Date.now() - started) / 1000)} s): ${machine()}`);
        console.log(`end of ${name}'s Vite log (${lines.length} lines):\n  ${lines.slice(-30).join('\n  ') || '(empty)'}`);
      } else if (result.status !== 0) {
        failed.push(`${name} (${result.error ? result.error.message : `exit ${result.status ?? result.signal}`})`);
        console.log(`after the failed ${name}: ${machine()}`);
        console.log(`end of ${name}'s Vite log (${lines.length} lines):\n  ${lines.slice(-30).join('\n  ') || '(empty)'}`);
      }
    }
  } finally {
    rmSync(logs, { recursive: true, force: true });
  }

  if (failed.length) {
    console.error(`FAIL design screen checks: ${failed.length} of ${checks.length} failed: ${failed.join(', ')}`);
    process.exit(1);
  }
  console.log(`Design screen checks passed (${checks.length}: ${checks.join(', ')}).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
