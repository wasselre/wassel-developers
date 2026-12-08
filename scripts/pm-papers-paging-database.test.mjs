// Runs the papers paging database checks (PGlite, real migrations, synthetic data) with the unit tests:
// app_pm_papers_page answers app_pm_papers' rows a page at a time, and the rewritten unit-row helpers
// answer as the old ones.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('papers paging: the paged read and the rewritten unit-row helpers answer exactly as before', () => {
  const run = spawnSync(process.execPath, ['scripts/test-pm-papers-paging-database.mjs'], { encoding: 'utf8', timeout: 580_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) papers paging checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(40);
  expect(run.status).toBe(0);
}, 600_000);
