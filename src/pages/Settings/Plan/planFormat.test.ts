import { describe, expect, it } from 'vitest';
import { amountWords, bucketText, dayText, formatAmountInput, instantText, lastTwelveMonths, money, statementMonth, storageText, topupCents, topupQuote, unitText, westernDigits } from './planFormat';

describe('Plan display and top-up arithmetic', () => {
  it('uses Western digits in Arabic and rounds money to the halala', () => {
    expect(money(100.015, true)).toBe('\u2067\u2066100.02\u2069\u00a0ر.س\u061c\u2069');
    expect(money(100.015, false)).toBe('SAR\u00a0100.02');
    expect(money(0.004, false)).toContain('under 0.01');
    expect(westernDigits(String.fromCodePoint(...Array.from({ length: 10 }, (_, index) => 1632 + index)))).toBe('0123456789');
    expect(westernDigits(String.fromCodePoint(...Array.from({ length: 10 }, (_, index) => 1776 + index)))).toBe('0123456789');
  });

  it('formats money inputs with separators and amount words', () => {
    expect(formatAmountInput('10000.50')).toBe('10,000.50');
    expect(amountWords('10000.50', false)).toBe('ten thousand riyals and fifty halalas');
    expect(amountWords('10000.50', true)).toBe('عشرة آلاف ريال وخمسون هللة');
  });

  it('calculates VAT in integer halalas, including a fractional-halala boundary', () => {
    expect(topupQuote(10_001)).toEqual({ netCents: 10_001, vatCents: 1500, totalCents: 11_501 });
    expect(topupQuote(50_000)).toEqual({ netCents: 50_000, vatCents: 7500, totalCents: 57_500 });
    expect(topupQuote(2_000_000)).toEqual({ netCents: 2_000_000, vatCents: 300_000, totalCents: 2_300_000 });
  });

  it('accepts 50 to 20,000 riyals and at most two decimal places', () => {
    expect(topupCents('50')).toBe(5000);
    expect(topupCents('50.01')).toBe(5001);
    expect(topupCents('20000')).toBe(2_000_000);
    for (const value of ['49.99', '20000.01', '50.001', '-50', '1e3', '']) expect(topupCents(value)).toBeNull();
  });

  it('builds the last twelve months and formats statement routes and Riyadh times', () => {
    const months = lastTwelveMonths(new Date('2026-11-11T00:00:00Z'));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2026-11-01');
    expect(months[11]).toBe('2025-12-01');
    expect(statementMonth('2026-10')).toBe('2026-10-01');
    expect(statementMonth('2026-13')).toBeNull();
    expect(instantText('2026-10-31T23:30:00Z', false, new Date('2026-11-11T00:00:00Z'))).toBe('Sunday 1 November · 2:30 am');
  });
});

describe('Plan formatting review fixes', () => {
  it('removes locale direction marks so positive and negative Arabic amounts align identically', () => {
    expect(money(-590, false)).toBe('SAR\u00a0-590.00');
    expect(money(-125.5, true)).toBe('\u2067\u2066-125.50\u2069\u00a0ر.س\u061c\u2069');
    expect(money(125.5, true)).toBe('\u2067\u2066125.50\u2069\u00a0ر.س\u061c\u2069');
    for (const amount of [money(-590, true), money(590, true)]) {
      // No mark sits in or before the number; the only one is the riyal unit's own, after ر.س (format.ts).
      expect(amount.replace('ر.س\u061c', 'ر.س')).not.toMatch(/[\u200e\u200f\u061c]/u);
    }
  });

  it('uses decimal storage units with one decimal place', () => {
    expect(storageText(0, false)).toBe('0.0 B');
    expect(storageText(27_200_000_000, false)).toBe('27.2 GB');
    expect(storageText(100_000_000_000, false)).toBe('100.0 GB');
    expect(storageText(999, false)).toBe('999.0 B');
    expect(storageText(1000, false)).toBe('1.0 KB');
  });

  it.each([
    ['message', 'message', 'رسالة'], ['minute', 'minute', 'دقيقة'], ['post', 'post', 'منشور'],
    ['sar', 'SAR', 'ر.س'], ['month', 'month', 'شهر'],
  ])('maps the %s unit to plain language', (unit, en, ar) => {
    expect(unitText(unit, false)).toBe(en);
    expect(unitText(unit, true)).toBe(ar);
  });

  it('hides unknown units and bucket ids', () => {
    expect(unitText('internal-action', false)).toBeNull();
    expect(bucketText('call-recordings', false)).toBe('Call recordings');
    expect(bucketText('project-files', true)).toBe('ملفات المشاريع');
    expect(bucketText('private-internal-id', false)).toBe('Other files');
    expect(bucketText('private-internal-id', true)).toBe('ملفات أخرى');
  });

  it('honours dynamic top-up limits to the halala', () => {
    expect(topupCents('750', 750, 1000)).toBe(75_000);
    expect(topupCents('749.99', 750, 1000)).toBeNull();
    expect(topupCents('1000.01', 750, 1000)).toBeNull();
    expect(topupCents('50')).toBe(5_000);
    expect(topupCents('20000')).toBe(2_000_000);
  });

  it('formats weekdays plainly without a comma or في', () => {
    expect(dayText('2026-11-01', false)).toBe('Sunday 1 November');
    expect(instantText('2026-11-01T09:00:00Z', false, new Date('2026-11-11T09:00:00Z'))).not.toContain('Sunday,');
    expect(dayText('2026-11-11', true)).toBe('الأربعاء 11 نوفمبر');
    expect(dayText('2026-11-01', true)).not.toMatch(/^[^0-9]+،/u);
  });
});
