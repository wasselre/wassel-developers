// The words for the property management fixes of November 2026 (migration *_pm_fixes_intake.sql):
// every refusal those functions raise has Arabic and English words, and the screens' match reasons
// and history actions are worded in both languages.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HISTORY_ACTIONS, MATCH_WHY, pmError, word } from './labels';

const migration = (): string => {
  const dir = 'supabase/migrations/';
  const name = readdirSync(dir).find((n) => n.endsWith('_pm_fixes_intake.sql'));
  if (!name) throw new Error('no *_pm_fixes_intake.sql migration');
  return readFileSync(dir + name, 'utf8');
};

describe('property management fixes: words', () => {
  it('every refusal these screens can reach is worded in Arabic and in English', () => {
    // The fixes' migration, the portfolio and maintenance doors it replaces or calls, and the bill
    // step of the money migration that a repair's bill goes through.
    const dir = 'supabase/migrations/';
    const sources = readdirSync(dir).filter((n) => /_property_management_(portfolio|maintenance)\.sql$|_pm_fixes_intake\.sql$/.test(n))
      .map((n) => readFileSync(dir + n, 'utf8'));
    const money = readFileSync(dir + (readdirSync(dir).find((n) => n.endsWith('_property_management_money.sql')) ?? ''), 'utf8');
    const billStep = money.slice(money.indexOf("IF p_action = 'bill_save' THEN"), money.indexOf("ELSIF p_action = 'settlement_propose' THEN"));
    const codes = new Set([...sources, billStep].flatMap((sql) => [...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map((m) => m[1] ?? '')));
    // Raised while the migration itself runs, never to a person.
    codes.delete('pm_fixes_open_bills');
    expect(codes.size).toBeGreaterThan(80);
    for (const code of codes) {
      // A blocked state and a completion carry their own codes after the colon, which have words too;
      // a phone match carries the name of the person on file, which is shown as it is.
      const detail = code === 'state_blocked' ? 'not_vacant' : code === 'completion_evidence' ? 'note'
        : code.startsWith('buyer_phone_') ? 'Omar has this phone' : 'raw text';
      const ar = pmError(new Error(`${code}: ${detail}`), true);
      const en = pmError(new Error(`${code}: ${detail}`), false);
      expect(ar, code).not.toContain('raw text');
      expect(en, code).not.toContain('raw text');
      expect(ar, code).toMatch(/[؀-ۿ]/);
      expect(en, code).not.toMatch(/[؀-ۿ]/);
    }
  });

  it('a completion names what it still needs, and a phone match names the person on file', () => {
    expect(pmError(new Error('completion_evidence: photo:after,note'), false)).toBe('Completion needs an after photo and a note. Missing: an after photo, a note of what was done.');
    expect(pmError(new Error('completion_evidence: photo:after'), true)).toContain('صورة بعد العمل');
    expect(pmError(new Error('buyer_phone_on_file: Ahmed Tenant has this phone; say whether that is the buyer'), false)).toContain('(Ahmed Tenant)');
  });

  it('match reasons and the new history actions read in both languages', () => {
    for (const why of ['building_number', 'name_district', 'unit_number', 'unit_name']) {
      expect(word(MATCH_WHY, why, true)).toMatch(/[؀-ۿ]/);
      expect(word(MATCH_WHY, why, false)).not.toBe(why);
    }
    for (const action of ['created_despite_matches', 'no_manager_confirmed', 'buyer_owner_added', 'unit_assigned']) {
      expect(migration()).toContain(`'${action}'`);
      expect(word(HISTORY_ACTIONS, action, true)).toMatch(/[؀-ۿ]/);
      expect(word(HISTORY_ACTIONS, action, false)).not.toBe(action);
    }
    expect(word(HISTORY_ACTIONS, 'quote_added', false), 'an action with no words is shown as it came').toBe('quote_added');
  });
});
