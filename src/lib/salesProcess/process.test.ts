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
});
