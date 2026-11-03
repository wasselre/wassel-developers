// Runs the file access checks (PGlite, real migrations, synthetic data) with the unit tests, so a
// change that lets a file reach someone who cannot see what it is attached to, or a portal that
// is switched off, fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('file access: files follow the records and property rows they are attached to, and portals what they show', () => {
  const run = spawnSync(process.execPath, ['scripts/test-file-access-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  expect(run.stdout + run.stderr).toMatch(/\d+ file access checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
