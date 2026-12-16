// Runs the payment account documents database checks (PGlite, the real migration, synthetic data) with the unit
// tests, so a change that lets someone without the keys see a paper, read personal data whole, or open a file that is
// not this company's own paper fails.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('payment account documents keep their access, masking and file rules', () => {
  const run = spawnSync(process.execPath, ['scripts/test-payment-documents-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  expect(output).toMatch(/14 payment documents database checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
