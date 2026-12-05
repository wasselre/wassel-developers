import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('audit log: the database records team changes, and nobody can change or remove a row', () => {
  const run = spawnSync(process.execPath, ['scripts/test-audit-log-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ audit log database checks passed; synthetic data only\./);
  expect(run.status).toBe(0);
}, 120_000);
