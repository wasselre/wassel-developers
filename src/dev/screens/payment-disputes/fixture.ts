/**
 * Sample data for the Card payments preview (docs/payments-disputes.md). Made-up payments, masked as the database gives
 * them: no real card, person, address or company.
 */
import type { DisputePayment, DisputesRead } from '@/lib/payments/disputeEvidence';

export const STATES = ['mixed', 'complete', 'empty', 'failed', 'no-access', 'loading', 'view'] as const;
export type PreviewState = (typeof STATES)[number];

const payment = (over: Partial<DisputePayment> & Pick<DisputePayment, 'payment_id'>): DisputePayment => ({
  kind: 'wallet_topup', paid_at: '2026-12-10T08:59:30Z', amount_halalas: 115000, currency: 'SAR', description: 'شحن المحفظة · Wallet top-up',
  card_brand: 'mada', card_masked: '440647******0010', source_type: 'creditcard', approval_code: '123456', payer_name: 'شركة •••',
  payer_email: 'b•••@example.com', invoice_ref: 'INV-W-0012', email_sent_at: null, delivery_kind: 'wallet_credited',
  delivered_at: '2026-12-10T09:00:00Z', captured: true, proofs: [], missing: ['confirmation_email'], ...over,
});

export const MIXED: DisputePayment[] = [
  payment({ payment_id: '30000000-0000-4000-8000-000000000001' }),
  payment({ payment_id: '30000000-0000-4000-8000-000000000002', kind: 'ai_payment', paid_at: '2026-12-14T11:20:00Z', amount_halalas: 34500,
    description: 'فاتورة ذكاء اصطناعي · AI invoice AI-2026-0007', card_brand: 'visa', card_masked: '411111******1111', approval_code: 'A1B2C3',
    invoice_ref: 'AI-2026-0007', delivery_kind: 'ai_invoice_paid', delivered_at: '2026-12-14T11:20:00Z', email_sent_at: '2026-12-14T11:21:00Z',
    proofs: [{ id: 'p1', note: 'سُدّدت الفاتورة وأُغلق الشهر', file_name: 'invoice-receipt.pdf', file_mime: 'application/pdf', file_size: 182000,
      added_at: '2026-12-14T12:00:00Z', added_by: 'مالكة تجريبية' }], missing: [] }),
  payment({ payment_id: '30000000-0000-4000-8000-000000000003', paid_at: '2026-12-02T16:05:00Z', amount_halalas: 57500, card_masked: null, card_brand: null,
    approval_code: null, payer_name: null, payer_email: null, invoice_ref: null, delivery_kind: null, delivered_at: null, captured: false, description: null,
    missing: ['card_number', 'approval_code', 'description', 'payer_name', 'payer_address', 'invoice', 'confirmation_email', 'delivery_proof'] }),
  payment({ payment_id: '30000000-0000-4000-8000-000000000004', kind: 'ai_payment', paid_at: '2026-11-28T10:00:00Z', amount_halalas: 23000,
    description: 'رصيد ذكاء اصطناعي · AI credit', card_brand: 'master', card_masked: '****4242', approval_code: '908172', invoice_ref: null,
    delivery_kind: 'ai_credit_added', delivered_at: '2026-11-28T10:00:00Z', missing: ['payer_address', 'invoice', 'confirmation_email'] }),
];

export function readFor(state: PreviewState): DisputesRead {
  if (state === 'empty') return { can_edit: true, payments: [] };
  if (state === 'complete') return { can_edit: true, payments: MIXED.map((p) => ({ ...p, missing: [], email_sent_at: p.email_sent_at ?? '2026-12-10T09:01:00Z' })) };
  return { can_edit: state !== 'view', payments: structuredClone(MIXED) };
}
