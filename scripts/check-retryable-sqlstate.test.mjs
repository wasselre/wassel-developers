import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { retryableRaises } from './check-retryable-sqlstate.mjs';

describe('retryable SQLSTATE guard', () => {
  it('flags 40001 and 40P01 raises in migrations after the fix, by code or name', () => {
    const later = '20261020000000_x.sql';
    expect(retryableRaises([
      [later, "RAISE EXCEPTION 'X' USING ERRCODE='40001';\nRAISE EXCEPTION 'Y' USING ERRCODE = 'WS409';"],
      ['20261020000001_y.sql', "RAISE SQLSTATE '40P01';\nRAISE EXCEPTION USING ERRCODE = 'serialization_failure';\nRAISE deadlock_detected;"],
    ])).toEqual([
      `${later}:1: RAISE EXCEPTION 'X' USING ERRCODE='40001';`,
      "20261020000001_y.sql:1: RAISE SQLSTATE '40P01';",
      "20261020000001_y.sql:2: RAISE EXCEPTION USING ERRCODE = 'serialization_failure';",
      '20261020000001_y.sql:3: RAISE deadlock_detected;',
    ]);
  });

  it('leaves the history and the fixing migration alone', () => {
    expect(retryableRaises([
      ['20261008130000_old.sql', "USING ERRCODE='40001'"],
      ['20261019120000_alkhoyool_never_raise_40001.sql', "USING ERRCODE='40001'"],
    ])).toEqual([]);
  });

  it('passes on the repository migrations', () => {
    const dir = 'supabase/migrations/';
    const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).map((n) => [n, readFileSync(dir + n, 'utf8')]);
    expect(retryableRaises(files)).toEqual([]);
  });
});
