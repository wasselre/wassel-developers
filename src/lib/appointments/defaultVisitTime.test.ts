import { describe, expect, it } from 'vitest';
import { withDefaultVisitTime } from './defaultVisitTime';

describe('withDefaultVisitTime', () => {
  it('a day picked with no time becomes 7:00 PM', () => {
    expect(withDefaultVisitTime(undefined, '2026-10-14T00:00')).toBe('2026-10-14T19:00');
    expect(withDefaultVisitTime('', '2026-10-14T00:00:00')).toBe('2026-10-14T19:00');
  });
  it('a chosen time is kept', () => {
    expect(withDefaultVisitTime(undefined, '2026-10-14T16:30')).toBe('2026-10-14T16:30');
  });
  it('once there is a value, later changes are the person’s own — even midnight', () => {
    expect(withDefaultVisitTime('2026-10-14T19:00', '2026-10-14T00:00')).toBe('2026-10-14T00:00');
    expect(withDefaultVisitTime('2026-10-14T19:00', '2026-10-15T19:00')).toBe('2026-10-15T19:00');
  });
  it('leaves anything else alone', () => {
    expect(withDefaultVisitTime(undefined, null)).toBeNull();
    expect(withDefaultVisitTime(undefined, '')).toBe('');
  });
});
