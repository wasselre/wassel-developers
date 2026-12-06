// Runs the owner statement → owner payment and month close database checks (PGlite, real migrations, synthetic data)
// with the unit tests, as scripts/pm-repairs-database.test.mjs does for repairs.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management owner money: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-owner-money-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm owner money checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(7);
  expect(run.status).toBe(0);
}, 300_000);
