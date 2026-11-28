// Runs the campaign placement database checks (PGlite, the real marketing and placement migrations,
// synthetic data) with the unit tests, so a campaign that cannot carry a story placement fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('campaign placements in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-campaign-placements-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/7 campaign placement checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
