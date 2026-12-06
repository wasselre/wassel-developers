// Runs the contract requests' database checks (PGlite, real migrations, synthetic data) with the
// unit tests, as scripts/pm-fixes-database.test.mjs does for the property management fixes.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management contract requests: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-contract-requests-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm contract request checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(18);
  expect(run.status).toBe(0);
}, 300_000);
