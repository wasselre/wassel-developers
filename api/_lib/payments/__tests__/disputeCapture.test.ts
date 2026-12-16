// Capture of dispute evidence after a card payment is confirmed (docs/payments-disputes.md): it records the provider's
// fields, and a capture that fails never fails the payment: it records one alert with the kind of problem only, and
// nothing about the payer or the card reaches a log. Made-up payments only; no database or provider.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordDisputeEvidence } from '../disputeCapture';

const PAYMENT_ID = '30000000-0000-4000-8000-000000000001';
const INVOICE_ID = 'a1b2c3d4-0000-4000-8000-000000000002';
const PROVIDER = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001', status: 'paid', amount: 115000, currency: 'SAR', created_at: '2026-12-10T08:59:30Z',
  source: { type: 'creditcard', company: 'visa', name: 'Test Cardholder', number: '4111111111111111', authorization_code: '123456', reference_number: '412345678901' },
};

afterEach(() => { vi.restoreAllMocks(); });

describe('recordDisputeEvidence', () => {
  it('sends the checked provider fields, the card masked', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'e1', error: null });
    expect(await recordDisputeEvidence({ rpc } as never, 'wallet_topup', PAYMENT_ID, PROVIDER, INVOICE_ID)).toBe('recorded');
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0]!;
    expect(name).toBe('app_payment_evidence_capture');
    expect(args).toMatchObject({ p_kind: 'wallet_topup', p_payment_id: PAYMENT_ID });
    expect(args.p_provider).toMatchObject({ card_masked: '411111******1111', authorization_code: '123456', invoice_id: INVOICE_ID, amount: 115000 });
    expect(JSON.stringify(args)).not.toContain('4111111111111111');
  });

  it('records an alert when the database refuses, and never throws', async () => {
    const rpc = vi.fn(async (name: string) => (name === 'app_payment_evidence_capture'
      ? { data: null, error: { code: '23514', message: 'Test Cardholder violates a check' } } : { data: true, error: null }));
    expect(await recordDisputeEvidence({ rpc } as never, 'ai_payment', PAYMENT_ID, PROVIDER)).toBe('alerted');
    expect(rpc).toHaveBeenLastCalledWith('app_payment_evidence_alert', { p_problem: 'not_recorded' });
  });

  it('never makes the payment wait: a capture that hangs is given up and alerted', async () => {
    const rpc = vi.fn((name: string) => (name === 'app_payment_evidence_capture' ? new Promise(() => undefined) : Promise.resolve({ data: true, error: null })));
    const started = Date.now();
    expect(await recordDisputeEvidence({ rpc } as never, 'wallet_topup', PAYMENT_ID, PROVIDER, undefined, 30)).toBe('alerted');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('records an alert when the call itself throws', async () => {
    const rpc = vi.fn(async (name: string) => { if (name === 'app_payment_evidence_capture') throw new Error('network'); return { data: true, error: null }; });
    expect(await recordDisputeEvidence({ rpc } as never, 'wallet_topup', PAYMENT_ID, PROVIDER)).toBe('alerted');
  });

  it('when even the alert fails it logs one line with no payment, payer or card detail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rpc = vi.fn().mockRejectedValue(new Error(`Test Cardholder ${PAYMENT_ID}`));
    expect(await recordDisputeEvidence({ rpc } as never, 'wallet_topup', PAYMENT_ID, PROVIDER)).toBe('unrecorded');
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    for (const leak of ['Test Cardholder', PAYMENT_ID, '411111', '123456']) expect(line).not.toContain(leak);
  });

  it('keeps what it can from a provider payment with nothing usable', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'e1', error: null });
    await recordDisputeEvidence({ rpc } as never, 'wallet_topup', PAYMENT_ID, { id: 'x', status: 'paid', amount: 0 });
    expect(rpc.mock.calls[0]?.[1].p_provider).toEqual({});
  });
});

describe('the wallet top-up settle', () => {
  it('credits the payment and keeps its evidence; a capture that fails leaves the payment paid', async () => {
    vi.doMock('../../moyasar.js', () => ({
      fetchMoyasarInvoice: async () => ({ id: INVOICE_ID, status: 'paid', amount: 115000, currency: 'SAR', url: 'https://pay.invalid', payments: [PROVIDER] }),
      paidPaymentMatching: (invoice: { payments: unknown[] }) => invoice.payments[0],
    }));
    const { settleWalletPayment } = await import('../../walletPayments');
    const rpc = vi.fn(async (name: string) => {
      if (name === 'app_wallet_payment_paid') return { data: { ok: true }, error: null };
      if (name === 'app_payment_evidence_capture') return { data: null, error: { code: 'XX000', message: 'down' } };
      return { data: true, error: null };
    });
    const db = { rpc, from: vi.fn() } as never;
    const status = await settleWalletPayment({ id: PAYMENT_ID, status: 'started', net_sar: 1000, vat_sar: 150, gross_sar: 1150, method: 'card',
      provider_ref: INVOICE_ID, paid_at: null }, db);
    expect(status).toBe('paid');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['app_wallet_payment_paid', 'app_payment_evidence_capture', 'app_payment_evidence_alert']);
    vi.doUnmock('../../moyasar.js');
  });
});
