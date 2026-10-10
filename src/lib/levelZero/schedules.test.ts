import { describe, expect, it } from 'vitest';
import type { CoverageConfig, MemberSchedule } from '@/lib/access/types';
import { daysLabel, ksaDisplay, ksaMobile, overrideLabel, overrideProblems, rangeProblems, weekView } from './schedules';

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
  it('validates KSA mobile numbers like the database', () => {
    expect(ksaMobile('055 123 4567')).toBe('966551234567');
    expect(ksaMobile('+966551234567')).toBe('966551234567');
    expect(ksaMobile('00966551234567')).toBe('966551234567');
    expect(ksaMobile('0112345678')).toBeNull();
    expect(ksaDisplay('966551234567')).toBe('055 123 4567');
  });
  it('builds the week: role hours and who is on duty, absent people shown with their cover', () => {
    const cov = {
      week_from: '2027-01-02T21:00:00Z', // Sunday 3 January, 00:00 Riyadh
      role_hours: [{ role_id: 'cs', coverage: 'customer_service', starts_at: '2027-01-03T05:00:00Z', ends_at: '2027-01-03T13:00:00Z' },
        { role_id: 'ag', coverage: 'sales', starts_at: '2027-01-03T13:00:00Z', ends_at: '2027-01-03T19:00:00Z' }],
      duty: [{ user_id: 'ahmed', role_id: 'cs', coverage: 'customer_service', level: 'primary', source: 'role_default', starts_at: '2027-01-03T05:00:00Z', ends_at: '2027-01-03T13:00:00Z' },
        { user_id: 'yusuf', role_id: 'cs', coverage: 'customer_service', level: 'primary', source: 'role_on_day', starts_at: '2027-01-03T05:00:00Z', ends_at: '2027-01-03T13:00:00Z' },
        { user_id: 'nora', role_id: 'ag', coverage: 'sales', level: 'primary', source: 'role_default', starts_at: '2027-01-03T13:00:00Z', ends_at: '2027-01-03T19:00:00Z' }],
      closures: [], absences: [{ user_id: 'ahmed', starts_at: '2027-01-02T21:00:00Z', ends_at: '2027-01-03T21:00:00Z', cover_user_id: 'salma', note: null }],
    } as unknown as CoverageConfig;
    const [sun, mon] = weekView(cov, 'Asia/Riyadh');
    expect(sun!.date).toBe('2027-01-03');
    expect(sun!.lanes[0]).toEqual({ coverage: 'customer_service', hours: [{ from: '08:00', to: '16:00' }], people: [
      { user_id: 'salma', from: '08:00', to: '16:00', level: 'primary', source: 'role_default', role_id: 'cs', covering: 'ahmed' },
      { user_id: 'yusuf', from: '08:00', to: '16:00', level: 'primary', source: 'role_on_day', role_id: 'cs' }] });
    expect(sun!.lanes[1]!.people.map((p) => [p.user_id, p.from, p.to])).toEqual([['nora', '16:00', '22:00']]);
    expect(mon!.lanes.every((l) => !l.people.length)).toBe(true);
  });
});
