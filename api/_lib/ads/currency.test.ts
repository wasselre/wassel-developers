import { describe, expect, it } from 'vitest';
import {
  CurrencyConversionError, microUnitsToSar, minorUnitsToSar, sarToMicroUnits, sarToMinorUnits,
} from './currency';

describe('SAR currency conversions', () => {
  it.each([
    [0, 0], [0.01, 1], [120.5, 12_050], [10_000, 1_000_000], ['0.10', 10], ['1.2300', 123],
  ])('converts %s SAR to Meta/TikTok minor units without floating-point rounding', (amount, expected) => {
    expect(sarToMinorUnits(amount)).toBe(expected);
  });
  it.each([
    [0, 0], [0.000001, 1], [120.5, 120_500_000], ['0.10', 100_000], ['1.234567', 1_234_567],
  ])('converts %s SAR to Google/Snap micro units', (amount, expected) => {
    expect(sarToMicroUnits(amount)).toBe(expected);
  });
  it('converts provider units back to SAR', () => {
    expect(minorUnitsToSar(12_050)).toBe(120.5);
    expect(minorUnitsToSar(123n)).toBe(1.23);
    expect(microUnitsToSar(120_500_000)).toBe(120.5);
    expect(microUnitsToSar(1n)).toBe(0.000001);
  });
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 0.001, '1e2', '1,000', '  ', '1.2.3'])('refuses invalid minor-unit input %s', (amount) => {
    expect(() => sarToMinorUnits(amount as number)).toThrow(CurrencyConversionError);
  });
  it('refuses precision loss, negative units and unsafe integers', () => {
    expect(() => sarToMicroUnits(0.0000001)).toThrow(CurrencyConversionError);
    expect(() => sarToMinorUnits(Number.MAX_SAFE_INTEGER)).toThrow(CurrencyConversionError);
    expect(() => minorUnitsToSar(1.5)).toThrow(CurrencyConversionError);
    expect(() => minorUnitsToSar(-1)).toThrow(CurrencyConversionError);
    expect(() => microUnitsToSar(Number.MAX_SAFE_INTEGER + 1)).toThrow(CurrencyConversionError);
  });
});
