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
      ['reservation_document_follow_up','payment_received'],
      ['ownership_transfer_follow_up','payment_received'],
    ]) expect(getOutcomeConfig(type, outcome)?.client_update_preview?.stage).toBeUndefined();
    expect(getOutcomeConfig('appointment_confirmation_call','appointment_cancelled_lost')).toBeUndefined();
  });
  it('price offers and the reservation payment follow-up are retired (owner decision, migration 20261010200000)', () => {
    const json = JSON.stringify(DEFAULT_SALES_PROCESS);
    for (const word of ['offer_follow_up', 'reservation_payment_follow_up', 'request_offer', 'create_offer', 'offer_issued', 'offer_details', 'offer_readiness'])
      expect(json.includes(`"${word}"`), word).toBe(false);
    // Its places are taken by the reservation document follow-up.
    expect(DEFAULT_SALES_PROCESS.stages.find(s => s.value === 'حجز')?.followup_types).toEqual(['reservation_document_follow_up', 'cancelled_reservation_follow_up']);
    expect(DEFAULT_SALES_PROCESS.milestones?.reservation_confirmed?.creates?.map(c => c.type)).toEqual(['financing_follow_up', 'ownership_transfer_follow_up', 'reservation_document_follow_up']);
    expect(getOutcomeConfig('financing_follow_up', 'financing_rejected')?.next_action_preview?.variants?.[1]).toMatchObject({ when: { equals: 'cancel' }, create_followup_type: 'reservation_document_follow_up' });
  });
  it('a cancelled or expired reservation stays in the reservation process: the owner calls the next day (never the after-visit call)', () => {
    const ms = DEFAULT_SALES_PROCESS.milestones?.reservation_closed;
    expect(ms?.creates).toEqual([{ type: 'cancelled_reservation_follow_up', key: 'closed', delay: { value: 1, unit: 'days' } }]);
    expect(JSON.stringify(ms)).not.toContain('follow_up_call_after_visit');
    const t = DEFAULT_SALES_PROCESS.followup_types.find(x => x.type === 'cancelled_reservation_follow_up')!;
    expect(t.label_ar).toBe('متابعة حجز ملغي');
    expect(t.allowed_outcomes.map(o => o.value)).toEqual(['wants_another_unit', 'interested_later', 'not_interested', 'no_answer', 'recontact_later']);
    expect(getOutcomeConfig('cancelled_reservation_follow_up', 'wants_another_unit')).toMatchObject({ requires: { reservation_id: true }, waiting: 'existing_work' });
    expect(getOutcomeConfig('cancelled_reservation_follow_up', 'interested_later')?.next_action_preview).toMatchObject({ create_followup_type: 'whatsapp_follow_up', delay: { value: 2, unit: 'days' } });
    expect(getOutcomeConfig('cancelled_reservation_follow_up', 'not_interested')).toMatchObject({ is_terminal: true, requires: { lost_reason: true }, client_update_preview: { stage: 'خاسر' } });
    expect(getOutcomeConfig('cancelled_reservation_follow_up', 'no_answer')).toMatchObject({ max_attempts: 3, on_max_attempts: { next_action: { create_followup_type: 'whatsapp_follow_up' } } });
    // Nothing in the stage list moves a cancelled client back to the visit.
    for (const o of t.allowed_outcomes) expect(o.client_update_preview?.stage === 'زيارة').toBe(false);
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
    // Level Zero phase 4 (intentional): two unanswered calls, then the
    // unknown-interest sequence; interested clients go to their own sequence.
    expect(booking.max_attempts).toBe(2);
    expect(booking.on_max_attempts?.next_action).toMatchObject({ kind: 'start_sequence', sequence: 'unknown_interest' });
    expect(booking.next_action_preview?.variants?.map(v => v.when.field ?? v.when.client_stage)).toEqual(['campaign_day', 'escalation_reason', 'مهتم']);
    expect(getOutcomeConfig('follow_up_call_after_visit', 'no_answer')?.max_attempts).toBe(3);
    const wa = DEFAULT_SALES_PROCESS.followup_types.find(t => t.type === 'whatsapp_follow_up')!;
    expect(wa.system_outcomes?.[0]?.value).toBe('no_response');
    expect(wa.allowed_outcomes.some(o => o.value === 'no_response')).toBe(false);
    // Phase 4 (intentional): appointment calls and the WhatsApp reminder come
    // from catalog.appointment.reminders (the same-day call and, since
    // 20261018120000, the WhatsApp reminder are off by default).
    expect(DEFAULT_SALES_PROCESS.milestones?.appointment_booked?.creates).toEqual([]);
    expect(DEFAULT_SALES_PROCESS.appointment?.reminders.map(r => [r.type, r.enabled])).toEqual([
      ['appointment_confirmation_call', true], ['same_day_appointment_confirmation', false], ['appointment_reminder', false]]);
    expect(DEFAULT_SALES_PROCESS.milestones?.transfer_completed?.supersedes).toBe('all');
    for (const t of DEFAULT_SALES_PROCESS.followup_types)
      for (const o of t.allowed_outcomes)
        if (!o.is_terminal) expect(Boolean(o.next_action_preview?.create_followup_type || o.next_action_preview?.kind === 'book_appointment' || o.next_action_preview?.kind === 'start_sequence' || o.waiting), `${t.type}.${o.value}`).toBe(true);
  });
  it('Level Zero phase 4: qualification and after-visit outcomes, sequences and reservation/financing settings', () => {
    const booking = DEFAULT_SALES_PROCESS.followup_types.find(t => t.type === 'appointment_booking_call')!.allowed_outcomes;
    expect(booking.filter(o => !o.secondary).map(o => o.value)).toEqual(['interested', 'appointment_booked', 'recontact_later', 'no_answer', 'not_interested']);
    const interested = getOutcomeConfig('appointment_booking_call', 'interested')!;
    expect(interested.next_action_preview?.delay).toEqual({ value: 2, unit: 'days' });
    expect(interested.next_action_preview?.variants?.[0]).toMatchObject({ when: { recorded_by_role: 'customer_service', recorded_by_owner: false }, create_followup_type: 'evening_intro_call' });
    const afterVisit = DEFAULT_SALES_PROCESS.followup_types.find(t => t.type === 'follow_up_call_after_visit')!.allowed_outcomes;
    // Another visit (20261019100000) and «لا يوجد رد» (20261020100000) are main results too.
    expect(afterVisit.filter(o => !o.secondary).map(o => o.value)).toEqual(['interested', 'appointment_booked', 'reservation_requested', 'not_interested', 'no_answer']);
    expect(getOutcomeConfig('follow_up_call_after_visit', 'interested')?.choice?.options).toContain('family_discussion');
    expect(DEFAULT_SALES_PROCESS.sequences?.unknown_interest.steps.map(s => s.day)).toEqual([0, 7, 14, 21, 28]);
    expect(DEFAULT_SALES_PROCESS.sequences?.interested_silent.steps.map(s => s.day)).toEqual([0, 3, 7, 14, 21, 28]);
    // A person does these; only the assistant's own rounds are automatic, and they pass its checks.
    expect(Object.entries(DEFAULT_SALES_PROCESS.sequences ?? {}).filter(([key]) => key !== 'assistant_follow_up').every(([, s]) => s.steps.every(x => x.mode === 'task'))).toBe(true);
    expect(DEFAULT_SALES_PROCESS.sequences?.assistant_follow_up.steps.every(x => x.mode === 'auto')).toBe(true);
    expect(DEFAULT_SALES_PROCESS.financing?.checkpoint_days).toBe(3);
    expect(DEFAULT_SALES_PROCESS.reservation?.followup_days).toBe(1);
    const rejected = getOutcomeConfig('financing_follow_up', 'financing_rejected')!;
    expect(rejected.choice).toMatchObject({ field: 'financing_next_step', required: true });
    expect(validateFollowUpCompletion({ followupType: 'financing_follow_up', selectedOutcome: 'financing_rejected', draft: { actual_datetime: '2027-01-04T10:00:00Z' } }).hardErrors.map(e => e.field)).toEqual(['financing_next_step']);
    expect(validateFollowUpCompletion({ followupType: 'whatsapp_follow_up', selectedOutcome: 'no_message_sent', draft: { actual_datetime: '2027-01-04T10:00:00Z', outcome_notes: 'Travelling' } }).ok).toBe(true);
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
