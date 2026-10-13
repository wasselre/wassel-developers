import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { buildFollowupTasks, byCallSlot, callSlotOf } from './myWork';

const NOW = Date.parse('2027-01-10T12:00:00+03:00');
const task = (id: string, data: Record<string, unknown>): AppRecord =>
  ({ id, model_id: 'followups', data: { followup_status: 'open', ...data }, created_at: '2027-01-10T08:00:00Z' }) as unknown as AppRecord;

describe('the Calls section (register call result)', () => {
  it('places each kind of call work', () => {
    expect(callSlotOf({ call_missed: false }, 'register_call_result')).toBe('register');
    expect(callSlotOf({ call_missed: true }, 'register_call_result')).toBe('missed');
    // Called back and found interested: the result is now registered like a first call.
    expect(callSlotOf({ call_missed: true, call_kind: 'interested' }, 'register_call_result')).toBe('register');
    expect(callSlotOf({}, 'missed_call_callback')).toBe('missed');
    expect(callSlotOf({ client_called_at: '2027-01-10T09:00:00Z' }, 'whatsapp_follow_up')).toBe('client_called');
    expect(callSlotOf({ missed_call_id: 'x' }, 'appointment_booking_call')).toBe('missed');
    expect(callSlotOf({}, 'appointment_booking_call')).toBeNull();
  });

  it('shows an unknown caller by the number and brings a task the client called about to today', () => {
    const tasks = buildFollowupTasks([
      task('a', { followup_type: ['register_call_result'], caller_phone: '966550009001', client_phone: '966550009001', scheduled_datetime: '2027-01-10T09:00:00Z' }),
      task('b', { followup_type: ['whatsapp_follow_up'], client_id: 'c1', scheduled_datetime: '2027-01-15T09:00:00Z', client_called_at: '2027-01-10T08:30:00Z' }),
      task('c', { followup_type: ['whatsapp_follow_up'], client_id: 'c2', scheduled_datetime: '2027-01-15T09:00:00Z' }),
    ], new Map(), NOW);
    expect(tasks.map((t) => t.followupId).sort()).toEqual(['a', 'b']);
    const a = tasks.find((t) => t.followupId === 'a')!;
    expect(a.clientId).toBeNull();
    expect(a.phone).toBe('966550009001');
    expect(a.callSlot).toBe('register');
    expect(tasks.find((t) => t.followupId === 'b')!.bucket).toBe('today');
  });

  it('orders a client who called first, then calls to register, then missed calls; oldest first', () => {
    const tasks = buildFollowupTasks([
      task('missed', { followup_type: ['missed_call_callback'], client_id: 'c1', scheduled_datetime: '2027-01-10T07:00:00Z' }),
      task('reg-new', { followup_type: ['register_call_result'], scheduled_datetime: '2027-01-10T08:00:00Z' }),
      task('reg-old', { followup_type: ['register_call_result'], scheduled_datetime: '2027-01-10T06:00:00Z' }),
      task('called', { followup_type: ['whatsapp_follow_up'], client_id: 'c2', scheduled_datetime: '2027-01-10T05:00:00Z', client_called_at: '2027-01-10T08:30:00Z' }),
    ], new Map(), NOW);
    expect(tasks.sort(byCallSlot).map((t) => t.followupId)).toEqual(['called', 'reg-old', 'reg-new', 'missed']);
  });
});

describe('contact-later calls', () => {
  it('a call made by «إعادة تواصل لاحقًا» is marked so the card can say the client asked for this time', () => {
    const tasks = buildFollowupTasks([
      task('later', { followup_type: ['appointment_booking_call'], scheduled_datetime: '2027-01-10T09:00:00Z', next_action_rule: 'catalog:appointment_booking_call.recontact_later' }),
      task('plain', { followup_type: ['appointment_booking_call'], scheduled_datetime: '2027-01-10T09:00:00Z', next_action_rule: 'catalog:appointment_booking_call.no_answer' }),
      task('none', { followup_type: ['appointment_booking_call'], scheduled_datetime: '2027-01-10T09:00:00Z' }),
    ], new Map(), NOW);
    expect(Object.fromEntries(tasks.map((t) => [t.followupId, t.recontactLater]))).toEqual({ later: true, plain: false, none: false });
  });
});
