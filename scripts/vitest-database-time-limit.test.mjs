import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DATABASE_TIME_LIMIT_MS, startsDatabase } from './vitest-database-time-limit.mjs';

describe('the database time limit', () => {
  it('runs before every test file', () => {
    expect(readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')).toMatch(/setupFiles: \['scripts\/vitest-database-time-limit\.mjs'\]/);
  });

  it('is a longer limit than vitest gives a test and a hook by default', () => {
    expect(DATABASE_TIME_LIMIT_MS).toBeGreaterThan(10_000);
  });

  it('applies to this file, whose name says database', ({ task }) => {
    expect(task.timeout).toBe(DATABASE_TIME_LIMIT_MS);
  });

  it('keeps a limit a test sets itself', ({ task }) => {
    expect(task.timeout).toBe(120_000);
  }, 120_000);

  it('knows a database test by its name or its use of PGlite', () => {
    expect(startsDatabase('api/_lib/platformData/activationFoundation.database.test.ts', '')).toBe(true);
    expect(startsDatabase('scripts/sales-s7-recheck1-database.test.mjs', '')).toBe(true);
    expect(startsDatabase('control/test/hq.test.mjs', "import { PGlite } from '@electric-sql/pglite';")).toBe(true);
    expect(startsDatabase('api/_lib/telephony/connection.test.ts', "import type { RpcClient } from './database.js';")).toBe(false);
    expect(startsDatabase('src/components/ui/standard/MonthPicker.test.tsx', "import { render } from '@testing-library/react';")).toBe(false);
    expect(startsDatabase('scripts/database/x.test.mjs', '')).toBe(false);
  });
});
