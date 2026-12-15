// Runs the Ejar send-a-lease database checks (PGlite, real migrations, synthetic data) with the unit tests, as
// scripts/pm-places-database.test.mjs does for places.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('Ejar send a lease: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-ejar-journey-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) ejar journey checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(14);
  expect(run.status).toBe(0);
}, 300_000);
