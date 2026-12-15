// Runs the Marketing plans and Home database checks (PGlite, every migration, synthetic data) with the unit tests:
// plans keep each client apart and count each budget once, and one approvals list follows the clients' paths.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing plans, approvals and the agent log: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-plans-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing plan checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(11);
  expect(run.status).toBe(0);
}, 300_000);
