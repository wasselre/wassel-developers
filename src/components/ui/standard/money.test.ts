import { describe, expect, it } from 'vitest';
import { amountInWords, numberToArabicWords } from './money';

describe('numberToArabicWords', () => {
  it('writes zero, ones, tens, hundreds and compounds', () => {
    expect(numberToArabicWords(0)).toBe('صفر ريال');
    expect(numberToArabicWords(7)).toBe('سبعة ريالات');
    expect(numberToArabicWords(11)).toBe('أحد عشر ريالاً');
    expect(numberToArabicWords(42)).toBe('اثنان وأربعون ريالاً');
    expect(numberToArabicWords(340)).toBe('ثلاثمائة وأربعون ريالاً');
    expect(numberToArabicWords(999)).toBe('تسعمائة وتسعة وتسعون ريالاً');
  });

  it('uses singular, dual, plural and long scale forms', () => {
    expect(numberToArabicWords(1000)).toBe('ألف ريال');
    expect(numberToArabicWords(2000)).toBe('ألفا ريال');
    expect(numberToArabicWords(3000)).toBe('ثلاثة آلاف ريال');
    expect(numberToArabicWords(11_000)).toBe('أحد عشر ألف ريال');
    expect(numberToArabicWords(1_000_000)).toBe('مليون ريال');
    expect(numberToArabicWords(2_000_000)).toBe('مليونا ريال');
    expect(numberToArabicWords(3_000_000)).toBe('ثلاثة ملايين ريال');
  });

  it('writes the requested amount and amounts through billions', () => {
    expect(numberToArabicWords(1_340_000)).toBe('مليون وثلاثمائة وأربعون ألف ريال');
    expect(numberToArabicWords(1_000_000_000)).toBe('مليار ريال');
    expect(numberToArabicWords(2_340_000_000)).toBe('ملياران وثلاثمائة وأربعون مليون ريال');
    expect(numberToArabicWords(999_999_999_999)).toBe('تسعمائة وتسعة وتسعون مليار وتسعمائة وتسعة وتسعون مليون وتسعمائة وتسعة وتسعون ألف وتسعمائة وتسعة وتسعون ريالاً');
  });

  it('agrees ريال with the final number and drops the dual ن before a noun (R1-01, BW-11)', () => {
    expect(numberToArabicWords(1)).toBe('ريال واحد');
    expect(numberToArabicWords(2)).toBe('ريالان');
    expect(numberToArabicWords(3)).toBe('ثلاثة ريالات');
    expect(numberToArabicWords(5)).toBe('خمسة ريالات');
    expect(numberToArabicWords(10)).toBe('عشرة ريالات');
    expect(numberToArabicWords(11)).toBe('أحد عشر ريالاً');
    expect(numberToArabicWords(99)).toBe('تسعة وتسعون ريالاً');
    expect(numberToArabicWords(100)).toBe('مائة ريال');
    expect(numberToArabicWords(200)).toBe('مائتا ريال');
    expect(numberToArabicWords(103)).toBe('مائة وثلاثة ريالات');
    expect(numberToArabicWords(1001)).toBe('ألف وريال واحد');
    expect(numberToArabicWords(2000)).toBe('ألفا ريال');
    expect(numberToArabicWords(2_000_000)).toBe('مليونا ريال');
    expect(numberToArabicWords(2_000_000_000)).toBe('مليارا ريال');
    expect(numberToArabicWords(1_002_000)).toBe('مليون وألفا ريال');
    expect(numberToArabicWords(2_340_000)).toBe('مليونان وثلاثمائة وأربعون ألف ريال');
    expect(numberToArabicWords(200_000)).toBe('مائتا ألف ريال');
    expect(numberToArabicWords(875_500)).toBe('ثمانمائة وخمسة وسبعون ألف وخمسمائة ريال');
  });

  it('chooses the scale plural from the last two digits of the group (R1-01)', () => {
    expect(numberToArabicWords(103_000)).toBe('مائة وثلاثة آلاف ريال');
    expect(numberToArabicWords(110_000)).toBe('مائة وعشرة آلاف ريال');
    expect(numberToArabicWords(111_000)).toBe('مائة وأحد عشر ألف ريال');
    expect(numberToArabicWords(103_000_000)).toBe('مائة وثلاثة ملايين ريال');
    expect(numberToArabicWords(5_000_000_000)).toBe('خمسة مليارات ريال');
  });

  it('writes the amount in the app language and rejects unsupported values', () => {
    expect(amountInWords(1_340_000, 'en')).toBe('one million three hundred forty thousand Saudi riyals');
    expect(amountInWords(1, 'en')).toBe('one Saudi riyal');
    expect(amountInWords(2, 'en')).toBe('two Saudi riyals');
    expect(() => numberToArabicWords(-1)).toThrow(RangeError);
    expect(() => numberToArabicWords(1.5)).toThrow(RangeError);
    expect(() => numberToArabicWords(1_000_000_000_000)).toThrow(RangeError);
  });
});
