import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogleAdsAdapter, type GoogleAdsAdapter } from '../ads/adapters/google.js';
import { closeDueHolds, recordDailySpend } from '../ads/billing.js';
import { googleCampaignsEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import type { AdsSpendRow } from '../ads/adapters/types.js';
import { checkGoogleOutsideSpend, type OutsideSpendOptions } from './outsideSpend.js';

export class GoogleSpendSyncError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'GoogleSpendSyncError';
  }
}

function day(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export interface SyncOptions extends OutsideSpendOptions {
  enabled?: () => boolean;
  adapter?: GoogleAdsAdapter;
  settle?: typeof recordDailySpend;
  close?: typeof closeDueHolds;
  now?: () => number;
  fromHoldStart?: boolean;
  skipZeroSettlement?: boolean;
  checkOutside?: boolean;
  outsideCheck?: typeof checkGoogleOutsideSpend;
}

export interface HoldRow {
  id: string;
  external_campaign_id: string;
  opened_at: string;
  status: string;
}

async function holdCustomer(db: SupabaseClient, externalId: string): Promise<string> {
  const { data, error } = await db.from('app_ad_platform_objects').select('parent')
    .eq('platform', 'google_ads').eq('kind', 'campaign').eq('external_id', externalId).maybeSingle();
  if (error || typeof data?.parent !== 'string' || !/^\d{1,20}$/.test(data.parent)) throw new GoogleSpendSyncError(503, 'campaign_unavailable');
  return data.parent;
}

export async function syncHold(db: SupabaseClient, actorId: string, hold: HoldRow, options: SyncOptions) {
  const enabled = options.enabled ?? googleCampaignsEnabled;
  if (!enabled()) throw new GoogleSpendSyncError(503, 'google_campaigns_disabled');
  const adapter = options.adapter ?? createGoogleAdsAdapter({ enabled });
  const now = options.now ?? Date.now;
  if (hold.status !== 'open' || !/^\d+$/.test(hold.external_campaign_id)) throw new GoogleSpendSyncError(409, 'hold_closed');
  if (options.checkOutside) {
    const customerId = await holdCustomer(db, hold.external_campaign_id);
    await (options.outsideCheck ?? checkGoogleOutsideSpend)(db, actorId, customerId, 'pause', options);
  }
  const from = day(options.fromHoldStart ? Date.parse(hold.opened_at) : Math.max(Date.parse(hold.opened_at), now() - 89 * 86_400_000));
  const to = day(now());
  const rows = await adapter.readSpend(hold.external_campaign_id, { from, to }, { db, actorId, level: 'campaign' });
  await upsertInsights(db, hold.external_campaign_id, rows);
  if (options.skipZeroSettlement && rows.every(row => row.spend === 0)) {
    return { hold_id: hold.id, external_id: hold.external_campaign_id, from, to, rows, settlements: [], closed: [] };
  }
  const settle = options.settle ?? recordDailySpend;
  const settlements = await settle(db, hold.id, rows.map(row => ({ day: row.day, spend: row.spend, impressions: row.impressions, clicks: row.clicks,
    externalCampaignId: hold.external_campaign_id })), {
    pause: async id => adapter.pause(id, { db, actorId, level: 'campaign' }),
  });
  const close = options.close ?? closeDueHolds;
  const closed = await close(db, now());
  return { hold_id: hold.id, external_id: hold.external_campaign_id, from, to, rows, settlements, closed };
}

export async function upsertInsights(db: SupabaseClient, externalId: string, rows: AdsSpendRow[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await db.from('app_ad_insights_daily').upsert(rows.map(row => ({
    platform: 'google_ads', external_id: externalId, day: row.day, spend: row.spend,
    impressions: row.impressions, clicks: row.clicks, currency: 'SAR',
  })), { onConflict: 'platform,external_id,day' });
  if (error) throw new GoogleSpendSyncError(503, 'insights_unavailable');
}

export async function syncGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: SyncOptions = {}) {
  if (!(options.enabled ?? googleCampaignsEnabled)()) throw new GoogleSpendSyncError(503, 'google_campaigns_disabled');
  const { data, error } = await db.from('app_ad_holds')
    .select('id,external_campaign_id,opened_at,status').eq('platform', 'google_ads').eq('external_campaign_id', externalId).maybeSingle();
  if (error) throw new GoogleSpendSyncError(503, 'hold_unavailable');
  if (!data) return syncNumbersOnly(db, actorId, externalId, options);
  return syncHold(db, actorId, data as HoldRow, { ...options, checkOutside: true });
}

/**
 * A campaign with no wallet hold (the customer pays Google itself, or it was never turned on): Google's daily numbers
 * are saved for the campaign table and the monthly statement, and nothing is settled, closed or charged. No outside-
 * spend check runs, because no Wassel money is at stake.
 */
export async function syncNumbersOnly(db: SupabaseClient, actorId: string, externalId: string, options: SyncOptions = {}) {
  const enabled = options.enabled ?? googleCampaignsEnabled;
  if (!enabled()) throw new GoogleSpendSyncError(503, 'google_campaigns_disabled');
  if (!/^\d+$/.test(externalId)) throw new GoogleSpendSyncError(404, 'campaign_not_found');
  const { data, error } = await db.from('app_ad_platform_objects').select('external_id,created_at')
    .eq('platform', 'google_ads').eq('kind', 'campaign').eq('external_id', externalId).maybeSingle();
  if (error) throw new GoogleSpendSyncError(503, 'campaign_unavailable');
  if (!data) throw new GoogleSpendSyncError(404, 'campaign_not_found');
  const adapter = options.adapter ?? createGoogleAdsAdapter({ enabled });
  const now = options.now ?? Date.now;
  const created = Date.parse(String(data.created_at ?? ''));
  const from = day(Math.max(Number.isFinite(created) ? created : 0, now() - 89 * 86_400_000));
  const to = day(now());
  const rows = await adapter.readSpend(externalId, { from, to }, { db, actorId, level: 'campaign' });
  await upsertInsights(db, externalId, rows);
  return { hold_id: null, external_id: externalId, from, to, rows, settlements: [], closed: [] };
}

export async function syncAllGoogleHolds(db: SupabaseClient, actorId = 'server', options: SyncOptions = {}) {
  if (!(options.enabled ?? googleCampaignsEnabled)()) throw new GoogleSpendSyncError(503, 'google_campaigns_disabled');
  const { data, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status')
    .eq('platform', 'google_ads').eq('status', 'open').not('external_campaign_id', 'is', null).limit(200);
  if (error) throw new GoogleSpendSyncError(503, 'hold_unavailable');
  const holds = (data ?? []) as HoldRow[];
  const externalIds = [...new Set(holds.map(hold => hold.external_campaign_id))];
  if (externalIds.length) {
    const { data: objects, error: objectError } = await db.from('app_ad_platform_objects').select('external_id,parent')
      .eq('platform', 'google_ads').eq('kind', 'campaign').in('external_id', externalIds);
    if (objectError) throw new GoogleSpendSyncError(503, 'campaign_unavailable');
    const customers = new Set<string>();
    for (const externalId of externalIds) {
      const parent = (objects ?? []).find(row => row.external_id === externalId)?.parent;
      if (typeof parent !== 'string' || !/^\d{1,20}$/.test(parent)) throw new GoogleSpendSyncError(503, 'campaign_unavailable');
      customers.add(parent);
    }
    for (const customerId of customers) {
      await (options.outsideCheck ?? checkGoogleOutsideSpend)(db, actorId, customerId, 'pause', options);
    }
  }
  const results: Array<{ hold_id: string; ok: boolean; reason?: string }> = [];
  for (const hold of holds) {
    try {
      await syncHold(db, actorId, hold, { ...options, checkOutside: false });
      results.push({ hold_id: hold.id, ok: true });
    } catch (error) {
      results.push({ hold_id: hold.id, ok: false, reason: error instanceof GoogleSpendSyncError ? error.code : 'sync_failed' });
    }
  }
  return results;
}
