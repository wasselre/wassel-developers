import { describe, expect, it } from 'vitest';
import { apiPathEnabled } from './policy';
import { cardPaymentsOn, paymentDisputesPathEnabled } from './paymentDisputes';

const OFF = { walletEnabled: false, cardTopupsEnabled: false, cardPaymentsEnabled: false };

describe('dispute evidence route', () => {
  it('is not served while card payments are off (today)', () => {
    expect(apiPathEnabled('/api/payments/disputes')).toBe(false);
    expect(paymentDisputesPathEnabled('/api/payments/disputes')).toBe(false);
    expect(cardPaymentsOn(OFF)).toBe(false);
  });

  it('follows the existing billing switches: wallet card top-ups or AI card payments', () => {
    expect(paymentDisputesPathEnabled('/api/payments/disputes', { ...OFF, walletEnabled: true })).toBe(false);
    expect(paymentDisputesPathEnabled('/api/payments/disputes', { ...OFF, walletEnabled: true, cardTopupsEnabled: true })).toBe(true);
    expect(paymentDisputesPathEnabled('/api/payments/disputes', { ...OFF, cardPaymentsEnabled: true })).toBe(true);
    expect(paymentDisputesPathEnabled('/api/payments/other', { ...OFF, cardPaymentsEnabled: true })).toBe(false);
  });
});
