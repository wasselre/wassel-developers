import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoogleAdsAdapter } from '../ads/adapters/google.js';
import { recordDailySpend } from '../ads/billing.js';
import { GoogleSpendSyncError, syncAllGoogleHolds, syncGoogleCampaign } from './spendSync.js';

const CUSTOMER_A = '1234567890';
const CUSTOMER_B = '9999999999';
const hold = { id: 'hold-1', external_campaign_id: '42', opened_at: '2026-11-10T00:00:00Z', status: 'open', platform: 'google_ads' };
const spendRows = [
  { day: '2026-11-10', spend: 40, impressions: 100, clicks: 10, currency: 'SAR' },
  { day: '2026-11-11', spend: 1.25, impressions: 20, clicks: 2, currency: 'SAR' },
];
const customerFor = (externalId: string) => externalId === '77' ? CUSTOMER_B : CUSTOMER_A;

function database(holds = [hold], events: string[] = []) {
  const insightUpsert = vi.fn(async () => ({ error: null }));
  const spendResponses = [
    { ok: true, amount_settled: 52, total_settled: 130, over_budget: true },
    { ok: true, amount_settled: 1.63, total_settled: 131.63, over_budget: false },
  ];
  const rpc = vi.fn(async (name: string) => {
    if (name !== 'app_ad_spend_record') throw new Error(`Unexpected RPC ${name}`);
    events.push('settle');
    return { data: spendResponses.shift() ?? { ok: true, amount_settled: 0, total_settled: 131.63, over_budget: false }, error: null };
  });
  const from = vi.fn((table: string) => {
    if (table === 'app_ad_insights_daily') return { upsert: insightUpsert };
    if (table === 'app_ad_platform_objects') {
      const filters: Record<string, unknown> = {};
      const rows = holds.map(row => ({ external_id: row.external_campaign_id, parent: customerFor(row.external_campaign_id) }));
      const builder: Record<string, unknown> = {};
      const result = () => ({ data: rows.filter(row => !filters.external_id || row.external_id === filters.external_id), error: null });
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn((key: string, value: unknown) => { filters[key] = value; return builder; });
      builder.in = vi.fn((key: string, values: unknown[]) => { filters[key] = values; return builder; });
      builder.maybeSingle = vi.fn(async () => ({ data: rows.find(row => row.external_id === filters.external_id) ?? null, error: null }));
      builder.then = (resolve: (value: unknown) => unknown) => resolve({
        data: Array.isArray(filters.external_id) ? rows.filter(row => (filters.external_id as unknown[]).includes(row.external_id)) : result().data,
        error: null,
      });
      return builder;
    }
    if (table !== 'app_ad_holds') throw new Error(`Unexpected table ${table}`);
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};
    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn((key: string, value: unknown) => { filters[key] = value; return builder; });
    builder.not = vi.fn(() => builder);
    builder.limit = vi.fn(async () => ({ data: holds, error: null }));
    builder.maybeSingle = vi.fn(async () => {
      const found = holds.find(row => (!filters.id || row.id === filters.id) && (!filters.external_campaign_id || row.external_campaign_id === filters.external_campaign_id)) ?? null;
      return { data: found, error: null };
    });
    return builder;
  });
  return { db: { from, rpc } as unknown as SupabaseClient, from, rpc, insightUpsert };
}

describe('Google spend synchronization', () => {
  it('checks outside spend first, then upserts days, settles, pauses over budget and closes due holds', async () => {
    const events: string[] = [];
    const d = database([hold], events);
    const readSpend = vi.fn(async () => spendRows);
    const pause = vi.fn(async () => ({ state: 'confirmed' as const }));
    const adapter = { readSpend, pause } as unknown as GoogleAdsAdapter;
    const close = vi.fn(async () => [{ holdId: 'hold-1', ok: true }]);
    const outsideCheck = vi.fn(async () => { events.push('outside'); return []; });
    const now = Date.parse('2026-11-16T12:00:00Z');
    const result = await syncGoogleCampaign(d.db, 'actor', '42', {
      enabled: () => true, adapter, now: () => now, close, outsideCheck,
      settle: (client, holdId, rows, dependencies) => recordDailySpend(client, holdId, rows, { enabled: true, pause: dependencies?.pause }),
    });
    expect(outsideCheck).toHaveBeenCalledWith(d.db, 'actor', CUSTOMER_A, 'pause', expect.objectContaining({ adapter }));
    expect(events[0]).toBe('outside');
    expect(events.indexOf('outside')).toBeLessThan(events.indexOf('settle'));
    expect(readSpend).toHaveBeenCalledWith('42', { from: '2026-11-10', to: '2026-11-16' }, expect.objectContaining({ actorId: 'actor' }));
    expect(d.insightUpsert).toHaveBeenCalledWith([
      { platform: 'google_ads', external_id: '42', day: '2026-11-10', spend: 40, impressions: 100, clicks: 10, currency: 'SAR' },
      { platform: 'google_ads', external_id: '42', day: '2026-11-11', spend: 1.25, impressions: 20, clicks: 2, currency: 'SAR' },
    ], { onConflict: 'platform,external_id,day' });
    expect(d.rpc).toHaveBeenCalledWith('app_ad_spend_record', { p_hold: 'hold-1', p_day: '2026-11-10', p_platform_spend: 40, p_impressions: 100, p_clicks: 10 });
    expect(d.rpc).toHaveBeenCalledWith('app_ad_spend_record', { p_hold: 'hold-1', p_day: '2026-11-11', p_platform_spend: 1.25, p_impressions: 20, p_clicks: 2 });
    expect(pause).toHaveBeenCalledWith('42', expect.objectContaining({ actorId: 'actor' }));
    expect(close).toHaveBeenCalledWith(d.db, now);
    expect(result.settlements).toHaveLength(2);
    expect(result.closed).toEqual([{ holdId: 'hold-1', ok: true }]);
  });

  it('caps an old hold at 90 Riyadh days including today', async () => {
    const d = database([{ ...hold, opened_at: '2026-01-01T00:00:00Z' }]);
    const readSpend = vi.fn(async () => []);
    const adapter = { readSpend } as unknown as GoogleAdsAdapter;
    await syncGoogleCampaign(d.db, 'actor', '42', {
      enabled: () => true, adapter, now: () => Date.parse('2026-11-16T12:00:00Z'), outsideCheck: vi.fn(async () => []),
      settle: vi.fn(async () => []), close: vi.fn(async () => []),
    });
    expect(readSpend).toHaveBeenCalledWith('42', { from: '2026-08-19', to: '2026-11-16' }, expect.any(Object));
  });

  it('checks every affected customer once before any batch settlement', async () => {
    const rows = [hold, { ...hold, id: 'hold-2', external_campaign_id: '99' }, { ...hold, id: 'hold-3', external_campaign_id: '77' }];
    const events: string[] = [];
    const d = database(rows, events);
    const readSpend = vi.fn(async () => []);
    const outsideCheck = vi.fn(async (_db: unknown, _actor: string, customer: string) => { events.push(`outside:${customer}`); return []; });
    const settle = vi.fn(async () => { events.push('settle'); return []; });
    await expect(syncAllGoogleHolds(d.db, 'actor', {
      enabled: () => true, adapter: { readSpend } as unknown as GoogleAdsAdapter, outsideCheck, settle, close: vi.fn(async () => []),
    })).resolves.toEqual([{ hold_id: 'hold-1', ok: true }, { hold_id: 'hold-2', ok: true }, { hold_id: 'hold-3', ok: true }]);
    expect(outsideCheck).toHaveBeenCalledTimes(2);
    expect(outsideCheck.mock.calls.map(call => call[2])).toEqual([CUSTOMER_A, CUSTOMER_B]);
    expect(events.slice(0, 2)).toEqual([`outside:${CUSTOMER_A}`, `outside:${CUSTOMER_B}`]);
    expect(events.indexOf('settle')).toBe(2);
  });

  it('isolates each hold failure and keeps syncing the others', async () => {
    const rows = [hold, { ...hold, id: 'hold-2', external_campaign_id: '99' }];
    const d = database(rows);
    const readSpend = vi.fn(async (id: string) => {
      if (id === '42') throw new GoogleSpendSyncError(503, 'google_unavailable');
      return spendRows;
    });
    const settle = vi.fn(async () => []);
    const close = vi.fn(async () => []);
    await expect(syncAllGoogleHolds(d.db, 'actor', {
      enabled: () => true, adapter: { readSpend } as unknown as GoogleAdsAdapter, outsideCheck: vi.fn(async () => []), settle, close,
    })).resolves.toEqual([
      { hold_id: 'hold-1', ok: false, reason: 'google_unavailable' }, { hold_id: 'hold-2', ok: true },
    ]);
    expect(readSpend).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('does no database work for either exported sync while off', async () => {
    const d = database();
    await expect(syncGoogleCampaign(d.db, 'actor', '42', { enabled: () => false })).rejects.toMatchObject({ status: 503, code: 'google_campaigns_disabled' });
    await expect(syncAllGoogleHolds(d.db, 'actor', { enabled: () => false })).rejects.toMatchObject({ status: 503, code: 'google_campaigns_disabled' });
    expect(d.from).not.toHaveBeenCalled();
  });
});

describe('Google numbers for a campaign with no wallet hold (the customer pays Google)', () => {
  function noHoldDatabase(object: Record<string, unknown> | null = { external_id: '42', created_at: '2026-11-12T08:00:00Z' }) {
    const insightUpsert = vi.fn(async () => ({ error: null }));
    const rpc = vi.fn(async () => { throw new Error('No RPC expected'); });
    const tables: string[] = [];
    const from = vi.fn((table: string) => {
      tables.push(table);
      if (table === 'app_ad_insights_daily') return { upsert: insightUpsert };
      const builder: Record<string, unknown> = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn(() => builder);
      builder.maybeSingle = vi.fn(async () => ({ data: table === 'app_ad_holds' ? null : object, error: null }));
      return builder;
    });
    return { db: { from, rpc } as unknown as SupabaseClient, from, rpc, insightUpsert, tables };
  }

  it('saves Google’s daily numbers for the report and settles, closes and checks nothing else', async () => {
    const d = noHoldDatabase();
    const readSpend = vi.fn(async () => spendRows);
    const settle = vi.fn(async () => []);
    const close = vi.fn(async () => []);
    const outsideCheck = vi.fn(async () => []);
    const result = await syncGoogleCampaign(d.db, 'actor', '42', {
      enabled: () => true, adapter: { readSpend } as unknown as GoogleAdsAdapter, now: () => Date.parse('2026-11-16T12:00:00Z'), settle, close, outsideCheck,
    });
    expect(readSpend).toHaveBeenCalledWith('42', { from: '2026-11-12', to: '2026-11-16' }, expect.objectContaining({ actorId: 'actor' }));
    expect(d.insightUpsert).toHaveBeenCalledWith([
      { platform: 'google_ads', external_id: '42', day: '2026-11-10', spend: 40, impressions: 100, clicks: 10, currency: 'SAR' },
      { platform: 'google_ads', external_id: '42', day: '2026-11-11', spend: 1.25, impressions: 20, clicks: 2, currency: 'SAR' },
    ], { onConflict: 'platform,external_id,day' });
    expect(result).toEqual({ hold_id: null, external_id: '42', from: '2026-11-12', to: '2026-11-16', rows: spendRows, settlements: [], closed: [] });
    expect(settle).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(outsideCheck).not.toHaveBeenCalled();
    expect(d.rpc).not.toHaveBeenCalled();
  });

  it('reads at most 90 Riyadh days for an old campaign', async () => {
    const d = noHoldDatabase({ external_id: '42', created_at: '2026-01-01T00:00:00Z' });
    const readSpend = vi.fn(async () => []);
    await syncGoogleCampaign(d.db, 'actor', '42', { enabled: () => true, adapter: { readSpend } as unknown as GoogleAdsAdapter, now: () => Date.parse('2026-11-16T12:00:00Z') });
    expect(readSpend).toHaveBeenCalledWith('42', { from: '2026-08-19', to: '2026-11-16' }, expect.any(Object));
    expect(d.insightUpsert).not.toHaveBeenCalled();
  });

  it('refuses an unknown campaign without calling Google', async () => {
    const d = noHoldDatabase(null);
    const readSpend = vi.fn(async () => []);
    await expect(syncGoogleCampaign(d.db, 'actor', '42', { enabled: () => true, adapter: { readSpend } as unknown as GoogleAdsAdapter }))
      .rejects.toMatchObject({ status: 404, code: 'campaign_not_found' });
    expect(readSpend).not.toHaveBeenCalled();
  });
});
