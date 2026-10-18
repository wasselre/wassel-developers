import { describe, expect, it } from 'vitest';
import { answerLine, followupReason } from './followupReason';
import type { SequenceConfig } from './types';

const step = (day: number, message_ar = 'رسالة ' + day) => ({ day, channel: 'whatsapp' as const, mode: 'task' as const, template_key: 't', message_ar, message_en: 'msg ' + day });
const SEQ: Record<string, SequenceConfig> = {
  unknown_interest: { label_ar: 'لم نتمكن من الوصول', label_en: 'Never reached', end_status: 'غير متجاوب', steps: [step(0, 'تعريف'), step(7), step(14), step(21), step(28)] },
  interested_silent: { label_ar: 'مهتم وتوقف', label_en: 'Interested, silent', end_status: 'غير متجاوب', steps: [step(0), step(3), step(7), step(14), step(21), step(28)] },
};

describe('followupReason', () => {
  it('interested on the booking call: the 2-day check-in', () => {
    const r = followupReason({ next_action_rule: 'catalog:appointment_booking_call.interested' });
    expect(r?.ar).toContain('مكالمة الحجز');
    expect(r?.en).toContain('2-day check-in');
  });

  it('never reached, first step: the introduction with its suggested message', () => {
    const r = followupReason({ next_action_rule: 'sequence:unknown_interest:step1' }, SEQ);
    expect(r?.ar).toContain('لم يرد على مكالمتين');
    expect(r?.suggestion_ar).toBe('تعريف');
  });

  it('never reached, later step: its number, the total and the day', () => {
    const r = followupReason({ next_action_rule: 'sequence:unknown_interest:step3' }, SEQ);
    expect(r?.ar).toContain('الرسالة الثالثة من 5 (اليوم 14)');
    expect(r?.en).toContain('message 3 of 5 (day 14)');
  });

  it('interested then silent: the step and day', () => {
    const r = followupReason({ next_action_rule: 'sequence:interested_silent:step2' }, SEQ);
    expect(r?.ar).toContain('توقف عن الرد');
    expect(r?.ar).toContain('الثانية من 6 (اليوم 3)');
  });

  it('the suggested message names the salesperson', () => {
    const seq = { ...SEQ, interested_silent: { ...SEQ.interested_silent!, steps: [step(0, 'معك {{salesperson}} من الخيول')] } };
    expect(followupReason({ next_action_rule: 'sequence:interested_silent:step1' }, seq, 'أحمد')?.suggestion_ar).toBe('معك أحمد من الخيول');
  });

  it('without the catalog the step number still shows', () => {
    expect(followupReason({ next_action_rule: 'sequence:interested_silent:step2' })?.ar).toContain('الرسالة الثانية');
  });

  it('no reply to our message: the second attempt', () => {
    expect(followupReason({ next_action_rule: 'catalog:whatsapp_follow_up.no_response', whatsapp_attempt_number: '2' })?.ar).toContain('المحاولة الثانية');
  });

  it('missed call we could not return: message them', () => {
    expect(followupReason({ next_action_rule: 'catalog:missed_call_callback.no_answer' })?.ar).toContain('معاودة الاتصال');
  });

  it('a client reply wins over the rule', () => {
    expect(followupReason({ next_action_rule: 'catalog:appointment_booking_call.interested', whatsapp_state: 'replied' })?.ar).toContain('العميل ردّ');
  });

  it('unknown rule: no reason', () => {
    expect(followupReason({})).toBeNull();
    expect(followupReason({ next_action_rule: 'initial:abc' })).toBeNull();
  });
});

describe('answerLine', () => {
  const at = (iso: string) => ({ last_message_flow: 'in', last_message_at: iso });
  it('a follow-up we start goes from the sales line', () => {
    expect(answerLine({ next_action_rule: 'catalog:appointment_booking_call.interested' }, null)).toBe('sales');
  });
  it('a client reply with nothing on the sales line is answered on the unified number', () => {
    expect(answerLine({ whatsapp_state: 'replied', client_messaged_at: '2026-10-13T17:01:00Z' }, null)).toBe('official');
  });
  it('a client reply that came on the sales line is answered there', () => {
    expect(answerLine({ whatsapp_state: 'replied', client_messaged_at: '2026-10-13T17:01:00Z' }, at('2026-10-13T17:01:30Z'))).toBe('sales');
  });
  it('an older sales-line message does not pull a newer unified-number reply over', () => {
    expect(answerLine({ whatsapp_state: 'replied', client_messaged_at: '2026-10-13T17:01:00Z' }, at('2026-10-10T09:00:00Z'))).toBe('official');
  });
});
