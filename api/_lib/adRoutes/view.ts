import type { SupabaseClient } from '@supabase/supabase-js';
import { AdRouteError, riyadhDay } from './http.js';

/** One added TikTok advertiser or Snapchat ad account, as the campaigns screen shows it. */
export interface AdAccountRow {
  id: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
  test_account: boolean;
  organization_name: string | null;
  connected: boolean;
  payer?: string | null;
}

export type DraftState = 'paused' | 'active' | 'ending' | 'ended' | 'incomplete' | 'needs_checking' | 'refused';

export interface DraftCampaignRow {
  campaign_id: string;
  external_id: string | null;
  name: string;
  account_id: string | null;
  state: DraftState;
  lifetime_budget: number;
  currency: string;
  created_at: string;
  spend: number;
  impressions: number;
  clicks: number;
  days_read: number;
}

interface ObjectRow {
  kind: string;
  external_id: string | null;
  parent: string | null;
  campaign_ref: string;
  status: string;
  lifetime_budget: number | string | null;
  currency: string | null;
  created_at: string;
}

export async function addedAccounts(db: SupabaseClient, platform: 'tiktok' | 'snapchat' | 'x'): Promise<AdAccountRow[]> {
  const { data, error } = await db.from('app_ad_platform_accounts')
    .select('external_id,name,currency,timezone,status,test_account,organization_name,connection_id,created_at')
    .eq('platform', platform).order('created_at', { ascending: true }).limit(100);
  if (error) throw new AdRouteError(503, 'accounts_unavailable');
  const rows = data ?? [];
  const ids = rows.map(row => row.connection_id as string);
  const holders = ids.length ? await db.from('app_social_connections').select('id,health,token_expires_at').in('id', ids) : { data: [], error: null };
  if (holders.error) throw new AdRouteError(503, 'accounts_unavailable');
  const billing = await db.from('app_ads_billing_verifications').select('account_id,payer,stopped_at,removal_confirmed_at').eq('platform',platform);
  if (billing.error) throw new AdRouteError(503,'billing_unavailable');
  return rows.map(row => {
    const holder = (holders.data ?? []).find(item => item.id === row.connection_id);
    // A Snapchat login's hourly token is renewed before each call, so only its health decides here.
    const connected = holder?.health === 'connected';
    return {
      payer: (billing.data ?? []).find(item=>item.account_id===row.external_id&&!item.stopped_at&&!item.removal_confirmed_at)?.payer ?? null,
      id: row.external_id as string, name: row.name as string, currency: (row.currency as string | null) ?? null,
      timezone: (row.timezone as string | null) ?? null, status: (row.status as string | null) ?? null,
      test_account: row.test_account === true, organization_name: (row.organization_name as string | null) ?? null, connected,
    };
  });
}

/** The paused campaign → ad group (ad squad) → ad chains this route created, with up to 30 days of numbers read. */
export async function draftCampaigns(db: SupabaseClient, platform: 'tiktok' | 'snapchat' | 'x', pausedStatus: string, now: number): Promise<DraftCampaignRow[]> {
  const objects = await db.from('app_ad_platform_objects')
    .select('kind,external_id,parent,campaign_ref,status,lifetime_budget,currency,created_at')
    .eq('platform', platform).order('created_at', { ascending: false }).limit(600);
  if (objects.error) throw new AdRouteError(503, 'campaign_unavailable');
  const rows = (objects.data ?? []) as ObjectRow[];
  const campaigns = rows.filter(row => row.kind === 'campaign').slice(0, 200);
  const refs = campaigns.map(row => row.campaign_ref);
  const externalIds = campaigns.map(row => row.external_id).filter((id): id is string => typeof id === 'string');
  const [names, insights] = await Promise.all([
    refs.length ? db.from('mos_campaigns').select('id,name').in('id', refs) : Promise.resolve({ data: [], error: null }),
    externalIds.length ? db.from('app_ad_insights_daily').select('external_id,day,spend,impressions,clicks')
      .eq('platform', platform).in('external_id', externalIds).gte('day', riyadhDay(now - 29 * 86_400_000)).lte('day', riyadhDay(now))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (names.error || insights.error) throw new AdRouteError(503, 'campaign_unavailable');
  return campaigns.map(campaign => {
    const chain = rows.filter(row => row.campaign_ref === campaign.campaign_ref);
    const group = chain.find(row => row.kind === 'ad_group');
    const ad = chain.find(row => row.kind === 'ad');
    const parts = [campaign, group, ad];
    const active = platform === 'tiktok' ? 'ENABLE' : 'ACTIVE';
    const complete = parts.every(part => part?.external_id && [pausedStatus,active].includes(part.status));
    const state: DraftState = campaign.status === 'ENDED' ? 'ended' : campaign.status === 'ending' ? 'ending'
      : complete && campaign.status === active && parts.every(part => part?.status === active) ? 'active'
      : complete && campaign.status === pausedStatus ? 'paused' : parts.some(part => part?.status === 'refused') ? 'refused'
      : parts.every(part => part?.external_id && part.status === pausedStatus) ? 'paused'
        : parts.some(part => part && part.status !== pausedStatus) ? 'needs_checking' : 'incomplete';
    const days = (insights.data ?? []).filter(item => item.external_id === campaign.external_id);
    return {
      campaign_id: campaign.campaign_ref,
      external_id: campaign.external_id,
      name: (names.data ?? []).find(item => item.id === campaign.campaign_ref)?.name ?? campaign.campaign_ref,
      account_id: campaign.parent,
      state,
      lifetime_budget: Number(campaign.lifetime_budget),
      currency: campaign.currency ?? 'SAR',
      created_at: campaign.created_at,
      spend: days.reduce((sum, day) => sum + Number(day.spend), 0),
      impressions: days.reduce((sum, day) => sum + Number(day.impressions), 0),
      clicks: days.reduce((sum, day) => sum + Number(day.clicks), 0),
      days_read: days.length,
    };
  });
}

/** Stores the platform's daily numbers (service role); a re-read day replaces the earlier figures. */
export async function storeDailyNumbers(
  db: SupabaseClient, platform: 'tiktok' | 'snapchat' | 'x', externalId: string,
  rows: { day: string; spend: number; impressions: number; clicks: number; currency: string }[],
): Promise<number> {
  if (!rows.length) return 0;
  const { error } = await db.from('app_ad_insights_daily').upsert(rows.map(row => ({
    platform, external_id: externalId, day: row.day, spend: row.spend, impressions: row.impressions, clicks: row.clicks, currency: row.currency,
  })), { onConflict: 'platform,external_id,day' });
  if (error) throw new AdRouteError(503, 'insights_unavailable');
  return rows.length;
}

/** The answer every turn-on asks for: not built until the platform answers how Wassel pays (T1 / S2). */
export const TURN_ON_UNAVAILABLE = { available: false, reason: 'payment_answer_pending' } as const;
