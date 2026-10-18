import { describe, expect, it } from 'vitest';
import { appointmentTimeWithOffset } from './appointmentTime';

describe('appointmentTimeWithOffset', () => {
  it('a picked time without an offset is Riyadh time', () => {
    expect(appointmentTimeWithOffset('2026-10-15T19:00')).toBe('2026-10-15T19:00:00+03:00');
    expect(appointmentTimeWithOffset('2026-10-15T19:00:30')).toBe('2026-10-15T19:00:30+03:00');
    expect(Date.parse(appointmentTimeWithOffset('2026-10-15T19:00') as string)).toBe(Date.parse('2026-10-15T16:00:00Z'));
  });
  it('a time with an offset becomes the same moment in Riyadh time', () => {
    expect(appointmentTimeWithOffset('2026-10-15T19:00:00+03:00')).toBe('2026-10-15T19:00:00+03:00');
    expect(appointmentTimeWithOffset('2026-10-13T17:00:00.000Z')).toBe('2026-10-13T20:00:00+03:00');
    expect(appointmentTimeWithOffset('2026-10-13T22:30:00Z')).toBe('2026-10-14T01:30:00+03:00');
    expect(appointmentTimeWithOffset('2026-10-13T17:00:00.250Z')).toBe('2026-10-13T20:00:00.250+03:00');
  });
  it('does not depend on the browser timezone', () => {
    // Only string arithmetic and Date.parse of explicit offsets are used.
    expect(appointmentTimeWithOffset('2026-03-29T02:30')).toBe('2026-03-29T02:30:00+03:00');
  });
  it('leaves anything else alone', () => {
    expect(appointmentTimeWithOffset('')).toBe('');
    expect(appointmentTimeWithOffset('2026-10-15')).toBe('2026-10-15');
    expect(appointmentTimeWithOffset('soon')).toBe('soon');
    expect(appointmentTimeWithOffset(null)).toBeNull();
    expect(appointmentTimeWithOffset(undefined)).toBeUndefined();
  });
});
