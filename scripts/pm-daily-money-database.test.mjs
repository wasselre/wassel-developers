// Runs the daily money database checks (PGlite, real migrations, synthetic data) with the unit
// tests, as scripts/pm-contract-requests-database.test.mjs does for contract requests.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management daily money: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-daily-money-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm daily money checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(8);
  expect(run.status).toBe(0);
}, 300_000);
