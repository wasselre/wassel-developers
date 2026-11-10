// Runs the Legal database checks (PGlite, real migrations, synthetic data) with the unit tests:
// a version cleared for signing after a newer one arrived, a signed copy replaced, a requester
// reading private advice, a restricted matter opening to someone not named, or a handoff
// answered for the wrong source version fails the same run as everything else.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('legal: requests, agreements, signed copies, matters, standard terms and handoffs', () => {
  const run = spawnSync(process.execPath, ['scripts/test-legal-database.mjs'], { encoding: 'utf8', timeout: 280_000 });
  const output = run.stdout + run.stderr;
  expect(output).not.toMatch(/^FAIL /m);
  const passed = Number(/(\d+) legal checks passed/.exec(output)?.[1] ?? 0);
  expect(passed).toBeGreaterThanOrEqual(23);
  expect(output).toMatch(/legal checks passed, 0 failed/);
  expect(run.status).toBe(0);
}, 300_000);
