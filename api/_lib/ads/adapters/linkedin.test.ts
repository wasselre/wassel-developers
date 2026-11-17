// Contract tests from LinkedIn's documented examples (docs/marketing/platforms/linkedin.md, "Ads writes"). Fakes only.
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { campaignBody, campaignGroupBody, createLinkedinAdsAdapter, creativeBody, type LinkedinCreateSettings } from './linkedin.js';
import { getAdsAdapter } from './registry.js';
import { memoryAdObjectStore } from './fakes/objects.js';
import { AdapterNotEnabled } from './types.js';
import type { LinkedinRequest, LinkedinResponse } from '../../linkedinAds/transport.js';
import type { ChosenLinkedinAccount } from '../../linkedinAds/account.js';

const ACCOUNT = '518121035';
const db = {} as SupabaseClient;
const chosen: ChosenLinkedinAccount = {
  connectionId: 'login-row', adAccountId: ACCOUNT, name: 'Synthetic account', currency: 'SAR', status: 'ACTIVE',
  type: 'BUSINESS', test: false, role: 'ACCOUNT_MANAGER', connected: true, adsScopes: true,
};
const settings = {
  ad_account_id: ACCOUNT, currency: 'SAR', lifetime_budget: 1500, start_ms: 1_800_000_000_000, end_ms: 1_802_592_000_000,
  locale: 'ar', location_urns: ['urn:li:geo:103644278'], post_urn: 'urn:li:share:6778045555198214144',
};
// Documented response shapes, copied from LinkedIn's pages.
const GROUP_BATCH_CREATED = { elements: [{ location: '/adAccounts/512352200/adCampaignGroups/635137195', status: 201, id: '635137195' }] };
const CREATIVE_BATCH_CREATED = { elements: [{ location: '/partnerApiCreatives/urn%3Ali%3AsponsoredCreative%3A120493375', status: 201, id: 'urn:li:sponsoredCreative:120493375' }] };
const ANALYTICS = { elements: [
  { pivotValues: ['urn:li:sponsoredCampaign:360035215'], dateRange: { start: { month: 11, year: 2026, day: 15 }, end: { month: 11, year: 2026, day: 15 } },
    costInLocalCurrency: '19.91833', impressions: 6, clicks: 2 },
  { pivotValues: ['urn:li:sponsoredCampaign:360035215'], dateRange: { start: { month: 11, year: 2026, day: 16 }, end: { month: 11, year: 2026, day: 16 } },
    costInLocalCurrency: '0.0', impressions: 0, clicks: 0 },
] };

function harness(responses: Array<Partial<LinkedinResponse> | Error>) {
  const store = memoryAdObjectStore();
  const sent: LinkedinRequest[] = [];
  const transport = vi.fn(async (request: LinkedinRequest): Promise<LinkedinResponse> => {
    sent.push(request);
    const next = responses.shift();
    if (!next) throw new Error('Unexpected LinkedIn call');
    if (next instanceof Error) throw next;
    return { status: 200, body: null, restliId: null, ...next };
  });
  const adapter = createLinkedinAdsAdapter({
    enabled: () => true, transport, store,
    resolveAccount: async id => ({ externalId: id, token: 'client-token', mode: 'client_owned' }),
    resolveWasselAccount: async () => { throw new Error('no Wassel token in this test'); },
    permit: async () => true,
    chosenAccount: async () => chosen,
  });
  return { adapter, store, sent, transport };
}

describe('LinkedIn create bodies use only documented fields', () => {
  const input: LinkedinCreateSettings = { accountId: ACCOUNT, attempt: 0, budget: 1500, start: 1, end: 2, endsAt: '', locale: { country: 'AE', language: 'ar' }, locations: ['urn:li:geo:103644278'], postUrn: 'urn:li:share:1' };

  it('campaign group: the create sample keys, ACTIVE, with the lifetime cap', () => {
    const element = (campaignGroupBody('حملة', input).elements as Record<string, unknown>[])[0]!;
    expect(Object.keys(element).sort()).toEqual(['account', 'name', 'runSchedule', 'status', 'totalBudget']);
    expect(element).toMatchObject({ account: `urn:li:sponsoredAccount:${ACCOUNT}`, status: 'ACTIVE', totalBudget: { amount: '1500.00', currencyCode: 'SAR' } });
  });

  it('campaign: DRAFT, total budget with a fixed schedule and lifetime pacing, no invented field', () => {
    const body = campaignBody('حملة', '635137195', input);
    const documented = ['account', 'campaignGroup', 'audienceExpansionEnabled', 'costType', 'creativeSelection', 'locale', 'name', 'offsiteDeliveryEnabled',
      'optimizationTargetType', 'pacingStrategy', 'politicalIntent', 'runSchedule', 'status', 'targetingCriteria', 'totalBudget', 'type', 'unitCost'];
    expect(Object.keys(body).sort()).toEqual([...documented].sort());
    expect(body).toMatchObject({ status: 'DRAFT', type: 'SPONSORED_UPDATES', pacingStrategy: 'LIFETIME', campaignGroup: 'urn:li:sponsoredCampaignGroup:635137195',
      targetingCriteria: { include: { and: [{ or: { 'urn:li:adTargetingFacet:locations': ['urn:li:geo:103644278'] } }] } } });
  });

  it('creative: the documented batch element, DRAFT so review starts only at turn-on', () => {
    expect(creativeBody('360035215', 'urn:li:share:6778045555198214144')).toEqual({ elements: [{
      content: { reference: 'urn:li:share:6778045555198214144' }, campaign: 'urn:li:sponsoredCampaign:360035215', intendedStatus: 'DRAFT',
    }] });
  });
});

describe('LinkedIn create paused', () => {
  it('creates group, campaign and creative once each, with versioned headers and checkpoints', async () => {
    const { adapter, store, sent } = harness([
      { status: 200, body: GROUP_BATCH_CREATED },
      { status: 201, body: null, restliId: '360035215' },
      { status: 200, body: CREATIVE_BATCH_CREATED },
    ]);
    const result = await adapter.createPaused({ campaignRef: 'ref-1', name: 'Synthetic', settings }, { db });
    expect(result).toEqual({ state: 'confirmed', externalCampaignId: '360035215' });
    expect(sent.map(request => [request.method, request.url, request.restliMethod ?? null])).toEqual([
      ['POST', `https://api.linkedin.com/rest/adAccounts/${ACCOUNT}/adCampaignGroups`, 'BATCH_CREATE'],
      ['POST', `https://api.linkedin.com/rest/adAccounts/${ACCOUNT}/adCampaigns`, null],
      ['POST', `https://api.linkedin.com/rest/adAccounts/${ACCOUNT}/creatives`, 'BATCH_CREATE'],
    ]);
    expect(store.rows.get('linkedin:ref-1:campaign')).toMatchObject({ external_id: '360035215', status: 'PAUSED', creative_external_id: '120493375', parent: ACCOUNT });
    expect(store.rows.get('linkedin:ref-1:creative')).toMatchObject({ kind: 'ad', external_id: '120493375', status: 'DRAFT' });
    // A repeat request reuses the durable checkpoints and sends nothing.
    await expect(adapter.createPaused({ campaignRef: 'ref-1', name: 'Synthetic', settings }, { db })).resolves.toEqual({ state: 'confirmed', externalCampaignId: '360035215' });
    expect(sent).toHaveLength(3);
  });

  it('an unclear campaign create is never sent again', async () => {
    const { adapter, sent } = harness([{ status: 200, body: GROUP_BATCH_CREATED }, new Error('timeout')]);
    await expect(adapter.createPaused({ campaignRef: 'ref-2', name: 'Synthetic', settings }, { db })).resolves.toMatchObject({ state: 'unknown' });
    await expect(adapter.createPaused({ campaignRef: 'ref-2', name: 'Synthetic', settings }, { db })).resolves.toMatchObject({ state: 'unknown' });
    expect(sent).toHaveLength(2);
  });

  it('a 201 without x-restli-id is unclear', async () => {
    const { adapter } = harness([{ status: 200, body: GROUP_BATCH_CREATED }, { status: 201, restliId: null }]);
    await expect(adapter.createPaused({ campaignRef: 'ref-3', name: 'Synthetic', settings }, { db })).resolves.toMatchObject({ state: 'unknown' });
  });

  it('a refusal is failed, not unclear', async () => {
    const { adapter } = harness([{ status: 400, body: { status: 400, code: 'CONDITIONAL_VALUE_TOO_LOW' } }]);
    await expect(adapter.createPaused({ campaignRef: 'ref-4', name: 'Synthetic', settings }, { db })).resolves.toMatchObject({ state: 'failed' });
  });

  it('refuses another ad account than the chosen one before sending', async () => {
    const { adapter, sent } = harness([]);
    await expect(adapter.createPaused({ campaignRef: 'ref-5', name: 'Synthetic', settings: { ...settings, ad_account_id: '999' } }, { db })).rejects.toThrow(/chosen/);
    expect(sent).toHaveLength(0);
  });
});

describe('LinkedIn status and spend', () => {
  async function created() {
    const h = harness([
      { status: 200, body: GROUP_BATCH_CREATED },
      { status: 201, restliId: 'urn:li:sponsoredCampaign:360035215' },
      { status: 200, body: CREATIVE_BATCH_CREATED },
    ]);
    await h.adapter.createPaused({ campaignRef: 'ref-6', name: 'Synthetic', settings }, { db });
    return h;
  }

  it('turn-on activates the creative, then the campaign, with PARTIAL_UPDATE', async () => {
    const h = await created();
    h.transport.mockImplementation(async request => { h.sent.push(request); return { status: 204, body: null, restliId: null }; });
    await expect(h.adapter.changeStatus('360035215', { db }, 'ENABLED')).resolves.toEqual({ state: 'confirmed', status: 'ENABLED' });
    expect(h.sent.slice(3).map(request => [request.url, request.restliMethod, request.body])).toEqual([
      [`https://api.linkedin.com/rest/adAccounts/${ACCOUNT}/creatives/urn%3Ali%3AsponsoredCreative%3A120493375`, 'PARTIAL_UPDATE', { patch: { $set: { intendedStatus: 'ACTIVE' } } }],
      [`https://api.linkedin.com/rest/adAccounts/${ACCOUNT}/adCampaigns/360035215`, 'PARTIAL_UPDATE', { patch: { $set: { status: 'ACTIVE' } } }],
    ]);
  });

  it('an unclear turn-on is recorded and never resent', async () => {
    const h = await created();
    h.transport.mockImplementation(async request => { h.sent.push(request); return { status: 503, body: null, restliId: null }; });
    await expect(h.adapter.changeStatus('360035215', { db }, 'ENABLED')).resolves.toMatchObject({ state: 'unknown' });
    expect(h.store.rows.get('linkedin:ref-6:campaign')?.status).toBe('enable_unclear');
    const count = h.sent.length;
    await expect(h.adapter.changeStatus('360035215', { db }, 'ENABLED')).resolves.toMatchObject({ state: 'unknown' });
    expect(h.sent).toHaveLength(count);
  });

  it('a DRAFT campaign reads as paused and needs no pause call', async () => {
    const h = await created();
    h.transport.mockImplementation(async request => { h.sent.push(request); return { status: 200, body: { id: 360035215, status: 'DRAFT' }, restliId: null }; });
    await expect(h.adapter.pause('360035215', { db })).resolves.toMatchObject({ state: 'confirmed', status: 'PAUSED', linkedinStatus: 'DRAFT' });
    expect(h.sent.slice(3).every(request => request.method === 'GET')).toBe(true);
  });

  it('reads the documented daily analytics into spend rows', async () => {
    const h = await created();
    h.transport.mockImplementation(async request => { h.sent.push(request); return { status: 200, body: ANALYTICS, restliId: null }; });
    await expect(h.adapter.readSpend('360035215', { from: '2026-11-15', to: '2026-11-17' }, { db })).resolves.toEqual([
      { day: '2026-11-15', spend: 19.91833, impressions: 6, clicks: 2, currency: 'SAR' },
      { day: '2026-11-16', spend: 0, impressions: 0, clicks: 0, currency: 'SAR' },
    ]);
    expect(h.sent.at(-1)!.url).toBe('https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY'
      + '&dateRange=(start:(year:2026,month:11,day:15),end:(year:2026,month:11,day:17))&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A360035215)'
      + '&fields=dateRange,pivotValues,impressions,clicks,costInLocalCurrency');
  });

  it('refuses a report row outside the asked range', async () => {
    const h = await created();
    h.transport.mockImplementation(async () => ({ status: 200, body: ANALYTICS, restliId: null }));
    await expect(h.adapter.readSpend('360035215', { from: '2026-11-16', to: '2026-11-17' }, { db })).rejects.toThrow(/invalid report row/);
  });
});

describe('switch off', () => {
  it('the shipped adapter refuses every operation and calls nothing', async () => {
    const linkedinAdsAdapter = getAdsAdapter('linkedin');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(linkedinAdsAdapter.createPaused({ campaignRef: 'x', name: 'x', settings }, { db })).rejects.toBeInstanceOf(AdapterNotEnabled);
    await expect(linkedinAdsAdapter.pause('1', { db })).rejects.toBeInstanceOf(AdapterNotEnabled);
    await expect(linkedinAdsAdapter.readSpend('1', { from: '2026-11-01', to: '2026-11-02' }, { db })).rejects.toBeInstanceOf(AdapterNotEnabled);
    await expect(linkedinAdsAdapter.activate('1', { db })).rejects.toBeInstanceOf(AdapterNotEnabled);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
