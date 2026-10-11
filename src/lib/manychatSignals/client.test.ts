import { describe, expect, it } from 'vitest';
import { MEANINGS, levelLabel, meaningLabel, minutesBetween, normalizeManyChatEmail, timelineText } from './client';

describe('ManyChat signals helpers', () => {
  it('labels every meaning and level in both languages', () => {
    for (const m of MEANINGS) {
      expect(meaningLabel(m, false)).not.toBe(m);
      expect(meaningLabel(m, true)).not.toBe(m);
    }
    expect(levelLabel(5, false)).toBe('Asked for sales');
    expect(levelLabel(3, true)).toBe('سجّل اهتمامه');
  });

  it('writes the timeline in plain words', () => {
    expect(timelineText({ at: '2027-01-03T07:02:00Z', kind: 'sales_request', project_name: 'سما الخيول العربية' }, false)).toBe('Asked for a salesperson — سما الخيول العربية');
    expect(timelineText({ at: 'x', kind: 'register_interest', project_name: 'سما', model: 'AC' }, true)).toBe('سجّل اهتمامه — سما · النموذج AC');
    expect(timelineText({ at: 'x', kind: 'reply', label: 'Ahmed', value: 'manychat', minutes: 3 }, false)).toBe('Replied by Ahmed after 3 min');
    expect(timelineText({ at: 'x', kind: 'reply', label: null, value: 'call_tap', minutes: null }, false)).toBe('Replied (call)');
    expect(timelineText({ at: 'x', kind: 'campaign', campaign: 'Samma-Priv-2' }, false)).toBe('Campaign: Samma-Priv-2');
  });

  it('measures reply minutes and normalizes the ManyChat email', () => {
    expect(minutesBetween('2027-01-03T07:02:00Z', '2027-01-03T07:05:30Z')).toBe(3.5);
    expect(minutesBetween(null, '2027-01-03T07:05:30Z')).toBeNull();
    expect(normalizeManyChatEmail('  Ahmed@Alkhoyool.SA ')).toEqual({ email: 'ahmed@alkhoyool.sa', valid: true });
    expect(normalizeManyChatEmail('')).toEqual({ email: null, valid: true });
    expect(normalizeManyChatEmail('not an email').valid).toBe(false);
  });
});
