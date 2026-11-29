// Runs the WhatsApp line read checks (PGlite, the real table, policies and migration, synthetic data)
// with the unit tests, so the inbox losing the company's line list fails the same run.
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('WhatsApp lines are readable by the people who use them', () => {
  const run = spawnSync(process.execPath, ['scripts/test-whatsapp-numbers-read-database.mjs'], { encoding: 'utf8', timeout: 110_000 });
  expect(run.stdout + run.stderr).toMatch(/6 WhatsApp line read checks passed/);
  expect(run.status).toBe(0);
}, 120_000);
