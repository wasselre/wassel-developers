import { lifecycleCampaign, type LifecycleAction } from '../adRoutes/lifecycle.js';
import { defaultDirectTransport } from '../ads/adapters/direct.js';
import { tiktokActivationEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
// B14 TikTok: paused campaign → ad group → ad on the client's own advertiser account, and its report.
// docs/marketing/platforms/tiktok.md "Ads writes" W1–W4. No turn-on: it waits for TikTok's payment answer (T1).
import type { SupabaseClient } from '@supabase/supabase-js';
import { createTikTokAdsAdapter } from '../ads/adapters/tiktok.js';
import { AdapterNotEnabled, type AdsAdapter } from '../ads/adapters/types.js';
import { registryAdAccount, type AdPlatformPermit, type DirectTransport } from '../ads/adapters/direct.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { tiktokAdvertiserAuthEnabled, tiktokCampaignsEnabled } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import { AdRouteError, readableCampaign, riyadhDay } from '../adRoutes/http.js';
import { addedAccounts, draftCampaigns, storeDailyNumbers } from '../adRoutes/view.js';
import { TIKTOK_ADS_API, tiktokJson, TikTokAdsError, type TikTokFetchOptions } from './connect.js';

/** Location ids from TikTok's "Location IDs" appendix (read 2026-11-17): Saudi Arabia and its largest regions. */
export const TIKTOK_LOCATIONS = ['102358', '108411', '104514', '108241', '109224', '108933', '108179'] as const;
/** Call-to-action values from TikTok's enumeration appendix (read 2026-11-17) that suit a property landing page. */
export const TIKTOK_CALLS_TO_ACTION = ['LEARN_MORE', 'CONTACT_US', 'BOOK_NOW', 'CALL_NOW'] as const;

export interface CreateTikTokCampaignInput {
  campaign_id: string;
  advertiser_id: string;
  lifetime_budget: number;
  start: string;
  end: string;
  location_id: (typeof TIKTOK_LOCATIONS)[number];
  identity_id: string;
  video_id: string;
  ad_text: string;
  call_to_action: (typeof TIKTOK_CALLS_TO_ACTION)[number];
  landing_page_url: string;
}

export interface TikTokCampaignOptions {
  fetch?: typeof fetch;
  env?: TikTokFetchOptions['env'];
  setupPermit?: TikTokFetchOptions['permit'];
  token?: (db: SupabaseClient, advertiserId: string) => Promise<string>;
  enabled?: () => boolean;
  adapter?: AdsAdapter;
  transport?: DirectTransport;
  permit?: AdPlatformPermit;
  now?: () => number;
}

function adapterFor(db: SupabaseClient, options: TikTokCampaignOptions): AdsAdapter {
  const signal = AbortSignal.timeout(50000);
  const transport = options.transport ?? ((request: Parameters<typeof defaultDirectTransport>[0]) => { signal.throwIfAborted(); return defaultDirectTransport({ ...request, signal }); });
  const enabled = options.enabled ?? (() => tiktokCampaignsEnabled());
  // The adapter's own egress gate, and the campaigns switch on top of it.
  const permit: AdPlatformPermit = options.permit ?? (async (url, method, accountExternalId) => enabled() && permitsAdPlatform(url, method, {
    operation: 'ads', accountExternalId,
    permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(db)),
  }));
  return options.adapter ?? createTikTokAdsAdapter({ enabled, permit, transport, beforeActivate: async () => null });
}

async function sarAdvertiser(db: SupabaseClient, advertiserId: string) {
  const accounts = await addedAccounts(db, 'tiktok');
  const account = accounts.find(row => row.id === advertiserId);
  if (!account || !account.connected) throw new AdRouteError(409, 'account_not_connected');
  if (account.currency !== 'SAR') throw new AdRouteError(409, 'currency_not_sar');
  return account;
}

export interface TikTokIdentityChoice { id: string; display_name: string; username: string | null }
export interface TikTokVideoChoice { id: string; name: string; duration: number | null }

function text(value: unknown, maximum: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : null;
}
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The linked TikTok accounts (Spark identities, TT_USER) and the ad account's videos the form offers
 * (tiktok.md §5.2 A4–A5): GET /identity/get/ and GET /file/video/ad/search/, first 100 of each.
 */
export async function tiktokCreativeChoices(db: SupabaseClient, advertiserId: string, options: TikTokCampaignOptions = {}) {
  if (!(options.enabled ?? (() => tiktokCampaignsEnabled()))()) throw new AdRouteError(503, 'tiktok_campaigns_disabled');
  const account = (await addedAccounts(db, 'tiktok')).find(row => row.id === advertiserId);
  if (!account || !account.connected) throw new AdRouteError(409, 'account_not_connected');
  let token: string;
  try {
    token = await (options.token ?? (async (client, id) => (await registryAdAccount('tiktok', id, { db: client })).token))(db, advertiserId);
  } catch {
    throw new AdRouteError(409, 'account_not_connected');
  }
  const read = async (path: string, query: Record<string, string>) => {
    const url = new URL(`${TIKTOK_ADS_API}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    try {
      return await tiktokJson(url, { method: 'GET', headers: { 'Access-Token': token } }, { fetch: options.fetch, env: options.env, permit: options.setupPermit }, 'tiktok_unavailable');
    } catch (error) {
      throw new AdRouteError(error instanceof TikTokAdsError && error.code === 'egress_refused' ? 503 : 502, error instanceof TikTokAdsError ? error.code : 'tiktok_unavailable');
    }
  };
  const [identityData, videoData] = await Promise.all([
    read('/identity/get/', { advertiser_id: advertiserId, identity_type: 'TT_USER', page: '1', page_size: '100' }),
    read('/file/video/ad/search/', { advertiser_id: advertiserId, page: '1', page_size: '100' }),
  ]);
  const identities: TikTokIdentityChoice[] = (Array.isArray(identityData.identity_list) ? identityData.identity_list : []).flatMap(value => {
    const item = value as Record<string, unknown>;
    const id = typeof item.identity_id === 'string' && ID.test(item.identity_id) ? item.identity_id : null;
    // TikTok documents these identity fields without guaranteeing they are returned.
    const unavailable = item.available_status !== undefined && item.available_status !== 'AVAILABLE';
    if (!id || item.identity_type !== 'TT_USER' || unavailable || item.is_gpppa === true || item.can_push_video === false) return [];
    return [{ id, display_name: text(item.display_name, 200) ?? text(item.username, 200) ?? id, username: text(item.username, 200) }];
  });
  const videos: TikTokVideoChoice[] = (Array.isArray(videoData.list) ? videoData.list : []).flatMap(value => {
    const item = value as Record<string, unknown>;
    const id = typeof item.video_id === 'string' && ID.test(item.video_id) ? item.video_id : null;
    if (!id || item.displayable === false) return [];
    const duration = typeof item.duration === 'number' && Number.isFinite(item.duration) ? Math.round(item.duration) : null;
    return [{ id, name: text(item.file_name, 200) ?? id, duration }];
  });
  return { identities, videos };
}

export async function tiktokAdsView(db: SupabaseClient, options: TikTokCampaignOptions = {}) {
  const now = (options.now ?? Date.now)();
  return {
    advertiser_auth_enabled: tiktokAdvertiserAuthEnabled(),
    campaigns_enabled: (options.enabled ?? (() => tiktokCampaignsEnabled()))(),
    advertisers: await addedAccounts(db, 'tiktok'),
    campaigns: await draftCampaigns(db, 'tiktok', 'DISABLE', now),
    turn_on: { available: tiktokActivationEnabled(), reason: tiktokActivationEnabled() ? null : 'payment_answer_pending' },
  };
}

export async function createPausedTikTokCampaign(
  db: SupabaseClient, caller: SupabaseClient, actorId: string, input: CreateTikTokCampaignInput, options: TikTokCampaignOptions = {},
) {
  if (!(options.enabled ?? (() => tiktokCampaignsEnabled()))()) throw new AdRouteError(503, 'tiktok_campaigns_disabled');
  const name = await readableCampaign(caller, input.campaign_id);
  await sarAdvertiser(db, input.advertiser_id);
  // The identity and video must be ones TikTok lists for this advertiser now; nothing typed by hand is sent.
  const choices = await tiktokCreativeChoices(db, input.advertiser_id, options);
  if (!choices.identities.some(item => item.id === input.identity_id) || !choices.videos.some(item => item.id === input.video_id)) {
    throw new AdRouteError(409, 'creative_not_found');
  }
  let result;
  try {
    result = await adapterFor(db, options).createPaused({
      campaignRef: input.campaign_id,
      name: name.slice(0, 512),
      objective: 'TRAFFIC',
      settings: {
        ad_account_id: input.advertiser_id, currency: 'SAR', budget_mode: 'BUDGET_MODE_TOTAL', budget: input.lifetime_budget,
        objective_type: 'TRAFFIC', promotion_type: 'WEBSITE', placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'],
        video_download_disabled: false, location_ids: [input.location_id], gender: 'GENDER_UNLIMITED',
        schedule_start_time: input.start, schedule_end_time: input.end,
        optimization_goal: 'CLICK', billing_event: 'CPC', bid_type: 'BID_TYPE_NO_BID', pacing: 'PACING_MODE_SMOOTH',
        identity_type: 'TT_USER', identity_id: input.identity_id, ad_format: 'SINGLE_VIDEO', video_id: input.video_id,
        ad_text: input.ad_text, call_to_action: input.call_to_action, landing_page_url: input.landing_page_url,
      },
    }, { db, actorId, level: 'campaign' });
  } catch (error) {
    if (error instanceof AdapterNotEnabled) throw new AdRouteError(503, 'tiktok_campaigns_disabled');
    // Every adapter check runs before the first request, so a thrown error means nothing was sent to TikTok.
    if (error instanceof Error && error.message.includes('needs reconnection')) throw new AdRouteError(409, 'account_not_connected');
    throw new AdRouteError(422, 'tiktok_not_sent');
  }
  return { state: result.state, external_id: result.externalCampaignId ?? null };
}

/** Reads TikTok's report for the last 30 days (Riyadh) and stores it; numbers are TikTok's, never estimated. */
export async function syncTikTokCampaign(db: SupabaseClient, externalId: string, options: TikTokCampaignOptions = {}) {
  if (!(options.enabled ?? (() => tiktokCampaignsEnabled()))()) throw new AdRouteError(503, 'tiktok_campaigns_disabled');
  const now = (options.now ?? Date.now)();
  let rows;
  try {
    rows = await adapterFor(db, options).readSpend(externalId, { from: riyadhDay(now - 29 * 86_400_000), to: riyadhDay(now) }, { db, level: 'campaign' });
  } catch (error) {
    if (error instanceof AdapterNotEnabled) throw new AdRouteError(503, 'tiktok_campaigns_disabled');
    if (error instanceof Error && error.message.includes('must be reconciled')) throw new AdRouteError(404, 'campaign_not_found');
    if (error instanceof Error && error.message.includes('needs reconnection')) throw new AdRouteError(409, 'account_not_connected');
    throw new AdRouteError(502, 'report_unavailable');
  }
  return { days: await storeDailyNumbers(db, 'tiktok', externalId, rows) };
}

export function tiktokLifecycleOptions(db: SupabaseClient, options: TikTokCampaignOptions = {}) {
  return { enabled: options.enabled ?? tiktokCampaignsEnabled, activation: tiktokActivationEnabled, adapter: adapterFor(db,options), now: options.now };
}
export function tiktokCampaignAction(db: SupabaseClient, caller: SupabaseClient, actorId: string, id: string, action: LifecycleAction, options: TikTokCampaignOptions = {}) {
  return lifecycleCampaign(db,caller,'tiktok',id,actorId,action,tiktokLifecycleOptions(db,options));
}
