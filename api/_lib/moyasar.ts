/**
 * Moyasar for AI credit and AI invoices (src/lib/isolation/aiBilling.ts, docs/ai-billing.md).
 * The server opens a Moyasar invoice for an app_ai_payments row and sends the browser to
 * Moyasar's hosted page; afterwards it reads the invoice back with the secret key and credits
 * only what Moyasar reports as paid, to the halala. A notice from Moyasar, or the browser coming
 * back, is only a reason to read it again.
 */
import { aiBillingCapability } from '../../src/lib/isolation/aiBilling.js';
import { getServiceSupabase } from './supabaseServer.js';

const TIMEOUT_MS = 15_000;

export interface MoyasarPayment { id: string; status: string; amount: number }
export interface MoyasarInvoice { id: string; status: string; url: string; amount: number; currency: string; payments?: MoyasarPayment[] }
export interface AiPaymentRow { id: string; purpose: 'topup' | 'invoice'; status: 'started' | 'paid' | 'failed'; total_sar: number; provider_invoice_id: string | null; invoice_id: string | null }

export class PaymentsOff extends Error {}

function secretKey(): string {
  if (process.env[aiBillingCapability.enableEnvironmentVariable] !== 'true' || !aiBillingCapability.cardPaymentsEnabled) {
    throw new PaymentsOff('Card payments are not switched on for this company.');
  }
  const key = (process.env[aiBillingCapability.credentialEnvironmentVariable] ?? '').trim();
  if (!key) throw new PaymentsOff(`${aiBillingCapability.credentialEnvironmentVariable} is not set.`);
  return key;
}

async function moyasar<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<T> {
  const key = secretKey();
  const res = await fetch(`${aiBillingCapability.apiOrigin}${path}`, {
    method,
    headers: { Authorization: `Basic ${btoa(`${key}:`)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; type?: string };
  if (!res.ok) throw new Error(`Moyasar ${method} ${path.split('/').slice(0, 3).join('/')}: HTTP ${res.status} ${json.type ?? ''} ${json.message ?? ''}`.trim());
  return json;
}

export function createMoyasarInvoice(args: { amountHalalas: number; description: string; successUrl: string; backUrl: string; callbackUrl: string }): Promise<MoyasarInvoice> {
  return moyasar<MoyasarInvoice>('POST', aiBillingCapability.invoicesPath, {
    amount: args.amountHalalas,
    currency: 'SAR',
    description: args.description,
    success_url: args.successUrl,
    back_url: args.backUrl,
    callback_url: args.callbackUrl,
    // An unpaid link stops working after an hour; a new one is made each time.
    expired_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
}

export function fetchMoyasarInvoice(id: string): Promise<MoyasarInvoice> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Not a Moyasar invoice id.');
  return moyasar<MoyasarInvoice>('GET', `${aiBillingCapability.invoicesPath}/${id}`);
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
