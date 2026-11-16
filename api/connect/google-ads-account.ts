import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { requireModule } from '../_lib/modules.js';
import { moduleRefusalMessage } from '../_lib/connect/modules.js';
import { chooseGoogleAdsAccount, GoogleAdsChoiceError, listGoogleAdsAccountChoices, readdGoogleAdsAccount, unmarkGoogleAdsAccount, type GoogleAdsChoiceErrorCode } from '../_lib/connect/googleAdsAccount.js';
import { GOOGLE_ADS_ACCOUNT_PATH, socialConnectPathEnabled } from '../../src/lib/isolation/socialConnect.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GOOGLE_CUSTOMER = /^[0-9]{1,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };
const STATUS: Record<GoogleAdsChoiceErrorCode, number> = {
  choice_not_found: 404,
  manager_account: 409,
  account_unreadable: 409,
  not_connected: 409,
  campaigns_active: 409,
  unavailable: 503,
};

/**
 * B13: lists the Google Ads customers found at the client's Google logins (GET), records the one Wassel runs
 * campaigns on (POST {id}), or marks one revoked customer to come back at the next login (POST {id, action:'readd'}).
 * A failed callback clears that mark with POST {id, action:'unmark'}.
 * Re-add also accepts the external customer id to clear a purged customer's suppression before that next login.
 * No Google call is made here: the customers were read at login (api/connect/callback.ts). Behind Connect and the
 * Google Ads platform switch, Marketing permissions and the `paid_ads` module.
 */
export async function googleAdsAccountHandler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPathEnabled(GOOGLE_ADS_ACCOUNT_PATH)) {
    return jsonError(503, 'Choosing a Google Ads account is not switched on.');
  }
  return withAuth(req, async user => {
    await requirePermission(req, req.method === 'GET'
      ? [['marketing', 'marketing.connections_manage'], ['marketing', 'campaigns.view']]
      : [['marketing', 'marketing.connections_manage']]);
    const gate = await requireModule('paid_ads');
    if (!gate.ok) {
      return Response.json({ error: moduleRefusalMessage(gate), code: gate.code }, { status: gate.status, headers: NO_STORE });
    }
    const service = getServiceSupabase();
    if (req.method === 'GET') {
      try {
        return Response.json({ accounts: await listGoogleAdsAccountChoices(service) }, { headers: NO_STORE });
      } catch {
        return jsonError(503, 'The Google Ads accounts could not be loaded. Try again.');
      }
    }
    const body = await req.json().catch(() => null) as { id?: unknown; action?: unknown } | null;
    if (body?.action !== undefined && body.action !== 'readd' && body.action !== 'unmark') return jsonError(400, 'Unsupported Google Ads account action.');
    if (typeof body?.id !== 'string' || (!UUID.test(body.id) && !(body.action === 'readd' && GOOGLE_CUSTOMER.test(body.id)))) {
      return jsonError(400, 'Choose one of the listed accounts.');
    }
    try {
      if (body.action === 'readd') {
        await readdGoogleAdsAccount(service, body.id);
        return Response.json({ readd: true }, { headers: NO_STORE });
      }
      if (body.action === 'unmark') {
        await unmarkGoogleAdsAccount(service, body.id);
        return Response.json({ unmark: true }, { headers: NO_STORE });
      }
      await chooseGoogleAdsAccount(service, body.id, user.userId);
      return Response.json({ chosen: true }, { headers: NO_STORE });
    } catch (error) {
      const code = error instanceof GoogleAdsChoiceError ? error.code : 'unavailable';
      return Response.json({ error: code }, { status: STATUS[code], headers: NO_STORE });
    }
  });
}

export default isolatedHandler(googleAdsAccountHandler);
