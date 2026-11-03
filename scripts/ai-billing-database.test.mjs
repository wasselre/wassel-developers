// Runs the AI billing checks (PGlite, the real migration, synthetic data) with the unit tests, so a
// change that lets a call past the ceiling, bills what must stay free or shows a client a supplier
// fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('AI billing: holds, prices, the ceiling, breakers, month close, payments and the runner refused', () => {
  const run = spawnSync(process.execPath, ['scripts/test-ai-billing-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ AI billing checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
