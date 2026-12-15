// Runs the Marketing Engagement database checks (PGlite, every migration, synthetic data) with the unit tests: the
// inbox keeps clients and inbox scopes apart, replies and hiding go through the server, readings stay honest, and a
// person reaches Sales through the Sales intake.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing engagement: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-engagement-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing engagement checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(12);
  expect(run.status).toBe(0);
}, 300_000);
