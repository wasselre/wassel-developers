import { describe, expect, it } from 'vitest';
import type { MemberSchedule } from '@/lib/access/types';
import { daysLabel, ksaDisplay, ksaMobile, overrideKind, overrideLabel, overrideMode, overrideProblems, rangeProblems } from './schedules';

describe('working schedules (display helpers)', () => {
  it('labels days and ranges', () => {
    expect(daysLabel([0, 1, 2, 3, 4], false)).toBe('Sun–Thu');
    expect(daysLabel([0, 1, 2, 3, 4, 5, 6], true)).toBe('كل الأيام');
    expect(daysLabel([4, 5], false)).toBe('Thu, Fri');
  });
  it('checks ranges and overrides', () => {
    expect(rangeProblems({ days: [1], start_time: '08:00', end_time: '16:00' }, false)).toEqual([]);
    expect(rangeProblems({ days: [1], start_time: '16:00', end_time: '24:00' }, false)).toEqual([]);
    expect(rangeProblems({ days: [], start_time: '18:00', end_time: '09:00' }, false)).toHaveLength(2);
    const o: MemberSchedule = { user_id: 'u', role_id: 'cs', mode: 'work', level: null, days: [4], start_time: '08:00', end_time: '16:00', valid_from: null, valid_to: null, note: null };
    expect(overrideProblems(o, false)).toEqual([]);
    expect(overrideLabel(o, () => 'Customer service', false)).toBe('Works as Customer service · Thu · 08:00–16:00 (every week)');
    expect(overrideProblems({ ...o, valid_from: '2027-01-05', valid_to: '2027-01-01' }, false)).toHaveLength(1);
  });
  it('labels and checks duty overrides (add, remove, other role with its duties, own hours with chosen duties)', () => {
    const o: MemberSchedule = { user_id: 'u', role_id: null, mode: 'add', level: null, days: [0], start_time: '12:00', end_time: '16:00', valid_from: null, valid_to: null, note: null,
      duties: ['missed_call_callbacks', 'inbound_calls'] };
    expect(overrideKind(o)).toBe('add_duties');
    expect(overrideMode('remove_duties')).toBe('remove');
    expect(overrideLabel(o, () => '', false)).toBe('Adds Inbound calls · Missed calls · Sun · 12:00–16:00 (every week)');
    expect(overrideLabel({ ...o, mode: 'remove', duties: ['whatsapp_replies'], valid_from: '2027-01-04', valid_to: '2027-01-04' }, () => '', true))
      .toBe('يُزال: واتساب · الأحد · 12:00–16:00 (2027-01-04 → 2027-01-04)');
    expect(overrideLabel({ ...o, mode: 'work', duties: ['own_followups'] }, () => '', false)).toBe('Own hours (Own follow-ups) · Sun · 12:00–16:00 (every week)');
    expect(overrideProblems({ ...o, duties: [] }, false)).toEqual(['Choose at least one duty.']);
    expect(overrideProblems(o, false)).toEqual([]);
  });
  it('validates KSA mobile numbers like the database', () => {
    expect(ksaMobile('055 123 4567')).toBe('966551234567');
    expect(ksaMobile('+966551234567')).toBe('966551234567');
    expect(ksaMobile('00966551234567')).toBe('966551234567');
    expect(ksaMobile('0112345678')).toBeNull();
    expect(ksaDisplay('966551234567')).toBe('055 123 4567');
  });
});
