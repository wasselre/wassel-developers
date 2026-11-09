import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUNDWORK_ERRORS, groundworkError, refusalCode } from './errors';

const migration = readdirSync('supabase/migrations').find((n) => n.endsWith('_shared_groundwork.sql'));

describe('shared groundwork refusals', () => {
  it('words every code the migration raises, in Arabic and English', () => {
    expect(migration).toBeTruthy();
    const sql = readFileSync(`supabase/migrations/${migration}`, 'utf8');
    const codes = new Set([...sql.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]*):/g)].map((m) => m[1]));
    expect(codes.size).toBeGreaterThan(20);
    for (const code of codes) {
      expect(GROUNDWORK_ERRORS[code], code).toBeDefined();
      expect(GROUNDWORK_ERRORS[code][0]).toMatch(/[؀-ۿ]/);
      expect(GROUNDWORK_ERRORS[code][1]).toMatch(/[A-Za-z]/);
    }
  });

  it('reads the code before the colon and leaves other messages as they are', () => {
    expect(refusalCode(new Error('party_duplicate_cr: 1234'))).toBe('party_duplicate_cr');
    expect(groundworkError(new Error('four_eyes_required: x'), false)).toMatch(/a colleague with bank-details permission/);
    expect(groundworkError(new Error('four_eyes_required: x'), true)).toMatch(/زميل لديه صلاحية/);
    expect(groundworkError(new Error('Something else'), false)).toBe('Something else');
    expect(groundworkError(new TypeError('Failed to fetch'), true)).toMatch(/تعذّر الاتصال/);
    expect(groundworkError(new Error('new row for relation "app_parties" violates check constraint "app_parties_city_check"'), false)).toMatch(/too long or not allowed/);
    expect(groundworkError(new Error('duplicate key value violates unique constraint "app_parties_cr"'), false)).toMatch(/a moment ago/);
  });
});
