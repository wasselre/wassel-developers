/**
 * POST /api/ejar: the office's Ejar link and a registered contract's status (docs/ejar-connector.md, "Routes").
 *
 *   { action: 'activate' }                         send the office's activation request (pm.ejar.office)
 *   { action: 'check_link' }                       ask Ejar whether the manager approved it (pm.ejar.office)
 *   { action: 'contract_status', operationId }     read a registered contract's status on Ejar (pm.ejar.send)
 *   { action: 'send_lease', leaseId, feesPaidBy }   send one lease to Ejar as one job, or continue it (pm.ejar.send)
 *   { action: 'cancel_send', leaseId }              close a send not yet submitted, archiving its Ejar draft (pm.ejar.send)
 *
 * Served only while config/ejar.json `enabled` is true (ejarPathEnabled); it reaches Ejar only while the
 * deployment sets APP_EJAR_ENABLED=true and Ejar's hosts and credentials (src/lib/isolation/ejar.ts), and only
 * through the egress guard's `permitsEjar`. The permission is checked here and again by each database
 * function, under the caller's own access. What Ejar answers is written by service-role functions.
 */
import { withAuth, jsonError, jsonOk } from './_lib/auth.js';
import { callerSupabase, requirePermission } from './_lib/workspaceAccess.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { isolatedHandler } from './_lib/isolation.js';
import { nodeRoute } from './_lib/whatsappCloud/nodeRoute.js';
import { ejarConnectionFromEnv } from '../src/lib/ejar/serverConnection.js';
import { EjarDbRefusal, runEjarAction, type EjarRouteDb } from '../src/lib/ejar/routeActions.js';

// `regions` is a Vercel leftover; Cloud Run in Dammam ignores it (docs/ejar-connector.md).
export const config = { runtime: 'nodejs', maxDuration: 60, regions: ['bom1'] };

const KEYS: Record<string, string> = { activate: 'pm.ejar.office', check_link: 'pm.ejar.office', contract_status: 'pm.ejar.send', send_lease: 'pm.ejar.send', cancel_send: 'pm.ejar.send' };

/** `code: text` with SQLSTATE WS4xx, as every property management function refuses. */
function refusal(error: { message?: string; code?: string }): EjarDbRefusal {
  const code = String(error.message ?? '').split(':')[0]?.trim() || 'database_error';
  const status = /^WS4\d\d$/.test(error.code ?? '') ? Number(error.code!.slice(2)) : 500;
  return new EjarDbRefusal(status === 500 ? 'database_error' : code, status);
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    const action = typeof body.action === 'string' ? body.action : '';
    const key = KEYS[action];
    if (!key) return jsonError(400, 'unknown action');
    await requirePermission(req, [['property', key]]);
    const caller = callerSupabase(req);
    const service = makeServiceClient('api:ejar');
    if (!service) return jsonError(503, 'ejar_not_configured');
    const db: EjarRouteDb = {
      caller: async (fn, args) => { const { data, error } = await caller.rpc(fn, args ?? {}); if (error) throw refusal(error); return data; },
      service: async (fn, args) => { const { data, error } = await service.rpc(fn, args ?? {}); if (error) throw refusal(error); return data; },
    };
    // The registered contract's PDF stays in this company's own storage (Dammam), never anywhere else.
    const storeFile = async (path: string, bytes: Uint8Array, contentType: string) => {
      const { error } = await service.storage.from('wassel-files').upload(path, bytes, { contentType, upsert: true });
      if (error) throw new Error('storage_upload_failed');
    };
    const result = await runEjarAction(action, body, { db, connection: () => ejarConnectionFromEnv(), fetchImpl: globalThis.fetch, storeFile });
    return jsonOk(result.body, result.status);
  });
}

export default isolatedHandler(nodeRoute(handler));
