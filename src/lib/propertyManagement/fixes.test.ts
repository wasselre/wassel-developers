// The words for the property management fixes of November 2026 (migration *_pm_fixes_intake.sql):
// every refusal those functions raise has Arabic and English words, and the screens' match reasons
// and history actions are worded in both languages.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HISTORY_ACTIONS, LEGAL_OUTCOME, MATCH_WHY, REPAIR_OUTCOME, hasWords, historyWord, pmError, storedText, word } from './labels';

const migration = (): string => {
  const dir = 'supabase/migrations/';
  const name = readdirSync(dir).find((n) => n.endsWith('_pm_fixes_intake.sql'));
  if (!name) throw new Error('no *_pm_fixes_intake.sql migration');
  return readFileSync(dir + name, 'utf8');
};

describe('property management fixes: words', () => {
  it('every refusal these screens can reach is worded in Arabic and in English', () => {
    // Every property management migration (PROP-RV-2): a new refusal code without words fails here.
    const dir = 'supabase/migrations/';
    const sources = readdirSync(dir).filter((n) => /property_management|_pm_/.test(n)).map((n) => readFileSync(dir + n, 'utf8'));
    expect(sources.length).toBeGreaterThanOrEqual(12);
    const codes = new Set(sources.flatMap((sql) => [...sql.matchAll(/RAISE EXCEPTION '([a-z_]+):/g)].map((m) => m[1] ?? '')));
    // Raised while the migration itself runs, never to a person.
    codes.delete('pm_fixes_open_bills');
    expect(codes.size).toBeGreaterThan(230);
    for (const code of ['lease_dates', 'lease_duplicate', 'receipt_over_allocated', 'period_not_over', 'inspection_results', 'ejar_state', 'import_size']) expect(codes.has(code), code).toBe(true);
    for (const code of ['not_company_paid', 'contractor_not_linked', 'warranty_claim_open', 'legal_review_open', 'evidence_recorder',
      'route_acted_on', 'route_outside', 'route_withdraw_key', 'legal_review_refused', 'route_committed']) expect(codes.has(code), code).toBe(true);
    for (const code of codes) {
      // A blocked state and a completion carry their own codes after the colon, which have words too;
      // a phone match carries the name of the person on file, which is shown as it is.
      const detail = code === 'state_blocked' ? 'not_vacant' : code === 'completion_evidence' ? 'note'
        : code.startsWith('buyer_phone_') ? 'Omar has this phone'
          // An incomplete inspection lists its missing items after its words (shown by the inspection panel).
          : code === 'inspection_incomplete' ? '' : 'raw text';
      const ar = pmError(new Error(`${code}: ${detail}`), true);
      const en = pmError(new Error(`${code}: ${detail}`), false);
      expect(hasWords(code), code).toBe(true);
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
    // Every action the property migrations log has words (R9-U-6); anything else says a change was recorded.
    const dir = 'supabase/migrations/';
    const logged = new Set(readdirSync(dir).filter((n) => /property_management|_pm_/.test(n))
      .flatMap((n) => [...readFileSync(dir + n, 'utf8').matchAll(/pm_log\('[a-z_]+', [^,]+, '([a-z_]+[a-z])'/g)].map((m) => m[1] ?? '')));
    for (const action of logged) expect(HISTORY_ACTIONS[action], action).toBeDefined();
    // Built as 'lease_' || kind, so the pattern above cannot see them.
    for (const action of ['lease_ended', 'lease_terminated']) expect(HISTORY_ACTIONS[action], action).toBeDefined();
    expect(historyWord('some_new_action', false)).toBe('Recorded change');
    expect(historyWord('some_new_action', true)).toBe('تغيير مسجّل');
    // Sentences the database stores in English read in Arabic on an Arabic screen (R9-U-5).
    expect(storedText('Sold: the buyer in Sales owns it from 2026-10-07', true)).toBe('بيعت: يملكها المشتري في المبيعات من 2026-10-07');
    expect(storedText('Repair cancelled: Owner fixed it', true)).toBe('أُلغي طلب الصيانة: Owner fixed it');
    expect(storedText('Checked on site', true)).toBe('Checked on site');
    // The amounts the server gives are shown (R9-U-3); a hidden person is not named in English (R9-U-5).
    expect(pmError(new Error('bill_over_approved: Bills on this repair would come to 450.00, more than the approved 400.00'), false)).toContain('together SAR\u00a0450.00, approved SAR\u00a0400.00');
    expect(pmError(new Error('quote_below_billed: The repair is already billed 70.00; a quote cannot be less'), true)).toContain('70.00');
    expect(pmError(new Error('buyer_phone_on_file: Someone in People has this phone; say whether that is the buyer'), true)).not.toContain('Someone');
  });

  it('part 2: routing, warranty and Legal refusals and history read in both languages', () => {
    // One code, several reasons: each reason has its own words.
    expect(pmError(new Error('warranty_fields: Choose who gives the warranty'), true)).toBe('اختر من يعطي الضمان.');
    expect(pmError(new Error('warranty_state: Only a claim the warranty covers is closed this way'), false)).toBe('Only a claim the warranty covers is closed this way.');
    expect(pmError(new Error('charge_over: The charge is more than the repair was billed (150.00)'), false)).toContain('(billed SAR\u00a0150.00)');
    // A handoff refusal from the shared groundwork is worded there, not shown raw.
    expect(pmError(new Error('evidence_by_sender: The sender cannot record evidence'), true)).toMatch(/[؀-ۿ]/);
    expect(pmError(new Error('something_else: raw'), false)).toBe('The database refused this change; nothing was saved.');
    expect(pmError(new Error('something_else: raw'), true)).toBe('رفضت قاعدة البيانات هذا التغيير؛ لم يُحفظ شيء.');
    // RentPage reads «المحاسب» / "accountant" from the rent_off refusal to show how to switch rent on.
    expect(pmError(new Error('rent_off: Rent and owner money stay off'), true)).toContain('المحاسب');
    expect(pmError(new Error('rent_off: Rent and owner money stay off'), false)).toContain('accountant');
    // Actions logged through an expression, which the scan above cannot read.
    for (const action of ['sent_for_buying', 'sent_to_finance', 'warranty_accepted', 'warranty_refused', 'shared_party_linked', 'shared_party_unlinked']) {
      expect(word(HISTORY_ACTIONS, action, true), action).toMatch(/[؀-ۿ]/);
      expect(word(HISTORY_ACTIONS, action, false), action).not.toBe(action);
    }
  });

  it('R21: what Procurement or Finance acted on, and the refusals with more than one reason, say what to do', () => {
    const procurement = 'route_acted_on: Procurement already acted on it as PR-2026-0042; ask them to cancel it there, then come back here';
    expect(pmError(new Error(procurement), false)).toBe('Procurement already acted on it (request PR-2026-0042); ask them to cancel it there, then come back here.');
    expect(pmError(new Error(procurement), true)).toContain('PR-2026-0042');
    expect(pmError(new Error('route_acted_on: Procurement already acted on it as a request; ask them to cancel it there, then come back here'), false)).not.toContain('(request');
    expect(pmError(new Error('route_acted_on: Finance already acted on it with a bill; ask them to cancel the bill there, then come back here'), false)).toContain('cancel the bill there');
    expect(pmError(new Error('request_state: Reopen the finished work before a new quote'), false)).toBe('Reopen the finished work before a new quote.');
    expect(pmError(new Error('request_state: This request is closed'), false)).toBe('This request is closed, or its state does not allow this.');
    expect(pmError(new Error('agreement_state: Only a draft or an active agreement is reviewed'), true)).toBe('لا يُرسل إلى الشؤون القانونية إلا مسودة أو اتفاقية سارية.');
    expect(pmError(new Error('contractor_not_found: The quote names no contractor'), false)).toContain("choose the repair's contractor first");
    expect(pmError(new Error("evidence_recorder: You recorded Legal's answer, so someone else activates the agreement"), false)).toContain('activates');
    expect(pmError(new Error('bearer_billed: raw'), false)).toContain('a posted one is paid');
    expect(word(LEGAL_OUTCOME, 'manual_evidence', false)).toBe('Recorded by hand');
    expect(storedText('Bill corrected, repair cancelled: Not owed', true)).toBe('صُحّحت الفاتورة، أُلغي طلب الصيانة: Not owed');
  });

  it("R24: a repair Procurement ordered or whose bill Finance approved stays, and the receivers' answers read in words", () => {
    const ordered = 'route_committed: Procurement has ordered it as PO-2026-0031, so the repair stays as it is; complete it';
    expect(pmError(new Error(ordered), false)).toBe('Procurement has ordered it (order PO-2026-0031), so the repair stays as it is: complete it.');
    expect(pmError(new Error(ordered), true)).toContain('PO-2026-0031');
    expect(pmError(new Error('route_committed: Finance has approved the bill, so the repair stays as it is; complete it'), false))
      .toBe('Finance has approved the bill, so the repair stays as it is: complete it.');
    expect(pmError(new Error('request_state: Complete the work first'), false)).toBe('Record the work as done first, then close the repair.');
    expect(pmError(new Error('legal_review_stale: x'), false)).toContain('or its terms');
    // R26-U-3, R26-U-5: "issued the order" in Arabic; Finance's refusal names its bill.
    expect(pmError(new Error(ordered), true)).toContain('أصدرت المشتريات أمر الشراء PO-2026-0031');
    expect(pmError(new Error('route_committed: Finance has approved bill INV-2026-77, so the repair stays as it is; complete it'), false))
      .toBe('Finance has approved the bill INV-2026-77, so the repair stays as it is: complete it.');
    expect(pmError(new Error('route_committed: Finance has approved bill without a number, so the repair stays as it is; complete it'), false))
      .toBe('Finance has approved the bill, so the repair stays as it is: complete it.');
    for (const outcome of ['request_created', 'ordered', 'received', 'bill_registered', 'approved', 'posted', 'paid', 'billed_earlier']) {
      expect(word(REPAIR_OUTCOME, outcome, true), outcome).toMatch(/[؀-ۿ]/);
      expect(word(REPAIR_OUTCOME, outcome, false), outcome).not.toBe(outcome);
    }
  });
});
