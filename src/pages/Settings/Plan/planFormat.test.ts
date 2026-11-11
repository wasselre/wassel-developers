import { describe, expect, it } from 'vitest';
import { amountWords, formatAmountInput, instantText, lastTwelveMonths, money, statementMonth, topupCents, topupQuote, westernDigits } from './planFormat';

describe('Plan display and top-up arithmetic', () => {
  it('uses Western digits in Arabic and rounds money to the halala', () => {
    expect(money(100.015, true)).toBe('100.02 ريال');
    expect(money(100.015, false)).toBe('100.02 SAR');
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
