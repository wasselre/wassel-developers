// Runs the Project material plan-lookup database check (PGlite, the real function and migration, synthetic data)
// with the unit tests: the count of offered units without a plan answers as before for each person.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('project material: units without a plan count as before', () => {
  const run = spawnSync(process.execPath, ['scripts/test-project-material-plan-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/1 project material check passed/);
  expect(run.status).toBe(0);
}, 120_000);
