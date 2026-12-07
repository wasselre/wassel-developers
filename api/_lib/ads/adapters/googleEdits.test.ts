import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogleAdsAdapter, GoogleEditRefusal, googleRefusalReason, type GoogleTransportRequest } from './google';
import { memoryAdObjectStore } from './fakes/objects';

const CUSTOMER = '1234567890';
const KEY = 'google_ads:synthetic-search-1:search_atomic';

interface FakeKeyword { id: string; text: string; matchType: string; status: string; adGroup: string }

/** A small fake of Google's published REST shapes, holding one Wassel campaign (42) with budget 77 and ad group 9. */
async function fixture(options: { storedBudget?: string | null; budgetPeriod?: string; shared?: boolean; budgetResource?: string; adGroups?: string[]; ads?: number } = {}) {
  const requests: GoogleTransportRequest[] = [];
  const store = memoryAdObjectStore();
  await store.claim({ platform: 'google_ads', kind: 'campaign', parent: CUSTOMER, campaignRef: 'synthetic-search-1', requestKey: KEY, currency: 'SAR', lifetimeBudget: 100, endsAt: '2099-01-01T20:59:59.000Z' });
  await store.update(KEY, { external_id: '42', status: 'PAUSED', ...(options.storedBudget !== undefined ? { budget_external_id: options.storedBudget } : {}) });
  const google = {
    micros: 100_000_000,
    keywords: [
      { id: '1001', text: 'synthetic villas', matchType: 'EXACT', status: 'ENABLED', adGroup: '9' },
      { id: '1002', text: 'synthetic homes', matchType: 'PHRASE', status: 'ENABLED', adGroup: '9' },
    ] as FakeKeyword[],
    ad: { id: '555', headlines: ['Synthetic one', 'Synthetic two', 'Synthetic three'], descriptions: ['First synthetic description', 'Second synthetic description'] },
    ignoreWrites: false,
    answer: null as null | { status: number; body: unknown },
    nextId: 2000,
  };
  const transport = vi.fn(async (request: GoogleTransportRequest) => {
    requests.push(request);
    const body = request.body ?? {};
    const path = new URL(request.url).pathname;
    if (!path.endsWith('/googleAds:search') && google.answer) return google.answer;
    if (path.endsWith('/campaignBudgets:mutate')) {
      const update = (body.operations as Record<string, Record<string, unknown>>[])[0]!.update!;
      if (!google.ignoreWrites) google.micros = Number(update.totalAmountMicros);
      return { status: 200, body: { results: [{ resourceName: update.resourceName }] } };
    }
    if (path.endsWith('/adGroupCriteria:mutate')) {
      const operations = body.operations as Record<string, unknown>[];
      if (!google.ignoreWrites) for (const operation of operations) {
        const create = operation.create as Record<string, Record<string, string>> | undefined;
        const update = operation.update as Record<string, string> | undefined;
        if (create) google.keywords.push({ id: String(google.nextId++), text: create.keyword!.text!, matchType: create.keyword!.matchType!, status: String(create.status), adGroup: String(create.adGroup).split('/').pop()! });
        if (update) google.keywords.find(keyword => update.resourceName!.endsWith(`~${keyword.id}`))!.status = update.status!;
        if (typeof operation.remove === 'string') google.keywords = google.keywords.filter(keyword => !(operation.remove as string).endsWith(`~${keyword.id}`));
      }
      return { status: 200, body: { results: operations.map(() => ({ resourceName: `customers/${CUSTOMER}/adGroupCriteria/9~x` })) } };
    }
    if (path.endsWith('/ads:mutate')) {
      const update = (body.operations as Record<string, Record<string, Record<string, Record<string, string>[]>>>[])[0]!.update!;
      if (!google.ignoreWrites) {
        google.ad.headlines = update.responsiveSearchAd!.headlines!.map(asset => asset.text!);
        google.ad.descriptions = update.responsiveSearchAd!.descriptions!.map(asset => asset.text!);
      }
      return { status: 200, body: { results: [{ resourceName: `customers/${CUSTOMER}/ads/${google.ad.id}` }] } };
    }
    const query = String(body.query);
    if (query.includes('FROM campaign WHERE')) {
      return { status: 200, body: { results: [{
        campaign: { id: '42', campaignBudget: options.budgetResource ?? `customers/${CUSTOMER}/campaignBudgets/77` },
        campaignBudget: { id: '77', period: options.budgetPeriod ?? 'CUSTOM_PERIOD', totalAmountMicros: String(google.micros), ...(options.shared ? { explicitlyShared: true } : {}) },
      }] } };
    }
    if (query.includes('FROM campaign_budget')) return { status: 200, body: { results: [{ campaignBudget: { id: '77', totalAmountMicros: String(google.micros) } }] } };
    if (query.includes('FROM ad_group WHERE')) return { status: 200, body: { results: (options.adGroups ?? ['9']).map(id => ({ adGroup: { id, status: 'ENABLED' } })) } };
    if (query.includes('FROM ad_group_criterion')) {
      return { status: 200, body: { results: google.keywords.map(keyword => ({
        adGroup: { id: keyword.adGroup },
        adGroupCriterion: { criterionId: keyword.id, status: keyword.status, keyword: { text: keyword.text, matchType: keyword.matchType }, approvalStatus: 'APPROVED' },
      })) } };
    }
    if (query.includes('FROM ad_group_ad')) {
      return { status: 200, body: { results: Array.from({ length: options.ads ?? 1 }, (_, index) => ({
        adGroup: { id: '9' },
        adGroupAd: {
          status: 'ENABLED', policySummary: { reviewStatus: 'REVIEWED', approvalStatus: 'APPROVED' },
          ad: { id: String(Number(google.ad.id) + index), type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://example.com/property'],
            responsiveSearchAd: { headlines: google.ad.headlines.map(text => ({ text })), descriptions: google.ad.descriptions.map(text => ({ text })) } },
        },
      })) } };
    }
    throw new Error(`Unexpected synthetic request ${path} ${query}`);
  });
  const resolveAccount = vi.fn(async (externalId: string) => ({ externalId, token: 'synthetic-token', mode: 'client_owned' as const }));
  const resolveManagerAccount = vi.fn(async (externalId: string) => ({ externalId, managerId: '9988776655', token: 'synthetic-manager-token', mode: 'client_owned' as const, managerFallback: true }));
  const adapter = createGoogleAdsAdapter({ enabled: () => true, transport, store, permit: async () => true, resolveAccount, resolveManagerAccount });
  const writes = () => requests.filter(request => !request.url.endsWith('/googleAds:search'));
  return { adapter, google, requests, writes, store, resolveAccount, resolveManagerAccount, ctx: { db: {} as SupabaseClient } };
}

describe('Google campaign edits: reading the campaign', () => {
  it('reads budget, keywords and ad live, and keeps the budget id of a campaign made before ids were kept', async () => {
    const f = await fixture();
    expect(f.store.rows.get(KEY)?.budget_external_id).toBeUndefined();
    const view = await f.adapter.readEditView('42', f.ctx);
    expect(view).toMatchObject({
      externalCampaignId: '42', customerId: CUSTOMER, budget: { budgetId: '77', amountSar: 100 }, adGroupId: '9',
      keywords: [
        { criterionId: '1001', text: 'synthetic villas', matchType: 'EXACT', status: 'ENABLED', approvalStatus: 'APPROVED' },
        { criterionId: '1002', text: 'synthetic homes', matchType: 'PHRASE', status: 'ENABLED', approvalStatus: 'APPROVED' },
      ],
      ad: { adId: '555', headlines: ['Synthetic one', 'Synthetic two', 'Synthetic three'], finalUrl: 'https://example.com/property', approvalStatus: 'APPROVED' },
    });
    expect(view.keywords[0]).not.toHaveProperty('adGroupId');
    // Looked up once from Google (campaign.campaign_budget) and saved.
    expect(f.store.rows.get(KEY)?.budget_external_id).toBe('77');
    expect(f.requests.some(request => String(request.body?.query).includes('campaign.campaign_budget'))).toBe(true);
    // Only reads, with the customer's own sign-in.
    expect(f.writes()).toHaveLength(0);
    expect(f.resolveManagerAccount).not.toHaveBeenCalled();
  });

  it('refuses a campaign that is no longer the shape Wassel made, before sending anything', async () => {
    const cases: [Parameters<typeof fixture>[0], string][] = [
      [{ shared: true }, 'budget_not_campaign_total'],
      [{ budgetPeriod: 'DAILY' }, 'budget_not_campaign_total'],
      [{ storedBudget: '78' }, 'budget_changed_outside'],
      [{ adGroups: ['9', '10'] }, 'campaign_shape_changed'],
      [{ ads: 2 }, 'campaign_shape_changed'],
    ];
    for (const [options, code] of cases) {
      const f = await fixture(options);
      await expect(f.adapter.readEditView('42', f.ctx)).rejects.toMatchObject({ code });
      expect(f.writes()).toHaveLength(0);
    }
    // A budget of another customer is not this campaign's budget at all.
    const other = await fixture({ budgetResource: 'customers/5555555555/campaignBudgets/77' });
    await expect(other.adapter.readEditView('42', other.ctx)).rejects.toThrow(/no budget/);
  });

  it('never uses the manager fallback for edits', async () => {
    const f = await fixture();
    f.resolveAccount.mockRejectedValueOnce(new Error('The Google Ads customer needs reconnection.'));
    await expect(f.adapter.setLifetimeBudget('42', 150, f.ctx)).rejects.toThrow(/reconnection/);
    expect(f.resolveManagerAccount).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  });

  it('turns Google’s error into a short reason', () => {
    expect(googleRefusalReason({ error: { code: 3, message: 'Request contains an invalid argument.', details: [{ errors: [
      { errorCode: { policyFindingError: 'POLICY_FINDING' }, message: 'The resource has been disapproved\nsince the policy summary includes policy topics.' },
    ] }] } })).toBe('POLICY_FINDING: The resource has been disapproved since the policy summary includes policy topics.');
    expect(googleRefusalReason({ code: 3, message: 'Request contains an invalid argument.' })).toBe('Request contains an invalid argument.');
    expect(googleRefusalReason(null)).toBeUndefined();
    // What Google adds to a refusal stays with its words: the smallest total budget, and the policy topics it found.
    expect(googleRefusalReason({ error: { details: [{ errors: [
      { errorCode: { campaignBudgetError: 'BUDGET_BELOW_PER_DAY_MINIMUM' }, message: 'Too low.', details: { budgetPerDayMinimumErrorDetails: { currencyCode: 'SAR', minimumBudgetTotalAmountMicros: 12345678 } } },
      { errorCode: { policyFindingError: 'POLICY_FINDING' }, message: 'Policy.', details: { policyFindingDetails: { policyTopicEntries: [{ topic: 'PUNCTUATION' }, { topic: 'PUNCTUATION' }, { topic: 'bad topic!' }] } } },
    ] }] } })).toBe('BUDGET_BELOW_PER_DAY_MINIMUM: Too low. (minimum total: 12.35 SAR) · POLICY_FINDING: Policy. (policy: PUNCTUATION)');
    expect(googleRefusalReason({ error: { message: 'x'.repeat(500) } })).toHaveLength(240);
  });

  it('keeps the cause of an atomic refusal: no knock-on RESOURCE_NOT_FOUND, no repeats, and the field Google names (7 Dec)', () => {
    // The shape Google answered on TEST on 7 Dec 2026 for a total budget of 3 whole days.
    const missing = { errorCode: { mutateError: 'RESOURCE_NOT_FOUND' }, message: 'Resource was not found.' };
    expect(googleRefusalReason({ error: { details: [{ errors: [
      { errorCode: { campaignError: 'UNKNOWN' }, message: 'The error code is not in this version.',
        location: { fieldPathElements: [{ fieldName: 'mutate_operations', index: 1 }, { fieldName: 'campaign_operation' }, { fieldName: 'create' }, { fieldName: 'end_date_time' }] } },
      missing, missing, missing, missing,
    ] }] } })).toBe('UNKNOWN: The error code is not in this version. (field: end_date_time)');
    // Only knock-on errors: they are what Google said, once each.
    expect(googleRefusalReason({ error: { details: [{ errors: [missing, missing] }] } })).toBe('RESOURCE_NOT_FOUND: Resource was not found.');
    // Policy topics go first; a field name that is not one is left out.
    expect(googleRefusalReason({ error: { details: [{ errors: [
      { errorCode: { campaignError: 'UNKNOWN' }, message: 'x', location: { fieldPathElements: [{ fieldName: 'End Date!' }] } },
    ] }] } })).toBe('UNKNOWN: x');
  });
});

describe('Google campaign edits: Change budget', () => {
  it('updates the campaign’s own total budget with CampaignBudgetService and reads it back', async () => {
    const f = await fixture({ storedBudget: '77' });
    await expect(f.adapter.setLifetimeBudget('42', 150.5, f.ctx)).resolves.toEqual({ state: 'confirmed', before: { budget_id: '77', amount_sar: 100 } });
    const [write] = f.writes();
    expect(write).toMatchObject({ url: `https://googleads.googleapis.com/v26/customers/${CUSTOMER}/campaignBudgets:mutate`, token: 'synthetic-token' });
    expect(write!.body).toEqual({ operations: [{
      update: { resourceName: `customers/${CUSTOMER}/campaignBudgets/77`, totalAmountMicros: '150500000' }, updateMask: 'totalAmountMicros',
    }] });
    expect(f.requests.at(-1)!.body!.query).toContain('FROM campaign_budget WHERE campaign_budget.id = 77');
    expect(f.store.rows.get(KEY)).toMatchObject({ lifetime_budget: 150.5, budget_external_id: '77' });
  });

  it('validates the amount like create before any call', async () => {
    for (const amount of [0, -5, 10.005, Number.NaN]) {
      const f = await fixture();
      await expect(f.adapter.setLifetimeBudget('42', amount, f.ctx)).rejects.toThrow();
      expect(f.requests).toHaveLength(0);
    }
  });

  it('sends nothing when Google already has that amount', async () => {
    const f = await fixture();
    await expect(f.adapter.setLifetimeBudget('42', 100, f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.writes()).toHaveLength(0);
  });

  it('reports a refusal with Google’s reason, an unclear answer, and a read-back that does not match', async () => {
    const refused = await fixture();
    refused.google.answer = { status: 400, body: { error: { message: 'Request contains an invalid argument.', details: [{ errors: [
      { errorCode: { campaignBudgetError: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL' }, message: 'The total budget is too small.' },
    ] }] } } };
    await expect(refused.adapter.setLifetimeBudget('42', 1, refused.ctx)).resolves.toMatchObject({
      state: 'failed', reason: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL: The total budget is too small.', before: { amount_sar: 100 },
    });
    expect(refused.store.rows.get(KEY)?.lifetime_budget).toBe(100);

    const unclear = await fixture();
    unclear.google.answer = { status: 503, body: null };
    await expect(unclear.adapter.setLifetimeBudget('42', 150, unclear.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(unclear.store.rows.get(KEY)?.lifetime_budget).toBe(100);

    const stale = await fixture();
    stale.google.ignoreWrites = true;
    await expect(stale.adapter.setLifetimeBudget('42', 150, stale.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('does not show the new amount') });
    expect(stale.store.rows.get(KEY)?.lifetime_budget).toBe(100);
  });
});

describe('Google campaign edits: keywords', () => {
  it('adds keywords to the campaign’s ad group with AdGroupCriterionService, with create’s match types', async () => {
    const f = await fixture();
    await expect(f.adapter.addKeywords('42', [{ text: 'synthetic flats', matchType: 'BROAD' }, { text: 'synthetic villas', matchType: 'PHRASE' }], f.ctx))
      .resolves.toEqual({ state: 'confirmed', before: { keyword_count: 2 } });
    const [write] = f.writes();
    expect(write!.url).toBe(`https://googleads.googleapis.com/v26/customers/${CUSTOMER}/adGroupCriteria:mutate`);
    expect(write!.body).toEqual({ operations: [
      { create: { adGroup: `customers/${CUSTOMER}/adGroups/9`, status: 'ENABLED', keyword: { text: 'synthetic flats', matchType: 'BROAD' } } },
      { create: { adGroup: `customers/${CUSTOMER}/adGroups/9`, status: 'ENABLED', keyword: { text: 'synthetic villas', matchType: 'PHRASE' } } },
    ] });
  });

  it('refuses duplicates, the keyword limit and invalid input before sending', async () => {
    const duplicate = await fixture();
    await expect(duplicate.adapter.addKeywords('42', [{ text: 'Synthetic  VILLAS', matchType: 'EXACT' }], duplicate.ctx)).rejects.toMatchObject({ code: 'keyword_exists' });
    const full = await fixture();
    const many = Array.from({ length: 19 }, (_, index) => ({ text: `synthetic place ${index}`, matchType: 'EXACT' as const }));
    await expect(full.adapter.addKeywords('42', many, full.ctx)).rejects.toMatchObject({ code: 'keyword_limit' });
    for (const input of [[], [{ text: 'x'.repeat(81), matchType: 'EXACT' }], [{ text: 'synthetic', matchType: 'EXPANDED' }], [{ text: 'a', matchType: 'EXACT' }, { text: 'A', matchType: 'EXACT' }]]) {
      const f = await fixture();
      await expect(f.adapter.addKeywords('42', input as never, f.ctx)).rejects.toThrow();
      expect(f.requests).toHaveLength(0);
    }
    for (const f of [duplicate, full]) expect(f.writes()).toHaveLength(0);
  });

  it('pauses and turns on a keyword by its ad group criterion, and reads the state back', async () => {
    const f = await fixture();
    await expect(f.adapter.setKeywordStatus('42', '1002', 'PAUSED', f.ctx)).resolves.toEqual({
      state: 'confirmed', before: { criterion_id: '1002', text: 'synthetic homes', match_type: 'PHRASE', status: 'ENABLED' },
    });
    expect(f.writes()[0]!.body).toEqual({ operations: [{ update: { resourceName: `customers/${CUSTOMER}/adGroupCriteria/9~1002`, status: 'PAUSED' }, updateMask: 'status' }] });
    expect(f.google.keywords.find(keyword => keyword.id === '1002')?.status).toBe('PAUSED');
    // Already paused: confirmed without a second write.
    await expect(f.adapter.setKeywordStatus('42', '1002', 'PAUSED', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.writes()).toHaveLength(1);
    await expect(f.adapter.setKeywordStatus('42', '1002', 'ENABLED', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    expect(f.google.keywords.find(keyword => keyword.id === '1002')?.status).toBe('ENABLED');
    await expect(f.adapter.setKeywordStatus('42', '9999', 'PAUSED', f.ctx)).rejects.toMatchObject({ code: 'keyword_not_found' });
    await expect(f.adapter.setKeywordStatus('42', '12a', 'PAUSED', f.ctx)).rejects.toThrow(/numeric/);
  });

  it('removes a keyword but never the last one', async () => {
    const f = await fixture();
    await expect(f.adapter.removeKeyword('42', '1001', f.ctx)).resolves.toMatchObject({ state: 'confirmed', before: { text: 'synthetic villas' } });
    expect(f.writes()[0]!.body).toEqual({ operations: [{ remove: `customers/${CUSTOMER}/adGroupCriteria/9~1001` }] });
    await expect(f.adapter.removeKeyword('42', '1002', f.ctx)).rejects.toBeInstanceOf(GoogleEditRefusal);
    await expect(f.adapter.removeKeyword('42', '1002', f.ctx)).rejects.toMatchObject({ code: 'last_keyword' });
    expect(f.writes()).toHaveLength(1);
  });

  it('calls a write that Google answered but does not show unconfirmed', async () => {
    const f = await fixture();
    f.google.ignoreWrites = true;
    await expect(f.adapter.removeKeyword('42', '1001', f.ctx)).resolves.toMatchObject({ state: 'unknown', detail: expect.stringContaining('still shows') });
  });
});

describe('Google campaign edits: the responsive search ad', () => {
  const copy = { headlines: ['New synthetic one', 'New synthetic two', 'New synthetic three', 'New synthetic four'], descriptions: ['New first description', 'New second description'] };

  it('updates headlines and descriptions in place with AdService and reads them back', async () => {
    const f = await fixture();
    await expect(f.adapter.updateAd('42', '555', copy, f.ctx)).resolves.toMatchObject({
      state: 'confirmed', before: { ad_id: '555', headlines: ['Synthetic one', 'Synthetic two', 'Synthetic three'] },
    });
    const [write] = f.writes();
    expect(write!.url).toBe(`https://googleads.googleapis.com/v26/customers/${CUSTOMER}/ads:mutate`);
    expect(write!.body).toEqual({ operations: [{
      update: { resourceName: `customers/${CUSTOMER}/ads/555`, responsiveSearchAd: {
        headlines: copy.headlines.map(text => ({ text })), descriptions: copy.descriptions.map(text => ({ text })),
      } },
      updateMask: 'responsiveSearchAd.headlines,responsiveSearchAd.descriptions',
    }] });
    expect(f.google.ad.headlines).toEqual(copy.headlines);
  });

  it('keeps Google’s counts and lengths, and refuses an ad that is not the campaign’s', async () => {
    const invalid = [
      { ...copy, headlines: ['One', 'Two'] },
      { ...copy, headlines: [...copy.headlines, ...Array.from({ length: 12 }, (_, index) => `Extra ${index}`)] },
      { ...copy, headlines: ['x'.repeat(31), 'Two', 'Three'] },
      { ...copy, headlines: ['Same', 'Same', 'Three'] },
      { ...copy, descriptions: ['Only one'] },
      { ...copy, descriptions: ['y'.repeat(91), 'Two'] },
    ];
    for (const next of invalid) {
      const f = await fixture();
      await expect(f.adapter.updateAd('42', '555', next, f.ctx)).rejects.toThrow();
      expect(f.requests).toHaveLength(0);
    }
    const other = await fixture();
    await expect(other.adapter.updateAd('42', '556', copy, other.ctx)).rejects.toMatchObject({ code: 'ad_not_found' });
    expect(other.writes()).toHaveLength(0);
  });

  it('reports Google’s policy refusal and sends nothing for unchanged text', async () => {
    const f = await fixture();
    f.google.answer = { status: 400, body: { error: { details: [{ errors: [{ errorCode: { policyFindingError: 'POLICY_FINDING' }, message: 'Policy finding.' }] }] } } };
    await expect(f.adapter.updateAd('42', '555', copy, f.ctx)).resolves.toMatchObject({ state: 'failed', reason: 'POLICY_FINDING: Policy finding.' });
    const same = await fixture();
    await expect(same.adapter.updateAd('42', '555', { headlines: ['Synthetic three', 'Synthetic one', 'Synthetic two'], descriptions: ['Second synthetic description', 'First synthetic description'] }, same.ctx))
      .resolves.toMatchObject({ state: 'confirmed' });
    expect(same.writes()).toHaveLength(0);
  });
});

describe('Google create keeps the campaign’s budget id', () => {
  const searchCampaign = () => ({ campaignRef: 'synthetic-search-1', name: 'Synthetic Search campaign', settings: {
    customer_id: CUSTOMER, currency: 'SAR', budget_mode: 'CUSTOM_PERIOD', lifetime_budget: '100.25', time_zone: 'Asia/Riyadh',
    start_date_time: '2026-11-13 00:00:00', end_date_time: '2026-11-20 00:00:00', landing_page_url: 'https://example.com/property',
    headlines: ['Synthetic headline', 'Another headline', 'Third headline'], descriptions: ['A synthetic description', 'Another synthetic description'],
    keywords: [{ text: 'synthetic property', matchType: 'EXACT' }],
  } });
  function created(campaignBudget: string | undefined, mutateBudget: string | undefined, failBudgetSave = false) {
    const memory = memoryAdObjectStore();
    const store = { ...memory, update: vi.fn(async (key: string, patch: Record<string, unknown>) => {
      if (failBudgetSave && 'budget_external_id' in patch) throw new Error('documented fake: column missing');
      return memory.update(key, patch);
    }) };
    const transport = vi.fn(async (request: GoogleTransportRequest) => request.url.endsWith('/googleAds:mutate')
      ? { status: 200, body: { mutateOperationResponses: mutateBudget ? [{ campaignBudgetResult: { resourceName: mutateBudget } }, { campaignResult: { resourceName: `customers/${CUSTOMER}/campaigns/42` } }] : [] } }
      : { status: 200, body: { results: [{ campaign: { id: '42', name: 'Synthetic Search campaign', status: 'PAUSED', ...(campaignBudget ? { campaignBudget } : {}) } }] } });
    const adapter = createGoogleAdsAdapter({ enabled: () => true, transport, store, permit: async () => true,
      resolveAccount: async externalId => ({ externalId, token: 'synthetic-token', mode: 'wassel_managed' }) });
    return { adapter, memory, transport };
  }

  it('saves the budget the campaign read names, else the atomic create’s first answer, and only this customer’s', async () => {
    const cases: [string | undefined, string | undefined, string | undefined][] = [
      [`customers/${CUSTOMER}/campaignBudgets/88`, `customers/${CUSTOMER}/campaignBudgets/89`, '88'],
      [undefined, `customers/${CUSTOMER}/campaignBudgets/89`, '89'],
      [undefined, undefined, undefined],
      ['customers/5555555555/campaignBudgets/90', undefined, undefined],
    ];
    for (const [campaignBudget, mutateBudget, expected] of cases) {
      const f = created(campaignBudget, mutateBudget);
      await expect(f.adapter.createPaused(searchCampaign(), { db: {} as SupabaseClient })).resolves.toEqual({ state: 'confirmed', externalCampaignId: '42' });
      expect(f.memory.rows.values().next().value).toMatchObject({ external_id: '42', status: 'PAUSED' });
      expect(f.memory.rows.values().next().value?.budget_external_id).toBe(expected);
      expect(f.transport.mock.calls[1]![0].body!.query).toContain('campaign.campaign_budget');
    }
  });

  it('still confirms the paused campaign when its budget id cannot be saved (looked up on the first edit)', async () => {
    const f = created(`customers/${CUSTOMER}/campaignBudgets/88`, undefined, true);
    await expect(f.adapter.createPaused(searchCampaign(), { db: {} as SupabaseClient })).resolves.toEqual({ state: 'confirmed', externalCampaignId: '42' });
    expect(f.memory.rows.values().next().value).toMatchObject({ external_id: '42', status: 'PAUSED' });
    expect(f.memory.rows.values().next().value?.budget_external_id).toBeUndefined();
    expect(f.transport).toHaveBeenCalledTimes(2);
  });
});
