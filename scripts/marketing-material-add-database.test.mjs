// Runs the "Add marketing material" database checks (PGlite, real migrations, synthetic data) with the unit tests, so an
// upload that stays hidden, or a file added by someone who may not, fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('adding marketing material in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-material-add-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ marketing material checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
