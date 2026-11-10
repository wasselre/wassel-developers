// Runs the Procurement checks (PGlite, real migrations, synthetic data) with the unit tests: one
// request per retry, awards tied to their versions, the four gates on issuing an order (Finance,
// Legal, the issued file, and nobody issuing on evidence they recorded), held excess on receiving,
// no prices for the receiving inspector, the repairs Property management hands over, and files
// opening only to the people who see their rows.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('procurement: requests, quotes, awards, order gates, receiving and handoffs', () => {
  const run = spawnSync(process.execPath, ['scripts/test-procurement-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ procurement checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
