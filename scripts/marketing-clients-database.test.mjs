// Runs the Marketing clients' database checks (PGlite, every migration, synthetic data) with the unit tests:
// clients' work stays apart at row security, write guards and link checks, and nobody's access changes.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing clients and identities: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-clients-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing client checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(12);
  expect(run.status).toBe(0);
}, 300_000);
