// Reads LinkedIn's daily campaign cost into the existing spend path and settles it, exactly as Google does.
// LinkedIn reporting days are UTC (ads-reporting: "dateRange is in UTC").
import type { SupabaseClient } from '@supabase/supabase-js';
import { createLinkedinAdsAdapter, type LinkedinAdsAdapter } from '../ads/adapters/linkedin.js';
import { closeDueHolds, recordDailySpend } from '../ads/billing.js';
import { linkedinCampaignsEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import type { AdsSpendRow } from '../ads/adapters/types.js';
import { checkLinkedinOutsideSpend, type LinkedinOutsideOptions } from './outsideSpend.js';
import { utcDay } from './transport.js';

export class LinkedinSpendSyncError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'LinkedinSpendSyncError';
  }
}

export interface LinkedinSyncOptions extends LinkedinOutsideOptions {
  enabled?: () => boolean;
  adapter?: LinkedinAdsAdapter;
  settle?: typeof recordDailySpend;
  close?: typeof closeDueHolds;
  fromHoldStart?: boolean;
  skipZeroSettlement?: boolean;
  checkOutside?: boolean;
  outsideCheck?: typeof checkLinkedinOutsideSpend;
}

export interface LinkedinHoldRow {
  id: string;
  external_campaign_id: string;
  opened_at: string;
  status: string;
}

async function holdAccount(db: SupabaseClient, externalId: string): Promise<string> {
  const { data, error } = await db.from('app_ad_platform_objects').select('parent')
    .eq('platform', 'linkedin').eq('kind', 'campaign').eq('external_id', externalId).maybeSingle();
  if (error || typeof data?.parent !== 'string' || !/^\d{1,20}$/.test(data.parent)) throw new LinkedinSpendSyncError(503, 'campaign_unavailable');
  return data.parent;
}

export async function upsertLinkedinInsights(db: SupabaseClient, externalId: string, rows: AdsSpendRow[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await db.from('app_ad_insights_daily').upsert(rows.map(row => ({
    platform: 'linkedin', external_id: externalId, day: row.day, spend: row.spend,
    impressions: row.impressions, clicks: row.clicks, currency: 'SAR',
  })), { onConflict: 'platform,external_id,day' });
  if (error) throw new LinkedinSpendSyncError(503, 'insights_unavailable');
}

export async function syncLinkedinHold(db: SupabaseClient, actorId: string, hold: LinkedinHoldRow, options: LinkedinSyncOptions) {
  const enabled = options.enabled ?? linkedinCampaignsEnabled;
  if (!enabled()) throw new LinkedinSpendSyncError(503, 'linkedin_campaigns_disabled');
  const adapter = options.adapter ?? createLinkedinAdsAdapter({ enabled });
  const now = options.now ?? Date.now;
  if (hold.status !== 'open' || !/^\d{1,20}$/.test(hold.external_campaign_id)) throw new LinkedinSpendSyncError(409, 'hold_closed');
  if (options.checkOutside) {
    const accountId = await holdAccount(db, hold.external_campaign_id);
    await (options.outsideCheck ?? checkLinkedinOutsideSpend)(db, accountId, 'pause', options);
  }
  const from = utcDay(options.fromHoldStart ? Date.parse(hold.opened_at) : Math.max(Date.parse(hold.opened_at), now() - 89 * 86_400_000));
  const to = utcDay(now());
  let rows: AdsSpendRow[];
  try { rows = await adapter.readSpend(hold.external_campaign_id, { from, to }, { db, actorId, level: 'campaign' }); }
  catch { throw new LinkedinSpendSyncError(503, 'linkedin_unavailable'); }
  await upsertLinkedinInsights(db, hold.external_campaign_id, rows);
  if (options.skipZeroSettlement && rows.every(row => row.spend === 0)) {
    return { hold_id: hold.id, external_id: hold.external_campaign_id, from, to, rows, settlements: [], closed: [] };
  }
  const settlements = await (options.settle ?? recordDailySpend)(db, hold.id, rows.map(row => ({
    day: row.day, spend: row.spend, impressions: row.impressions, clicks: row.clicks, externalCampaignId: hold.external_campaign_id,
  })), { pause: async id => adapter.pause(id, { db, actorId, level: 'campaign' }) });
  const closed = await (options.close ?? closeDueHolds)(db, now());
  return { hold_id: hold.id, external_id: hold.external_campaign_id, from, to, rows, settlements, closed };
}

export async function syncLinkedinCampaign(db: SupabaseClient, actorId: string, externalId: string, options: LinkedinSyncOptions = {}) {
  if (!(options.enabled ?? linkedinCampaignsEnabled)()) throw new LinkedinSpendSyncError(503, 'linkedin_campaigns_disabled');
  const { data, error } = await db.from('app_ad_holds')
    .select('id,external_campaign_id,opened_at,status').eq('platform', 'linkedin').eq('external_campaign_id', externalId).maybeSingle();
  if (error) throw new LinkedinSpendSyncError(503, 'hold_unavailable');
  if (!data) throw new LinkedinSpendSyncError(404, 'hold_not_found');
  return syncLinkedinHold(db, actorId, data as LinkedinHoldRow, { ...options, checkOutside: true });
}

/** Every open LinkedIn hold, each ad account's outside-spend check first; one hold's failure never stops the rest. */
export async function syncAllLinkedinHolds(db: SupabaseClient, actorId = 'server', options: LinkedinSyncOptions = {}) {
  if (!(options.enabled ?? linkedinCampaignsEnabled)()) throw new LinkedinSpendSyncError(503, 'linkedin_campaigns_disabled');
  const { data, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status')
    .eq('platform', 'linkedin').eq('status', 'open').not('external_campaign_id', 'is', null).limit(200);
  if (error) throw new LinkedinSpendSyncError(503, 'hold_unavailable');
  const holds = (data ?? []) as LinkedinHoldRow[];
  const accounts = new Set<string>();
  for (const hold of holds) accounts.add(await holdAccount(db, hold.external_campaign_id));
  for (const accountId of accounts) await (options.outsideCheck ?? checkLinkedinOutsideSpend)(db, accountId, 'pause', options);
  const results: Array<{ hold_id: string; ok: boolean; reason?: string }> = [];
  for (const hold of holds) {
    try {
      await syncLinkedinHold(db, actorId, hold, { ...options, checkOutside: false });
      results.push({ hold_id: hold.id, ok: true });
    } catch (error) {
      results.push({ hold_id: hold.id, ok: false, reason: error instanceof LinkedinSpendSyncError ? error.code : 'sync_failed' });
    }
  }
  return results;
}
