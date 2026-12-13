// Runs the commission timing checks (PGlite, real migrations, synthetic data) with the unit tests, so a
// commission that can be paid before it is due, or with no proof, fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('a commission is paid only once it is due, and with proof', () => {
  const run = spawnSync(process.execPath, ['scripts/test-commission-timing-database.mjs'], { encoding: 'utf8', timeout: 580_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ commission timing checks passed/);
  expect(run.status).toBe(0);
}, 600_000);
