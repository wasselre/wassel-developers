// Runs the dispute evidence database checks (PGlite, the real migration, synthetic data) with the unit tests, so a
// change that lets someone without the keys see a payment's evidence, read the payer's details whole, or write evidence
// from the browser fails.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('dispute evidence keeps its access, masking and service-only writes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-payment-disputes-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  expect(output).toMatch(/15 payment disputes database checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
