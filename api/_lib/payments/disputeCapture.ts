/**
 * Keeps the dispute evidence of a card payment the server has just confirmed with the payment provider
 * (docs/payments-disputes.md). Called right after the database credited the payment, with the provider's own payment
 * object the server read back; never with anything the browser sent.
 *
 * It never fails or undoes the payment, and never makes it wait more than a few seconds: a capture that is refused,
 * throws or takes longer than CAPTURE_TIMEOUT_MS records one system alert (the kind of
 * problem only) and returns. Nothing about the payment, the payer or the provider's words reaches a log or an error.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { providerEvidence, type PaymentKind } from '../../../src/lib/payments/disputeEvidence.js';

type Db = Pick<SupabaseClient, 'rpc'>;

export type CaptureResult = 'recorded' | 'alerted' | 'unrecorded';

/** How long each database call may take, so a payment's confirm reply never waits on its evidence. */
export const CAPTURE_TIMEOUT_MS = 5_000;

function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); });
  return Promise.race([Promise.resolve(work), late]).finally(() => clearTimeout(timer));
}

export async function recordDisputeEvidence(db: Db, kind: PaymentKind, paymentId: string, providerPayment: unknown,
  invoiceId?: string, timeoutMs = CAPTURE_TIMEOUT_MS): Promise<CaptureResult> {
  try {
    const { error } = await withTimeout(db.rpc('app_payment_evidence_capture', {
      p_kind: kind, p_payment_id: paymentId, p_provider: providerEvidence(providerPayment, invoiceId),
    }), timeoutMs);
    if (!error) return 'recorded';
  } catch {
    // Falls through to the alert: the payment itself is already recorded.
  }
  try {
    const { data, error } = await withTimeout(db.rpc('app_payment_evidence_alert', { p_problem: 'not_recorded' }), timeoutMs);
    if (!error && data === true) return 'alerted';
  } catch {
    // Reported below.
  }
  // No payment, person or provider detail: only that evidence for one payment was not kept.
  console.warn('[payment-evidence] the dispute evidence of a confirmed payment was not recorded, and no alert could be written');
  return 'unrecorded';
}
