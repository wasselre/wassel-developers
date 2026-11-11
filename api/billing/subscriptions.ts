import { isolatedHandler } from '../_lib/isolation.js';
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getJwtClient } from '../_lib/files.js';
import { billingPathEnabled } from '../../src/lib/isolation/billing.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  if (!billingPathEnabled(new URL(req.url).pathname)) return jsonError(503, 'Wallet subscriptions are not switched on for this company.');
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'billing.subscriptions_manage']]);
    let body: { action?: string; item?: string; quantity?: number; id?: string };
    try { body = (await req.json()) as typeof body; } catch { return jsonError(400, 'invalid JSON body'); }
    const db = getJwtClient(req);
    if (body.action === 'request') {
      if (!body.item || !Number.isInteger(body.quantity) || Number(body.quantity) <= 0) return jsonError(400, 'item and a positive whole-number quantity are required');
      const requested = await db.rpc('app_addon_request', { p_item: body.item, p_quantity: body.quantity });
      if (requested.error) return jsonError(/WS409/.test(requested.error.message) ? 409 : /WS422/.test(requested.error.message) ? 422 : 400, requested.error.message);
      return jsonOk(requested.data);
    }
    if (body.action === 'cancel') {
      if (!body.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)) return jsonError(400, 'a subscription id is required');
      const cancelled = await db.rpc('app_subscription_cancel', { p_id: body.id });
      if (cancelled.error) return jsonError(/WS409/.test(cancelled.error.message) ? 409 : /WS422/.test(cancelled.error.message) ? 422 : 400, cancelled.error.message);
      return jsonOk(cancelled.data);
    }
    return jsonError(400, 'action is request or cancel');
  });
}

export default isolatedHandler(handler);
