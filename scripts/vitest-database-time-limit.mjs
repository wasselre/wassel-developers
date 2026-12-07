/**
 * A longer time limit for the tests that start a database (coordinator, 7 Dec 2026). vite.config.ts runs this before
 * every test file (`test.setupFiles`).
 *
 * A test that starts PGlite spends most of its time starting the database and loading the schema, not in what it
 * checks. vitest's default limits (5 s a test, 10 s a hook) are about the time a laptop takes to do that. On GitHub's
 * 2-core machines it can take longer, and the test then fails with "Test timed out in 5000ms" although every assertion
 * would pass: on 7 Dec, 2 of 4 GitHub runs failed this way, on tests that pass on the same commit elsewhere.
 *
 * So a database test file gets DATABASE_TIME_LIMIT_MS for each test and hook. This is a limit on time only: no
 * assertion, retry or skip changes, and a test that fails still fails. A limit a file or test sets itself
 * (`vi.setConfig`, or a number after the test's function) still applies, as before.
 *
 * A database test file is one whose name says database (72 files on 7 Dec), or whose own code uses PGlite
 * (`@electric-sql/pglite`, 23 more). The other 725 test files keep vitest's limits.
 */
import { readFileSync } from 'node:fs';
import { expect, vi } from 'vitest';

export const DATABASE_TIME_LIMIT_MS = 30_000;

/** Whether the test file at `path`, with source `source`, starts a database. */
export function startsDatabase(path, source) {
  if (/database/i.test(String(path).split(/[\\/]/).pop() ?? '')) return true;
  return source.includes('@electric-sql/pglite');
}

function source(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

const path = expect.getState().testPath ?? '';
if (path && startsDatabase(path, source(path))) {
  vi.setConfig({ testTimeout: DATABASE_TIME_LIMIT_MS, hookTimeout: DATABASE_TIME_LIMIT_MS });
}
