import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('wallet: shadow and funded charging, subscriptions, AI, payments, permissions, storage and statements', () => {
  const run = spawnSync(process.execPath, ['scripts/test-wallet-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ wallet checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
