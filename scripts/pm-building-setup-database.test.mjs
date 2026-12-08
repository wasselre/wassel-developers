// Runs the building setup database checks (PGlite, real migrations, synthetic data) with the unit tests, as
// scripts/pm-buildings-database.test.mjs does for buildings first.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management building setup: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-building-setup-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(11);
  expect(run.status).toBe(0);
}, 300_000);
