import { lifecycleCampaign, type LifecycleAction } from '../adRoutes/lifecycle.js';
import { defaultDirectTransport } from '../ads/adapters/direct.js';
import { snapchatActivationEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
// B14 Snapchat: paused campaign → ad squad → ad on the client's own ad account, and its stats.
// docs/marketing/platforms/snapchat.md "Ads writes" W1–W5. No turn-on: it waits for Snap's answer (S2) and allowlist.
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSnapchatAdsAdapter } from '../ads/adapters/snapchat.js';
import { AdapterNotEnabled, type AdsAdapter } from '../ads/adapters/types.js';
import type { AdPlatformPermit, DirectTransport } from '../ads/adapters/direct.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { snapchatCampaignsEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import { AdRouteError, EXTERNAL_ID, readableCampaign, riyadhDay } from '../adRoutes/http.js';
import { addedAccounts, draftCampaigns, storeDailyNumbers } from '../adRoutes/view.js';
import { snapchatAccountResolver, snapchatCreativeChoices, snapchatLogin, type SnapchatFetchOptions } from './accounts.js';

/** WEB_VIEW calls to action from Snap's creative-type mapping (read 2026-11-17) that suit a property page. */
export const SNAPCHAT_CALLS_TO_ACTION = ['VIEW', 'MORE', 'BOOK_NOW', 'REQUEST_QUOTE'] as const;
/** snapchat.md §3.5: lifetime_spend_cap_micro ≥ 20,000,000 (20.00 in the account currency). */
export const SNAPCHAT_MINIMUM_BUDGET = 20;

export interface CreateSnapchatCampaignInput {
  campaign_id: string;
  ad_account_id: string;
  lifetime_budget: number;
  start: string;
  end: string;
  bid: number;
  top_snap_media_id: string;
  headline: string;
  profile_id: string;
  call_to_action: (typeof SNAPCHAT_CALLS_TO_ACTION)[number];
  url: string;
}

export interface SnapchatCampaignOptions extends SnapchatFetchOptions {
  enabled?: () => boolean;
  adapter?: AdsAdapter;
  transport?: DirectTransport;
  adPermit?: AdPlatformPermit;
  now?: () => number;
}

function adapterFor(db: SupabaseClient, options: SnapchatCampaignOptions): AdsAdapter {
  const signal = AbortSignal.timeout(50000);
  const transport = options.transport ?? ((request: Parameters<typeof defaultDirectTransport>[0]) => { signal.throwIfAborted(); return defaultDirectTransport({ ...request, signal }); });
  const enabled = options.enabled ?? (() => snapchatCampaignsEnabled());
  const permit: AdPlatformPermit = options.adPermit ?? (async (url, method, accountExternalId) => enabled() && permitsAdPlatform(url, method, {
    operation: 'ads', accountExternalId,
    permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(db)),
  }));
  return options.adapter ?? createSnapchatAdsAdapter({
    enabled, permit, resolveAccount: snapchatAccountResolver(db, options),
    // The route has already matched the profile against the organization's listed Public Profiles (snapchat.md S4).
    permitProfile: async profileId => EXTERNAL_ID.test(profileId),
    transport, beforeActivate: async () => null,
  });
}

export async function snapchatAdsView(db: SupabaseClient, options: SnapchatCampaignOptions = {}) {
  const now = (options.now ?? Date.now)();
  return {
    campaigns_enabled: (options.enabled ?? (() => snapchatCampaignsEnabled()))(),
    login_connected: (await snapchatLogin(db)) !== null,
    accounts: await addedAccounts(db, 'snapchat'),
    campaigns: await draftCampaigns(db, 'snapchat', 'PAUSED', now),
    turn_on: { available: snapchatActivationEnabled(), reason: snapchatActivationEnabled() ? null : 'payment_answer_pending' },
  };
}

export async function createPausedSnapchatCampaign(
  db: SupabaseClient, caller: SupabaseClient, actorId: string, input: CreateSnapchatCampaignInput, options: SnapchatCampaignOptions = {},
) {
  if (!(options.enabled ?? (() => snapchatCampaignsEnabled()))()) throw new AdRouteError(503, 'snapchat_campaigns_disabled');
  const name = await readableCampaign(caller, input.campaign_id);
  const account = (await addedAccounts(db, 'snapchat')).find(row => row.id === input.ad_account_id);
  if (!account || !account.connected) throw new AdRouteError(409, 'account_not_connected');
  if (account.currency !== 'SAR' && !account.test_account) throw new AdRouteError(409, 'currency_not_sar');
  // The video and Public Profile must be ones Snap lists for this account now; nothing typed by hand is sent.
  const choices = await snapchatCreativeChoices(db, input.ad_account_id, options);
  if (!choices.media.some(item => item.id === input.top_snap_media_id) || !choices.profiles.some(item => item.id === input.profile_id)) {
    throw new AdRouteError(409, 'creative_not_found');
  }
  let result;
  try {
    result = await adapterFor(db, options).createPaused({
      campaignRef: input.campaign_id,
      name: name.slice(0, 375),
      settings: {
        ad_account_id: input.ad_account_id, currency: account.currency, test_account: account.test_account,
        budget_mode: 'LIFETIME', lifetime_budget: input.lifetime_budget, start_time: input.start, end_time: input.end,
        objective_v2_type: 'AWARENESS_AND_ENGAGEMENT', ad_squad_type: 'SNAP_ADS', placement_config: 'AUTOMATIC',
        country_code: ['sa'], min_age: 18, bid_micro: input.bid, bid_strategy: 'LOWEST_COST_WITH_MAX_BID',
        optimization_goal: 'IMPRESSIONS', pacing_type: 'STANDARD',
        creative_type: 'WEB_VIEW', top_snap_media_id: input.top_snap_media_id, call_to_action: input.call_to_action,
        headline: input.headline, profile_id: input.profile_id, url: input.url,
      },
    }, { db, actorId, level: 'campaign' });
  } catch (error) {
    if (error instanceof AdapterNotEnabled) throw new AdRouteError(503, 'snapchat_campaigns_disabled');
    // Every adapter check runs before the first request, so a thrown error means nothing was sent to Snapchat.
    if (error instanceof Error && error.message.includes('needs reconnection')) throw new AdRouteError(409, 'account_not_connected');
    if (error instanceof Error && error.message.includes('currency')) throw new AdRouteError(409, 'currency_not_sar');
    throw new AdRouteError(422, 'snapchat_not_sent');
  }
  return { state: result.state, external_id: result.externalCampaignId ?? null };
}

/** Reads Snap's daily stats for the last 30 days and stores them (spend from micro-currency, swipes as clicks). */
export async function syncSnapchatCampaign(db: SupabaseClient, externalId: string, options: SnapchatCampaignOptions = {}) {
  if (!(options.enabled ?? (() => snapchatCampaignsEnabled()))()) throw new AdRouteError(503, 'snapchat_campaigns_disabled');
  const now = (options.now ?? Date.now)();
  let rows;
  try {
    rows = await adapterFor(db, options).readSpend(externalId, { from: riyadhDay(now - 29 * 86_400_000), to: riyadhDay(now) }, { db, level: 'campaign' });
  } catch (error) {
    if (error instanceof AdapterNotEnabled) throw new AdRouteError(503, 'snapchat_campaigns_disabled');
    if (error instanceof Error && error.message.includes('must be reconciled')) throw new AdRouteError(404, 'campaign_not_found');
    if (error instanceof Error && error.message.includes('needs reconnection')) throw new AdRouteError(409, 'account_not_connected');
    throw new AdRouteError(502, 'report_unavailable');
  }
  return { days: await storeDailyNumbers(db, 'snapchat', externalId, rows) };
}

export function snapchatLifecycleOptions(db: SupabaseClient, options: SnapchatCampaignOptions = {}) {
  return { enabled: options.enabled ?? snapchatCampaignsEnabled, activation: snapchatActivationEnabled, adapter: adapterFor(db,options), now: options.now };
}
export function snapchatCampaignAction(db: SupabaseClient, caller: SupabaseClient, actorId: string, id: string, action: LifecycleAction, options: SnapchatCampaignOptions = {}) {
  return lifecycleCampaign(db,caller,'snapchat',id,actorId,action,snapchatLifecycleOptions(db,options));
}
