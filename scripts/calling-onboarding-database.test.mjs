import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('calling: automatic Hatif onboarding (S6) on PGlite', () => {
  const run = spawnSync(process.execPath, ['scripts/test-calling-onboarding-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ calling onboarding database checks passed; synthetic data only\./);
  expect(run.status).toBe(0);
}, 300_000);
