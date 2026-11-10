// Runs the Finance database checks (PGlite, real migrations, synthetic data) with the unit tests:
// budgets and the VAT basis, funding reservations and commitments, bills matched to orders,
// receipts and repairs, holds, approval limits and four eyes, exports, postings and payments, and
// the acceptance scenarios of the build plan's Finance tab. A change that lets a preparer approve
// their own bill, a bill pass a hold, or a payment exceed what is outstanding fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('finance: budgets, funding, bills, holds, exports, postings and payments', () => {
  const run = spawnSync(process.execPath, ['scripts/test-finance-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ finance checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
