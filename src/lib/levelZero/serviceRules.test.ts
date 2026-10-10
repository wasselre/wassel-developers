import { describe, expect, it } from 'vitest';
import type { ServiceRule } from '@/lib/access/types';
import { describeRule, previewDue, previewLine, ruleProblems, signalConfigured } from './serviceRules';
import { getSetting, setSetting, changedRules, ruleOf, type ServiceSettings } from '@/lib/salesProcess/processEdits';

const base = { lines: 'official' as const, official_numbers: [], enabled: true, sort: 1, apology: {}, clock_signal: {} };
// The owner's seeds (migration 20261010200100).
const firstCall: ServiceRule = { ...base, key: 'new_lead_first_call', label_en: 'First call to a new lead', label_ar: 'أول اتصال بالعميل الجديد', what: 'new_lead_first_call', channel: 'call',
  hours: [{ days: [0, 1, 2, 3, 4], start: '08:00', end: '22:00' }, { days: [5, 6], start: '16:00', end: '22:00' }], target_minutes: 5, target_pct: 95, responsible: 'on_duty',
  clock_start: 'lead_arrival', done_by: 'call_tap', outside: { mode: 'window', not_before: '12:00', due_by: '13:00', after_open_minutes: 5 } };
const reply: ServiceRule = { ...base, key: 'official_whatsapp_reply', label_en: 'Reply on the official WhatsApp', label_ar: 'الرد على واتساب الرسمي', what: 'message_reply', channel: 'whatsapp',
  hours: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '21:00' }], target_minutes: 5, target_pct: 95, responsible: 'role:customer_service',
  clock_start: 'salesperson_requested', clock_signal: { kind: 'tag', value: '', event_type: 'tag_added', field: '', human_session_hours: 24 }, done_by: 'human_reply',
  outside: { mode: 'next_open', after_open_minutes: 15 } };

describe('service rules (preview of sr_due)', () => {
  it('first call to a new lead: the four owner examples, and inside the hours', () => {
    expect(previewDue(firstCall, 0, '02:00')).toEqual({ scheduled: { day: 0, time: '12:00' }, due: { day: 0, time: '13:00' }, inside: false });
    expect(previewDue(firstCall, 4, '23:00')).toEqual({ scheduled: { day: 1, time: '16:00' }, due: { day: 1, time: '16:05' }, inside: false });
    expect(previewDue(firstCall, 5, '10:00')).toEqual({ scheduled: { day: 0, time: '16:00' }, due: { day: 0, time: '16:05' }, inside: false });
    expect(previewDue(firstCall, 0, '07:30')).toEqual({ scheduled: { day: 0, time: '12:00' }, due: { day: 0, time: '13:00' }, inside: false });
    expect(previewDue(firstCall, 0, '10:00')).toEqual({ scheduled: { day: 0, time: '10:00' }, due: { day: 0, time: '10:05' }, inside: true });
    expect(previewDue(firstCall, 4, '21:58')).toEqual({ scheduled: { day: 0, time: '21:58' }, due: { day: 1, time: '16:03' }, inside: true });
  });
  it('WhatsApp 22:00 → 08:15 the next day', () => {
    expect(previewDue(reply, 6, '22:00')).toEqual({ scheduled: { day: 1, time: '08:00' }, due: { day: 1, time: '08:15' }, inside: false });
    expect(previewLine(reply, 6, '22:00', false, (d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]!)).toBe('Sat 22:00 → Sun 08:00, due Sun 08:15');
  });
  it('describes, validates and recognises the salesperson-request signal', () => {
    expect(describeRule(reply, () => 'Customer service', false)).toContain('Responsible: Customer service');
    expect(describeRule(firstCall, () => '', true)).toContain('ليس قبل 12:00');
    expect(ruleProblems(firstCall, false)).toEqual([]);
    expect(ruleProblems({ ...firstCall, hours: [{ days: [], start: '18:00', end: '09:00' }] }, false)).toHaveLength(2);
    expect(signalConfigured(reply)).toBe(false);
    expect(signalConfigured({ ...reply, clock_signal: { ...(reply.clock_signal as object), value: 'Sales request' } as ServiceRule['clock_signal'] })).toBe(true);
  });
  it('the canvas edits a rule through its settings, immutably; untouched rules are not saved', () => {
    const s: ServiceSettings = { ops: null, policy: null, rules: [reply, firstCall] };
    expect(getSetting(s, 'rule_reply_minutes')).toBe(5);
    expect(setSetting(s, 'rule_reply_minutes', 5)).toBe(s);
    const a = setSetting(s, 'rule_reply_after_open', 20);
    expect(ruleOf(a, 'message_reply')!.outside.after_open_minutes).toBe(20);
    expect(reply.outside.after_open_minutes).toBe(15);
    expect(changedRules(s.rules, a.rules).map((r) => r.key)).toEqual(['official_whatsapp_reply']);
    expect(getSetting({ ops: null, policy: null }, 'rule_reply_minutes')).toBeUndefined();
  });
});
