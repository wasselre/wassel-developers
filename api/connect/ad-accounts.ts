import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { requireModule } from '../_lib/modules.js';
import { moduleRefusalMessage } from '../_lib/connect/modules.js';
import {
  chooseMetaAdAccount,
  chooseMetaCampaignIdentity,
  listMetaAdAccountChoices,
  MetaAdAccountChoiceError,
  type MetaChoiceErrorCode,
} from '../_lib/connect/adAccounts.js';
import { META_AD_ACCOUNTS_PATH, socialConnectPathEnabled } from '../../src/lib/isolation/socialConnect.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

const CHOOSE_STATUS: Record<MetaChoiceErrorCode, number> = {
  choice_not_found: 404,
  page_not_found: 404,
  business_not_connected: 409,
  account_not_active: 409,
  managed_account_present: 409,
  campaigns_active: 409,
  instagram_not_linked: 409,
  managed_row_protected: 409,
  unavailable: 503,
};

/**
 * B7: lists the Meta ad accounts, Pages and Instagram accounts found at the client's last Meta login (GET);
 * registers the ad account the client chooses as the client-owned account Wassel runs campaigns on
 * (POST {id}), or records the Page and Instagram account campaigns use (POST {pageId, instagramId}). No Meta
 * call is made here: the lists were read at login (api/connect/callback.ts). Behind
 * `metaAdAccountPickerEnabled`, Connect and Meta.
 */
export async function metaAdAccountsHandler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPathEnabled(META_AD_ACCOUNTS_PATH)) {
    return jsonError(503, 'Choosing a Meta ad account is not switched on.');
  }
  return withAuth(req, async user => {
    // Reading which account is in use follows the connections page; choosing one is managing connections.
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
        return Response.json(await listMetaAdAccountChoices(service), { headers: NO_STORE });
      } catch {
        return jsonError(503, 'The ad accounts could not be loaded. Try again.');
      }
    }
    const body = await req.json().catch(() => null) as { id?: unknown; pageId?: unknown; instagramId?: unknown } | null;
    const choosingIdentity = body?.pageId !== undefined || body?.instagramId !== undefined;
    if (choosingIdentity
      ? typeof body?.pageId !== 'string' || !UUID.test(body.pageId) || typeof body.instagramId !== 'string' || !UUID.test(body.instagramId)
      : typeof body?.id !== 'string' || !UUID.test(body.id)) {
      return jsonError(400, 'Choose one of the listed accounts.');
    }
    try {
      if (choosingIdentity) await chooseMetaCampaignIdentity(service, body!.pageId as string, body!.instagramId as string, user.userId);
      else await chooseMetaAdAccount(service, body!.id as string, user.userId);
      return Response.json({ chosen: true }, { headers: NO_STORE });
    } catch (error) {
      const code = error instanceof MetaAdAccountChoiceError ? error.code : 'unavailable';
      // A refused switch names the campaigns to pause first (BW-2).
      const blockers = code === 'campaigns_active'
        ? await listMetaAdAccountChoices(service).then(list => list.blockers).catch(() => [])
        : undefined;
      return Response.json({ error: code, ...(blockers ? { campaigns: blockers } : {}) }, { status: CHOOSE_STATUS[code], headers: NO_STORE });
    }
  });
}

export default isolatedHandler(metaAdAccountsHandler);
