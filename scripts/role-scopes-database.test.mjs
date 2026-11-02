// Runs the role scope checks (PGlite, real migrations, synthetic data) with the unit tests, so a
// change that lets own, team or all rows, files, exports or cached rows cross a scope fails the
// same run as everything else (acceptance test X01).
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('role scopes: own, team and all, people who leave, files, exports and cached rows stay in scope', () => {
  const run = spawnSync(process.execPath, ['scripts/test-role-scopes-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ role scope checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
