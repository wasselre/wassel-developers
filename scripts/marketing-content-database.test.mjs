// Runs the Marketing Content section's database checks (PGlite, every migration, synthetic data) with the unit tests:
// packages, outdated-materials warnings, picture versions and client styles, each filtered by client.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing content: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-content-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing content checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(10);
  expect(run.status).toBe(0);
}, 300_000);
