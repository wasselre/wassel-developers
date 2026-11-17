import { describe, expect, it } from 'vitest';
import { displayNumber } from './displayNumber';

describe('displayNumber', () => {
  it('writes Latin digits with grouping', () => {
    expect(displayNumber(1234567)).toBe('1,234,567');
    expect(displayNumber(12.345)).toBe('12.35');
    expect(displayNumber(12.345, 0)).toBe('12');
    expect(displayNumber('90')).toBe('90');
  });
  it('reads «—» for anything that is not a finite number, never throws', () => {
    for (const bad of [null, undefined, '', NaN, Infinity, -Infinity, 'abc', {}]) expect(displayNumber(bad)).toBe('—');
  });
});
