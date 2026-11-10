// Runs the HR database checks (PGlite, real migrations, synthetic data) with the unit tests: one
// record per employee, sensitive details only to their key, leave balances that reverse once,
// checklists that wait for Team & Access, Legal and the pay pack receipt, and packs that change only
// through a linked adjustment. A change that shows a line manager a salary or a leave reason, lets
// someone approve their own leave or receive their own pack, or puts terms in a handoff fails here.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('HR: employees, sensitive details, jobs, checklists, handoffs, leave, time and pay packs', () => {
  const run = spawnSync(process.execPath, ['scripts/test-hr-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ HR checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
