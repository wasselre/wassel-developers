// Runs the lease, tenant and owner pages' database checks (PGlite, real migrations, synthetic data) with the unit tests.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management lease, tenant and owner pages: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-lease-pages-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) pm lease page checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(14);
  expect(run.status).toBe(0);
}, 300_000);
