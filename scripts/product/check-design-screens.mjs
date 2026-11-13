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
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync } from 'node:fs';
import { freemem, loadavg, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');
const checks = readdirSync(folder).filter((name) => name.endsWith('.mjs')).sort();

if (!checks.length) {
  console.error('FAIL design screen checks: no checks found in scripts/product/rendered');
  process.exit(1);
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

const logs = mkdtempSync(join(tmpdir(), 'design-screens-'));
const failed = [];
try {
  for (const name of checks) {
    console.log(`== ${name} (${machine()})`);
    const viteLog = join(logs, `${name}.vite.log`);
    const result = spawnSync(process.execPath, [join(folder, name)], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, DESIGN_VITE_LOG: viteLog },
    });
    const lines = viteLines(viteLog);
    const notable = lines.filter((line) => /optimi[sz]|reload|outdated|error|failed/i.test(line));
    if (notable.length) console.log(`note ${name}: Vite said meanwhile:\n  ${notable.slice(-20).join('\n  ')}`);
    if (result.status !== 0) {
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
