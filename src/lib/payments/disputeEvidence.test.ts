// What the dispute evidence keeps from the provider's payment object (docs/payments-disputes.md): masking, fields that
// fail their check left out, and the missing items in the provider's order. Made-up payments only.
import { describe, expect, it } from 'vitest';
import { EVIDENCE_ITEMS, EVIDENCE_WORDS, maskCardNumber, missingItems, providerEvidence } from './disputeEvidence';

const PAYMENT = {
  id: 'A1B2C3D4-0000-4000-8000-000000000001', status: 'paid', amount: 115000, currency: 'SAR', description: 'Wallet top-up',
  created_at: '2026-12-10T08:59:30.000Z', invoice_id: 'a1b2c3d4-0000-4000-8000-000000000002',
  source: { type: 'creditcard', company: 'mada', name: 'Test Cardholder', number: '4406-47XX-XXXX-0010', authorization_code: '123456',
    reference_number: '412345678901', gateway_id: 'moyasar_cc_x', token: 'token_x', message: 'APPROVED' },
};

describe('maskCardNumber', () => {
  it('keeps only the first six and the last four digits', () => {
    expect(maskCardNumber('4406-47XX-XXXX-0010')).toBe('440647******0010');
    expect(maskCardNumber('440647******0010')).toBe('440647******0010');
  });
  it('never keeps a whole card number', () => {
    expect(maskCardNumber('4406470000000010')).toBe('440647******0010');
    expect(maskCardNumber('4406 4700 0000 0010')).not.toContain('0000000');
  });
  it('keeps the last four alone when that is all there is, and nothing for less', () => {
    expect(maskCardNumber('0010')).toBe('****0010');
    expect(maskCardNumber('X10')).toBeUndefined();
    expect(maskCardNumber(undefined)).toBeUndefined();
    expect(maskCardNumber(4406470000000010)).toBeUndefined();
  });
});

describe('providerEvidence', () => {
  it('reads every item the provider sends, checked and normalised', () => {
    expect(providerEvidence(PAYMENT)).toEqual({
      id: 'a1b2c3d4-0000-4000-8000-000000000001', invoice_id: 'a1b2c3d4-0000-4000-8000-000000000002', source_type: 'creditcard',
      card_brand: 'mada', card_masked: '440647******0010', authorization_code: '123456', reference_number: '412345678901',
      cardholder_name: 'Test Cardholder', created_at: '2026-12-10T08:59:30.000Z', amount: 115000, currency: 'SAR', description: 'Wallet top-up',
    });
  });
  it('never carries the token, the gateway id or the provider message', () => {
    const text = JSON.stringify(providerEvidence(PAYMENT));
    for (const leak of ['token_x', 'moyasar_cc_x', 'APPROVED']) expect(text).not.toContain(leak);
  });
  it('takes the masked card of Apple Pay from dpan rather than the device number', () => {
    const apple = providerEvidence({ ...PAYMENT, source: { type: 'applepay', company: 'visa', number: '1111', dpan: '411111XXXXXX1111' } });
    expect(apple.card_masked).toBe('411111******1111');
    expect(apple.cardholder_name).toBeUndefined();
  });
  it('leaves out each field that fails its check, so it is named missing', () => {
    const bad = providerEvidence({ id: 'not-an-id', amount: -5, currency: 'sar', created_at: 'yesterday', description: '   ',
      source: { type: 'cash', company: 'diners', number: '12', authorization_code: '12 34', reference_number: 'x'.repeat(40), name: '\u0000' } });
    expect(bad).toEqual({});
  });
  it('uses the invoice the server read when the payment does not name it', () => {
    expect(providerEvidence({ id: PAYMENT.id }, 'A1B2C3D4-0000-4000-8000-000000000009').invoice_id).toBe('a1b2c3d4-0000-4000-8000-000000000009');
  });
  it('gives nothing for something that is not a payment object', () => {
    expect(providerEvidence(null)).toEqual({});
    expect(providerEvidence('paid')).toEqual({});
  });
});

describe('the evidence items', () => {
  it('are the ten the provider asks for, each worded in both languages', () => {
    expect(EVIDENCE_ITEMS).toHaveLength(10);
    for (const item of EVIDENCE_ITEMS) {
      expect(EVIDENCE_WORDS[item].ar).toMatch(/[؀-ۿ]/);
      expect(EVIDENCE_WORDS[item].en).toMatch(/[A-Za-z]/);
    }
  });
  it('keeps the provider order and drops what it does not know', () => {
    expect(missingItems(['delivery_proof', 'unknown', 'card_number', 'invoice'])).toEqual(['card_number', 'invoice', 'delivery_proof']);
    expect(missingItems(null)).toEqual([]);
  });
});
