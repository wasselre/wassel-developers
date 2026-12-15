// Runs the Marketing results' database checks (PGlite, every migration, synthetic data) with the unit tests:
// spend to sales value and return, first and last source, journeys, reports, the project tab and the source rule,
// with every reader keeping marketing clients apart and unknown never shown as zero.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing results: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-results-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing results checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(9);
  expect(run.status).toBe(0);
}, 300_000);
