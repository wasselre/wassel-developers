import { describe, expect, it } from 'vitest';
import { fromRiyadhInput, riyadhInputValue, riyadhNowWithOffset, withRiyadhOffset } from './riyadhInput';

describe('Riyadh time inputs', () => {
  it('a saved instant shows as Riyadh wall clock', () => {
    expect(riyadhInputValue('2026-10-20T16:00:00.000Z')).toBe('2026-10-20T19:00');
    expect(riyadhInputValue('2026-10-20T19:00:00+03:00')).toBe('2026-10-20T19:00');
    expect(riyadhInputValue('2026-10-20T22:30:00Z')).toBe('2026-10-21T01:30');
  });
  it('a time saved without an offset is already Riyadh wall clock', () => {
    expect(riyadhInputValue('2026-10-20T19:00')).toBe('2026-10-20T19:00');
    expect(riyadhInputValue('2026-10-20T19:00:00')).toBe('2026-10-20T19:00');
  });
  it('a picked time is Riyadh time, not the browser timezone', () => {
    expect(fromRiyadhInput('2026-10-20T19:00')).toBe('2026-10-20T16:00:00.000Z');
    expect(fromRiyadhInput('2026-10-21T01:30')).toBe('2026-10-20T22:30:00.000Z');
    expect(fromRiyadhInput(riyadhInputValue('2026-10-20T16:00:00.000Z'))).toBe('2026-10-20T16:00:00.000Z');
  });
  it('empty or invalid values are empty', () => {
    expect(riyadhInputValue('')).toBe('');
    expect(riyadhInputValue(null)).toBe('');
    expect(riyadhInputValue('nope')).toBe('');
    expect(fromRiyadhInput('')).toBe('');
    expect(fromRiyadhInput('20/10/2026 19:00')).toBe('');
  });
  it('now is written as Riyadh wall clock with its offset', () => {
    expect(riyadhNowWithOffset(Date.parse('2026-10-18T05:40:12.345Z'))).toBe('2026-10-18T08:40:12+03:00');
    expect(withRiyadhOffset('2026-10-18T08:40')).toBe('2026-10-18T08:40:00+03:00');
  });
});
