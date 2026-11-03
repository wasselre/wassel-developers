import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/ai-billing/pay — opens a card payment for AI credit or an AI invoice
 * (docs/ai-billing.md). Needs Technical ai.billing_pay. The database prices it (VAT on a
 * top-up, an invoice at its total) and the browser is sent to Moyasar's own page; nothing
 * about the card reaches the app.
 *
 * Body: { purpose: 'topup', amount_sar } | { purpose: 'invoice', invoice_id }
 * Returns: { payment_id, url }
 */
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { PaymentsOff, createMoyasarInvoice } from '../_lib/moyasar.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

interface Started { id: string; purpose: 'topup' | 'invoice'; amount_sar: number; vat_sar: number; total_sar: number; amount_halalas: number; invoice_number: string | null }

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    await requirePermission(req, [['technical', 'ai.billing_pay']]);
    let body: { purpose?: string; amount_sar?: number; invoice_id?: string };
    try { body = (await req.json()) as typeof body; } catch { return jsonError(400, 'invalid JSON body'); }
    if (body.purpose !== 'topup' && body.purpose !== 'invoice') return jsonError(400, 'purpose is topup or invoice');
    const origin = deploymentOrigin();
    if (!origin) return jsonError(503, 'This deployment has no address.');
    const db = getServiceSupabase();
    const { data: person } = await db.from('users').select('id').eq('auth_uid', user.userId).eq('is_active', true).maybeSingle();
    const started = await db.rpc('app_ai_payment_start', {
      p_purpose: body.purpose, p_amount_sar: body.purpose === 'topup' ? Number(body.amount_sar) : null,
      p_invoice_id: body.purpose === 'invoice' ? body.invoice_id ?? null : null, p_user_id: (person as { id: string } | null)?.id ?? null,
    });
    if (started.error) return jsonError(/WS409|not open/.test(started.error.message) ? 409 : 400, started.error.message);
    const payment = started.data as Started;
    try {
      const invoice = await createMoyasarInvoice({
        amountHalalas: payment.amount_halalas,
        description: payment.purpose === 'topup'
          ? `AI credit SAR ${payment.amount_sar} + VAT · رصيد ذكاء اصطناعي`
          : `AI invoice ${payment.invoice_number ?? ''} · فاتورة ذكاء اصطناعي`,
        successUrl: `${origin}/settings/ai-usage?payment=${payment.id}`,
        backUrl: `${origin}/settings/ai-usage`,
        callbackUrl: `${origin}/api/ai-billing/moyasar-webhook`,
      });
      const linked = await db.rpc('app_ai_payment_link', { p_id: payment.id, p_provider_invoice_id: invoice.id, p_pay_url: invoice.url });
      if (linked.error) throw new Error(linked.error.message);
      return jsonOk({ payment_id: payment.id, url: invoice.url });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failed = await db.rpc('app_ai_payment_failed', { p_id: payment.id, p_reason: message });
      if (failed.error) console.error(`[ai-billing/pay] recording the failure for ${payment.id}: ${failed.error.message}`);
      return jsonError(err instanceof PaymentsOff ? 503 : 502, message);
    }
  });
}

export default isolatedHandler(handler);
