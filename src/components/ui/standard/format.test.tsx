import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { latinDigits, money, moneyShort, Num, number, phone, saudiPhoneE164 } from './format';

describe('standard number formatting', () => {
  it('uses Latin digits and thousands separators', () => {
    expect(latinDigits('٠١٢٣٤٥٦٧٨٩ ۰۹')).toBe('0123456789 09');
    expect(number(1340000)).toBe('1,340,000');
    expect(money(1340000)).toBe('1,340,000 ريال');
    expect(money(1340000, 'en')).toBe('SAR 1,340,000');
  });

  it('shortens money without dropping its unit', () => {
    expect(moneyShort(1340000)).toBe('1.34 مليون');
    expect(moneyShort(1200000000)).toBe('1.2 مليار');
    expect(moneyShort(1340)).toBe('1.34 ألف');
    expect(moneyShort(850)).toBe('850 ريال');
    expect(moneyShort(1340000, 'en')).toBe('1.34m');
  });

  it('rounds before choosing the unit (R1-07)', () => {
    expect(moneyShort(999_999)).toBe('1 مليون');
    expect(moneyShort(999_995, 'en')).toBe('1m');
    expect(moneyShort(999.996)).toBe('1 ألف');
    expect(moneyShort(999_994)).toBe('999.99 ألف');
    expect(moneyShort(999_999_999_999)).toBe('1,000 مليار');
  });

  it('accepts Saudi local and international numbers and displays B6.7 grouping', () => {
    expect(saudiPhoneE164('050 000 1234')).toBe('+966500001234');
    expect(saudiPhoneE164('500001234')).toBe('+966500001234');
    expect(saudiPhoneE164('+966500001234')).toBe('+966500001234');
    expect(phone('+966500001234')).toBe('050 000 1234');
    expect(phone('٠٥٠٠٠٠١٢٣٤')).toBe('050 000 1234');
    expect(saudiPhoneE164('123')).toBe('');
  });

  it('isolates numbers and codes inside Arabic text', () => {
    const html = renderToStaticMarkup(<p>المبلغ <Num>1,340,000 ريال</Num></p>);
    expect(html).toContain('<bdi dir="auto">1,340,000 ريال</bdi>');
  });
});
