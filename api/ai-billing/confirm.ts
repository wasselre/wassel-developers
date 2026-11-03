import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/ai-billing/confirm — the browser is back from Moyasar's page. The server reads the
 * payment from Moyasar and records what it reports (docs/ai-billing.md); what the browser says
 * counts for nothing. Needs Technical ai.billing_pay or ai.usage_view.
 *
 * Body: { payment_id }
 * Returns the payment: { id, purpose, status, amount_sar, vat_sar, total_sar, paid_at, invoice_id }
 */
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { PaymentsOff, paymentRow, settleAiPayment } from '../_lib/moyasar.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'ai.billing_pay'], ['technical', 'ai.usage_view']]);
    let body: { payment_id?: string };
    try { body = (await req.json()) as typeof body; } catch { return jsonError(400, 'invalid JSON body'); }
    if (!body.payment_id || !/^[0-9a-f-]{36}$/i.test(body.payment_id)) return jsonError(400, 'payment_id is required');
    const row = await paymentRow(body.payment_id);
    if (!row) return jsonError(404, 'No such payment.');
    try {
      await settleAiPayment(row);
    } catch (err) {
      return jsonError(err instanceof PaymentsOff ? 503 : 502, err instanceof Error ? err.message : String(err));
    }
    const { data, error } = await getServiceSupabase().from('app_ai_payments')
      .select('id, purpose, status, amount_sar, vat_sar, total_sar, paid_at, invoice_id').eq('id', row.id).single();
    if (error) return jsonError(500, error.message);
    return jsonOk(data);
  });
}

export default isolatedHandler(handler);
