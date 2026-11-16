// Runs the Projects & Inventory V1 database checks (PGlite, the real migration, synthetic data) with the
// unit tests, so a change that opens the reader without its switch or lets a person read another's draft fails here.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('Projects & Inventory: reader permissions, switch, rules, buildings, drafts, runs and unit fields', () => {
  const run = spawnSync(process.execPath, ['scripts/test-projects-inventory-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ Projects & Inventory checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
