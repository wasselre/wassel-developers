// Runs the broker portal, tracked link, review and campaign checks (PGlite, real migrations, synthetic data)
// with the unit tests, so a broker seeing something private or a campaign showing a made-up cost fails the
// same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('broker portal, tracked links, entitlement review and campaign cost in the database', () => {
  const run = spawnSync(process.execPath, ['scripts/test-broker-campaigns-database.mjs'], { encoding: 'utf8', timeout: 580_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ broker portal, tracked link, review and campaign checks passed/);
  expect(run.status).toBe(0);
}, 600_000);
