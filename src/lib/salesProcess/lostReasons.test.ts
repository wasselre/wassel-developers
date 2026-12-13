import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS, NOT_QUALIFIED_REASONS } from './config';
import { WANTS_TO_BUY_REASONS, stageForReason, stageWords, wantsToBuyLine, wantsToBuyShort } from './lostReasons';

const outcome = (type: string) => DEFAULT_SALES_PROCESS.followup_types.find((t) => t.type === type)!.allowed_outcomes.find((o) => o.value === 'not_interested')!;

describe('«غير مهتم»: the loss reason decides the stage', () => {
  const before = ['appointment_booking_call', 'whatsapp_follow_up', 'appointment_confirmation_call', 'no_show_recovery_call', 'register_call_result', 'evening_intro_call'];

  it.each(before)('%s: a real reason is Lost; not serious, wrong number and duplicate are Not qualified', (type) => {
    const preview = outcome(type).client_update_preview;
    for (const reason of [...WANTS_TO_BUY_REASONS, 'bought_elsewhere', 'other', 'a_company_reason']) expect(stageForReason(preview, reason), reason).toBe('خاسر');
    for (const reason of NOT_QUALIFIED_REASONS) expect(stageForReason(preview, reason), reason).toBe('غير مؤهل');
    expect(outcome(type).requires?.lost_reason).toBe(true);
  });

  it.each(['follow_up_call_after_visit', 'cancelled_reservation_follow_up'])('%s: Lost for every reason, as before', (type) => {
    for (const reason of [...WANTS_TO_BUY_REASONS, ...NOT_QUALIFIED_REASONS]) expect(stageForReason(outcome(type).client_update_preview, reason)).toBe('خاسر');
  });

  it('is said in words in both languages', () => {
    const { client_update_preview: preview } = outcome('appointment_booking_call');
    expect(stageWords(DEFAULT_SALES_PROCESS, preview, 'en')).toBe('Lost or Unqualified, by reason');
    expect(stageWords(DEFAULT_SALES_PROCESS, preview, 'ar')).toBe('خاسر أو غير مؤهل حسب السبب');
    expect(stageWords(DEFAULT_SALES_PROCESS, { stage: 'خاسر' }, 'en')).toBe('Lost');
    expect(stageWords(DEFAULT_SALES_PROCESS, undefined, 'en')).toBe('');
  });
});

it('says what stopped them in natural words, one line for a list and a sentence for the client', () => {
  const said = (lang: 'ar' | 'en') => WANTS_TO_BUY_REASONS.map((reason) => [wantsToBuyShort(reason, lang), wantsToBuyLine(reason, lang)]);
  expect(said('ar')).toEqual([
    ['يريد الشراء · رفض السعر', 'يريد الشراء. رفض بسبب السعر'],
    ['يريد الشراء · الموقع لا يناسبه', 'يريد الشراء. رفض لأن الموقع لا يناسبه'],
    ['يريد الشراء · الوحدة لا تناسبه', 'يريد الشراء. رفض لأن الوحدة لا تناسبه'],
    ['يريد الشراء · التوقيت لا يناسبه', 'يريد الشراء. رفض لأن التوقيت لا يناسبه'],
    ['يريد الشراء · مشكلة في التمويل', 'يريد الشراء. لم يكمل بسبب مشكلة في التمويل'],
  ]);
  expect(said('en')).toEqual([
    ['Wants to buy · refused: price', 'Wants to buy. Said no because of the price'],
    ['Wants to buy · wrong location', 'Wants to buy. Said no because of the location'],
    ['Wants to buy · unit didn’t fit', 'Wants to buy. Said no because the unit did not suit them'],
    ['Wants to buy · bad timing', 'Wants to buy. Said no because the timing was not right'],
    ['Wants to buy · financing problem', 'Wants to buy. Stopped because of a financing problem'],
  ]);
});

it('"wants to buy" has the same reasons here and in the database', () => {
  const dir = 'supabase/migrations/';
  const last = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(dir + f, 'utf8'))
    .filter((sql) => /FUNCTION app_private\.client_wants_to_buy/.test(sql)).at(-1)!;
  const list = last.match(/FUNCTION app_private\.client_wants_to_buy[\s\S]*?'lost_reason' IN \(([^)]*)\)/)![1]!;
  expect([...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])).toEqual([...WANTS_TO_BUY_REASONS]);
});
