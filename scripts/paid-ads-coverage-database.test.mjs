// Runs the Paid ads coverage checks (PGlite, real migrations, synthetic data) with the unit tests,
// so a made-up spend figure on the Paid ads screen fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('Paid ads coverage in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-paid-ads-coverage-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ paid ads coverage checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
