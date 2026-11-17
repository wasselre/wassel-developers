import { describe, expect, it, vi } from 'vitest';
import type { DirectTransport, DirectTransportRequest } from '../ads/adapters/direct.js';
import { fakeDb } from '../adRoutes/fakes.js';
import { createPausedTikTokCampaign, syncTikTokCampaign, tiktokAdsView, type CreateTikTokCampaignInput } from './campaigns.js';

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const input: CreateTikTokCampaignInput = {
  campaign_id: CAMPAIGN, advertiser_id: '123456789', lifetime_budget: 150, start: '2026-11-20T06:00:00.000Z', end: '2026-11-30T15:00:00.000Z',
  location_id: '102358', identity_id: 'identity_synthetic', video_id: 'v10033g50000synthetic', ad_text: 'شقق جاهزة في الرياض',
  call_to_action: 'LEARN_MORE', landing_page_url: 'https://example.com/project',
};

function world(currency = 'SAR') {
  return fakeDb({
    app_social_connections: [{ id: 'conn-1', platform: 'tiktok', account_kind: 'ad_account', external_id: '123456789', health: 'connected', token_expires_at: null, mode: 'client_owned' }],
    app_ad_platform_accounts: [{ platform: 'tiktok', external_id: '123456789', connection_id: 'conn-1', name: 'Synthetic advertiser', currency, timezone: 'Asia/Riyadh', status: 'STATUS_ENABLE', test_account: false, created_at: '2026-11-17T09:00:00Z' }],
    mos_campaigns: [{ id: CAMPAIGN, name: 'حملة المشروع', archived_at: null }],
  }, { app_social_connection_permits: () => true, app_social_connection_token: () => 'long_term_token' });
}

/** Answers with the documented v1.3 response shapes (tiktok.md §3.4–3.8), echoing operation_status DISABLE. */
function documented() {
  const requests: DirectTransportRequest[] = [];
  const transport: DirectTransport = vi.fn(async request => {
    requests.push(request);
    const ok = (data: Record<string, unknown>) => ({ status: 200, body: { code: 0, message: 'OK', request_id: 'request_synthetic', data } });
    if (request.url.endsWith('/campaign/create/')) return ok({ campaign_id: '1800000000000001', operation_status: 'DISABLE', objective_type: 'TRAFFIC', budget_mode: 'BUDGET_MODE_TOTAL', budget: 150 });
    if (request.url.endsWith('/adgroup/create/')) return ok({ adgroup_id: '1800000000000002', operation_status: 'DISABLE' });
    if (request.url.endsWith('/ad/create/')) return ok({ ad_ids: ['1800000000000003'], need_audit: false, creatives: [{ ad_id: '1800000000000003', operation_status: 'DISABLE' }] });
    if (request.url.endsWith('/report/integrated/get/')) return ok({
      page_info: { page: 1, page_size: 1000, total_page: 1, total_number: 1 },
      list: [{ dimensions: { campaign_id: '1800000000000001', stat_time_day: '2026-11-21 00:00:00' }, metrics: { spend: '14.68', impressions: '1079', clicks: '42' } }],
    });
    throw new Error(`unexpected ${request.method} ${request.url}`);
  });
  return { transport, requests };
}

describe('TikTok paused campaigns (tiktok.md Ads writes W1–W4)', () => {
  it('sends nothing and reads nothing while the campaigns switch is off', async () => {
    const { db, calls } = world();
    const { transport } = documented();
    await expect(createPausedTikTokCampaign(db, db, 'user-1', input, { transport })).rejects.toMatchObject({ code: 'tiktok_campaigns_disabled' });
    await expect(syncTikTokCampaign(db, '1800000000000001', { transport })).rejects.toMatchObject({ code: 'tiktok_campaigns_disabled' });
    expect(transport).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('creates campaign → ad group → ad, each with operation_status DISABLE, on the client’s own advertiser', async () => {
    const { db, tables } = world();
    const { transport, requests } = documented();
    const result = await createPausedTikTokCampaign(db, db, 'user-1', input, { enabled: () => true, transport, permit: async () => true });
    expect(result).toEqual({ state: 'confirmed', external_id: '1800000000000001' });
    expect(requests.map(request => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /open_api/v1.3/campaign/create/', 'POST /open_api/v1.3/adgroup/create/', 'POST /open_api/v1.3/ad/create/',
    ]);
    expect(requests.every(request => request.auth === 'access-token' && request.token === 'long_term_token')).toBe(true);
    const [campaign, group, ad] = requests.map(request => request.body!);
    expect(campaign).toMatchObject({ advertiser_id: '123456789', objective_type: 'TRAFFIC', budget_mode: 'BUDGET_MODE_TOTAL', budget: 150, operation_status: 'DISABLE' });
    expect(group).toMatchObject({
      campaign_id: '1800000000000001', location_ids: ['102358'], schedule_type: 'SCHEDULE_START_END',
      schedule_start_time: '2026-11-20 06:00:00', schedule_end_time: '2026-11-30 15:00:00', optimization_goal: 'CLICK', billing_event: 'CPC', operation_status: 'DISABLE',
    });
    expect(ad).toMatchObject({ adgroup_id: '1800000000000002', operation_status: 'DISABLE' });
    expect((ad.creatives as Record<string, unknown>[])[0]).toMatchObject({
      identity_type: 'TT_USER', identity_id: 'identity_synthetic', ad_format: 'SINGLE_VIDEO', call_to_action: 'LEARN_MORE', landing_page_url: 'https://example.com/project',
    });
    expect(tables.app_ad_platform_objects!.map(row => [row.kind, row.external_id, row.status])).toEqual([
      ['campaign', '1800000000000001', 'DISABLE'], ['ad_group', '1800000000000002', 'DISABLE'], ['ad', '1800000000000003', 'DISABLE'],
    ]);

    const view = await tiktokAdsView(db, { enabled: () => true, now: () => Date.parse('2026-11-22T09:00:00Z') });
    expect(view.turn_on).toEqual({ available: false, reason: 'payment_answer_pending' });
    expect(view.campaigns[0]).toMatchObject({ name: 'حملة المشروع', state: 'paused', external_id: '1800000000000001', currency: 'SAR' });
  });

  it('a second create of the same Wassel campaign sends nothing new', async () => {
    const { db } = world();
    const { transport, requests } = documented();
    await createPausedTikTokCampaign(db, db, 'user-1', input, { enabled: () => true, transport, permit: async () => true });
    await createPausedTikTokCampaign(db, db, 'user-1', input, { enabled: () => true, transport, permit: async () => true });
    expect(requests).toHaveLength(3);
  });

  it('refuses an advertiser that is not in Saudi riyals before any request', async () => {
    const { db } = world('USD');
    const { transport } = documented();
    await expect(createPausedTikTokCampaign(db, db, 'user-1', input, { enabled: () => true, transport, permit: async () => true })).rejects.toMatchObject({ code: 'currency_not_sar' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('reads the documented report and stores the days as TikTok gave them', async () => {
    const { db, tables } = world();
    const { transport, requests } = documented();
    await createPausedTikTokCampaign(db, db, 'user-1', input, { enabled: () => true, transport, permit: async () => true });
    const synced = await syncTikTokCampaign(db, '1800000000000001', { enabled: () => true, transport, permit: async () => true, now: () => Date.parse('2026-11-22T09:00:00Z') });
    expect(synced).toEqual({ days: 1 });
    const report = requests.at(-1)!;
    expect(report.method).toBe('GET');
    expect(report.query).toMatchObject({ advertiser_id: '123456789', report_type: 'BASIC', data_level: 'AUCTION_CAMPAIGN', start_date: '2026-10-24', end_date: '2026-11-22' });
    expect(tables.app_ad_insights_daily).toEqual([expect.objectContaining({ platform: 'tiktok', external_id: '1800000000000001', day: '2026-11-21', spend: 14.68, impressions: 1079, clicks: 42, currency: 'SAR' })]);
  });
});
