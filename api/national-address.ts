/**
 * POST /api/national-address: check a Saudi National Address with Saudi Post (docs/national-address.md).
 *
 *   { action: 'verify', target: 'client' | 'building', id, building_number, postal_code, additional_number, language? }
 *
 * GET /api/national-address?view=ready&target=client|building: { ready } says whether this deployment can reach
 * Saudi Post at all (both switches and the key), so the screens can grey the check before anyone types. It needs
 * the same permission as a check on that target, and reads nothing else.
 *
 * Served only while src/lib/isolation/nationalAddress.ts `enabled` is true (nationalAddressPathEnabled). It reaches
 * Saudi Post only while the deployment also sets APP_NATIONAL_ADDRESS_ENABLED=true and APP_SPL_ADDRESS_API_KEY, and
 * only through the egress guard's `permitsNationalAddress`. The permission is checked here and again by the
 * database under the caller's own access; the check is recorded by service-role functions only.
 */
import { withAuth, jsonError, jsonOk } from './_lib/auth.js';
import { callerSupabase, requirePermission } from './_lib/workspaceAccess.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { isolatedHandler } from './_lib/isolation.js';
import { nodeRoute } from './_lib/whatsappCloud/nodeRoute.js';
import { NATIONAL_ADDRESS_ENV, nationalAddressServerOn } from '../src/lib/isolation/nationalAddress.js';
import { splLookup } from './_lib/nationalAddress/spl.js';
import { databaseRefusal, NationalAddressRefusal, requestTarget, runVerify, TARGET_PERMISSION, type BeginAnswer, type NationalAddressRouteDb } from './_lib/nationalAddress/route.js';

export const config = { runtime: 'nodejs', maxDuration: 30, regions: ['bom1'] };

/** Both switches on, the key present and the database reachable as the service. */
function deploymentReady(apiKey: string, service: unknown): boolean {
  return nationalAddressServerOn() && apiKey !== '' && service !== null;
}

async function readiness(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.searchParams.get('view') !== 'ready') return jsonError(400, 'unknown view');
  return withAuth(req, async () => {
    const target = requestTarget({ target: url.searchParams.get('target') });
    if (!target) return jsonError(400, 'unknown target');
    await requirePermission(req, [TARGET_PERMISSION[target]]);
    const apiKey = process.env[NATIONAL_ADDRESS_ENV.apiKey]?.trim() ?? '';
    return jsonOk({ ready: deploymentReady(apiKey, makeServiceClient('api:national-address')) });
  });
}

async function handler(req: Request): Promise<Response> {
  if (req.method === 'GET') return readiness(req);
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    if (body.action !== 'verify') return jsonError(400, 'unknown action');
    const target = requestTarget(body);
    if (!target) return jsonError(400, 'unknown target');
    await requirePermission(req, [TARGET_PERMISSION[target]]);
    const isAr = body.language !== 'en';
    const apiKey = process.env[NATIONAL_ADDRESS_ENV.apiKey]?.trim() ?? '';
    const service = makeServiceClient('api:national-address');
    const caller = callerSupabase(req);
    const serviceRpc = async (fn: string, args: Record<string, unknown>) => {
      if (!service) throw new NationalAddressRefusal(503, isAr ? 'لم نتحقق: التحقق لدى سبل متوقف الآن. لم يتغير شيء، ويمكنك متابعة عملك.' : 'Not checked: checking with Saudi Post is stopped for now. Nothing changed, and you can carry on.');
      const { data, error } = await service.rpc(fn, args);
      if (error) throw databaseRefusal(error, isAr, target);
      return data;
    };
    const db: NationalAddressRouteDb = {
      mayVerify: async (t, id) => {
        const { error } = await caller.rpc('app_national_address_may_verify', { p_target: t, p_id: id });
        if (error) throw databaseRefusal(error, isAr, t);
      },
      begin: async (n) => (await serviceRpc('app_national_address_begin', {
        p_auth_uid: user.userId, p_building: n.building_number, p_postal: n.postal_code, p_additional: n.additional_number,
      })) as BeginAnswer,
      record: async (r) => (await serviceRpc('app_national_address_record', {
        p_auth_uid: user.userId, p_target: r.target, p_id: r.id, p_building: r.numbers.building_number, p_postal: r.numbers.postal_code,
        p_additional: r.numbers.additional_number, p_outcome: r.outcome, p_reason: r.reason, p_address: r.address, p_reused: r.reused,
        p_call: r.call ?? null,
      })) as { checked_at: string },
    };
    try {
      const result = await runVerify(body, {
        db,
        configured: deploymentReady(apiKey, service),
        // Always in Arabic: the address's official form, and the same answer whoever asks.
        lookup: (n) => splLookup(n, { apiKey }),
      });
      return jsonOk(result.body, result.status);
    } catch (e) {
      if (e instanceof NationalAddressRefusal) return jsonOk({ error: e.message, retryable: e.retryable }, e.status);
      throw e;
    }
  });
}

export default isolatedHandler(nodeRoute(handler));
