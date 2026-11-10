// Runs the property management fixes' database checks (PGlite, real migrations, synthetic data)
// with the unit tests, as scripts/property-management-database.test.mjs does for the workspace.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management fixes: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-fixes-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm fixes checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(23);
  expect(run.status).toBe(0);
}, 300_000);
