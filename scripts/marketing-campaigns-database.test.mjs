// Runs the Marketing campaigns' database checks (PGlite, every migration, synthetic data) with the unit tests: campaigns,
// links and codes, the agent's proposal and limits, rules that suggest or act, budget and spend, all per marketing client.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('marketing campaigns: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-marketing-campaigns-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) marketing campaign checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(15);
  expect(run.status).toBe(0);
}, 300_000);
