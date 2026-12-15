// Runs the shared unit database checks (PGlite, real migrations, synthetic data) with the unit tests:
// the parts read from the records, the first firm commitment winning, the transfer moving ownership and
// asking about management, sales with a tenant, maintenance pausing both offers, price events, blocking,
// people, inquiry routing and the strip's access. A change that lets a lease and a reservation both win
// fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('shared unit: parts, cross rules, people and inquiries', () => {
  const run = spawnSync(process.execPath, ['scripts/test-shared-unit-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ shared unit checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
