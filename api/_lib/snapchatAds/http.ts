import { AdsBillingError } from '../ads/billing.js';
import { AdsProtectionError } from '../ads/protection.js';
import { FeeNoticeError } from '../feeNotice/http.js';
import { platformBillingView, platformBillingAction } from '../adRoutes/billing.js';
import { snapchatCampaignAction, snapchatLifecycleOptions } from './campaigns.js';
import { syncLifecycleCampaign } from '../adRoutes/lifecycle.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { callerSupabase, requirePermission, type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { requireModule } from '../modules.js';
import { moduleRefusalMessage } from '../connect/modules.js';
import { snapchatCampaignsEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import {
  AdRouteError, amount, exact, externalId, httpsLink, invalid, jsonBody, nodeHandler as toNode, NO_STORE, schedule, text, UUID,
} from '../adRoutes/http.js';
import { addSnapchatAdAccount, availableSnapchatAccounts, snapchatCreativeChoices } from './accounts.js';
import {
  createPausedSnapchatCampaign, SNAPCHAT_CALLS_TO_ACTION, SNAPCHAT_MINIMUM_BUDGET, snapchatAdsView,
  type CreateSnapchatCampaignInput,
} from './campaigns.js';

const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
const CONNECT: Need[] = [['marketing', 'marketing.connections_manage']];
/** No turn-on action exists: it waits for Snap's payment answer and allowlist (S2). */
const NEEDS: Record<string, Need[]> = { activate: [['marketing','campaigns.activate']], pause: PUSH, end: PUSH, recheck: VIEW, billing_verify: [['marketing','ads.billing_manage']], billing_stop: [['marketing','ads.billing_manage']], billing_removed: [['marketing','ads.billing_manage']], add_account: CONNECT, create_paused: PUSH, sync: VIEW };
const VIEWS: Record<string, Need[]> = { billing: [['marketing','ads.billing_manage']], campaigns: VIEW, available: CONNECT, creative: PUSH };

export function snapchatRouteActions(db: SupabaseClient, caller: SupabaseClient, actorId: string) {
  return {
    view: () => snapchatAdsView(db),
    billing: () => platformBillingView(db,'snapchat'),
    billingAction: async (action: 'verify' | 'stop' | 'removed', input: { account_id: unknown; payer?: unknown; reference?: unknown }) => {
      const result = await platformBillingAction(db,'snapchat',actorId,action,input);
      if (action === 'stop') {
        const adapter = snapchatLifecycleOptions(db).adapter;
        if (!adapter.protectAccount) throw new AdRouteError(503,'spending_protection_unavailable');
        try { await adapter.protectAccount(externalId(input.account_id),{db,actorId,level:'campaign'},true); }
        catch { throw new AdRouteError(409,'pause_unconfirmed'); }
      }
      return result;
    },
    lifecycle: (action: 'activate' | 'pause' | 'end' | 'recheck', id: string) => snapchatCampaignAction(db,caller,actorId,id,action),
    available: async () => ({ accounts: (await availableSnapchatAccounts(db)).accounts }),
    addAccount: (id: string) => addSnapchatAdAccount(db, actorId, id),
    creative: (id: string) => snapchatCreativeChoices(db, id),
    create: (input: CreateSnapchatCampaignInput) => createPausedSnapchatCampaign(db, caller, actorId, input),
    sync: (id: string) => syncLifecycleCampaign(db,'snapchat',id,actorId,{...snapchatLifecycleOptions(db),caller}),
  };
}

const defaults = {
  enabled: () => snapchatCampaignsEnabled(),
  verify: verifySupabaseJWT,
  authorize: (req: Request, needs: Need[]) => requirePermission(req, needs),
  module: () => requireModule('paid_ads'),
  database: getServiceSupabase,
  caller: callerSupabase,
  actions: snapchatRouteActions,
  now: Date.now,
};

export function createInput(body: Record<string, unknown>, now: number): CreateSnapchatCampaignInput {
  exact(body, ['action', 'campaign_id', 'ad_account_id', 'lifetime_budget', 'start_date_time', 'end_date_time', 'bid',
    'top_snap_media_id', 'headline', 'profile_id', 'call_to_action', 'url']);
  if (typeof body.campaign_id !== 'string' || !UUID.test(body.campaign_id)) invalid();
  const times = schedule(body.start_date_time, body.end_date_time, now);
  if (!SNAPCHAT_CALLS_TO_ACTION.includes(body.call_to_action as never)) invalid();
  // snapchat.md §3.6: bid_micro between 10,000 and 500,000,000 micro (0.01 – 500.00).
  if (typeof body.bid !== 'number' || !Number.isFinite(body.bid) || body.bid < 0.01 || body.bid > 500
    || Math.abs(Math.round(body.bid * 100) - body.bid * 100) > 0.000001) invalid('invalid_bid');
  return {
    campaign_id: body.campaign_id, ad_account_id: externalId(body.ad_account_id),
    lifetime_budget: amount(body.lifetime_budget, SNAPCHAT_MINIMUM_BUDGET), start: times.start, end: times.end, bid: body.bid,
    top_snap_media_id: externalId(body.top_snap_media_id), headline: text(body.headline, 34), profile_id: externalId(body.profile_id),
    call_to_action: body.call_to_action as CreateSnapchatCampaignInput['call_to_action'], url: httpsLink(body.url),
  };
}

export async function snapchatAdsHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });
  if (!deps.enabled()) return reply({ error: 'snapchat_campaigns_disabled', code: 'snapchat_campaigns_disabled' }, 503);
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'method_not_allowed', code: 'method_not_allowed' }, 405);
  try {
    const url = new URL(req.url);
    const parsed = req.method === 'POST' ? await jsonBody(req) : null;
    const action = parsed?.action;
    const view = url.searchParams.get('view') ?? '';
    if (req.method === 'GET') {
      const keys = view === 'creative' ? ['view', 'ad_account_id'] : ['view'];
      if (![...url.searchParams.keys()].every(key => keys.includes(key)) || keys.some(key => url.searchParams.getAll(key).length !== 1) || !VIEWS[view]) invalid();
    } else if (url.search || typeof action !== 'string' || !NEEDS[action]) invalid();
    const user = await deps.verify(req);
    await deps.authorize(req, req.method === 'POST' ? NEEDS[action as string]! : VIEWS[view]!);
    const gate = await deps.module();
    if (!gate.ok) return reply({ error: moduleRefusalMessage(gate), code: gate.code }, gate.status);
    const actions = deps.actions(deps.database(), deps.caller(req), user.userId);
    if (req.method === 'GET') {
      if (view === 'billing') return reply(await actions.billing());
      if (view === 'creative') return reply(await actions.creative(externalId(url.searchParams.get('ad_account_id'))));
      return reply(view === 'available' ? await actions.available() : await actions.view());
    }
    if (action === 'create_paused') return reply(await actions.create(createInput(parsed!, deps.now())));
    if (action === 'add_account') {
      exact(parsed!, ['action', 'ad_account_id']);
      return reply(await actions.addAccount(externalId(parsed!.ad_account_id)));
    }
    if (typeof action === 'string' && action.startsWith('billing_')) {
      const kind = action.slice(8) as 'verify' | 'stop' | 'removed';
      exact(parsed!, kind === 'verify' ? ['action','account_id','payer','reference'] : ['action','account_id']);
      return reply(await actions.billingAction(kind,{account_id:parsed!.account_id,payer:parsed!.payer,reference:parsed!.reference}));
    }
    if (['activate','pause','end','recheck'].includes(String(action))) {
      exact(parsed!,['action','external_id']);
      return reply(await actions.lifecycle(action as 'activate' | 'pause' | 'end' | 'recheck',externalId(parsed!.external_id)));
    }
    exact(parsed!, ['action', 'external_id']);
    return reply(await actions.sync(externalId(parsed!.external_id)));
  } catch (error) {
    if (error instanceof AdRouteError) return reply({ error: error.code, code: error.code }, error.status);
    if (error instanceof AdsBillingError || error instanceof AdsProtectionError || error instanceof FeeNoticeError) return reply({error:error.code,code:error.code},error.status);
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    return reply({ error: 'snapchat_unavailable', code: 'snapchat_unavailable' }, 503);
  }
}

export const nodeHandler = toNode(req => snapchatAdsHttp(req), '/api/snapchat-ads');
