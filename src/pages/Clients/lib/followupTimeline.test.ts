import { describe, expect, it } from 'vitest';
import { describeFollowup } from './followupTimeline';

describe('describeFollowup', () => {
  it('a missed booking call says its type, result, call list, notes and the WhatsApp series it started', () => {
    const card = describeFollowup({
      followup_status: 'completed', followup_type: ['appointment_booking_call'], call_result: 'no_answer',
      outcome_notes: 'لم يتم الرد', call_list_badge: 'مهتمين مشروع سما',
      actual_datetime: '2026-10-13T10:11:35.241Z', scheduled_datetime: '2026-10-13T07:39:57Z',
      default_next_action: { kind: 'sequence', type: 'whatsapp_follow_up', sequence: 'interested_silent' },
    }, true);
    expect(card.title).not.toBe('المتابعات');
    expect(card.title).toContain('مكالمة');
    expect(card.status).toEqual({ label: 'مكتملة', tone: 'done' });
    expect(card.result).toBe('لا يوجد رد');
    expect(card.badge).toBe('مهتمين مشروع سما');
    expect(card.lines).toEqual(['لم يتم الرد', 'التالي: متابعة واتساب — مهتم وتوقف عن الرد']);
    expect(card.dateISO).toBe('2026-10-13T10:11:35.241Z');
    expect(card.datePrefix).toBe('تمت');
  });

  it('an open series step says which series and which message, due at its time', () => {
    const card = describeFollowup({
      followup_status: 'open', followup_type: ['whatsapp_follow_up'], sequence_key: 'interested_silent',
      sequence_step: 1, sequence_steps: 6, scheduled_datetime: '2026-10-13T10:11:45Z',
    }, true);
    expect(card.status.tone).toBe('open');
    expect(card.lines).toEqual(['سلسلة واتساب: مهتم وتوقف عن الرد · الرسالة 1 من 6']);
    expect(card.datePrefix).toBe('الموعد');
    expect(card.dateISO).toBe('2026-10-13T10:11:45Z');
  });

  it('a cancelled task says why it opened and why it was cancelled, dated when cancelled', () => {
    const card = describeFollowup({
      followup_status: 'cancelled', followup_type: ['whatsapp_follow_up'], client_messaged_at: '2026-10-11T15:30:51Z',
      cancel_reason: 'reply_tracking', cancelled_at: '2026-10-12T12:23:02Z', scheduled_datetime: '2026-10-11T15:30:51Z',
    }, false);
    expect(card.status).toEqual({ label: 'Cancelled', tone: 'cancelled' });
    expect(card.lines).toEqual([
      'Opened because the client messaged on WhatsApp',
      'Cancelled: The client’s message is tracked in WhatsApp replies',
    ]);
    expect(card.dateISO).toBe('2026-10-12T12:23:02Z');
  });

  it('falls back to the raw values it does not know', () => {
    const card = describeFollowup({ followup_status: 'cancelled', cancel_reason: 'something_new' }, true);
    expect(card.title).toBe('متابعة');
    expect(card.lines).toEqual(['سبب الإلغاء: something_new']);
  });
});
