// Runs the shared groundwork checks (PGlite, real migrations, synthetic data) with the unit
// tests: the four workspaces, the shared party list and bank details, handoffs between
// workspaces, and the file guard on records. A change that lets a handoff be seen by the wrong
// side, a bank account be verified by the person who typed it, or a record take a file its
// saver cannot open fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('shared groundwork: parties, handoffs, workspace switches and the record file guard', () => {
  const run = spawnSync(process.execPath, ['scripts/test-shared-groundwork-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ shared groundwork checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
