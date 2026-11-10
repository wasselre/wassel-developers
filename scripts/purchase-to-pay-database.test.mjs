// Runs the joint purchase-to-pay checks (PGlite, the real Procurement and Finance migrations on the
// shared groundwork, synthetic data) with the unit tests: one purchase from request to payment
// across both workspaces, holds on a bill for more than was received or at a higher price, the
// sender never answering its own handoff, no prices for the receiving inspector, files named in
// handoffs, and retries. A change on either side that breaks the handoffs between them fails the
// same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('purchase to pay: Procurement and Finance from request to payment', () => {
  const run = spawnSync(process.execPath, ['scripts/test-purchase-to-pay-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ purchase-to-pay checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
