import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/ai-billing/moyasar-webhook — Moyasar says an AI payment changed: either an
 * invoice's callback (the invoice object) or a dashboard webhook event (a payment in `data`).
 * The body is only a trigger: the server reads the invoice back from Moyasar with the secret
 * key and credits only what Moyasar reports as paid, once (docs/ai-billing.md). A webhook event
 * must carry the shared token when APP_MOYASAR_WEBHOOK_TOKEN is set. Always answers quickly;
 * a payment it does not know is not this company's and is ignored.
 */
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { PaymentsOff, sameToken, settleAiPayment, type AiPaymentRow } from '../_lib/moyasar.js';
import { aiBillingCapability } from '../../src/lib/isolation/aiBilling.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

interface Notice { id?: string; type?: string; secret_token?: string; status?: string; payments?: unknown[]; data?: { invoice_id?: string | null } }

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
  let body: Notice;
  try { body = (await req.json()) as Notice; } catch { return Response.json({ error: 'invalid JSON body' }, { status: 400 }); }
  const isEvent = typeof body.type === 'string' && body.data !== undefined;
  const token = (process.env[aiBillingCapability.webhookTokenEnvironmentVariable] ?? '').trim();
  if (isEvent && token && !sameToken(String(body.secret_token ?? ''), token)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const invoiceId = isEvent ? body.data?.invoice_id ?? null : body.id ?? null;
  if (!invoiceId) return Response.json({ ok: true, ignored: 'no invoice' });
  const found = await getServiceSupabase().rpc('app_ai_payment_lookup', { p_provider_invoice_id: invoiceId });
  if (found.error) return Response.json({ error: found.error.message }, { status: 500 });
  const row = found.data as AiPaymentRow | null;
  if (!row) return Response.json({ ok: true, ignored: 'not ours' });
  try {
    return Response.json({ ok: true, status: await settleAiPayment(row) });
  } catch (err) {
    // A 5xx makes Moyasar try again later, which is what an unreadable invoice needs.
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: err instanceof PaymentsOff ? 503 : 502 });
  }
}

export default isolatedHandler(handler);
