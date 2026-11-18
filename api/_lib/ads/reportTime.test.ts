import { describe, expect, it } from 'vitest';
import { reportDay, reportMidnight } from './reportTime';
describe('provider account reporting calendar', () => {
  it('aligns midnight separately on each side of a daylight-saving change', () => {
    expect(reportMidnight('2026-11-01', 'America/New_York')).toBe('2026-11-01T04:00:00.000Z');
    expect(reportMidnight('2026-11-02', 'America/New_York')).toBe('2026-11-02T05:00:00.000Z');
    expect(reportMidnight('2026-11-10', 'Asia/Riyadh')).toBe('2026-11-09T21:00:00.000Z');
  });
  it('labels the same instant with the provider date, including fractional offsets', () => {
    expect(reportDay(Date.parse('2026-11-21T00:00:00Z'), 'America/Los_Angeles')).toBe('2026-11-20');
    expect(reportDay(Date.parse('2026-11-20T21:00:00Z'), 'Asia/Riyadh')).toBe('2026-11-21');
    expect(reportMidnight('2026-11-21', 'Asia/Kolkata')).toBe('2026-11-20T18:30:00.000Z');
  });
  it('refuses an unknown or missing account timezone', () => {
    expect(() => reportMidnight('2026-11-21', '')).toThrow();
    expect(() => reportDay(Date.now(), 'unavailable')).toThrow();
  });
});
