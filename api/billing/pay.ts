import { isolatedHandler } from '../_lib/isolation.js';
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getJwtClient } from '../_lib/files.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { assertMoyasarReady, createMoyasarInvoice, PaymentsOff } from '../_lib/moyasar.js';
import { linkWalletInvoice } from '../_lib/walletPayments.js';
import { billingCapability, billingPathEnabled } from '../../src/lib/isolation/billing.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

interface StartedWalletPayment {
  id: string;
  payment_id: string;
  purpose: 'wallet_topup';
  amount_halalas: number;
  currency: 'SAR';
}

async function handler(req: Request): Promise<Response> {
  if (!billingPathEnabled(new URL(req.url).pathname)) return jsonError(503, 'Wallet card top-ups are not switched on for this company.');
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'billing.pay']]);
    let body: { amount_sar?: number };
    try { body = (await req.json()) as typeof body; } catch { return jsonError(400, 'invalid JSON body'); }
    if (typeof body.amount_sar !== 'number' || !Number.isFinite(body.amount_sar)) return jsonError(400, 'amount_sar is a number');
    const origin = deploymentOrigin();
    if (!origin) return jsonError(503, 'This deployment has no address.');
    try {
      assertMoyasarReady(billingCapability);
    } catch (error) {
      return jsonError(503, error instanceof Error ? error.message : String(error));
    }

    const started = await getJwtClient(req).rpc('app_wallet_topup_start', { p_amount_sar: body.amount_sar });
    if (started.error) return jsonError(/WS409/.test(started.error.message) ? 409 : /WS422/.test(started.error.message) ? 422 : 400, started.error.message);
    const payment = started.data as StartedWalletPayment & { ok?: boolean; reason?: string };
    if (payment?.ok === false) return jsonError(409, `The wallet refused the top-up: ${payment.reason ?? 'unknown reason'}.`);
    if (!payment?.id || payment.purpose !== 'wallet_topup' || !Number.isSafeInteger(payment.amount_halalas)) {
      return jsonError(502, 'The database returned no usable wallet payment.');
    }
    try {
      const token = (process.env[billingCapability.webhookTokenEnvironmentVariable] ?? '').trim();
      const callbackUrl = new URL('/api/billing/moyasar-webhook', origin);
      if (token) callbackUrl.searchParams.set('token', token);
      const invoice = await createMoyasarInvoice({
        amountHalalas: payment.amount_halalas,
        description: 'شحن المحفظة · Wallet top-up',
        successUrl: `${origin}/settings/plan?payment=${payment.id}`,
        backUrl: `${origin}/settings/plan`,
        callbackUrl: callbackUrl.toString(),
        expiredAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        metadata: { payment_id: payment.id, purpose: 'wallet_topup' },
      }, billingCapability);
      if (!invoice.url || invoice.amount !== payment.amount_halalas || invoice.currency !== 'SAR') {
        throw new Error('Moyasar returned a different or unusable invoice.');
      }
      await linkWalletInvoice(payment.id, invoice.id, getServiceSupabase());
      return jsonOk({ payment_id: payment.id, url: invoice.url });
    } catch (error) {
      return jsonError(error instanceof PaymentsOff ? 503 : 502, error instanceof Error ? error.message : String(error));
    }
  });
}

export default isolatedHandler(handler);
