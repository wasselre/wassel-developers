import { isolatedHandler } from '../_lib/isolation.js';
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { PaymentsOff } from '../_lib/moyasar.js';
import { settleWalletPayment, walletPaymentById } from '../_lib/walletPayments.js';
import { billingPathEnabled } from '../../src/lib/isolation/billing.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (!billingPathEnabled(url.pathname)) return jsonError(503, 'Wallet card top-ups are not switched on for this company.');
  if (req.method !== 'GET' && req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'billing.pay'], ['technical', 'billing.view']]);
    let paymentId = url.searchParams.get('payment');
    if (!paymentId && req.method === 'POST') {
      let body: { payment?: string; payment_id?: string };
      try { body = (await req.json()) as typeof body; } catch { return jsonError(400, 'invalid JSON body'); }
      paymentId = body.payment ?? body.payment_id ?? null;
    }
    if (!paymentId || !PAYMENT_ID.test(paymentId)) return jsonError(400, 'payment is a wallet payment id');
    try {
      const row = await walletPaymentById(paymentId);
      if (!row) return jsonError(404, 'No such wallet payment.');
      await settleWalletPayment(row);
      const current = await walletPaymentById(paymentId);
      if (!current) return jsonError(404, 'No such wallet payment.');
      return jsonOk({
        id: current.id,
        payment_id: current.id,
        status: current.status,
        net_sar: current.net_sar,
        vat_sar: current.vat_sar,
        gross_sar: current.gross_sar,
        method: current.method,
        paid_at: current.paid_at,
      });
    } catch (error) {
      return jsonError(error instanceof PaymentsOff ? 503 : 502, error instanceof Error ? error.message : String(error));
    }
  });
}

export default isolatedHandler(handler);
