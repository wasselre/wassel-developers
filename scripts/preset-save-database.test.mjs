// Runs the Marketing "Save preset" database checks (PGlite, the chain's own fix from 20261104200000,
// synthetic data) with the unit tests, so preset_save failing again fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('saving a marketing preset in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-preset-save-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ preset save checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
