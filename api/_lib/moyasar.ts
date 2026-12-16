/**
 * Moyasar for AI credit, AI invoices and wallet top-ups. The server opens an invoice for a
 * database payment row and sends the browser to Moyasar's hosted page; afterwards it reads the
 * invoice back with the secret key and credits only what Moyasar reports as paid, to the halala.
 * A notice from Moyasar, or the browser coming back, is only a reason to read it again.
 */
import { aiBillingCapability } from '../../src/lib/isolation/aiBilling.js';
import { billingCapability, isMoyasarTestKey } from '../../src/lib/isolation/billing.js';
import { getServiceSupabase } from './supabaseServer.js';
import { recordDisputeEvidence } from './payments/disputeCapture.js';

const TIMEOUT_MS = 15_000;

/**
 * A payment inside an invoice, as the provider returns it. The fields after `amount` are kept as dispute evidence when
 * the provider sends them (docs/payments-disputes.md); each is checked again before it is stored.
 */
export interface MoyasarPayment {
  id: string;
  status: string;
  amount: number;
  currency?: string;
  description?: string;
  created_at?: string;
  invoice_id?: string | null;
  source?: { type?: string; company?: string; name?: string; number?: string; dpan?: string; authorization_code?: string; reference_number?: string };
}
export interface MoyasarInvoice { id: string; status: string; url: string; amount: number; currency: string; payments?: MoyasarPayment[] }
export interface AiPaymentRow { id: string; purpose: 'topup' | 'invoice'; status: 'started' | 'paid' | 'failed'; total_sar: number; provider_invoice_id: string | null; invoice_id: string | null }

export class PaymentsOff extends Error {}

type MoyasarCapability = typeof aiBillingCapability | typeof billingCapability;

function secretKey(capability: MoyasarCapability): string {
  const switchedOn = 'walletEnabled' in capability
    ? capability.walletEnabled && capability.cardTopupsEnabled
    : capability.cardPaymentsEnabled;
  if (process.env[capability.enableEnvironmentVariable] !== 'true' || !switchedOn) {
    throw new PaymentsOff('Card payments are not switched on for this company.');
  }
  const key = (process.env[capability.credentialEnvironmentVariable] ?? '').trim();
  if (!key) throw new PaymentsOff(`${capability.credentialEnvironmentVariable} is not set.`);
  if ('walletEnabled' in capability && !(process.env[capability.webhookTokenEnvironmentVariable] ?? '').trim()) {
    throw new PaymentsOff(`${capability.webhookTokenEnvironmentVariable} is not set.`);
  }
  if ('liveKeyEnvironmentVariable' in capability) {
    if (!/^sk_(?:test|live)_/.test(key)) throw new PaymentsOff(`${capability.credentialEnvironmentVariable} is not a Moyasar secret key.`);
    if (!isMoyasarTestKey(key) && process.env[capability.liveKeyEnvironmentVariable] !== 'true') {
      throw new PaymentsOff(`A live Moyasar key needs ${capability.liveKeyEnvironmentVariable}=true.`);
    }
  }
  return key;
}

export function assertMoyasarReady(capability: MoyasarCapability = aiBillingCapability): void {
  secretKey(capability);
}

async function moyasar<T>(method: 'GET' | 'POST', path: string, body: Record<string, unknown> | undefined, capability: MoyasarCapability): Promise<T> {
  const key = secretKey(capability);
  const res = await fetch(`${capability.apiOrigin}${path}`, {
    method,
    headers: { Authorization: `Basic ${btoa(`${key}:`)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; type?: string };
  if (!res.ok) throw new Error(`Moyasar ${method} ${path.split('/').slice(0, 3).join('/')}: HTTP ${res.status} ${json.type ?? ''} ${json.message ?? ''}`.trim());
  return json;
}

export function createMoyasarInvoice(args: {
  amountHalalas: number;
  description: string;
  successUrl: string;
  backUrl: string;
  callbackUrl: string;
  expiredAt?: string;
  metadata?: Record<string, string>;
}, capability: MoyasarCapability = aiBillingCapability): Promise<MoyasarInvoice> {
  return moyasar<MoyasarInvoice>('POST', capability.invoicesPath, {
    amount: args.amountHalalas,
    currency: 'SAR',
    description: args.description,
    success_url: args.successUrl,
    back_url: args.backUrl,
    callback_url: args.callbackUrl,
    expired_at: args.expiredAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    ...(args.metadata ? { metadata: args.metadata } : {}),
  }, capability);
}

export function fetchMoyasarInvoice(id: string, capability: MoyasarCapability = aiBillingCapability): Promise<MoyasarInvoice> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Not a Moyasar invoice id.');
  return moyasar<MoyasarInvoice>('GET', `${capability.invoicesPath}/${id}`, undefined, capability);
}

export function paidPaymentMatching(invoice: MoyasarInvoice, amountHalalas: number): MoyasarPayment | null {
  if (invoice.status !== 'paid' || invoice.amount !== amountHalalas || invoice.currency !== 'SAR') return null;
  return (invoice.payments ?? []).find((payment) =>
    (payment.status === 'paid' || payment.status === 'captured') && payment.amount === amountHalalas) ?? null;
}

const FAILED = ['failed', 'canceled', 'expired', 'voided'];

/**
 * Reads the payment's Moyasar invoice and records what it says: paid (credited by the
 * database, which checks the amount), failed, or still waiting. Safe to call any number of
 * times: the database credits once.
 */
export async function settleAiPayment(row: AiPaymentRow): Promise<'paid' | 'failed' | 'started'> {
  if (row.status !== 'started') return row.status;
  if (!row.provider_invoice_id) return 'started';
  const invoice = await fetchMoyasarInvoice(row.provider_invoice_id);
  const db = getServiceSupabase();
  const paid = (invoice.payments ?? []).find((p) => p.status === 'paid' || p.status === 'captured');
  if (invoice.status === 'paid' && paid) {
    const done = await db.rpc('app_ai_payment_paid', { p_id: row.id, p_provider_payment_id: paid.id, p_amount_halalas: paid.amount });
    if (done.error) throw new Error(`recording the payment failed: ${done.error.message}`);
    // Dispute evidence from the provider's own payment object (docs/payments-disputes.md). Never fails the payment.
    await recordDisputeEvidence(db, 'ai_payment', row.id, paid, invoice.id);
    return 'paid';
  }
  if (FAILED.includes(invoice.status)) {
    const failed = await db.rpc('app_ai_payment_failed', { p_id: row.id, p_reason: `Moyasar invoice ${invoice.status}` });
    if (failed.error) throw new Error(`recording the failure failed: ${failed.error.message}`);
    return 'failed';
  }
  return 'started';
}

export async function paymentRow(id: string): Promise<AiPaymentRow | null> {
  const { data, error } = await getServiceSupabase().from('app_ai_payments')
    .select('id, purpose, status, total_sar, provider_invoice_id, invoice_id').eq('id', id).maybeSingle();
  if (error) throw new Error(`reading the payment failed: ${error.message}`);
  return (data as AiPaymentRow | null) ?? null;
}

/** Constant-time comparison for the webhook's shared token. */
export function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
