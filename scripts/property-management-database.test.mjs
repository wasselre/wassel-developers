// Runs the property management database checks (PGlite, real migrations, synthetic data) with
// the unit tests, so a change that breaks the workspace's permissions, money or portals fails
// the same run as everything else instead of waiting for someone to run the script by hand.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('property management: every database check passes', () => {
  const run = spawnSync(process.execPath, ['scripts/test-property-management-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) (?:property management )?checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(48);
  expect(run.status).toBe(0);
}, 300_000);
