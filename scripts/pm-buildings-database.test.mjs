// Runs the buildings-first database checks (PGlite, real migrations, synthetic data) with the
// unit tests, as scripts/pm-contract-requests-database.test.mjs does for contract requests.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management buildings first: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-buildings-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm buildings checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(7);
  expect(run.status).toBe(0);
}, 300_000);
