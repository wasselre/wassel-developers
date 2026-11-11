import { describe, expect, it } from 'vitest';
import { billingCapability, billingPathEnabled, isMoyasarTestKey, permitsBillingPayments } from './billing';

const id = '3f7c0e52-8a3b-4b6f-9c2d-1e5a7b9c0d11';
const cardOn = { ...billingCapability, walletEnabled: true, cardTopupsEnabled: true };
const subscriptionsOn = { ...billingCapability, walletEnabled: true, subscriptionsEnabled: true };
const allOn = { ...cardOn, subscriptionsEnabled: true };

describe('wallet billing capability', () => {
  it('starts with every switch off and refuses every route and egress', () => {
    expect(billingCapability.walletEnabled).toBe(false);
    expect(billingCapability.subscriptionsEnabled).toBe(false);
    expect(billingCapability.cardTopupsEnabled).toBe(false);
    expect(billingCapability.adsHoldsEnabled).toBe(false);
    for (const path of billingCapability.apiPaths) expect(billingPathEnabled(path)).toBe(false);
    expect(permitsBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', true)).toBe(false);
  });

  it('opens card routes only with both wallet and card switches', () => {
    for (const path of ['/api/billing/pay', '/api/billing/confirm', '/api/billing/moyasar-webhook']) {
      expect(billingPathEnabled(path, { ...billingCapability, walletEnabled: true })).toBe(false);
      expect(billingPathEnabled(path, { ...billingCapability, cardTopupsEnabled: true })).toBe(false);
      expect(billingPathEnabled(path, cardOn)).toBe(true);
      expect(billingPathEnabled(path, subscriptionsOn)).toBe(false);
    }
  });

  it('opens subscriptions only with both wallet and subscription switches', () => {
    expect(billingPathEnabled('/api/billing/subscriptions', cardOn)).toBe(false);
    expect(billingPathEnabled('/api/billing/subscriptions', subscriptionsOn)).toBe(true);
    expect(billingPathEnabled('/api/billing/subscriptions', { ...billingCapability, subscriptionsEnabled: true })).toBe(false);
    expect(billingPathEnabled('/api/billing/other', allOn)).toBe(false);
  });

  it('allows only creating and reading back a Moyasar invoice', () => {
    expect(permitsBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', true, cardOn)).toBe(true);
    expect(permitsBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}`), 'GET', true, cardOn)).toBe(true);
    expect(permitsBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', false, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', true, subscriptionsOn)).toBe(false);
    expect(permitsBillingPayments(new URL('http://api.moyasar.com/v1/invoices'), 'POST', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL('https://evil.example/v1/invoices'), 'POST', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL('https://api.moyasar.com/v1/payments'), 'POST', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}/void`), 'GET', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}`), 'PUT', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}?status=paid`), 'GET', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}#paid`), 'GET', true, cardOn)).toBe(false);
    expect(permitsBillingPayments(new URL('https://sk_test_x:@api.moyasar.com/v1/invoices'), 'POST', true, cardOn)).toBe(false);
  });

  it('recognises only Moyasar secret test keys as test keys', () => {
    expect(isMoyasarTestKey('sk_test_example')).toBe(true);
    expect(isMoyasarTestKey('sk_live_example')).toBe(false);
    expect(isMoyasarTestKey('pk_test_example')).toBe(false);
    expect(isMoyasarTestKey(' sk_test_example')).toBe(false);
    expect(isMoyasarTestKey('')).toBe(false);
  });
});
