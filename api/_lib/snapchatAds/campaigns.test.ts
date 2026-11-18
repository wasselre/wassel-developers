import { describe, expect, it, vi } from 'vitest';
import type { DirectTransport, DirectTransportRequest } from '../ads/adapters/direct.js';
import { fakeDb } from '../adRoutes/fakes.js';
import { addSnapchatAdAccount, availableSnapchatAccounts, snapchatCreativeChoices } from './accounts.js';
import { createPausedSnapchatCampaign, snapchatAdsView, syncSnapchatCampaign, type CreateSnapchatCampaignInput } from './campaigns.js';

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const ACCOUNT = '497979f0-ea17-4971-8288-054883f1caca';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// snapchat.md §3.3 / Organizations page (read 2026-11-17): the documented with_ad_accounts=true response, trimmed.
const organizations = { request_status: 'SUCCESS', request_id: 'r', organizations: [{ sub_request_status: 'SUCCESS', organization: {
  id: '40d6719b-da09-410b-9185-0cc9c0dfed1d', name: 'Hooli Inc', ad_accounts: [
    { id: '8b8e40af-fc64-455d-925b-ca80f7af6914', name: 'Hooli Originals', type: 'PARTNER', status: 'ACTIVE', currency: 'USD', timezone: 'America/Los_Angeles', roles: ['reports'] },
    { id: ACCOUNT, name: 'Pied piper Test Account', type: 'PARTNER', status: 'ACTIVE', currency: 'USD', timezone: 'America/Los_Angeles', roles: ['admin'] },
  ] } }] };
// Ad Accounts page, "Setting up a test Ad Account" (read 2026-11-17): the response carries test: true.
const testAccount = { request_status: 'SUCCESS', request_id: 'r', adaccounts: [{ sub_request_status: 'SUCCESS', adaccount: {
  id: ACCOUNT, name: 'Pied piper Test Account', type: 'PARTNER', status: 'ACTIVE', currency: 'USD', timezone: 'America/Los_Angeles', test: true,
} }] };

const input: CreateSnapchatCampaignInput = {
  campaign_id: CAMPAIGN, ad_account_id: ACCOUNT, lifetime_budget: 100, start: '2026-11-20T06:00:00.000Z', end: '2026-11-30T15:00:00.000Z',
  bid: 0.02, top_snap_media_id: 'a7bee653-1865-41cf-8cee-8ab85a205837', headline: 'Homes in Riyadh', profile_id: 'c0ea278b-0449-4369-88d6-636e5d925f70',
  call_to_action: 'VIEW', url: 'https://example.com/project',
};

function world(added = false) {
  return fakeDb({
    app_social_connections: [{ id: 'login-1', platform: 'snapchat', account_kind: 'profile', external_id: 'user-1', health: 'connected', mode: 'client_owned', scopes: ['snapchat-marketing-api', 'snapchat-profile-api'], updated_at: '2026-11-17T08:00:00Z' }],
    app_ad_platform_accounts: added ? [{ platform: 'snapchat', external_id: ACCOUNT, connection_id: 'login-1', name: 'Pied piper Test Account', currency: 'USD', timezone: 'America/Los_Angeles', status: 'ACTIVE', test_account: true, organization_id: '40d6719b-da09-410b-9185-0cc9c0dfed1d', created_at: '2026-11-17T09:00:00Z' }] : [],
    mos_campaigns: [{ id: CAMPAIGN, name: 'حملة المشروع', archived_at: null }],
  }, { app_social_connection_permits: () => true });
}

// Media page, "Fetch all Media in an Ad Account" (read 2026-11-17): one READY video, one still uploading, one image.
const mediaList = { request_status: 'success', request_id: 'r', media: [
  { sub_request_status: 'success', media: { id: '7f65f9ff-63d8-41e7-991a-06b95a1ffbde', name: 'Media 2', type: 'VIDEO', media_status: 'PENDING_UPLOAD' } },
  { sub_request_status: 'success', media: { id: 'a7bee653-1865-41cf-8cee-8ab85a205837', name: 'Media A - Video', type: 'VIDEO', media_status: 'READY', file_name: 'sample.mov' } },
  { sub_request_status: 'success', media: { id: 'ab32d7e5-1f80-4e1a-a76b-3c543d2b28e4', name: 'App Icon', type: 'IMAGE', media_status: 'READY' } },
] };
// Public Profile API "Get Profiles by Organization ID" (read 2026-11-17).
const profileList = { request_id: 'r', request_status: 'SUCCESS', public_profiles: [
  { sub_request_status: 'SUCCESS', public_profile: { id: 'c0ea278b-0449-4369-88d6-636e5d925f70', organization_id: '40d6719b-da09-410b-9185-0cc9c0dfed1d', display_name: 'ARBIZ Test' } },
] };
const creativeFetch = vi.fn(async (url: URL) => json(String(url).includes('/public_profiles') ? profileList : mediaList));
const reads = { fetch: creativeFetch as unknown as typeof fetch, permit: () => true, token: async () => 'snap_token' };

/** The documented create, PAUSED echo and stats shapes (snapchat.md §3.5–3.9). */
function documented() {
  const requests: DirectTransportRequest[] = [];
  const transport: DirectTransport = vi.fn(async request => {
    requests.push(request);
    const path = new URL(request.url).pathname;
    const one = (plural: string, singular: string, object: Record<string, unknown>) => ({ status: 200, body: { request_status: 'SUCCESS', request_id: 'r', [plural]: [{ sub_request_status: 'SUCCESS', [singular]: object }] } });
    if (path.endsWith('/campaigns')) return one('campaigns', 'campaign', { id: '7c074b60-3ae7-4975-bc1d-5785cc0be2c8', status: 'PAUSED' });
    if (path.endsWith('/adsquads')) return one('adsquads', 'adsquad', { id: '23995202-bfbc-45a0-9702-dd6841af52fe', status: 'PAUSED' });
    if (path.endsWith('/creatives')) return { status: 200, body: { request_status: 'success', request_id: 'r', creatives: [{ sub_request_status: 'success', creative: { id: '67e4296c-486b-4bf3-877b-f34e8eeb173c', type: 'WEB_VIEW' } }] } };
    if (path.endsWith('/ads')) return { status: 200, body: { request_status: 'success', request_id: 'r', ads: [{ sub_request_status: 'success', ad: { id: 'e8d6217f-32ab-400f-9e54-39a86a7963e4', status: 'PAUSED', type: 'REMOTE_WEBPAGE' } }] } };
    if (path.endsWith('/stats')) return { status: 200, body: { request_status: 'success', request_id: 'r', timeseries_stats: [{ sub_request_status: 'success', timeseries_stat: {
      id: '7c074b60-3ae7-4975-bc1d-5785cc0be2c8', type: 'CAMPAIGN', granularity: 'DAY', timeseries: [
        { start_time: '2026-11-21T00:00:00.000-08:00', end_time: '2026-11-22T00:00:00.000-08:00', stats: { impressions: 1200, swipes: 31, spend: 4_500_000 } },
      ] } }] } };
    throw new Error(`unexpected ${request.method} ${request.url}`);
  });
  return { transport, requests };
}

describe('Snapchat ad accounts (snapchat.md Ads writes S1–S2)', () => {
  it('lists the documented organizations’ ad accounts and adds one with Snap’s test flag', async () => {
    const { db, tables } = world();
    const fetchFake = vi.fn(async (url: URL) => String(url).includes('/me/organizations') ? json(organizations) : json(testAccount));
    const options = { fetch: fetchFake as unknown as typeof fetch, permit: () => true, token: async () => 'snap_token' };
    const listed = await availableSnapchatAccounts(db, options);
    expect(listed.accounts.map(row => [row.id, row.organization_name, row.added])).toEqual([
      ['8b8e40af-fc64-455d-925b-ca80f7af6914', 'Hooli Inc', false], [ACCOUNT, 'Hooli Inc', false],
    ]);
    const added = await addSnapchatAdAccount(db, 'user-1', ACCOUNT, options);
    expect(added).toEqual({ id: ACCOUNT, name: 'Pied piper Test Account', currency: 'USD', test_account: true });
    expect(tables.app_ad_platform_accounts![0]).toMatchObject({ platform: 'snapchat', connection_id: 'login-1', test_account: true, organization_id: '40d6719b-da09-410b-9185-0cc9c0dfed1d' });
    const urls = fetchFake.mock.calls.map(call => String((call as unknown as [URL])[0]));
    expect(urls).toContain('https://adsapi.snapchat.com/v1/me/organizations?with_ad_accounts=true');
    expect(urls).toContain(`https://adsapi.snapchat.com/v1/adaccounts/${ACCOUNT}`);
    await expect(addSnapchatAdAccount(db, 'user-1', 'not-listed', options)).rejects.toMatchObject({ code: 'ad_account_not_found' });
  });

  it('asks for the Snapchat login when none is connected, without any request', async () => {
    const { db } = fakeDb({});
    const fetchFake = vi.fn();
    await expect(availableSnapchatAccounts(db, { fetch: fetchFake as unknown as typeof fetch, permit: () => true })).rejects.toMatchObject({ code: 'snapchat_login_required' });
    expect(fetchFake).not.toHaveBeenCalled();
  });
});

describe('Snapchat paused campaigns (snapchat.md Ads writes W1–W5)', () => {
  it('sends nothing and reads nothing while the switch is off', async () => {
    const { db, calls } = world(true);
    const { transport } = documented();
    await expect(createPausedSnapchatCampaign(db, db, 'user-1', input, { transport })).rejects.toMatchObject({ code: 'snapchat_campaigns_disabled' });
    await expect(syncSnapchatCampaign(db, '7c074b60-3ae7-4975-bc1d-5785cc0be2c8', { transport })).rejects.toMatchObject({ code: 'snapchat_campaigns_disabled' });
    expect(transport).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('creates campaign → ad squad → creative → ad, all PAUSED, on a test account in its own currency', async () => {
    const { db, tables } = world(true);
    const { transport, requests } = documented();
    const result = await createPausedSnapchatCampaign(db, db, 'user-1', input, {
      enabled: () => true, transport, adPermit: async () => true, ...reads,
    });
    expect(result).toEqual({ state: 'confirmed', external_id: '7c074b60-3ae7-4975-bc1d-5785cc0be2c8' });
    expect(requests.map(request => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      `POST /v1/adaccounts/${ACCOUNT}/campaigns`, 'POST /v1/campaigns/7c074b60-3ae7-4975-bc1d-5785cc0be2c8/adsquads',
      `POST /v1/adaccounts/${ACCOUNT}/creatives`, 'POST /v1/adsquads/23995202-bfbc-45a0-9702-dd6841af52fe/ads',
    ]);
    expect(requests.every(request => request.auth === 'bearer' && request.token === 'snap_token')).toBe(true);
    const campaign = (requests[0]!.body!.campaigns as Record<string, unknown>[])[0]!;
    expect(campaign).toMatchObject({ status: 'PAUSED', lifetime_spend_cap_micro: 100_000_000, objective_v2_properties: { objective_v2_type: 'AWARENESS_AND_ENGAGEMENT' } });
    const squad = (requests[1]!.body!.adsquads as Record<string, unknown>[])[0]!;
    expect(squad).toMatchObject({ status: 'PAUSED', type: 'SNAP_ADS', bid_micro: 20_000, targeting: { geos: [{ country_code: 'sa' }], demographics: [{ min_age: '18' }] } });
    const creative = (requests[2]!.body!.creatives as Record<string, unknown>[])[0]!;
    expect(creative).toMatchObject({ type: 'WEB_VIEW', headline: 'Homes in Riyadh', call_to_action: 'VIEW', web_view_properties: { url: 'https://example.com/project' } });
    expect((requests[3]!.body!.ads as Record<string, unknown>[])[0]).toMatchObject({ type: 'REMOTE_WEBPAGE', status: 'PAUSED' });
    expect(tables.app_ad_platform_objects!.every(row => row.currency === 'USD')).toBe(true);

    const view = await snapchatAdsView(db, { enabled: () => true, now: () => Date.parse('2026-11-22T09:00:00Z') });
    expect(view.turn_on).toEqual({ available: false, reason: 'payment_answer_pending' });
    expect(view.campaigns[0]).toMatchObject({ state: 'paused', currency: 'USD' });
  });

  it('offers only READY videos and the organization’s Public Profiles, read with the documented queries', async () => {
    const { db } = world(true);
    creativeFetch.mockClear();
    expect(await snapchatCreativeChoices(db, ACCOUNT, reads)).toEqual({
      media: [{ id: 'a7bee653-1865-41cf-8cee-8ab85a205837', name: 'Media A - Video' }],
      profiles: [{ id: 'c0ea278b-0449-4369-88d6-636e5d925f70', display_name: 'ARBIZ Test' }],
      profiles_readable: true,
    });
    expect(creativeFetch.mock.calls.map(call => String((call as unknown as [URL])[0])).sort()).toEqual([
      `https://adsapi.snapchat.com/v1/adaccounts/${ACCOUNT}/media?type=VIDEO`,
      'https://businessapi.snapchat.com/v1/organizations/40d6719b-da09-410b-9185-0cc9c0dfed1d/public_profiles?limit=50',
    ]);
    const refused = vi.fn(async (url: URL) => String(url).includes('/public_profiles') ? json({ request_status: 'ERROR', error_code: 'AUTHORIZATION_PERMISSION_DENIED' }) : json(mediaList));
    expect(await snapchatCreativeChoices(db, ACCOUNT, { ...reads, fetch: refused as unknown as typeof fetch })).toMatchObject({ profiles: [], profiles_readable: false });
  });

  it('refuses media or a profile Snap does not list, before any create', async () => {
    const { db } = world(true);
    const { transport } = documented();
    for (const patch of [{ top_snap_media_id: '7f65f9ff-63d8-41e7-991a-06b95a1ffbde' }, { profile_id: 'not_listed_profile' }]) {
      await expect(createPausedSnapchatCampaign(db, db, 'user-1', { ...input, ...patch }, { enabled: () => true, transport, adPermit: async () => true, ...reads }))
        .rejects.toMatchObject({ code: 'creative_not_found' });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses a live (non-test) account outside SAR before any request', async () => {
    const { db, tables } = world(true);
    tables.app_ad_platform_accounts![0]!.test_account = false;
    const { transport } = documented();
    await expect(createPausedSnapchatCampaign(db, db, 'user-1', input, { enabled: () => true, transport, adPermit: async () => true, ...reads }))
      .rejects.toMatchObject({ code: 'currency_not_sar' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('reads daily stats: spend from micro-currency, swipes as clicks', async () => {
    const { db, tables } = world(true);
    const { transport, requests } = documented();
    const options = { enabled: () => true, transport, adPermit: async () => true, ...reads, now: () => Date.parse('2026-11-22T09:00:00Z') };
    await createPausedSnapchatCampaign(db, db, 'user-1', input, options);
    expect(await syncSnapchatCampaign(db, '7c074b60-3ae7-4975-bc1d-5785cc0be2c8', options)).toEqual({ days: 1 });
    expect(requests.at(-1)!.query).toMatchObject({ granularity: 'DAY', fields: 'impressions,swipes,spend', start_time: '2026-10-24T07:00:00.000Z', end_time: '2026-11-23T08:00:00.000Z' });
    expect(tables.app_ad_insights_daily).toEqual([expect.objectContaining({ platform: 'snapchat', day: '2026-11-21', spend: 4.5, impressions: 1200, clicks: 31, currency: 'USD' })]);
  });
});
