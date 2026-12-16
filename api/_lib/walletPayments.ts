import type { SupabaseClient } from '@supabase/supabase-js';
import { billingCapability } from '../../src/lib/isolation/billing.js';
import { fetchMoyasarInvoice, paidPaymentMatching } from './moyasar.js';
import { getServiceSupabase } from './supabaseServer.js';
import { recordDisputeEvidence } from './payments/disputeCapture.js';

export interface WalletPaymentRow {
  id: string;
  status: 'started' | 'paid' | 'failed';
  net_sar: number | string;
  vat_sar: number | string;
  gross_sar: number | string;
  method: 'card' | 'transfer';
  provider_ref: string | null;
  paid_at: string | null;
}

type WalletDb = Pick<SupabaseClient, 'from' | 'rpc'>;
const PAYMENT_COLUMNS = 'id, status, net_sar, vat_sar, gross_sar, method, provider_ref, paid_at';

export async function walletPaymentById(id: string, db: WalletDb = getServiceSupabase()): Promise<WalletPaymentRow | null> {
  const { data, error } = await db.from('app_wallet_payments').select(PAYMENT_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw new Error(`reading the wallet payment failed: ${error.message}`);
  return (data as WalletPaymentRow | null) ?? null;
}

export async function walletPaymentByInvoice(invoiceId: string, db: WalletDb = getServiceSupabase()): Promise<WalletPaymentRow | null> {
  const { data, error } = await db.from('app_wallet_payments').select(PAYMENT_COLUMNS).eq('provider_ref', invoiceId).maybeSingle();
  if (error) throw new Error(`reading the wallet payment failed: ${error.message}`);
  return (data as WalletPaymentRow | null) ?? null;
}

export async function linkWalletInvoice(paymentId: string, invoiceId: string, db: WalletDb = getServiceSupabase()): Promise<void> {
  const { error } = await db.from('app_wallet_payments').update({ provider_ref: invoiceId }).eq('id', paymentId);
  if (error) throw new Error(`linking the wallet payment failed: ${error.message}`);
}

export async function settleWalletPayment(row: WalletPaymentRow, db: WalletDb = getServiceSupabase()): Promise<WalletPaymentRow['status']> {
  // An expired row with an invoice is still read back: the customer may have paid just before the cutoff (RV-14).
  if (!row.provider_ref || !['started', 'expired'].includes(row.status)) return row.status;
  const expectedHalalas = Math.round(Number(row.gross_sar) * 100);
  if (!Number.isSafeInteger(expectedHalalas) || expectedHalalas < 0) throw new Error('The wallet payment has an invalid gross amount.');
  const invoice = await fetchMoyasarInvoice(row.provider_ref, billingCapability);
  if (['failed', 'canceled', 'expired', 'voided'].includes(invoice.status)) {
    const failed = await db.from('app_wallet_payments')
      .update({ status: 'failed', failed_reason: `Moyasar invoice ${invoice.status}` })
      .eq('id', row.id).eq('status', 'started');
    if (failed.error) throw new Error(`recording the wallet payment failure failed: ${failed.error.message}`);
    return 'failed';
  }
  const paid = paidPaymentMatching(invoice, expectedHalalas);
  if (!paid) return row.status;
  const settled = await db.rpc('app_wallet_payment_paid', {
    p_payment_id: row.id,
    p_paid_halalas: expectedHalalas,
    p_provider_ref: paid.id,
  });
  if (settled.error) throw new Error(`recording the wallet payment failed: ${settled.error.message}`);
  const result = settled.data as { ok?: boolean; reason?: string } | null;
  if (result?.ok !== true) throw new Error(`The wallet payment was not credited: ${result?.reason ?? 'no database answer'}.`);
  // Dispute evidence from the provider's own payment object (docs/payments-disputes.md). Never fails the payment.
  await recordDisputeEvidence(db, 'wallet_topup', row.id, paid, invoice.id);
  return 'paid';
}
