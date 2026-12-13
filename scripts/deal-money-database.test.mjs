// Runs the deal money checks (PGlite, real migrations, synthetic data) with the unit tests, so money
// refunded twice, over the limit or by one person alone fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('a cancelled deal’s money is refunded once, within the limit, by two people', () => {
  const run = spawnSync(process.execPath, ['scripts/test-deal-money-database.mjs'], { encoding: 'utf8', timeout: 580_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ deal money checks passed/);
  expect(run.status).toBe(0);
}, 600_000);
