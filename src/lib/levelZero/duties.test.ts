import { describe, expect, it } from 'vitest';
import type { MyDuty, RosterWindow } from '@/lib/access/types';
import { DUTY_KEYS, dutiesLabel, dutyLabel, myDutyLine, rosterBlocks, rosterDays, rosterGrid, sortDuties } from './duties';

const tz = 'Asia/Riyadh';
const at = (local: string) => new Date(local + '+03:00').toISOString();
const w = (user: string, duty: RosterWindow['duty'], from: string, to: string): RosterWindow => ({ user_id: user, duty, starts_at: at(from), ends_at: at(to), sources: ['role_default'] });

describe('duty labels', () => {
  it('has the five duties with English and Arabic labels, in a fixed order', () => {
    expect(DUTY_KEYS).toEqual(['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups']);
    expect(dutyLabel('inbound_calls', false)).toBe('Inbound calls (9200)');
    expect(dutyLabel('inbound_calls', true, true)).toBe('المكالمات الواردة');
    expect(sortDuties(['own_followups', 'whatsapp_replies'])).toEqual(['whatsapp_replies', 'own_followups']);
    expect(dutiesLabel(['missed_call_callbacks', 'whatsapp_replies'], false)).toBe('WhatsApp · Missed calls');
  });
});

describe('the roster grid', () => {
  const windows = [
    ...['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks'].map((d) => w('cs', d as RosterWindow['duty'], '2027-01-03T08:00', '2027-01-03T16:00')),
    ...['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'].map((d) => w('agent', d as RosterWindow['duty'], '2027-01-03T16:00', '2027-01-03T22:00')),
    w('agent', 'own_followups', '2027-01-03T10:00', '2027-01-03T16:00'),
    w('agent', 'inbound_calls', '2027-01-04T22:00', '2027-01-05T00:00'),
  ];
  it('splits a person’s day into blocks with the duties held in each', () => {
    expect(rosterBlocks(windows, 'agent', '2027-01-03', tz)).toEqual([
      { from: '10:00', to: '16:00', duties: ['own_followups'] },
      { from: '16:00', to: '22:00', duties: ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'] },
    ]);
    expect(rosterBlocks(windows, 'cs', '2027-01-03', tz)).toEqual([{ from: '08:00', to: '16:00', duties: ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks'] }]);
    expect(rosterBlocks(windows, 'agent', '2027-01-04', tz)).toEqual([{ from: '22:00', to: '24:00', duties: ['inbound_calls'] }]);
    expect(rosterBlocks(windows, 'cs', '2027-01-04', tz)).toEqual([]);
  });
  it('lays out seven days from the week start and lists only people with duties', () => {
    expect(rosterDays(at('2027-01-03T00:00'), tz).map((d) => [d.date, d.dow])).toEqual([
      ['2027-01-03', 0], ['2027-01-04', 1], ['2027-01-05', 2], ['2027-01-06', 3], ['2027-01-07', 4], ['2027-01-08', 5], ['2027-01-09', 6]]);
    const grid = rosterGrid({ roster: windows, week_from: at('2027-01-03T00:00') }, tz, [{ user_id: 'cs' }, { user_id: 'manager' }, { user_id: 'agent' }]);
    expect(grid.rows.map((r) => r.user_id)).toEqual(['cs', 'agent']);
    expect(grid.rows[1]!.days[1]).toEqual([{ from: '22:00', to: '24:00', duties: ['inbound_calls'] }]);
  });
});

describe('the My Work duty line', () => {
  const base: MyDuty = { now: at('2027-01-03T10:00'), timezone: tz, duties: [], on_duty: false, until: null, covering_for: null, next_at: null, next_duties: [] };
  it('lists the customer-facing duties held now and until when', () => {
    const line = myDutyLine({ ...base, duties: ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'], on_duty: true, until: at('2027-01-03T22:00') }, false);
    expect(line.onDuty).toBe(true);
    expect(line.text).toBe('On duty now: WhatsApp · Inbound calls · New leads · Missed calls · and your follow-ups until 10:00 PM');
  });
  it('says "not on duty — own follow-ups only" and when the next duty starts', () => {
    const line = myDutyLine({ ...base, duties: ['own_followups'], next_at: at('2027-01-03T16:00') }, false);
    expect(line).toEqual({ onDuty: false, text: 'Not on duty — own follow-ups only', next: 'Next duty: 4:00 PM' });
    const ar = myDutyLine({ ...base, next_at: at('2027-01-04T08:00') }, true);
    expect(ar.text).toBe('لست في المناوبة الآن — متابعات عملائك فقط');
    expect(ar.next).toMatch(/^المناوبة التالية: /);
  });
});
