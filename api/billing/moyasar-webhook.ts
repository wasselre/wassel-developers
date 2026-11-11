import { isolatedHandler } from '../_lib/isolation.js';
import { PaymentsOff, sameToken } from '../_lib/moyasar.js';
import { settleWalletPayment, walletPaymentById, walletPaymentByInvoice } from '../_lib/walletPayments.js';
import { billingCapability, billingPathEnabled } from '../../src/lib/isolation/billing.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handler(req: Request): Promise<Response> {
  if (!billingPathEnabled(new URL(req.url).pathname)) return Response.json({ error: 'Wallet card top-ups are not switched on for this company.' }, { status: 503 });
  if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
  const token = (process.env[billingCapability.webhookTokenEnvironmentVariable] ?? '').trim();
  if (!token) return Response.json({ error: `${billingCapability.webhookTokenEnvironmentVariable} is not set.` }, { status: 503 });
  const supplied = new URL(req.url).searchParams.get('token') ?? '';
  if (!sameToken(supplied, token)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  let body: { id?: unknown; metadata?: { payment_id?: unknown; purpose?: unknown } };
  try { body = (await req.json()) as typeof body; } catch { return Response.json({ error: 'invalid JSON body' }, { status: 400 }); }
  const invoiceId = typeof body.id === 'string' && UUID.test(body.id) ? body.id : null;
  const paymentId = body.metadata?.purpose === 'wallet_topup' && typeof body.metadata.payment_id === 'string' && UUID.test(body.metadata.payment_id)
    ? body.metadata.payment_id : null;
  if (!invoiceId && !paymentId) return Response.json({ ok: true, ignored: 'no invoice' });
  try {
    let row = invoiceId ? await walletPaymentByInvoice(invoiceId) : null;
    if (!row && paymentId) row = await walletPaymentById(paymentId);
    if (!row) return Response.json({ ok: true, ignored: 'not ours' });
    return Response.json({ ok: true, status: await settleWalletPayment(row) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: error instanceof PaymentsOff ? 503 : 502 });
  }
}

export default isolatedHandler(handler);
