import { describe, expect, it } from 'vitest';
import { apiPathEnabled } from './policy';
import { paymentDisputesCapability, paymentDisputesPathEnabled, paymentDisputesServerOn } from './paymentDisputes';
import { billingCapability } from './billing';
import { aiBillingCapability } from './aiBilling';

const ON = { ...paymentDisputesCapability, enabled: true };

describe('dispute evidence route', () => {
  it('is off with its own switch (today)', () => {
    expect(paymentDisputesCapability.enabled).toBe(false);
    expect(apiPathEnabled('/api/payments/disputes')).toBe(false);
    expect(paymentDisputesServerOn({ APP_PAYMENT_DISPUTES_ENABLED: 'true' })).toBe(false);
  });

  it('never follows the billing switches', () => {
    // Its gate reads only its own capability: the card payment switches are not among its inputs.
    expect(paymentDisputesPathEnabled('/api/payments/disputes', { ...paymentDisputesCapability })).toBe(false);
    expect(billingCapability.cardTopupsEnabled || aiBillingCapability.cardPaymentsEnabled).toBe(false);
    expect(paymentDisputesPathEnabled.toString()).not.toMatch(/billing|cardPayments|cardTopups/i);
  });

  it('serves its one path once its own switch and the deployment are on', () => {
    expect(paymentDisputesPathEnabled('/api/payments/disputes', ON)).toBe(true);
    expect(paymentDisputesPathEnabled('/api/payments/other', ON)).toBe(false);
    expect(paymentDisputesServerOn({ APP_PAYMENT_DISPUTES_ENABLED: 'true' }, ON)).toBe(true);
    expect(paymentDisputesServerOn({ APP_PAYMENT_DISPUTES_ENABLED: 'yes' }, ON)).toBe(false);
  });
});
