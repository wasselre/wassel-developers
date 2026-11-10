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
  it('every refusal the migration raises is worded in Arabic and in English', () => {
    const codes = new Set([...migration().matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map((m) => m[1] ?? ''));
    // Codes whose words carry the detail after the colon, or that the shared words already cover.
    const shown = new Set(['completion_evidence', 'state_value', 'marketing_state', 'payment_amount', 'request_fields', 'request_place', 'request_title',
      'request_state', 'quote_scope', 'quote_state', 'owner_not_owner', 'approval_evidence', 'not_emergency', 'approval_route', 'request_time',
      'photo_kind', 'file_not_found', 'contractor_not_found', 'cost_bearer', 'quote_pending', 'building_not_found', 'building_in_use',
      'unit_in_use', 'ownership_not_found', 'ownership_ended']);
    for (const code of codes) {
      if (shown.has(code)) continue;
      const ar = pmError(new Error(`${code}: raw text`), true);
      const en = pmError(new Error(`${code}: raw text`), false);
      expect(ar, code).not.toContain('raw text');
      expect(en, code).not.toContain('raw text');
      expect(ar, code).toMatch(/[؀-ۿ]/);
      expect(en, code).not.toMatch(/[؀-ۿ]/);
    }
    expect(codes.has('possible_duplicate') && codes.has('unit_no_manager') && codes.has('repair_billed')).toBe(true);
  });

  it('match reasons and the new history actions read in both languages', () => {
    for (const why of ['building_number', 'name_district', 'unit_number', 'unit_name']) {
      expect(word(MATCH_WHY, why, true)).toMatch(/[؀-ۿ]/);
      expect(word(MATCH_WHY, why, false)).not.toBe(why);
    }
    for (const action of ['created_despite_matches', 'no_manager_confirmed', 'buyer_owner_added']) {
      expect(migration()).toContain(`'${action}'`);
      expect(word(HISTORY_ACTIONS, action, true)).toMatch(/[؀-ۿ]/);
      expect(word(HISTORY_ACTIONS, action, false)).not.toBe(action);
    }
    expect(word(HISTORY_ACTIONS, 'occupancy_changed', false), 'an action with no words is shown as it came').toBe('occupancy_changed');
  });
});
