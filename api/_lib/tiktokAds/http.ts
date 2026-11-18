import { AdsBillingError } from '../ads/billing.js';
import { AdsProtectionError } from '../ads/protection.js';
import { FeeNoticeError } from '../feeNotice/http.js';
import { platformBillingView, platformBillingAction } from '../adRoutes/billing.js';
import { tiktokCampaignAction, tiktokLifecycleOptions } from './campaigns.js';
import { syncLifecycleCampaign } from '../adRoutes/lifecycle.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { callerSupabase, requirePermission, type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { requireModule } from '../modules.js';
import { moduleRefusalMessage } from '../connect/modules.js';
import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import { tiktokAdvertiserAuthEnabled, tiktokCampaignsEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import {
  AdRouteError, amount, exact, externalId, httpsLink, invalid, jsonBody, nodeHandler as toNode, NO_STORE, schedule, text, UUID,
} from '../adRoutes/http.js';
import { startTikTokAdvertiserAuth, TikTokAdsError } from './connect.js';
import {
  createPausedTikTokCampaign, TIKTOK_CALLS_TO_ACTION, TIKTOK_LOCATIONS, tiktokCreativeChoices,
  tiktokAdsView, type CreateTikTokCampaignInput,
} from './campaigns.js';

const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
const CONNECT: Need[] = [['marketing', 'marketing.connections_manage']];
/** No turn-on action exists: it waits for TikTok's answer on how a technology provider pays (T1). */
const NEEDS: Record<string, Need[]> = { activate: [['marketing','campaigns.activate']], pause: PUSH, end: PUSH, recheck: VIEW, billing_verify: [['marketing','ads.billing_manage']], billing_stop: [['marketing','ads.billing_manage']], billing_removed: [['marketing','ads.billing_manage']], connect_start: CONNECT, create_paused: PUSH, sync: VIEW };

export function tiktokRouteActions(db: SupabaseClient, caller: SupabaseClient, actorId: string) {
  return {
    view: () => tiktokAdsView(db),
    billing: () => platformBillingView(db,'tiktok'),
    billingAction: async (action: 'verify' | 'stop' | 'removed', input: { account_id: unknown; payer?: unknown; reference?: unknown }) => {
      const result = await platformBillingAction(db,'tiktok',actorId,action,input);
      if (action === 'stop') {
        const adapter = tiktokLifecycleOptions(db).adapter;
        if (!adapter.protectAccount) throw new AdRouteError(503,'spending_protection_unavailable');
        try { await adapter.protectAccount(externalId(input.account_id),{db,actorId,level:'campaign'},true); }
        catch { throw new AdRouteError(409,'pause_unconfirmed'); }
      }
      return result;
    },
    lifecycle: (action: 'activate' | 'pause' | 'end' | 'recheck', id: string) => tiktokCampaignAction(db,caller,actorId,id,action),
    creative: (advertiserId: string) => tiktokCreativeChoices(db, advertiserId),
    connectStart: () => startTikTokAdvertiserAuth(actorId, process.env, deploymentOrigin()),
    create: (input: CreateTikTokCampaignInput) => createPausedTikTokCampaign(db, caller, actorId, input),
    sync: (id: string) => syncLifecycleCampaign(db,'tiktok',id,actorId,{...tiktokLifecycleOptions(db),caller}),
  };
}

const defaults = {
  enabled: () => tiktokAdvertiserAuthEnabled() || tiktokCampaignsEnabled(),
  verify: verifySupabaseJWT,
  authorize: (req: Request, needs: Need[]) => requirePermission(req, needs),
  module: () => requireModule('paid_ads'),
  database: getServiceSupabase,
  caller: callerSupabase,
  actions: tiktokRouteActions,
  now: Date.now,
};

export function createInput(body: Record<string, unknown>, now: number): CreateTikTokCampaignInput {
  exact(body, ['action', 'campaign_id', 'advertiser_id', 'lifetime_budget', 'start_date_time', 'end_date_time', 'location_id',
    'identity_id', 'video_id', 'ad_text', 'call_to_action', 'landing_page_url']);
  if (typeof body.campaign_id !== 'string' || !UUID.test(body.campaign_id)) invalid();
  const times = schedule(body.start_date_time, body.end_date_time, now);
  if (!TIKTOK_LOCATIONS.includes(body.location_id as never) || !TIKTOK_CALLS_TO_ACTION.includes(body.call_to_action as never)) invalid();
  // tiktok.md W3: ad_text is at most 100 characters and cannot contain emoji.
  const adText = text(body.ad_text, 100);
  if (/\p{Extended_Pictographic}/u.test(adText)) invalid();
  return {
    campaign_id: body.campaign_id, advertiser_id: externalId(body.advertiser_id),
    // tiktok.md §3.9: no documented lifetime minimum, so TikTok's own refusal decides anything above zero.
    lifetime_budget: amount(body.lifetime_budget, 0.01), start: times.start, end: times.end,
    location_id: body.location_id as CreateTikTokCampaignInput['location_id'],
    identity_id: externalId(body.identity_id), video_id: externalId(body.video_id), ad_text: adText,
    call_to_action: body.call_to_action as CreateTikTokCampaignInput['call_to_action'], landing_page_url: httpsLink(body.landing_page_url),
  };
}

export async function tiktokAdsHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });
  if (!deps.enabled()) return reply({ error: 'tiktok_ads_disabled', code: 'tiktok_ads_disabled' }, 503);
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'method_not_allowed', code: 'method_not_allowed' }, 405);
  try {
    const url = new URL(req.url);
    const parsed = req.method === 'POST' ? await jsonBody(req) : null;
    const action = parsed?.action;
    const view = url.searchParams.get('view');
    if (req.method === 'GET') {
      const keys = view === 'creative' ? ['view', 'advertiser_id'] : ['view'];
      if (![...url.searchParams.keys()].every(key => keys.includes(key)) || keys.some(key => url.searchParams.getAll(key).length !== 1)
        || !['campaigns', 'creative', 'billing'].includes(view ?? '')) invalid();
    } else if (url.search || typeof action !== 'string' || !NEEDS[action]) invalid();
    const user = await deps.verify(req);
    await deps.authorize(req, req.method === 'POST' ? NEEDS[action as string]! : view === 'billing' ? [['marketing','ads.billing_manage']] : view === 'creative' ? PUSH : VIEW);
    const gate = await deps.module();
    if (!gate.ok) return reply({ error: moduleRefusalMessage(gate), code: gate.code }, gate.status);
    const actions = deps.actions(deps.database(), deps.caller(req), user.userId);
    if (req.method === 'GET') return reply(view === 'billing' ? await actions.billing() : view === 'creative' ? await actions.creative(externalId(url.searchParams.get('advertiser_id'))) : await actions.view());
    if (action === 'connect_start') {
      exact(parsed!, ['action']);
      return reply({ url: await actions.connectStart() });
    }
    if (action === 'create_paused') return reply(await actions.create(createInput(parsed!, deps.now())));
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
    if (error instanceof AdRouteError || error instanceof TikTokAdsError) return reply({ error: error.code, code: error.code }, error.status);
    if (error instanceof AdsBillingError || error instanceof AdsProtectionError || error instanceof FeeNoticeError) return reply({error:error.code,code:error.code},error.status);
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    return reply({ error: 'tiktok_unavailable', code: 'tiktok_unavailable' }, 503);
  }
}

export const nodeHandler = toNode(req => tiktokAdsHttp(req), '/api/tiktok-ads');
