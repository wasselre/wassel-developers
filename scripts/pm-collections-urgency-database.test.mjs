// Runs the Collections urgency database checks (PGlite, real migrations, synthetic data) with the unit
// tests, as scripts/pm-daily-money-database.test.mjs does for daily money.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management collections urgency: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-collections-urgency-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm collections urgency checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(12);
  expect(run.status).toBe(0);
}, 300_000);
