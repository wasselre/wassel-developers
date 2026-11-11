import { describe, expect, it } from 'vitest';
import { amountInWords, numberToArabicWords } from './money';

describe('numberToArabicWords', () => {
  it('writes zero, ones, tens, hundreds and compounds', () => {
    expect(numberToArabicWords(0)).toBe('صفر ريال');
    expect(numberToArabicWords(7)).toBe('سبعة ريال');
    expect(numberToArabicWords(11)).toBe('أحد عشر ريال');
    expect(numberToArabicWords(42)).toBe('اثنان وأربعون ريال');
    expect(numberToArabicWords(340)).toBe('ثلاثمائة وأربعون ريال');
    expect(numberToArabicWords(999)).toBe('تسعمائة وتسعة وتسعون ريال');
  });

  it('uses singular, dual, plural and long scale forms', () => {
    expect(numberToArabicWords(1000)).toBe('ألف ريال');
    expect(numberToArabicWords(2000)).toBe('ألفان ريال');
    expect(numberToArabicWords(3000)).toBe('ثلاثة آلاف ريال');
    expect(numberToArabicWords(11_000)).toBe('أحد عشر ألف ريال');
    expect(numberToArabicWords(1_000_000)).toBe('مليون ريال');
    expect(numberToArabicWords(2_000_000)).toBe('مليونان ريال');
    expect(numberToArabicWords(3_000_000)).toBe('ثلاثة ملايين ريال');
  });

  it('writes the requested amount and amounts through billions', () => {
    expect(numberToArabicWords(1_340_000)).toBe('مليون وثلاثمائة وأربعون ألف ريال');
    expect(numberToArabicWords(1_000_000_000)).toBe('مليار ريال');
    expect(numberToArabicWords(2_340_000_000)).toBe('ملياران وثلاثمائة وأربعون مليون ريال');
    expect(numberToArabicWords(999_999_999_999)).toBe('تسعمائة وتسعة وتسعون مليار وتسعمائة وتسعة وتسعون مليون وتسعمائة وتسعة وتسعون ألف وتسعمائة وتسعة وتسعون ريال');
  });

  it('writes the amount in the app language and rejects unsupported values', () => {
    expect(amountInWords(1_340_000, 'en')).toBe('one million three hundred forty thousand Saudi riyals');
    expect(() => numberToArabicWords(-1)).toThrow(RangeError);
    expect(() => numberToArabicWords(1.5)).toThrow(RangeError);
    expect(() => numberToArabicWords(1_000_000_000_000)).toThrow(RangeError);
  });
});
