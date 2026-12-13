import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { latinDigits, money, moneyShort, Num, number, phone } from './format';

describe('standard number formatting', () => {
  it('uses Latin digits and thousands separators', () => {
    expect(latinDigits('٠١٢٣٤٥٦٧٨٩ ۰۹')).toBe('0123456789 09');
    expect(number(1340000)).toBe('1,340,000');
    expect(money(1340000)).toBe('\u2067\u20661,340,000.00\u2069\u00a0ر.س\u061c\u2069');
    expect(money(1340000, 'en')).toBe('SAR\u00a01,340,000.00');
  });

  it('shortens money without dropping its unit', () => {
    expect(moneyShort(1340000)).toBe('1.34 مليون');
    expect(moneyShort(1200000000)).toBe('1.2 مليار');
    expect(moneyShort(1340)).toBe('1.34 ألف');
    expect(moneyShort(850)).toBe('\u2067\u2066850\u2069\u00a0ر.س\u061c\u2069');
    expect(moneyShort(1340000, 'en')).toBe('1.34m');
  });

  it('rounds before choosing the unit (R1-07)', () => {
    expect(moneyShort(999_999)).toBe('1 مليون');
    expect(moneyShort(999_995, 'en')).toBe('1m');
    expect(moneyShort(999.996)).toBe('1 ألف');
    expect(moneyShort(999_994)).toBe('999.99 ألف');
    expect(moneyShort(999_999_999_999)).toBe('1,000 مليار');
  });

  it('displays Saudi mobiles as 050 000 1234 and other numbers in E.164', () => {
    expect(phone('+966500001234')).toBe('050 000 1234');
    expect(phone('500001234')).toBe('050 000 1234');
    expect(phone('٠٥٠٠٠٠١٢٣٤')).toBe('050 000 1234');
    expect(phone('+971501234567')).toBe('+971501234567');
    expect(phone('123')).toBe('123');
  });

  it('isolates numbers and codes inside Arabic text', () => {
    const html = renderToStaticMarkup(<p>المبلغ <Num>1,340,000.00 ر.س</Num></p>);
    expect(html).toContain('<bdi dir="auto">1,340,000.00 ر.س</bdi>');
  });
});
