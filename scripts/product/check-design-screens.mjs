#!/usr/bin/env node
/**
 * Runs every screen's rendered check in scripts/product/rendered/*.mjs, one after another (each starts its own
 * Vite and browser), and exits 1 if any of them fails. Every check still runs when an earlier one fails, so one
 * run reports them all.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const folder = join(root, 'scripts', 'product', 'rendered');
const checks = readdirSync(folder).filter((name) => name.endsWith('.mjs')).sort();

if (!checks.length) {
  console.error('FAIL design screen checks: no checks found in scripts/product/rendered');
  process.exit(1);
}

const failed = [];
for (const name of checks) {
  console.log(`== ${name}`);
  const result = spawnSync(process.execPath, [join(folder, name)], { cwd: root, stdio: 'inherit', env: process.env });
  if (result.status !== 0) failed.push(`${name} (${result.error ? result.error.message : `exit ${result.status ?? result.signal}`})`);
}

if (failed.length) {
  console.error(`FAIL design screen checks: ${failed.length} of ${checks.length} failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`Design screen checks passed (${checks.length}: ${checks.join(', ')}).`);
