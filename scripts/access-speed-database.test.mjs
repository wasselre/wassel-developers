// Runs the access-speed database checks (PGlite, real migrations, synthetic data) with the unit tests:
// every rewritten access helper answers as the old one did, and can()'s memo never answers stale.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('access speed: the new access helpers answer exactly as the old ones', () => {
  const run = spawnSync(process.execPath, ['scripts/test-access-speed-database.mjs'], { encoding: 'utf8', timeout: 580_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) access speed checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(47);
  expect(run.status).toBe(0);
}, 600_000);
