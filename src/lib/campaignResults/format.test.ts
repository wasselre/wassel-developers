import { describe, expect, it } from 'vitest';
import { costText, moneyText, periodEndingToday, reservationStatusText, spendText } from './format';

describe('saying the report\'s numbers', () => {
  it('never turns an unknown spend into a number', () => {
    expect(spendText({ spend: null, spend_status: 'unknown' }, 'SAR', false)).toBe('—');
    expect(spendText({ spend: '0', spend_status: 'unknown' }, 'SAR', false)).toBe('—');
    expect(spendText({ spend: 1200, spend_status: 'known' }, 'SAR', false)).toBe('SAR\u00a01,200.00');
    expect(spendText({ spend: '0', spend_status: 'known' }, 'SAR', false)).toBe('SAR\u00a00.00');
    expect(spendText({ spend: 900, spend_status: 'partial' }, 'SAR', false)).toBe('at least SAR\u00a0900.00');
    expect(spendText({ spend: 900, spend_status: 'partial' }, 'SAR', true)).toContain('على الأقل');
  });

  it('says why there is no cost instead of showing one', () => {
    expect(costText({ cost_per_signed: '3000.00', cost_reason: null }, 'SAR', false)).toBe('SAR\u00a03,000.00');
    expect(costText({ cost_per_signed: null, cost_reason: 'spend_unknown' }, 'SAR', false)).toBe('Spend unknown');
    expect(costText({ cost_per_signed: null, cost_reason: 'no_signed_reservations' }, 'SAR', true)).toBe('لا حجوزات موقّعة');
    expect(costText({ cost_per_signed: null, cost_reason: null }, 'SAR', false)).toBe('—');
  });

  it('writes money in the account\'s currency', () => {
    expect(moneyText(1234.5, 'USD', false)).toBe('1,234.5 USD');
    expect(moneyText(1234.5, 'SAR', true)).toBe('\u2067\u20661,234.50\u2069\u00a0ر.س\u061c\u2069');
    expect(moneyText(null, 'SAR', false)).toBeNull();
    expect(moneyText('x', 'SAR', false)).toBeNull();
  });

  it('says a reservation\'s status in words, and an unknown one as it is', () => {
    expect(reservationStatusText('sold', false)).toBe('Sold');
    expect(reservationStatusText('confirmed', true)).toBe('مؤكد');
    expect(reservationStatusText('on_hold', false)).toBe('on_hold');
    expect(reservationStatusText(null, false)).toBe('—');
  });

  it('counts a period back from today, both days included', () => {
    expect(periodEndingToday(30, '2026-11-02')).toEqual({ from: '2026-10-04', to: '2026-11-02' });
    expect(periodEndingToday(1, '2026-11-02')).toEqual({ from: '2026-11-02', to: '2026-11-02' });
  });
});
