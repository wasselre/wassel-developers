// Runs the National Address database checks (PGlite, the real migration, synthetic data) with the unit tests, so a
// change that lets someone record an address Saudi Post did not confirm, or read a buyer outside their scope, fails.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('National Address checks keep their access, reuse and limit rules', () => {
  const run = spawnSync(process.execPath, ['scripts/test-national-address-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  expect(output).toMatch(/10 National Address database checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
