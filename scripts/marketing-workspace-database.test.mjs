// Runs the marketing workspace database checks (PGlite, real Meta and Paid ads migrations, synthetic data)
// with the unit tests, so a stale design that could be released, or a rule that could act, fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('the marketing workspace in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-workspace-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ marketing workspace checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
