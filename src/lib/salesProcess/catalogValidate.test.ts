import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS } from './config';
import { actionYields2, validateCatalog } from './catalogValidate';
import type { SalesProcessConfig } from './types';

const roles = ['manager', 'agent', 'customer_service'];
const active = DEFAULT_SALES_PROCESS.followup_types.map((t) => t.type);
const config = { live_response_types: ['missed_call_callback', 'appointment_booking_call', 'evening_intro_call'], backstop_followup_type: 'whatsapp_follow_up', backstop_no_show_type: 'no_show_recovery_call' };
const clone = (): SalesProcessConfig => structuredClone(DEFAULT_SALES_PROCESS);
const out = (c: SalesProcessConfig) => (c.followup_types.find((t) => t.type === 'whatsapp_follow_up')!.allowed_outcomes.find((o) => o.value === 'interested'))!;

describe('browser catalog validator (twin of sales_catalog_validate)', () => {
  it('accepts the seed', () => {
    expect(validateCatalog(DEFAULT_SALES_PROCESS, { activeTypes: active, roles, config })).toEqual([]);
  });

  it('reports a dead end, an unknown type, a delay out of range and an inactive type, each where it is', () => {
    const c = clone();
    out(c).next_action_preview = { kind: 'none' };
    const p1 = validateCatalog(c, { activeTypes: active, roles });
    expect(p1).toHaveLength(1);
    expect(p1[0]).toMatchObject({ type: 'whatsapp_follow_up', outcome: 'interested' });
    expect(p1[0]!.en).toMatch(/needs a next action/);
    expect(p1[0]!.ar).toBeTruthy();
    out(c).next_action_preview = { kind: 'create_followup', create_followup_type: 'nope' as never, delay: { value: 2000, unit: 'minutes' } };
    const p2 = validateCatalog(c, { activeTypes: active, roles }).map((p) => p.en);
    expect(p2.some((m) => /unknown follow-up type "nope"/.test(m))).toBe(true);
    expect(p2.some((m) => /a delay in minutes must be a whole number from 0 to 1440/.test(m))).toBe(true);
    const p3 = validateCatalog(DEFAULT_SALES_PROCESS, { activeTypes: active.filter((t) => t !== 'quality_review'), roles });
    expect(p3.map((p) => [p.type, /not an active Sales task type/.test(p.en)])).toEqual([['quality_review', true]]);
  });

  it('refuses the retired offer vocabulary and unknown roles in assignees and conditions', () => {
    const c = clone();
    (c.milestones as Record<string, unknown>).offer_issued = { label_en: 'x', label_ar: 'x' };
    out(c).next_action_preview = { kind: 'create_offer' as never };
    out(c).next_action_preview!.assignee = 'role:ghost';
    const msgs = validateCatalog(c, { activeTypes: active, roles }).map((p) => p.en);
    expect(msgs.some((m) => /Unknown milestone "offer_issued"/.test(m))).toBe(true);
    expect(msgs.some((m) => /unknown kind "create_offer"/.test(m))).toBe(true);
    expect(msgs.some((m) => /assignee must be owner, responder or role/.test(m))).toBe(true);
  });

  it('checks the cap, sequences, reminders, checkpoints and the timings', () => {
    const c = clone();
    const booking = c.followup_types.find((t) => t.type === 'appointment_booking_call')!.allowed_outcomes.find((o) => o.value === 'no_answer')!;
    booking.on_max_attempts = { next_action: { kind: 'none' } };
    c.sequences!.unknown_interest!.steps[1]!.day = 0;
    c.appointment!.reminders[0]!.delay = { value: 1, unit: 'minutes' };
    c.reservation!.followup_days = 0;
    c.financing!.statuses.nonsense = {};
    const problems = validateCatalog(c, { activeTypes: active, roles, config: { ...config, backstop_followup_type: 'gone' } });
    const has = (re: RegExp) => problems.some((p) => re.test(p.en));
    expect(has(/at the maximum attempts the client would have no next action/)).toBe(true);
    expect(problems.find((p) => /days must increase/.test(p.en))?.sequence).toBe('unknown_interest');
    expect(problems.find((p) => /unknown delay unit "minutes"/.test(p.en))?.reminder).toBe('day_before_call');
    expect(has(/reservation.followup_days must be a whole number of days 1–30/)).toBe(true);
    expect(has(/Financing status "nonsense" is not a financing status/)).toBe(true);
    expect(problems.find((p) => /Sales timings use follow-up type "gone"/.test(p.en))?.timings).toBe(true);
  });

  it('checks the stage by loss reason: known stages, with the reason required', () => {
    const closing = (c: SalesProcessConfig) => c.followup_types.find((t) => t.type === 'appointment_booking_call')!.allowed_outcomes.find((o) => o.value === 'not_interested')!;
    const problems = (edit: (o: ReturnType<typeof closing>) => void) => {
      const c = clone();
      edit(closing(c));
      return validateCatalog(c, { activeTypes: active, roles }).map((p) => p.en);
    };
    expect(problems((o) => { o.client_update_preview!.stage_by_lost_reason = { our_own_reason: 'خاسر' }; })).toEqual([]);
    expect(problems((o) => { o.client_update_preview!.stage_by_lost_reason = { price: 'Gone' as never }; })).toEqual([expect.stringMatching(/stage_by_lost_reason has an unknown stage/)]);
    expect(problems((o) => { o.requires!.lost_reason = false; })).toEqual([expect.stringMatching(/needs a required loss reason/)]);
    expect(problems((o) => { o.client_update_preview!.stage_by_lost_reason = 'خاسر' as never; })).toEqual([expect.stringMatching(/must list a stage for each loss reason/)]);
  });

  it('knows which actions leave a next step', () => {
    expect(actionYields2({ kind: 'create_followup', create_followup_type: 'x' })).toBe(true);
    expect(actionYields2({ create_followup_type: 'x' })).toBe(true);
    expect(actionYields2({ kind: 'none', create_followup_type: 'x' })).toBe(false);
    expect(actionYields2({ kind: 'book_appointment' })).toBe(true);
    expect(actionYields2({ kind: 'start_sequence' })).toBe(false);
    expect(actionYields2({ kind: 'continue_sequence' })).toBe(true);
    expect(actionYields2(null)).toBe(false);
  });
});
