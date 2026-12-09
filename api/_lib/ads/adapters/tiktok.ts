import { tiktokActivationEnabled } from '../../../../src/lib/isolation/tiktokSnapchatAds.js';
import { campaignChain, deliveryState } from './delivery.js';
// Platform contract: docs/marketing/platforms/tiktok.md §§3.4–3.11. Built to the published spec, not observed live.
import { createHash } from 'node:crypto';
import { beforeActivate as billBeforeActivate, type ActivationBillingInput, type BillingHold } from '../billing.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import { adPlatformCapability, adPlatformEnabled, permitsAdPlatform } from '../../../../src/lib/isolation/adPlatforms.js';
import { AdapterNotEnabled, type AdsAdapter, type AdsAdapterContext, type AdsCampaign, type AdsCreateResult, type AdsSpendRow } from './types.js';
import {
  checkedRange, defaultDirectTransport, httpsUrl, nonNegativeInteger, nonNegativeNumber, optionalText,
  record, registryAdAccount, requiredText, responseRecord, safeExternalId, sarNumber, stringArray,
  tiktokTimestamp, validDay, type AdAccountResolver, type AdPlatformPermit, type DirectAdAccount, type DirectTransport,
  type DirectTransportRequest,
} from './direct.js';
import { supabaseAdObjectStore, type AdObjectAttempt, type AdObjectStore, type AdPlatformObject } from './objects.js';

export interface TikTokAdsAdapterOptions {
  enabled?: () => boolean;
  activationEnabled?: () => boolean;
  sandbox?: () => boolean;
  transport?: DirectTransport;
  resolveAccount?: AdAccountResolver;
  permit?: AdPlatformPermit;
  store?: AdObjectStore;
  beforeActivate?: (input: ActivationBillingInput) => Promise<BillingHold | null>;
  now?: () => number;
}

/** Objectives TikTok stops creating as Legacy Manual Flow campaigns on 1 Jan 2027 (non-Search). */
export const TIKTOK_RETIRED_OBJECTIVES: ReadonlySet<string> = new Set(['LEAD_GENERATION', 'APP_PROMOTION', 'WEB_CONVERSIONS', 'PRODUCT_SALES']);

interface CreateStepResult {
  state: 'confirmed' | 'unknown' | 'failed';
  id?: string;
  detail?: string;
}

class TikTokProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'TikTokProviderError';
  }
}

function settingsOf(campaign: AdsCampaign): Record<string, unknown> {
  return campaign.settings ?? {};
}

function campaignReference(campaign: AdsCampaign): string {
  const reference = requiredText(campaign.campaignRef, 'A local campaign reference', 80);
  if (!/^[A-Za-z0-9:_-]+$/.test(reference)) throw new Error('The local campaign reference contains unsupported characters.');
  return reference;
}

function requestKey(reference: string, kind: 'campaign' | 'ad_group' | 'ad'): string {
  return `tiktok:${reference}:${kind}`;
}

function providerRequestId(key: string): string {
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return (BigInt(`0x${digest}`) & ((1n << 63n) - 1n)).toString();
}

function dataId(body: Record<string, unknown>, key: 'campaign_id' | 'adgroup_id'): string {
  const data = record(body.data);
  const value = data[key];
  if (typeof value !== 'string' || !value) throw new TikTokProviderError(true, `TikTok returned no ${key}; reconcile before any retry.`);
  return safeExternalId(value, 'TikTok object id');
}

function adId(body: Record<string, unknown>): string {
  const ids = record(body.data).ad_ids;
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') {
    throw new TikTokProviderError(true, 'TikTok returned no single ad id; reconcile before any retry.');
  }
  return safeExternalId(ids[0], 'TikTok ad id');
}

function createdStatus(body: Record<string, unknown>, kind: 'campaign' | 'ad_group' | 'ad'): string {
  const data = record(body.data);
  if (kind !== 'ad') return typeof data.operation_status === 'string' ? data.operation_status : '';
  const creatives = Array.isArray(data.creatives) ? data.creatives : [];
  const creative = record(creatives[0]);
  return typeof creative.operation_status === 'string' ? creative.operation_status : '';
}

function checkedBudget(settings: Record<string, unknown>): number {
  if (settings.budget_mode !== 'BUDGET_MODE_TOTAL') throw new Error('TikTok campaigns use lifetime budgets only (BUDGET_MODE_TOTAL).');
  const budget = sarNumber(settings.budget ?? settings.lifetime_budget);
  if (Math.abs(Math.round(budget * 100) - budget * 100) > 0.00001) throw new Error('TikTok SAR budgets allow at most two decimal places.');
  // tiktok.md §3.9: the documented minimums (SAR 50 campaign, SAR 20 ad group) are for daily budgets; the lifetime
  // minimum is NOT IN DOCS, so a too-small lifetime budget is left to TikTok's own refusal.
  if (budget >= 10_000_000) throw new Error('TikTok budgets must be below SAR 10,000,000.');
  return budget;
}

function accountId(settings: Record<string, unknown>): string {
  return safeExternalId(requiredText(settings.ad_account_id ?? settings.advertiser_id, 'TikTok advertiser id', 100), 'TikTok advertiser id');
}

function identity(settings: Record<string, unknown>): { identity_type: string; identity_id: string } {
  const type = requiredText(settings.identity_type, 'Spark identity type', 40);
  if (type === 'AUTH_CODE') {
    // SPEC GAP: the authorized-post field mapping is absent from docs/marketing/platforms/tiktok.md §3.6.
    throw new Error('Spark authorized-post creation is blocked until its field mapping is added to the TikTok spec. Use a linked TikTok identity.');
  }
  if (!['TT_USER', 'BC_AUTH_TT'].includes(type)) {
    throw new Error('This TikTok adapter supports linked-account Spark identities only; Custom Identity is refused.');
  }
  return { identity_type: type, identity_id: requiredText(settings.identity_id, 'TikTok Spark identity id', 200) };
}

function creative(settings: Record<string, unknown>, name: string): Record<string, unknown> {
  const format = requiredText(settings.ad_format, 'TikTok ad format', 40);
  if (format !== 'SINGLE_VIDEO') {
    // SPEC GAP: only SINGLE_VIDEO appears in docs/marketing/platforms/tiktok.md §3.6.
    throw new Error('Only SINGLE_VIDEO creation is covered by the reviewed TikTok spec.');
  }
  return {
    ad_name: optionalText(settings.ad_name, 'TikTok ad name', 512) ?? `${name} — إعلان`,
    ...identity(settings),
    ad_format: format,
    video_id: requiredText(settings.video_id, 'TikTok uploaded video id', 100),
    dark_post_status: 'ON',
    ...(settings.image_ids !== undefined ? { image_ids: stringArray(settings.image_ids, 'TikTok image ids') } : {}),
    ad_text: requiredText(settings.ad_text, 'TikTok ad text', 2200),
    call_to_action: requiredText(settings.call_to_action, 'TikTok call to action', 80),
    landing_page_url: httpsUrl(settings.landing_page_url, 'TikTok landing page'),
  };
}

function adGroupBody(settings: Record<string, unknown>, advertiserId: string, campaignId: string, budget: number, name: string): Record<string, unknown> {
  const start = tiktokTimestamp(settings.schedule_start_time, 'TikTok schedule start');
  const end = tiktokTimestamp(settings.schedule_end_time, 'TikTok schedule end');
  if (Date.parse(start.replace(' ', 'T') + 'Z') >= Date.parse(end.replace(' ', 'T') + 'Z')) throw new Error('TikTok schedule end must be after its start.');
  const placementType = optionalText(settings.placement_type, 'TikTok placement type', 60) ?? 'PLACEMENT_TYPE_NORMAL';
  const operatingSystems = settings.operating_systems === undefined || settings.operating_systems === ''
    ? undefined : Array.isArray(settings.operating_systems) ? stringArray(settings.operating_systems, 'TikTok operating systems') : [requiredText(settings.operating_systems, 'TikTok operating system', 30)];
  return {
    advertiser_id: advertiserId,
    campaign_id: campaignId,
    adgroup_name: optionalText(settings.adgroup_name, 'TikTok ad-group name', 512) ?? `${name} — مجموعة`,
    promotion_type: optionalText(settings.promotion_type, 'TikTok promotion type', 80) ?? 'WEBSITE',
    placement_type: placementType,
    ...(placementType === 'PLACEMENT_TYPE_NORMAL' ? { placements: stringArray(settings.placements ?? ['PLACEMENT_TIKTOK'], 'TikTok placements') } : {}),
    video_download_disabled: settings.video_download_disabled === true,
    location_ids: stringArray(settings.location_ids, 'TikTok location ids'),
    gender: optionalText(settings.gender, 'TikTok gender', 40) ?? 'GENDER_UNLIMITED',
    ...(operatingSystems ? { operating_systems: operatingSystems } : {}),
    budget_mode: 'BUDGET_MODE_TOTAL',
    budget,
    schedule_type: 'SCHEDULE_START_END',
    schedule_start_time: start,
    schedule_end_time: end,
    optimization_goal: requiredText(settings.optimization_goal, 'TikTok optimization goal', 80),
    bid_type: optionalText(settings.bid_type, 'TikTok bid type', 60) ?? 'BID_TYPE_NO_BID',
    billing_event: requiredText(settings.billing_event, 'TikTok billing event', 30),
    pacing: optionalText(settings.pacing, 'TikTok pacing', 50) ?? 'PACING_MODE_SMOOTH',
    operation_status: 'DISABLE',
  };
}

export function createTikTokAdsAdapter(options: TikTokAdsAdapterOptions = {}): AdsAdapter {
  const transport = options.transport ?? defaultDirectTransport;
  const resolve = options.resolveAccount ?? ((id: string, ctx: AdsAdapterContext) => registryAdAccount('tiktok', id, ctx));
  const store = options.store;
  const now = options.now ?? Date.now;
  const enabled = options.enabled ?? (() => adPlatformEnabled('tiktok', 'ads'));
  const sandbox = options.sandbox ?? (() => adPlatformCapability.platforms.tiktok.tiktokSandboxEnabled === true);

  function objectStore(ctx: AdsAdapterContext): AdObjectStore {
    return store ?? supabaseAdObjectStore(ctx.db);
  }

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('tiktok', operation);
  }

  async function call(
    account: DirectAdAccount,
    ctx: AdsAdapterContext,
    method: DirectTransportRequest['method'],
    path: string,
    body?: Record<string, unknown>,
    query?: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const origin = sandbox() ? 'https://sandbox-ads.tiktok.com' : 'https://business-api.tiktok.com';
    const url = new URL(`${origin}/open_api/v1.3${path}`);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const permit = options.permit ?? ((candidate: URL, requestMethod: string, externalId: string) => permitsAdPlatform(candidate, requestMethod, {
      operation: 'ads', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db)),
    }));
    if (!await permit(url, method, account.externalId)) throw new Error('TikTok egress was refused for this registered account and reviewed path.');
    let response;
    try {
      response = await transport({ method, url: url.origin + url.pathname, token: account.token, auth: 'access-token', ...(body ? { body } : {}), ...(query ? { query } : {}) });
    } catch {
      throw new TikTokProviderError(true, 'TikTok did not give a clear answer; reconcile the existing request before any retry.');
    }
    const result = responseRecord(response);
    const code = result.code;
    const unclearCode = [40050, 40016, 40100, 40133, 40132, 50000, 50002, 60001].includes(Number(code));
    if (response.status >= 500 || response.status === 429 || response.body === null || unclearCode) {
      throw new TikTokProviderError(true, 'TikTok did not confirm the outcome; no second create will be sent.');
    }
    if (response.status < 200 || response.status >= 300 || (code !== 0 && code !== 20001)) {
      throw new TikTokProviderError(false, `TikTok refused the request${typeof result.message === 'string' ? `: ${result.message}` : '.'}`);
    }
    return result;
  }

  async function createStep(
    input: AdObjectAttempt,
    ctx: AdsAdapterContext,
    account: DirectAdAccount,
    path: string,
    body: Record<string, unknown>,
    kind: 'campaign' | 'ad_group' | 'ad',
  ): Promise<CreateStepResult> {
    const objects = objectStore(ctx);
    const claimed = await objects.claim(input);
    const existing = claimed.object;
    if (!claimed.fresh) {
      if (existing.external_id && existing.status === 'DISABLE') return { state: 'confirmed', id: existing.external_id };
      return {
        state: existing.status === 'refused' ? 'failed' : 'unknown',
        ...(existing.external_id ? { id: existing.external_id } : {}),
        detail: 'This TikTok request was already attempted. It will not be created again without reconciliation.',
      };
    }
    try {
      const response = await call(account, ctx, 'POST', path, body);
      const id = kind === 'ad' ? adId(response) : dataId(response, kind === 'campaign' ? 'campaign_id' : 'adgroup_id');
      const status = createdStatus(response, kind);
      await objects.update(input.requestKey, { external_id: id, status: status || 'uncertain' });
      if (status !== 'DISABLE') return { state: 'unknown', id, detail: 'TikTok did not confirm DISABLE status. Pause the returned object manually before any activation.' };
      return { state: 'confirmed', id };
    } catch (error) {
      const unclear = !(error instanceof TikTokProviderError) || error.unclear;
      try { await objects.update(input.requestKey, { status: unclear ? 'uncertain' : 'refused' }); } catch { /* reconciliation remains mandatory */ }
      return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'TikTok creation could not be confirmed.' };
    }
  }

  async function campaignObject(id: string, ctx: AdsAdapterContext): Promise<AdPlatformObject> {
    safeExternalId(id, 'TikTok campaign id');
    const object = await objectStore(ctx).findExternal('tiktok', 'campaign', id);
    if (!object?.parent || object.currency !== 'SAR' || object.lifetime_budget === null) throw new Error('The TikTok campaign must be reconciled with its durable account, SAR currency and lifetime budget.');
    return object;
  }

  async function statusChange(id: string, ctx: AdsAdapterContext, operationStatus: 'ENABLE' | 'DISABLE'): Promise<{ state: 'confirmed' | 'unknown'; changeId?: string; detail?: string }> {
    const object = await campaignObject(id, ctx);
    const account = await resolve(object.parent!, ctx);
    try {
      const response = await call(account, ctx, 'POST', '/campaign/status/update/', {
        advertiser_id: account.externalId,
        campaign_ids: [id],
        operation_status: operationStatus,
      });
      const data = record(response.data);
      if (typeof data.status === 'string' && data.status !== operationStatus) throw new TikTokProviderError(true, 'TikTok did not confirm the requested operation status.');
      return { state: 'confirmed', changeId: typeof response.request_id === 'string' ? response.request_id : undefined };
    } catch (error) {
      return { state: 'unknown', detail: error instanceof Error ? error.message : 'TikTok status could not be confirmed.' };
    }
  }

  async function readDelivery(id: string, ctx: AdsAdapterContext) {
    const chain = await campaignChain('tiktok', id, ctx, objectStore(ctx));
    const account = await resolve(chain[0]!.parent!, ctx);
    const components = [];
    for (const row of chain) {
      const kind = row.kind === 'ad_group' ? 'adgroup' : row.kind;
      const key = `${kind}_id`;
      const response = await call(account, ctx, 'GET', `/${kind}/get/`, undefined, {
        advertiser_id: account.externalId, filtering: JSON.stringify({ [`${kind}_ids`]: [row.external_id] }), page: '1', page_size: '100',
      });
      const list = record(response.data).list;
      const current = Array.isArray(list) ? list.map(record).find(item => item[key] === row.external_id) : undefined;
      if (!current || (row.kind === 'ad_group' && current.campaign_id !== id)
        || (row.kind === 'ad' && current.adgroup_id !== row.parent)
        || !['ENABLE','DISABLE'].includes(String(current.operation_status))) throw new Error('campaign_delivery_unavailable');
      if (row.kind === 'campaign' || row.kind === 'ad_group') {
        if (current.budget_mode !== 'BUDGET_MODE_TOTAL' || Number(current.budget) !== Number(chain[0]!.lifetime_budget)) throw new Error('campaign_budget_changed');
      }
      if (row.kind === 'ad_group') {
        const end = String(current.schedule_end_time ?? '');
        const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(end) ? end.replace(' ', 'T') + 'Z' : end;
        if (!chain[0]!.ends_at || Date.parse(utc) !== Date.parse(chain[0]!.ends_at)) throw new Error('campaign_schedule_changed');
      }
      components.push({ kind: row.kind, externalId: row.external_id!, status: String(current.operation_status) });
    }
    for (const [index,row] of chain.entries()) if(row.kind!=='campaign'||!['ending','ENDED'].includes(row.status)) await objectStore(ctx).update(row.request_key,{status:components[index]!.status});
    return deliveryState(components, 'ENABLE', 'DISABLE');
  }
  async function enableChain(id: string, ctx: AdsAdapterContext) {
    const chain = await campaignChain('tiktok', id, ctx, objectStore(ctx));
    const account = await resolve(chain[0]!.parent!, ctx);
    let changeId: string | undefined;
    // Children are prepared while the parent is paused. The parent is enabled last.
    try {
      for (const row of [...chain.slice(1).reverse(), chain[0]!]) {
        const kind = row.kind === 'ad_group' ? 'adgroup' : row.kind;
        await objectStore(ctx).update(row.request_key, { status: 'enable_unclear' });
        const response = await call(account, ctx, 'POST', `/${kind}/status/update/`, { advertiser_id: account.externalId, [`${kind}_ids`]: [row.external_id], operation_status: 'ENABLE' });
        if (row.kind === 'campaign' && typeof response.request_id === 'string') changeId=response.request_id;
      }
      const observed = await readDelivery(id, ctx);
      return { state: observed.status === 'active' ? 'confirmed' as const : 'unknown' as const, changeId };
    } catch { return { state: 'unknown' as const, detail: 'Recheck the complete campaign before another action. The wallet hold is kept.' }; }
  }
  async function protectAccount(accountId: string, ctx: AdsAdapterContext, stopAll = false) {
    const account = await resolve(accountId, ctx);
    const own = await ctx.db.from('app_ad_platform_objects').select('external_id').eq('platform','tiktok').eq('kind','campaign').eq('parent',accountId);
    if (own.error) throw new Error('account_read_failed');
    const held = await ctx.db.from('app_ad_holds').select('external_campaign_id').eq('platform','tiktok').eq('status','open');
    if (held.error) throw new Error('hold_unavailable');
    const funded = new Set((held.data ?? []).map(row => row.external_campaign_id));
    const ownIds = new Set((own.data ?? []).map(row => row.external_id).filter(id => funded.has(id)));
    const toPause = new Set<string>();
    for (let page = 1; ; page++) {
      const response = await call(account, ctx, 'GET', '/campaign/get/', undefined, { advertiser_id: accountId, page: String(page), page_size: '100' });
      const data = record(response.data), list = data.list;
      if (!Array.isArray(list) || !Number.isSafeInteger(Number(record(data.page_info).total_page))) throw new Error('outside_spend_unavailable');
      for (const value of list) {
        const item = record(value), externalId = String(item.campaign_id ?? '');
        safeExternalId(externalId);
        if (!['ENABLE','DISABLE','DELETE'].includes(String(item.operation_status))) throw new Error('outside_spend_unavailable');
        if (item.operation_status !== 'ENABLE' || (!stopAll && ownIds.has(externalId))) continue;
        toPause.add(externalId);
      }
      if (page >= Number(record(data.page_info).total_page)) break;
      if (page >= 10000) throw new Error('outside_spend_unavailable');
    }
    // Finish enumeration before mutating provider pages.
    for (const externalId of toPause) {
        await call(account, ctx, 'POST', '/campaign/status/update/', { advertiser_id: accountId, campaign_ids: [externalId], operation_status: 'DISABLE' });
        const verify = await call(account, ctx, 'GET', '/campaign/get/', undefined, { advertiser_id: accountId, filtering: JSON.stringify({ campaign_ids: [externalId] }), page: '1', page_size: '100' });
        const checked = record(verify.data).list;
        if (!Array.isArray(checked) || !checked.some(row => record(row).campaign_id === externalId && record(row).operation_status === 'DISABLE')) throw new Error('outside_pause_unconfirmed');
    }
  }

  async function spend(id: string, range: { from: string; to: string }, ctx: AdsAdapterContext): Promise<AdsSpendRow[]> {
    checkedRange(range, 30);
    const object = await campaignObject(id, ctx);
    const account = await resolve(object.parent!, ctx);
    const rows: AdsSpendRow[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const response = await call(account, ctx, 'GET', '/report/integrated/get/', undefined, {
        advertiser_id: account.externalId,
        report_type: 'BASIC',
        data_level: 'AUCTION_CAMPAIGN',
        dimensions: JSON.stringify(['campaign_id', 'stat_time_day']),
        metrics: JSON.stringify(['spend', 'impressions', 'clicks']),
        start_date: range.from,
        end_date: range.to,
        page: String(page),
        page_size: '1000',
      });
      const data = record(response.data);
      const list = Array.isArray(data.list) ? data.list : null;
      if (!list) throw new Error('TikTok returned an invalid report list.');
      for (const item of list) {
        const dimensions = record(record(item).dimensions);
        if (String(dimensions.campaign_id ?? '') !== id) continue;
        const stamp = requiredText(dimensions.stat_time_day, 'TikTok report day', 30);
        const day = stamp.slice(0, 10);
        if (!validDay(day)) throw new Error('TikTok returned an invalid report day.');
        const metrics = record(record(item).metrics);
        rows.push({
          day,
          spend: nonNegativeNumber(metrics.spend, 'TikTok spend'),
          impressions: nonNegativeInteger(metrics.impressions, 'TikTok impressions'),
          clicks: nonNegativeInteger(metrics.clicks, 'TikTok clicks'),
          currency: 'SAR',
        });
      }
      const info = record(data.page_info);
      totalPages = nonNegativeInteger(info.total_page ?? 1, 'TikTok report pages');
      if (totalPages > 10_000) throw new Error('TikTok returned too many report pages.');
      page += 1;
    } while (page <= totalPages);
    return rows.sort((a, b) => a.day.localeCompare(b.day));
  }

  return {
    platform: 'tiktok',
    async createPaused(campaign, ctx): Promise<AdsCreateResult> {
      assertEnabled('createPaused');
      const reference = campaignReference(campaign);
      const settings = settingsOf(campaign);
      const budget = checkedBudget(settings);
      if (settings.currency !== 'SAR') throw new Error('TikTok ad creation requires a SAR ad account.');
      const objective = String(settings.objective_type ?? campaign.objective ?? '');
      if (TIKTOK_RETIRED_OBJECTIVES.has(objective)) {
        throw new Error('TikTok no longer creates this campaign objective (Legacy Manual Flow, retired 1 Jan 2027). Choose reach, traffic, video views or community interaction.');
      }
      if (Array.isArray(settings.special_industries) && settings.special_industries.length) {
        // SPEC GAP: Saudi HOUSING eligibility is absent from docs/marketing/platforms/tiktok.md §3.4.
        throw new Error('TikTok special-industry delivery is blocked until Saudi HOUSING eligibility is documented.');
      }
      const name = requiredText(campaign.name, 'TikTok campaign name', 512);
      const advertiserId = accountId(settings);
      creative(settings, name);
      adGroupBody(settings, advertiserId, 'pending-campaign', budget, name);
      const account = await resolve(advertiserId, ctx);
      const campaignKey = requestKey(reference, 'campaign');
      const campaignStep = await createStep({
        platform: 'tiktok', kind: 'campaign', parent: advertiserId, campaignRef: reference, requestKey: campaignKey,
        currency: 'SAR', lifetimeBudget: budget, endsAt: new Date(String(settings.schedule_end_time)).toISOString(),
      }, ctx, account, '/campaign/create/', {
        advertiser_id: advertiserId,
        objective_type: requiredText(settings.objective_type ?? campaign.objective, 'TikTok campaign objective', 80),
        campaign_name: name,
        budget_mode: 'BUDGET_MODE_TOTAL',
        budget,
        operation_status: 'DISABLE',
        request_id: providerRequestId(campaignKey),
      }, 'campaign');
      if (campaignStep.state !== 'confirmed' || !campaignStep.id) return { state: campaignStep.state, ...(campaignStep.id ? { externalCampaignId: campaignStep.id } : {}), ...(campaignStep.detail ? { detail: campaignStep.detail } : {}) };
      const groupStep = await createStep({
        platform: 'tiktok', kind: 'ad_group', parent: campaignStep.id, campaignRef: reference,
        requestKey: requestKey(reference, 'ad_group'), currency: 'SAR', lifetimeBudget: budget,
      }, ctx, account, '/adgroup/create/', adGroupBody(settings, advertiserId, campaignStep.id, budget, name), 'ad_group');
      if (groupStep.state !== 'confirmed' || !groupStep.id) return { state: groupStep.state, externalCampaignId: campaignStep.id, ...(groupStep.detail ? { detail: groupStep.detail } : {}) };
      const adStep = await createStep({
        platform: 'tiktok', kind: 'ad', parent: groupStep.id, campaignRef: reference,
        requestKey: requestKey(reference, 'ad'), currency: 'SAR', lifetimeBudget: budget,
      }, ctx, account, '/ad/create/', {
        advertiser_id: advertiserId,
        adgroup_id: groupStep.id,
        creatives: [creative(settings, name)],
        operation_status: 'DISABLE',
      }, 'ad');
      return {
        state: adStep.state,
        externalCampaignId: campaignStep.id,
        ...(adStep.detail ? { detail: adStep.detail } : {}),
      };
    },
    readDelivery, protectAccount,
    async activate(id, ctx) {
      assertEnabled('activate');
      if (!(options.activationEnabled ?? tiktokActivationEnabled)() || !options.beforeActivate) throw new AdapterNotEnabled('tiktok','activate');
      const delivery = await readDelivery(id,ctx);
      if (!delivery.complete || delivery.status !== 'paused') throw new Error('campaign_state_unclear');
      const object = await campaignObject(id, ctx);
      const account = await resolve(object.parent!, ctx);
      const billing = options.beforeActivate ?? (input => billBeforeActivate(ctx.db, input));
      await billing({
        platform: 'tiktok', campaignRef: object.campaign_ref, lifetimeBudgetSar: Number(object.lifetime_budget),
        subject: { kind: 'campaign', subjectRef: object.campaign_ref, platform: 'tiktok' },
        externalCampaignId: id, connectionMode: account.mode,
      });
      return enableChain(id, ctx);
    },
    async pause(id, ctx) {
      assertEnabled('pause');
      return statusChange(id, ctx, 'DISABLE');
    },
    async setLifetimeBudget() {
      assertEnabled('setLifetimeBudget');
      // NOT VERIFIED: https://business-api.tiktok.com/portal/docs/update-a-campaign/v1.3 — update fields are absent from the reviewed spec.
      throw new AdapterNotEnabled('tiktok', 'setLifetimeBudget');
    },
    async readSpend(id, range, ctx) {
      assertEnabled('readSpend');
      return spend(id, range, ctx);
    },
    async readInsights(id, ctx) {
      assertEnabled('readInsights');
      const to = new Date(now()).toISOString().slice(0, 10);
      const from = new Date(now() - 29 * 86_400_000).toISOString().slice(0, 10);
      const rows = await spend(id, { from, to }, ctx);
      return { externalCampaignId: id, currency: 'SAR', rows: rows.map(row => ({ ...row })) };
    },
  };
}

export const tiktokAdsAdapter = createTikTokAdsAdapter();
