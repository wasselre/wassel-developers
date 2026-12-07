import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogleAdsAdapter, googleAdsAdapter, googleAdsTransport, type GoogleTransportRequest } from './google';
import { memoryAdObjectStore } from './fakes/objects';
import { approvedProviderRequest, planAdsAccount } from '../provisionCore.mjs';
import { AdapterNotEnabled, type AdsCampaign } from './types';

function campaign(): AdsCampaign {
  return { campaignRef: 'synthetic-search-1', name: 'Synthetic Search campaign', settings: {
    customer_id: '1234567890', currency: 'SAR', budget_mode: 'CUSTOM_PERIOD', lifetime_budget: '100.25', time_zone: 'Asia/Riyadh',
    start_date_time: '2026-11-13 00:00:00', end_date_time: '2026-11-20 00:00:00', landing_page_url: 'https://example.com/property',
    headlines: ['Synthetic headline', 'Another headline', 'Third headline'], descriptions: ['A synthetic description', 'Another synthetic description'],
    keywords: [{ text: 'synthetic property', matchType: 'EXACT' }, { text: 'synthetic homes', matchType: 'PHRASE' }],
  } };
}

function fixture(overrides: { mode?: 'wassel_managed' | 'client_owned'; chosenId?: string; chosenCurrency?: string } = {}) {
  const requests: GoogleTransportRequest[] = [];
  const store = memoryAdObjectStore();
  const beforeActivate = vi.fn(async () => null);
  let unclear = false;
  let refused = false;
  let createRefusal: unknown;
  let liveStatus: string | undefined;
  let clientUnavailable = false;
  const transport = vi.fn(async (request: GoogleTransportRequest) => {
    requests.push(request);
    if (request.url.endsWith('/googleAds:mutate')) {
      if (unclear) return { status: 500, body: null };
      if (createRefusal !== undefined) return { status: 400, body: createRefusal };
      return { status: 200, body: { mutateOperationResponses: [] } };
    }
    if (request.url.endsWith('/campaigns:mutate')) {
      if (refused) return { status: 400, body: { error: { message: 'documented fake refusal' } } };
      return unclear ? { status: 500, body: null } : { status: 200, body: { results: [] } };
    }
    if (String(request.body?.query).includes('campaign.name')) return { status: 200, body: { results: [{ campaign: { id: '42', name: 'Synthetic Search campaign', status: 'PAUSED', resourceName: 'customers/1234567890/campaigns/42' } }] } };
    if (String(request.body?.query).startsWith('SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = ')) {
      return { status: 200, body: { results: liveStatus ? [{ campaign: { id: '42', status: liveStatus } }] : [] } };
    }
    return { status: 200, body: { results: [
      { campaign: { id: '42' }, segments: { date: '2026-11-10' }, metrics: { costMicros: '14680000', impressions: '1079', clicks: '42' } },
      { campaign: { id: 42 }, segments: { date: '2026-11-11' }, metrics: { costMicros: 1000000, impressions: 10, clicks: 2 } },
    ] } };
  });
  const resolveManagerAccount = vi.fn(async (externalId: string) => ({
    externalId, managerId: '9988776655', token: 'synthetic-manager-token', mode: 'client_owned' as const, managerFallback: true,
  }));
  const adapter = createGoogleAdsAdapter({
    enabled: () => true, transport, store, beforeActivate, permit: async () => true,
    resolveAccount: async externalId => {
      if (clientUnavailable) throw new Error('documented fake disconnected client');
      return { externalId, managerId: '9988776655', token: 'synthetic-token', mode: overrides.mode ?? 'wassel_managed' };
    },
    resolveManagerAccount,
    chosenAccount: async () => ({ connectionId: 'chosen-row', customerId: overrides.chosenId ?? '1234567890', displayName: 'Chosen client', currency: overrides.chosenCurrency ?? 'SAR', connected: true, manager: false, readable: true, mode: 'client_owned' }),
    now: () => Date.parse('2026-11-12T12:00:00Z'),
  });
  return { adapter, requests, store, beforeActivate, resolveManagerAccount, campaign: campaign(), ctx: { db: {} as SupabaseClient },
    setUnclear: () => { unclear = true; }, setRefused: () => { refused = true; }, setCreateRefused: (body: unknown) => { createRefusal = body; }, setLiveStatus: (status: string | undefined) => { liveStatus = status; },
    setClientUnavailable: () => { clientUnavailable = true; } };
}

describe('Google Ads v26', () => {
  it('creates one atomic lifetime-budget Search campaign, paused with ready children', async () => {
    const f = fixture();
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toEqual({ state: 'confirmed', externalCampaignId: '42' });
    const operations = f.requests[0]?.body.mutateOperations as Array<Record<string, Record<string, Record<string, unknown>>>>;
    const budget = operations[0]!.campaignBudgetOperation!.create;
    const search = operations[1]!.campaignOperation!.create;
    expect(budget).toMatchObject({ period: 'CUSTOM_PERIOD', totalAmountMicros: '100250000', explicitlyShared: false });
    expect(budget).not.toHaveProperty('amountMicros');
    expect(search).toMatchObject({ status: 'PAUSED', advertisingChannelType: 'SEARCH', containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING', startDateTime: '2026-11-13 00:00:00', endDateTime: '2026-11-19 23:59:59' });
    // The company website credits a lead to this campaign through utm_id (20261129700100).
    expect(search).toMatchObject({ finalUrlSuffix: 'utm_id={campaignid}' });
    expect(operations.find(operation => operation.adGroupOperation)!.adGroupOperation!.create.status).toBe('ENABLED');
    expect(operations.find(operation => operation.adGroupCriterionOperation)!.adGroupCriterionOperation!.create.status).toBe('ENABLED');
    expect(operations.at(-1)!.adGroupAdOperation!.create.ad).toMatchObject({ finalUrls: ['https://example.com/property'] });
    expect(f.requests[0]?.managerId).toBe('9988776655');
    expect(f.store.rows.values().next().value).toMatchObject({ status: 'PAUSED', lifetime_budget: 100.25, ends_at: '2026-11-19T20:59:59.000Z' });
  });

  it('targets people in Saudi Arabia on Google Search only, with no language criteria, in the same request (E8c)', async () => {
    const f = fixture();
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toEqual({ state: 'confirmed', externalCampaignId: '42' });
    const operations = f.requests[0]?.body.mutateOperations as Array<Record<string, Record<string, Record<string, unknown>>>>;
    expect(f.requests[0]?.url).toMatch(/\/googleAds:mutate$/);
    const search = operations[1]!.campaignOperation!.create;
    expect(search.networkSettings).toEqual({ targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false });
    expect(search.geoTargetTypeSetting).toEqual({ positiveGeoTargetType: 'PRESENCE', negativeGeoTargetType: 'PRESENCE' });
    const criteria = operations.filter(operation => operation.campaignCriterionOperation).map(operation => operation.campaignCriterionOperation!.create);
    expect(criteria).toEqual([
      { campaign: 'customers/1234567890/campaigns/-2', location: { geoTargetConstant: 'geoTargetConstants/2682' } },
    ]);
    // Google removed campaign-level language targeting from Search campaigns (Sept 2026) and refuses new language
    // criteria there; it picks the language from the ad text. None is sent.
    expect(JSON.stringify(f.requests[0]?.body)).not.toMatch(/language/i);
    // The location follows the campaign it points at (temporary id -2) and comes before the ad group.
    const kinds = operations.map(operation => Object.keys(operation)[0]);
    expect(kinds.slice(0, 4)).toEqual(['campaignBudgetOperation', 'campaignOperation', 'campaignCriterionOperation', 'adGroupOperation']);
    // Still created paused, and nothing else in the request enables serving.
    expect(search.status).toBe('PAUSED');
  });

  it('sends Google whole days only, inside the chosen times (live refusal 2 Dec 2026)', async () => {
    // Google refuses a start that is not 00:00:00 and an end that is not 23:59:59 in the customer's time zone.
    const at = async (start: string, end: string) => {
      const f = fixture();
      const input = campaign();
      input.settings = { ...input.settings, start_date_time: start, end_date_time: end };
      await f.adapter.createPaused(input, f.ctx);
      const operations = f.requests[0]?.body.mutateOperations as Array<Record<string, Record<string, Record<string, unknown>>>>;
      const search = operations[1]!.campaignOperation!.create;
      return [search.startDateTime, search.endDateTime];
    };
    // 12:00 am to 12:00 am, as the form offers: the same moments, the end one second earlier.
    expect(await at('2026-12-09 00:00:00', '2026-12-16 00:00:00')).toEqual(['2026-12-09 00:00:00', '2026-12-15 23:59:59']);
    // Times inside a day never widen the window: the start moves to the next day, the end back to the day before.
    expect(await at('2026-12-09 15:30:00', '2026-12-16 09:15:00')).toEqual(['2026-12-10 00:00:00', '2026-12-15 23:59:59']);
    // Already whole days stay as they are, across a month end.
    expect(await at('2026-12-31 00:00:00', '2027-01-01 23:59:59')).toEqual(['2026-12-31 00:00:00', '2027-01-01 23:59:59']);
    // Less than one whole day: refused before any call.
    const f = fixture();
    const short = campaign();
    short.settings = { ...short.settings, start_date_time: '2026-12-09 10:00:00', end_date_time: '2026-12-10 09:00:00' };
    await expect(f.adapter.createPaused(short, f.ctx)).rejects.toThrow(/whole days/);
    expect(f.requests).toHaveLength(0);
  });

  it('keeps Google’s own reason with a refused create and gives it back on a repeat, without a second create (7 Dec)', async () => {
    const f = fixture();
    f.setCreateRefused({ error: { code: 3, message: 'Request contains an invalid argument.', details: [{ errors: [
      { errorCode: { campaignBudgetError: 'BUDGET_BELOW_PER_DAY_MINIMUM' }, message: 'The budget is too low.',
        details: { budgetPerDayMinimumErrorDetails: { currencyCode: 'SAR', minimumBudgetTotalAmountMicros: '450000000', failedBudgetTotalAmountMicros: '100250000' } } },
    ] }] } });
    const reason = 'BUDGET_BELOW_PER_DAY_MINIMUM: The budget is too low. (minimum total: 450.00 SAR)';
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'failed', reason });
    expect(f.store.rows.values().next().value).toMatchObject({ status: 'refused', refusal_reason: reason, external_id: null });
    // The Wassel campaign's one create is used: a repeat sends nothing and answers with the kept reason.
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'failed', reason });
    expect(f.requests).toHaveLength(1);
  });

  it('treats a refused read after Google accepted the create as unclear, not as a refused create', async () => {
    const f = fixture();
    f.adapter = createGoogleAdsAdapter({
      enabled: () => true, store: f.store, permit: async () => true,
      transport: async request => {
        f.requests.push(request);
        return request.url.endsWith('/googleAds:mutate') ? { status: 200, body: { mutateOperationResponses: [] } }
          : { status: 400, body: { error: { message: 'documented fake read refusal' } } };
      },
      resolveAccount: async externalId => ({ externalId, managerId: '9988776655', token: 'synthetic-token', mode: 'wassel_managed' }),
      now: () => Date.parse('2026-11-12T12:00:00Z'),
    });
    const answer = await f.adapter.createPaused(f.campaign, f.ctx);
    expect(answer).toMatchObject({ state: 'unknown' });
    expect(answer).not.toHaveProperty('reason');
    expect(f.store.rows.values().next().value).toMatchObject({ status: 'uncertain' });
    expect(f.store.rows.values().next().value).not.toHaveProperty('refusal_reason');
  });

  it('keeps no reason for an unclear create, and keeps the refusal when the reason can’t be saved', async () => {
    const unclear = fixture();
    unclear.setUnclear();
    const answer = await unclear.adapter.createPaused(unclear.campaign, unclear.ctx);
    expect(answer).toMatchObject({ state: 'unknown' });
    expect(answer).not.toHaveProperty('reason');
    expect(unclear.store.rows.values().next().value).toMatchObject({ status: 'uncertain' });
    const f = fixture();
    f.setCreateRefused({ error: { message: 'documented fake refusal' } });
    const update = f.store.update.bind(f.store);
    f.store.update = async (key, patch) => {
      if ('refusal_reason' in patch) throw new Error('column missing');
      return update(key, patch);
    };
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'failed', reason: 'documented fake refusal' });
    expect(f.store.rows.values().next().value).toMatchObject({ status: 'refused' });
  });

  it('never repeats an unclear atomic create and refuses daily budgets before a call', async () => {
    const f = fixture();
    f.setUnclear();
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    await expect(f.adapter.createPaused(f.campaign, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(1);
    const daily = fixture();
    daily.campaign.settings!.budget_mode = 'DAILY';
    await expect(daily.adapter.createPaused(daily.campaign, daily.ctx)).rejects.toThrow(/lifetime/i);
    expect(daily.requests).toHaveLength(0);
  });

  it('bills before enabling and accepts both string and numeric metric micros', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    await expect(f.adapter.activate('42', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.beforeActivate).toHaveBeenCalledWith(expect.objectContaining({ lifetimeBudgetSar: 100.25, endsAt: '2026-11-19T20:59:59.000Z' }));
    expect(f.requests.at(-1)?.body).toEqual({ operations: [{ update: { resourceName: 'customers/1234567890/campaigns/42', status: 'ENABLED' }, updateMask: 'status' }] });
    await expect(f.adapter.readSpend('42', { from: '2026-11-10', to: '2026-11-11' }, f.ctx)).resolves.toEqual([
      { day: '2026-11-10', spend: 14.68, impressions: 1079, clicks: 42, currency: 'SAR' },
      { day: '2026-11-11', spend: 1, impressions: 10, clicks: 2, currency: 'SAR' },
    ]);
    f.beforeActivate.mockRejectedValueOnce(new Error('wallet unavailable'));
    const before = f.requests.length;
    await expect(f.adapter.activate('42', f.ctx)).rejects.toThrow('wallet unavailable');
    expect(f.requests).toHaveLength(before);
  });

  it('supports an explicit login customer and GET without changing the legacy manager fallback', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"paymentsAccounts":[]}', { status: 200 }));
    try {
      await googleAdsTransport({ url: 'https://googleads.googleapis.com/v26/customers/1234567890/paymentsAccounts', method: 'GET', token: 'synthetic-token', managerId: '9988776655', loginCustomerId: '1112223334' });
      const init = fetch.mock.calls[0]?.[1];
      expect(init?.method).toBe('GET');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer synthetic-token', 'login-customer-id': '1112223334' });
      expect(init?.headers).not.toHaveProperty('Content-Type');
      expect(init?.body).toBeUndefined();
    } finally { fetch.mockRestore(); }
  });

  it('accepts only the chosen connected SAR customer for client-owned creation', async () => {
    const valid = fixture({ mode: 'client_owned' });
    await expect(valid.adapter.createPaused(valid.campaign, valid.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    const wrongCustomer = fixture({ mode: 'client_owned', chosenId: '9999999999' });
    await expect(wrongCustomer.adapter.createPaused(wrongCustomer.campaign, wrongCustomer.ctx)).rejects.toThrow(/chosen campaign customer/);
    expect(wrongCustomer.requests).toHaveLength(0);
    const wrongCurrency = fixture({ mode: 'client_owned', chosenCurrency: 'USD' });
    await expect(wrongCurrency.adapter.createPaused(wrongCurrency.campaign, wrongCurrency.ctx)).rejects.toThrow('currency_not_sar');
    expect(wrongCurrency.requests).toHaveLength(0);
  });

  it('never sends a second ENABLED after an unclear outcome', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    f.setUnclear();
    await expect(f.adapter.changeStatus('42', f.ctx, 'ENABLED')).resolves.toMatchObject({ state: 'unknown' });
    expect([...f.store.rows.values()][0]?.status).toBe('enable_unclear');
    const before = f.requests.length;
    await expect(f.adapter.changeStatus('42', f.ctx, 'ENABLED')).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(before);
  });

  it('returns failed and restores PAUSED after a definite enable refusal', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    f.setRefused();
    await expect(f.adapter.changeStatus('42', f.ctx, 'ENABLED')).resolves.toMatchObject({ state: 'failed' });
    expect([...f.store.rows.values()][0]?.status).toBe('PAUSED');
  });

  it('reads ENABLED or PAUSED back into the durable object and leaves an unclear answer alone', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    f.setLiveStatus('ENABLED');
    await expect(f.adapter.readStatus('42', f.ctx)).resolves.toEqual({ state: 'confirmed', status: 'ENABLED' });
    expect(f.requests.at(-1)?.body).toEqual({ query: 'SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = 42' });
    expect([...f.store.rows.values()][0]?.status).toBe('ENABLED');
    f.setLiveStatus('PAUSED');
    await expect(f.adapter.readStatus('42', f.ctx)).resolves.toEqual({ state: 'confirmed', status: 'PAUSED' });
    expect([...f.store.rows.values()][0]?.status).toBe('PAUSED');
    f.setLiveStatus(undefined);
    await expect(f.adapter.readStatus('42', f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect([...f.store.rows.values()][0]?.status).toBe('PAUSED');
  });

  it('falls back to the manager token for pause, status and spend reads after client revocation', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    f.setClientUnavailable();
    await expect(f.adapter.pause('42', f.ctx)).resolves.toMatchObject({ state: 'confirmed', status: 'PAUSED' });
    expect(f.requests.at(-1)).toMatchObject({ token: 'synthetic-manager-token', loginCustomerId: '9988776655' });
    f.setLiveStatus('ENABLED');
    await expect(f.adapter.readStatus('42', f.ctx)).resolves.toEqual({ state: 'confirmed', status: 'ENABLED' });
    expect(f.requests.at(-1)).toMatchObject({ token: 'synthetic-manager-token', managerId: '9988776655' });
    await expect(f.adapter.readSpend('42', { from: '2026-11-10', to: '2026-11-11' }, f.ctx)).resolves.toHaveLength(2);
    expect(f.requests.at(-1)).toMatchObject({ token: 'synthetic-manager-token', managerId: '9988776655' });
    expect(f.resolveManagerAccount).toHaveBeenCalledTimes(3);
  });

  it('does not use the manager fallback to create or enable', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    f.setClientUnavailable();
    const before = f.requests.length;
    await expect(f.adapter.activate('42', f.ctx)).rejects.toThrow('documented fake disconnected client');
    await expect(f.adapter.createPaused({ ...f.campaign, campaignRef: 'synthetic-search-2' }, f.ctx)).rejects.toThrow('documented fake disconnected client');
    expect(f.requests).toHaveLength(before);
    expect(f.resolveManagerAccount).not.toHaveBeenCalled();
    expect(f.beforeActivate).not.toHaveBeenCalled();
  });

  it('does not let provider pause, status or billing-stop work reopen a durable ENDED campaign', async () => {
    const f = fixture();
    await f.adapter.createPaused(f.campaign, f.ctx);
    await f.store.update('google_ads:synthetic-search-1:search_atomic', { status: 'ENDED' });
    f.setLiveStatus('ENABLED');
    await expect(f.adapter.readStatus('42', f.ctx)).resolves.toEqual({ state: 'confirmed', status: 'ENABLED' });
    expect([...f.store.rows.values()][0]?.status).toBe('ENDED');
    await expect(f.adapter.pause('42', f.ctx)).resolves.toMatchObject({ state: 'confirmed', status: 'PAUSED' });
    expect([...f.store.rows.values()][0]?.status).toBe('ENDED');
    const before = f.requests.length;
    await expect(f.adapter.changeStatus('42', f.ctx, 'ENABLED')).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(before);
    expect([...f.store.rows.values()][0]?.status).toBe('ENDED');
  });

  it('stays off by default and never sends a developer token', async () => {
    const f = fixture();
    await expect(googleAdsAdapter.createPaused(f.campaign, f.ctx)).rejects.toBeInstanceOf(AdapterNotEnabled);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await googleAdsTransport({ url: 'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search', token: 'synthetic-token', managerId: '9988776655', body: { query: 'SELECT campaign.id FROM campaign' } });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer synthetic-token', 'login-customer-id': '9988776655', 'Content-Type': 'application/json' });
    expect(init?.headers).not.toHaveProperty('developer-token');
    fetch.mockRestore();
  });
});

describe('Google customer provisioning stays a dry-run', () => {
  it('uses the manager, descriptive name, immutable currency and time zone without a developer token', () => {
    const plan = planAdsAccount({ slug: 'synthetic-company', platform: 'google_ads', rows: [] });
    expect(plan.mode).toBe('dry-run');
    expect(plan.providerOperations[0].path).toBe('/v26/customers/{GOOGLE_ADS_MANAGER_CUSTOMER_ID}:createCustomerClient');
    const request = approvedProviderRequest({ platform: 'google_ads', path: '/v26/customers/9988776655:createCustomerClient', token: 'synthetic-token', headers: { 'login-customer-id': '9988776655' }, body: { customerClient: { descriptiveName: 'Synthetic company', currencyCode: 'SAR', timeZone: 'Asia/Riyadh' } } });
    expect(request).toMatchObject({ method: 'POST', origin: 'https://googleads.googleapis.com', headers: { 'login-customer-id': '9988776655' } });
    expect(request.headers).not.toHaveProperty('developer-token');
    expect(request.body.customerClient).toEqual({ descriptiveName: 'Synthetic company', currencyCode: 'SAR', timeZone: 'Asia/Riyadh' });
  });
});
