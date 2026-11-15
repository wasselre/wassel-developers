import { describe, expect, it } from 'vitest';
import { accountMoney, paymentStateOf } from './overview';

describe('Meta payment state (B23)', () => {
  it('has a payment method when Meta sends a funding source or set details', () => {
    expect(paymentStateOf({ account_status: 1, funding_source: '6012345678' }, true)).toEqual({ payment: 'has_payment_method' });
    expect(paymentStateOf({ account_status: 1, funding_source_details: { id: '6012345678', type: 1 } }, true)).toEqual({ payment: 'has_payment_method' });
    // Read without the details (no MANAGE task) but with the source: still known.
    expect(paymentStateOf({ account_status: 1, funding_source: '6012345678' }, false)).toEqual({ payment: 'has_payment_method' });
  });

  it('has none only when both are missing on an open account read with the details', () => {
    expect(paymentStateOf({ account_status: 1 }, true)).toEqual({ payment: 'none' });
    expect(paymentStateOf({ account_status: 1, funding_source: '0', funding_source_details: { type: 0, id: '1' } }, true)).toEqual({ payment: 'none' });
    expect(paymentStateOf({ account_status: 3, funding_source: '' }, true)).toEqual({ payment: 'none' });
  });

  it('is unknown when Meta cannot say', () => {
    expect(paymentStateOf({ account_status: 1 }, false)).toEqual({ payment: 'unknown', note: 'manage_task_missing' });
    expect(paymentStateOf({ account_status: 2 }, true)).toEqual({ payment: 'unknown', note: 'account_closed' });
    expect(paymentStateOf({ account_status: 101 }, true)).toEqual({ payment: 'unknown', note: 'account_closed' });
    expect(paymentStateOf({}, true)).toEqual({ payment: 'unknown', note: 'unreadable' });
    expect(paymentStateOf(null, true)).toEqual({ payment: 'unknown', note: 'unreadable' });
    expect(paymentStateOf({ account_status: 1, funding_source: 6012345678 }, false)).toEqual({ payment: 'unknown', note: 'manage_task_missing' });
  });

  it('reads account money in the currency offset', () => {
    expect(accountMoney('123456', 'SAR')).toBe(1234.56);
    expect(accountMoney('5000', 'JPY')).toBe(5000);
    expect(accountMoney('0', 'SAR')).toBe(0);
    expect(accountMoney(undefined, 'SAR')).toBeNull();
    expect(accountMoney('12abc', 'SAR')).toBeNull();
  });
});
