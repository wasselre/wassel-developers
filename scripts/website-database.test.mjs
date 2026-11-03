// Runs the company website's database checks (PGlite, real migrations, synthetic data) with the
// unit tests, so permissions, what the site may read and requests reaching Sales fail the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('company website: workspace permissions, public reads, prices and requests in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-website-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ website checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
