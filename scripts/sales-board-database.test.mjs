// Runs the manager board's database checks (PGlite, real migrations, synthetic data) with the unit
// tests, so alarms opening and closing, scope and "No data" fail the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('manager board: alarms, scope, targets, pipeline and "No data" in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-sales-board-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ manager board checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
