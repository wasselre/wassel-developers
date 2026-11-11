import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('calling: connections, shared ingest, Hatif recordings and contact sync', () => {
  const run = spawnSync(process.execPath, ['scripts/test-calling-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ calling database checks passed; synthetic data only\./);
  expect(run.status).toBe(0);
}, 300_000);
