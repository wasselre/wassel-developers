import { describe, expect, it } from 'vitest';
import { aiBillingCapability, aiBillingPathEnabled, permitsAiBillingPayments } from './aiBilling';

const on = { ...aiBillingCapability, cardPaymentsEnabled: true };
const id = '3f7c0e52-8a3b-4b6f-9c2d-1e5a7b9c0d11';

describe('AI billing card payments', () => {
  it('are switched off in code, so no route answers and nothing leaves', () => {
    expect(aiBillingCapability.cardPaymentsEnabled).toBe(false);
    expect(aiBillingPathEnabled('/api/ai-billing/pay')).toBe(false);
    expect(permitsAiBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', true)).toBe(false);
  });

  it('when on, serve only their own routes', () => {
    for (const path of aiBillingCapability.apiPaths) expect(aiBillingPathEnabled(path, on)).toBe(true);
    expect(aiBillingPathEnabled('/api/ai-billing/other', on)).toBe(false);
  });

  it('when on, open one invoice and read one back, and nothing else', () => {
    expect(permitsAiBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', true, on)).toBe(true);
    expect(permitsAiBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}`), 'GET', true, on)).toBe(true);
    expect(permitsAiBillingPayments(new URL('https://api.moyasar.com/v1/invoices'), 'POST', false, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL('https://api.moyasar.com/v1/payments'), 'POST', true, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}/void`), 'GET', true, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL(`https://api.moyasar.com/v1/invoices/${id}`), 'PUT', true, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL('https://api.moyasar.com/v1/invoices?status=paid'), 'GET', true, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL('https://sk_live_x:@api.moyasar.com/v1/invoices'), 'POST', true, on)).toBe(false);
    expect(permitsAiBillingPayments(new URL('https://evil.example/v1/invoices'), 'POST', true, on)).toBe(false);
  });
});
