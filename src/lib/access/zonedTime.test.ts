import { describe, expect, it } from 'vitest';
import { endTimeOut, isoToZoned, timeIn, tzOffsetMs, zonedToIso } from './zonedTime';

describe('workspace wall-clock time', () => {
  it('converts Riyadh wall clock to instants and back', () => {
    expect(tzOffsetMs(Date.parse('2026-10-13T05:00:00Z'), 'Asia/Riyadh')).toBe(3 * 3600_000);
    expect(zonedToIso('2026-10-13T08:00', 'Asia/Riyadh')).toBe('2026-10-13T05:00:00.000Z');
    expect(isoToZoned('2026-10-13T05:00:00.000Z', 'Asia/Riyadh')).toBe('2026-10-13T08:00');
  });
  it('handles a timezone with daylight saving', () => {
    expect(zonedToIso('2026-07-01T09:00', 'Europe/London')).toBe('2026-07-01T08:00:00.000Z');
    expect(zonedToIso('2026-01-01T09:00', 'Europe/London')).toBe('2026-01-01T09:00:00.000Z');
  });
  it('rejects malformed input', () => {
    expect(zonedToIso('13/10/2026 08:00', 'Asia/Riyadh')).toBeNull();
    expect(isoToZoned('nope', 'Asia/Riyadh')).toBe('');
  });
  it('maps midnight end times', () => {
    expect(timeIn('24:00:00')).toBe('00:00');
    expect(timeIn('16:00:00')).toBe('16:00');
    expect(endTimeOut('00:00')).toBe('24:00');
    expect(endTimeOut('22:00')).toBe('22:00');
  });
});
