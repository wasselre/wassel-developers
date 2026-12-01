// Runs the File AI property paper checks (PGlite, the real file AI migrations, synthetic data) with the
// unit tests, so a change that lets a lease, deed, ID or proxy paper reach File AI fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management papers never reach File AI', () => {
  const run = spawnSync(process.execPath, ['scripts/test-file-ai-pm-papers-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  expect(output).toMatch(/10 File AI property paper checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
