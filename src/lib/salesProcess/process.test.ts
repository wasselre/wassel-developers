import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig } from './config';
import { validateFollowUpCompletion } from './validators';

describe('sales process recipe', () => {
  it('has the nine agreed milestones and separate exits', () => {
    expect(DEFAULT_SALES_PROCESS.stages.filter(s => s.order < 10).map(s => s.label_en)).toEqual([
      'New', 'Interested', 'Appointment Booked', 'Visited', 'Requested Reservation', 'Reservation', 'Financing', 'Ownership Transfer', 'Closed Won',
    ]);
  });
  it('does not advance stages for confirmation, repeat visits, quotations or payment', () => {
    for (const [type, outcome] of [
      ['appointment_confirmation_call','attendance_confirmed'],
      ['same_day_appointment_confirmation','appointment_cancelled_rebook'],
      ['follow_up_call_after_visit','requested_another_visit'],
      ['whatsapp_follow_up','request_offer'],
      ['offer_follow_up','offer_accepted'],
      ['reservation_payment_follow_up','payment_received'],
      ['ownership_transfer_follow_up','payment_received'],
    ]) expect(getOutcomeConfig(type, outcome)?.client_update_preview?.stage).toBeUndefined();
    expect(getOutcomeConfig('appointment_confirmation_call','appointment_cancelled_lost')).toBeUndefined();
  });
  it('Level Zero callbacks and promised answers never move the client and end in normal follow-up', () => {
    for (const type of ['missed_call_callback', 'promised_answer'])
      for (const o of DEFAULT_SALES_PROCESS.followup_types.find(t => t.type === type)!.allowed_outcomes) {
        expect(o.client_update_preview).toBeUndefined();
        expect(o.is_terminal).toBeUndefined();
      }
    expect(getOutcomeConfig('missed_call_callback', 'no_answer')?.next_action_preview?.create_followup_type).toBe('whatsapp_follow_up');
    expect(getOutcomeConfig('promised_answer', 'answer_given')?.next_action_preview?.kind).toBe('none');
  });
  it('requires an explicit agent sale-completion outcome with notes', () => {
    expect(getOutcomeConfig('ownership_transfer_follow_up','sale_completed')?.client_update_preview?.stage).toBe('مغلق ناجح');
    expect(validateFollowUpCompletion({ followupType: 'ownership_transfer_follow_up', selectedOutcome: 'sale_completed', draft: { actual_datetime: '2026-10-07T10:00:00Z' } }).ok).toBe(false);
    expect(validateFollowUpCompletion({ followupType: 'ownership_transfer_follow_up', selectedOutcome: 'sale_completed', draft: { actual_datetime: '2026-10-07T10:00:00Z', outcome_notes: 'Sale confirmed by agent' } }).ok).toBe(true);
  });
  it('Level Zero phase 3: caps, variants and supersede rules are catalog data', () => {
    const booking = getOutcomeConfig('appointment_booking_call', 'no_answer')!;
    expect(booking.max_attempts).toBe(10);
    expect(booking.on_max_attempts?.next_action?.create_followup_type).toBe('whatsapp_follow_up');
    expect(booking.next_action_preview?.variants?.map(v => v.when.field)).toEqual(['campaign_day', 'escalation_reason']);
    expect(getOutcomeConfig('follow_up_call_after_visit', 'no_answer')?.max_attempts).toBe(3);
    const wa = DEFAULT_SALES_PROCESS.followup_types.find(t => t.type === 'whatsapp_follow_up')!;
    expect(wa.system_outcomes?.[0]?.value).toBe('no_response');
    expect(wa.allowed_outcomes.some(o => o.value === 'no_response')).toBe(false);
    expect(DEFAULT_SALES_PROCESS.milestones?.appointment_booked?.creates?.map(c => c.type)).toEqual(['appointment_confirmation_call', 'same_day_appointment_confirmation']);
    expect(DEFAULT_SALES_PROCESS.milestones?.transfer_completed?.supersedes).toBe('all');
    for (const t of DEFAULT_SALES_PROCESS.followup_types)
      for (const o of t.allowed_outcomes)
        if (!o.is_terminal) expect(Boolean(o.next_action_preview?.create_followup_type || o.next_action_preview?.kind === 'book_appointment' || o.waiting), `${t.type}.${o.value}`).toBe(true);
  });
  it('a changed next action needs a type, a time and a reason (a note for other)', () => {
    const base = { followupType: 'whatsapp_follow_up', selectedOutcome: 'interested' };
    const draft = { actual_datetime: '2027-01-04T10:00:00Z', override_next_action: { type: 'appointment_booking_call', due_at: '2027-01-05T10:00:00Z' } };
    expect(validateFollowUpCompletion({ ...base, draft }).hardErrors.map(e => e.field)).toEqual(['override_reason']);
    expect(validateFollowUpCompletion({ ...base, draft: { ...draft, override_reason: 'other' } }).hardErrors.map(e => e.field)).toEqual(['override_note']);
    expect(validateFollowUpCompletion({ ...base, draft: { ...draft, override_reason: 'customer_request' } }).ok).toBe(true);
    expect(validateFollowUpCompletion({ ...base, draft: { ...draft, override_next_action: { type: '', due_at: 'x' }, override_reason: 'better_time' } }).ok).toBe(false);
    expect(validateFollowUpCompletion({ ...base, draft: { actual_datetime: '2027-01-04T10:00:00Z', override_next_action: null } }).ok).toBe(true);
  });
});
