// Runs the Marketing «السوق» database checks (PGlite, every migration, synthetic data) with the unit tests:
// competitors, their file and the agent's opportunities stay each client's own, cite a lawful source, and approving
// one makes only a request, a draft campaign or a plan change.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing market: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-market-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing market checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(12);
  expect(run.status).toBe(0);
}, 300_000);
