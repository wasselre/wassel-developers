import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { requirePermission } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { isConnectPlatform, socialConnectPlatformEnabled, type ConnectPlatform } from '../../../src/lib/isolation/socialConnect.js';
import {
  assertAdsAccountsExecution, createAdsAccountPlan,
  type AdsAccountPlan, type RegistryClient,
} from './provisionCore.mjs';

export interface ProvisionDependencies {
  client?: RegistryClient;
  verify?: typeof verifySupabaseJWT;
  authorize?: typeof requirePermission;
  platformEnabled?: (platform: ConnectPlatform) => boolean;
  plan?: typeof createAdsAccountPlan;
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

/** Authenticated shared planner. No public API route is added until its UI ships. */
export async function provisionAdsAccount(req: Request, dependencies: ProvisionDependencies = {}): Promise<Response> {
  try {
    await (dependencies.verify ?? verifySupabaseJWT)(req);
    await (dependencies.authorize ?? requirePermission)(req, [['marketing', 'marketing.connections_manage']]);
    let input: { platform?: unknown; execute?: unknown };
    try { input = await req.json(); } catch { throw new AuthError(400, 'A JSON body is required.'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AuthError(400, 'A JSON object is required.');
    if (!isConnectPlatform(input.platform)) throw new AuthError(400, 'Invalid ads platform.');
    if (input.execute !== undefined && typeof input.execute !== 'boolean') throw new AuthError(400, 'execute must be a boolean.');
    if (input.execute === true) {
      const enabled = dependencies.platformEnabled ?? socialConnectPlatformEnabled;
      if (!enabled(input.platform) || process.env.APP_CONNECT_ENABLED !== 'true') {
        throw new AuthError(403, 'Ads account provisioning is disabled for this platform.');
      }
      assertAdsAccountsExecution(process.env);
    }
    const plan = await (dependencies.plan ?? createAdsAccountPlan)({
      client: dependencies.client ?? getServiceSupabase() as SupabaseClient,
      slug: 'current-company', platform: input.platform, action: 'plan',
    });
    return json({ plan: plan as AdsAccountPlan });
  } catch (error) {
    if (error instanceof AuthError) return json({ error: error.message }, error.status);
    if (error instanceof Error && error.message === 'owner approval required: Phase 0 approvals not in place') {
      return json({ error: error.message }, 403);
    }
    return json({ error: 'Ads account planning is unavailable.' }, 503);
  }
}
