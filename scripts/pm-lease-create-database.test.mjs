// Runs the direct lease creation database checks (PGlite, real migrations, synthetic data) with the unit tests.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management direct lease creation: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-lease-create-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm lease create checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(10);
  expect(run.status).toBe(0);
}, 300_000);
