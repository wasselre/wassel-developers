import { reportDay, reportMidnight, reportNextDay } from '../reportTime.js';
import { snapchatActivationEnabled } from '../../../../src/lib/isolation/tiktokSnapchatAds.js';
import { campaignChain, deliveryState } from './delivery.js';
// Platform contract: docs/marketing/platforms/snapchat.md §§3.1–3.9. Built to the published spec, not observed live.
import { microUnitsToSar, sarToMicroUnits } from '../currency.js';
import {
  beforeActivate as billBeforeActivate, beforeBudgetIncrease as billBeforeBudgetIncrease,
  type ActivationBillingInput, type BillingHold, type BudgetIncreaseInput,
} from '../billing.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import { adPlatformEnabled, permitsAdPlatform } from '../../../../src/lib/isolation/adPlatforms.js';
import { AdapterNotEnabled, type AdsAdapter, type AdsAdapterContext, type AdsCampaign, type AdsCreateResult, type AdsSpendRow } from './types.js';
import {
  checkedRange, defaultDirectTransport, httpsUrl, isoTimestamp, nonNegativeInteger, optionalText,
  record, registryAdAccount, requiredText, responseRecord, safeExternalId, sarNumber, stringArray,
  type AdAccountResolver, type AdPlatformPermit, type DirectAdAccount, type DirectTransport, type DirectTransportRequest,
} from './direct.js';
import { supabaseAdObjectStore, type AdObjectAttempt, type AdObjectStore, type AdPlatformObject } from './objects.js';

export interface SnapchatAdsAdapterOptions {
  enabled?: () => boolean;
  activationEnabled?: () => boolean;
  transport?: DirectTransport;
  resolveAccount?: AdAccountResolver;
  permit?: AdPlatformPermit;
  permitProfile?: (profileId: string, ctx: AdsAdapterContext) => Promise<boolean>;
  store?: AdObjectStore;
  throttle?: (token: string) => Promise<void>;
  beforeActivate?: (input: ActivationBillingInput) => Promise<BillingHold | null>;
  beforeBudgetIncrease?: (input: BudgetIncreaseInput) => Promise<BillingHold | null>;
  now?: () => number;
}

class SnapchatProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'SnapchatProviderError';
  }
}

interface CreateStepResult {
  state: 'confirmed' | 'unknown' | 'failed';
  id?: string;
  detail?: string;
}

const DEFAULT_APP_INTERVAL_MS = 50;
const DEFAULT_TOKEN_INTERVAL_MS = 100;

export function createSnapchatThrottle(
  now: () => number = Date.now,
  sleep: (milliseconds: number) => Promise<void> = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
): (token: string) => Promise<void> {
  let nextApp = 0;
  const nextToken = new Map<string, number>();
  return async token => {
    const current = now();
    const start = Math.max(current, nextApp, nextToken.get(token) ?? 0);
    nextApp = start + DEFAULT_APP_INTERVAL_MS;
    nextToken.set(token, start + DEFAULT_TOKEN_INTERVAL_MS);
    if (start > current) await sleep(start - current);
  };
}

const sharedThrottle = createSnapchatThrottle();

/**
 * snapchat.md §3.4: the documented ad-account currencies (SAR is not among them, question S3). A `test: true`
 * account "can never serve live ads", so a paused draft may use its own documented currency; every money path
 * (activate, budget changes) still needs SAR.
 */
export const SNAPCHAT_TEST_ACCOUNT_CURRENCIES = ['AUD', 'DKK', 'CAD', 'EUR', 'GBP', 'NOK', 'SEK', 'USD'] as const;

function draftCurrency(settings: Record<string, unknown>): string {
  if (settings.currency === 'SAR') return 'SAR';
  if (settings.test_account === true && (SNAPCHAT_TEST_ACCOUNT_CURRENCIES as readonly unknown[]).includes(settings.currency)) {
    return settings.currency as string;
  }
  // SPEC GAP: SAR is absent from Snap's documented ad-account currencies; docs/marketing/platforms/snapchat.md §3.4.
  throw new Error('Snapchat ad creation requires a SAR ad account, or a test ad account in its documented currency. Do not substitute another currency.');
}

function requestKey(reference: string, kind: 'campaign' | 'ad_group' | 'ad'): string {
  return `snapchat:${reference}:${kind}`;
}

function referenceOf(campaign: AdsCampaign): string {
  const reference = requiredText(campaign.campaignRef, 'A local campaign reference', 80);
  if (!/^[A-Za-z0-9:_-]+$/.test(reference)) throw new Error('The local campaign reference contains unsupported characters.');
  return reference;
}

function budgetOf(settings: Record<string, unknown>): { sar: number; micro: number } {
  if (settings.budget_mode !== 'LIFETIME') throw new Error('Snapchat campaigns use lifetime budgets only.');
  const source = settings.lifetime_budget_micro ?? settings.lifetime_budget ?? settings.budget;
  const sar = sarNumber(source);
  const micro = sarToMicroUnits(String(sar));
  return { sar: microUnitsToSar(micro), micro };
}

function schedule(settings: Record<string, unknown>): { start: string; end: string } {
  const start = isoTimestamp(settings.start_time, 'Snapchat campaign start');
  const end = isoTimestamp(settings.end_time, 'Snapchat campaign end');
  if (Date.parse(start) >= Date.parse(end)) throw new Error('Snapchat campaign end must be after its start.');
  return { start, end };
}

function accountId(settings: Record<string, unknown>): string {
  return safeExternalId(requiredText(settings.ad_account_id, 'Snapchat ad account id', 100), 'Snapchat ad account id');
}

function oneObject(body: Record<string, unknown>, plural: string, singular: string): Record<string, unknown> {
  const entries = body[plural];
  if (!Array.isArray(entries) || entries.length !== 1) throw new SnapchatProviderError(true, `Snapchat returned no single ${singular}; reconcile before any retry.`);
  const entry = record(entries[0]);
  const status = typeof entry.sub_request_status === 'string' ? entry.sub_request_status.toUpperCase() : '';
  if (status && status !== 'SUCCESS') throw new SnapchatProviderError(false, `Snapchat refused the ${singular}.`);
  const object = record(entry[singular]);
  if (!Object.keys(object).length) throw new SnapchatProviderError(true, `Snapchat returned no ${singular} object; reconcile before any retry.`);
  return object;
}

function objectId(object: Record<string, unknown>, label: string): string {
  return safeExternalId(requiredText(object.id, label, 100), label);
}

function unsupportedTargeting(settings: Record<string, unknown>): void {
  const unsupported = ['region_id', 'circles', 'languages', 'interests', 'segments', 'excluded_segments', 'max_age', 'gender'];
  if (unsupported.some(key => Array.isArray(settings[key]) ? (settings[key] as unknown[]).length > 0 : Boolean(settings[key]))) {
    // SPEC GAP: these targeting shapes are not field-by-field in docs/marketing/platforms/snapchat.md §3.6.
    throw new Error('Some Snapchat targeting fields are not covered by the reviewed spec. Remove them before creating this campaign.');
  }
}

function campaignBody(settings: Record<string, unknown>, id: string, name: string, micro: number, times: { start: string; end: string }): Record<string, unknown> {
  return {
    name,
    ad_account_id: id,
    status: 'PAUSED',
    start_time: times.start,
    end_time: times.end,
    lifetime_spend_cap_micro: micro,
    buy_model: 'AUCTION',
    creation_state: 'PUBLISHED',
    objective_v2_properties: { objective_v2_type: requiredText(settings.objective_v2_type, 'Snapchat campaign objective', 80) },
    regulations: { restricted_delivery_signals: true },
  };
}

function squadBody(settings: Record<string, unknown>, campaignId: string, name: string, micro: number, times: { start: string; end: string }): Record<string, unknown> {
  unsupportedTargeting(settings);
  if (settings.ad_squad_type !== 'SNAP_ADS') throw new Error('Only SNAP_ADS creation is covered by the reviewed Snapchat spec.');
  if ((settings.placement_config ?? 'AUTOMATIC') !== 'AUTOMATIC') {
    // SPEC GAP: custom position objects are absent from docs/marketing/platforms/snapchat.md §3.6.
    throw new Error('Custom Snapchat placements are blocked until their request shape is documented.');
  }
  if (settings.brand_safety_inventory && settings.brand_safety_inventory !== 'LIMITED_INVENTORY') {
    throw new Error('Only LIMITED_INVENTORY is covered by the reviewed Snapchat ad-squad example.');
  }
  const countries = stringArray(settings.country_code, 'Snapchat country codes').map(country => country.toLowerCase());
  if (countries.some(country => !/^[a-z]{2}$/.test(country))) throw new Error('Snapchat country codes must be two-letter lowercase ISO codes.');
  const minAge = settings.min_age === undefined || settings.min_age === '' ? undefined : Number(settings.min_age);
  if (minAge !== undefined && (!Number.isInteger(minAge) || minAge < 13)) throw new Error('Snapchat minimum age must be an integer of at least 13.');
  return {
    name: optionalText(settings.ad_squad_name, 'Snapchat ad-squad name', 375) ?? `${name} — مجموعة`,
    status: 'PAUSED',
    campaign_id: campaignId,
    type: 'SNAP_ADS',
    targeting: {
      regulated_content: false,
      ...(minAge !== undefined ? { demographics: [{ min_age: String(minAge) }] } : {}),
      geos: countries.map(country_code => ({ country_code })),
      ...(typeof settings.enable_targeting_expansion === 'boolean' ? { enable_targeting_expansion: settings.enable_targeting_expansion } : {}),
    },
    placement_v2: { config: 'AUTOMATIC' },
    billing_event: 'IMPRESSION',
    bid_micro: sarToMicroUnits(String(settings.bid_micro ?? '')),
    bid_strategy: requiredText(settings.bid_strategy, 'Snapchat bid strategy', 60),
    delivery_constraint: 'LIFETIME_BUDGET',
    lifetime_budget_micro: micro,
    start_time: times.start,
    end_time: times.end,
    optimization_goal: requiredText(settings.optimization_goal, 'Snapchat optimization goal', 80),
    pacing_type: optionalText(settings.pacing_type, 'Snapchat pacing', 40) ?? 'STANDARD',
    brand_safety_config: { inventory_option: 'LIMITED_INVENTORY' },
  };
}

function creativeBody(settings: Record<string, unknown>, adAccountId: string, name: string): Record<string, unknown> {
  if (settings.creative_type !== 'WEB_VIEW') {
    // SPEC GAP: only WEB_VIEW is field-by-field in docs/marketing/platforms/snapchat.md §3.7.
    throw new Error('Only WEB_VIEW creative creation is covered by the reviewed Snapchat spec.');
  }
  return {
    ad_account_id: adAccountId,
    top_snap_media_id: requiredText(settings.top_snap_media_id, 'Snapchat uploaded media id', 100),
    name: optionalText(settings.creative_name, 'Snapchat creative name', 375) ?? `${name} — إعلان`,
    type: 'WEB_VIEW',
    shareable: true,
    call_to_action: requiredText(settings.call_to_action, 'Snapchat call to action', 60),
    headline: requiredText(settings.headline, 'Snapchat headline', 34),
    profile_properties: { profile_id: safeExternalId(requiredText(settings.profile_id, 'Snapchat Public Profile id', 100), 'Snapchat Public Profile id') },
    web_view_properties: { url: httpsUrl(settings.url, 'Snapchat landing page') },
  };
}

export function createSnapchatAdsAdapter(options: SnapchatAdsAdapterOptions = {}): AdsAdapter {
  const transport = options.transport ?? defaultDirectTransport;
  const resolve = options.resolveAccount ?? ((id: string, ctx: AdsAdapterContext) => registryAdAccount('snapchat', id, ctx));
  const throttle = options.throttle ?? sharedThrottle;
  const store = options.store;
  const now = options.now ?? Date.now;
  const enabled = options.enabled ?? (() => adPlatformEnabled('snapchat', 'ads'));

  function objectStore(ctx: AdsAdapterContext): AdObjectStore {
    return store ?? supabaseAdObjectStore(ctx.db);
  }

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('snapchat', operation);
  }

  async function call(
    account: DirectAdAccount,
    ctx: AdsAdapterContext,
    method: DirectTransportRequest['method'],
    path: string,
    body?: Record<string, unknown>,
    query?: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const url = new URL(`https://adsapi.snapchat.com${path}`);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const permit = options.permit ?? ((candidate: URL, requestMethod: string, externalId: string) => permitsAdPlatform(candidate, requestMethod, {
      operation: 'ads', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db)),
    }));
    if (!await permit(url, method, account.externalId)) throw new Error('Snapchat egress was refused for this registered account and reviewed path.');
    await throttle(account.token);
    let response;
    try {
      response = await transport({ method, url: url.origin + url.pathname, token: account.token, auth: 'bearer', ...(body ? { body } : {}), ...(query ? { query } : {}) });
    } catch {
      throw new SnapchatProviderError(true, 'Snapchat did not give a clear answer; reconcile the existing request before any retry.');
    }
    const result = responseRecord(response);
    if (response.status >= 500 || response.status === 429 || response.body === null) {
      throw new SnapchatProviderError(true, 'Snapchat did not confirm the outcome; no second create will be sent.');
    }
    const requestStatus = typeof result.request_status === 'string' ? result.request_status.toUpperCase() : '';
    if (response.status < 200 || response.status >= 300 || requestStatus === 'ERROR') {
      throw new SnapchatProviderError(false, 'Snapchat refused the request. Review the account, creative and lifetime budget.');
    }
    return result;
  }

  async function createStep(
    input: AdObjectAttempt,
    ctx: AdsAdapterContext,
    account: DirectAdAccount,
    path: string,
    wrapper: string,
    singular: string,
    value: Record<string, unknown>,
  ): Promise<CreateStepResult> {
    const objects = objectStore(ctx);
    const claimed = await objects.claim(input);
    if (!claimed.fresh) {
      if (claimed.object.external_id && claimed.object.status === 'PAUSED') return { state: 'confirmed', id: claimed.object.external_id };
      return {
        state: claimed.object.status === 'refused' ? 'failed' : 'unknown',
        ...(claimed.object.external_id ? { id: claimed.object.external_id } : {}),
        detail: 'This Snapchat request was already attempted. It will not be created again without reconciliation.',
      };
    }
    try {
      const response = await call(account, ctx, 'POST', path, { [wrapper]: [value] });
      const created = oneObject(response, wrapper, singular);
      const id = objectId(created, `Snapchat ${singular} id`);
      const status = typeof created.status === 'string' ? created.status : '';
      await objects.update(input.requestKey, { external_id: id, status: status || 'uncertain' });
      if (status !== 'PAUSED') return { state: 'unknown', id, detail: 'Snapchat did not confirm PAUSED status. Pause the returned object manually before any activation.' };
      return { state: 'confirmed', id };
    } catch (error) {
      const unclear = !(error instanceof SnapchatProviderError) || error.unclear;
      try { await objects.update(input.requestKey, { status: unclear ? 'uncertain' : 'refused' }); } catch { /* reconciliation remains mandatory */ }
      return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'Snapchat creation could not be confirmed.' };
    }
  }

  async function createAd(
    input: AdObjectAttempt,
    ctx: AdsAdapterContext,
    account: DirectAdAccount,
    squadId: string,
    settings: Record<string, unknown>,
    name: string,
  ): Promise<CreateStepResult> {
    const objects = objectStore(ctx);
    const claimed = await objects.claim(input);
    let creativeId = claimed.object.creative_external_id;
    if (!claimed.fresh) {
      if (claimed.object.external_id && claimed.object.status === 'PAUSED') return { state: 'confirmed', id: claimed.object.external_id };
      if (claimed.object.status !== 'CREATIVE_CREATED' || !creativeId) {
        return { state: claimed.object.status === 'refused' ? 'failed' : 'unknown', detail: 'This Snapchat ad or creative was already attempted. It will not be created again without reconciliation.' };
      }
    }
    try {
      if (!creativeId) {
        const creativeResponse = await call(account, ctx, 'POST', `/v1/adaccounts/${account.externalId}/creatives`, {
          creatives: [creativeBody(settings, account.externalId, name)],
        });
        creativeId = objectId(oneObject(creativeResponse, 'creatives', 'creative'), 'Snapchat creative id');
        await objects.update(input.requestKey, { creative_external_id: creativeId, status: 'CREATIVE_CREATED' });
      }
      await objects.update(input.requestKey, { status: 'ad_attempted' });
      const response = await call(account, ctx, 'POST', `/v1/adsquads/${squadId}/ads`, {
        ads: [{
          ad_squad_id: squadId,
          creative_id: creativeId,
          name: optionalText(settings.ad_name, 'Snapchat ad name', 375) ?? `${name} — إعلان`,
          type: 'REMOTE_WEBPAGE',
          status: 'PAUSED',
        }],
      });
      const created = oneObject(response, 'ads', 'ad');
      const id = objectId(created, 'Snapchat ad id');
      const status = typeof created.status === 'string' ? created.status : '';
      await objects.update(input.requestKey, { external_id: id, status: status || 'uncertain' });
      if (status !== 'PAUSED') return { state: 'unknown', id, detail: 'Snapchat did not confirm PAUSED status for the ad.' };
      return { state: 'confirmed', id };
    } catch (error) {
      const unclear = !(error instanceof SnapchatProviderError) || error.unclear;
      const checkpoint = creativeId
        ? { creative_external_id: creativeId, status: 'ad_attempted' }
        : { status: unclear ? 'uncertain' : 'refused' };
      try { await objects.update(input.requestKey, checkpoint); } catch { /* reconciliation remains mandatory */ }
      return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'Snapchat ad creation could not be confirmed.' };
    }
  }

  /** Money paths need SAR; reading a test account's numbers accepts the currency it was created in. */
  async function campaignObject(id: string, ctx: AdsAdapterContext, money = true): Promise<AdPlatformObject> {
    safeExternalId(id, 'Snapchat campaign id');
    const object = await objectStore(ctx).findExternal('snapchat', 'campaign', id);
    const currencyOk = money ? object?.currency === 'SAR' : typeof object?.currency === 'string' && /^[A-Z]{3}$/.test(object.currency);
    if (!object?.parent || !currencyOk || object.lifetime_budget === null) throw new Error('The Snapchat campaign must be reconciled with its durable account, SAR currency and lifetime budget.');
    return object;
  }

  async function currentCampaign(id: string, ctx: AdsAdapterContext, account: DirectAdAccount): Promise<Record<string, unknown>> {
    const response = await call(account, ctx, 'GET', `/v1/campaigns/${id}`);
    return oneObject(response, 'campaigns', 'campaign');
  }

  async function updateCampaign(id: string, ctx: AdsAdapterContext, patch: Record<string, unknown>): Promise<{ state: 'confirmed' | 'unknown'; changeId?: string; detail?: string }> {
    const object = await campaignObject(id, ctx);
    const account = await resolve(object.parent!, ctx);
    try {
      const current = await currentCampaign(id, ctx, account);
      const response = await call(account, ctx, 'PUT', `/v1/adaccounts/${account.externalId}/campaigns`, {
        campaigns: [{ ...current, id, ad_account_id: account.externalId, ...patch }],
      });
      const updated = oneObject(response, 'campaigns', 'campaign');
      if (patch.status && updated.status !== patch.status) throw new SnapchatProviderError(true, 'Snapchat did not confirm the requested campaign status.');
      if (patch.lifetime_spend_cap_micro !== undefined && Number(updated.lifetime_spend_cap_micro) !== Number(patch.lifetime_spend_cap_micro)) {
        throw new SnapchatProviderError(true, 'Snapchat did not confirm the lifetime budget.');
      }
      return { state: 'confirmed', changeId: typeof response.request_id === 'string' ? response.request_id : undefined };
    } catch (error) {
      return { state: 'unknown', detail: error instanceof Error ? error.message : 'Snapchat campaign update could not be confirmed.' };
    }
  }

  async function readDelivery(id: string, ctx: AdsAdapterContext) {
    const chain = await campaignChain('snapchat', id, ctx, objectStore(ctx));
    const account = await resolve(chain[0]!.parent!, ctx);
    const components = [];
    for (const row of chain) {
      const collection = row.kind === 'campaign' ? 'campaigns' : row.kind === 'ad_group' ? 'adsquads' : 'ads';
      const entity = row.kind === 'campaign' ? 'campaign' : row.kind === 'ad_group' ? 'adsquad' : 'ad';
      const current = oneObject(await call(account, ctx, 'GET', `/v1/${collection}/${row.external_id}`), collection, entity);
      if (current.id !== row.external_id || (row.kind === 'campaign' && current.ad_account_id !== account.externalId)
        || (row.kind === 'ad_group' && current.campaign_id !== id) || (row.kind === 'ad' && current.ad_squad_id !== row.parent)
        || !['ACTIVE','PAUSED'].includes(String(current.status))) throw new Error('campaign_delivery_unavailable');
      if (row.kind === 'campaign' || row.kind === 'ad_group') {
        const actual = row.kind === 'campaign' ? current.lifetime_spend_cap_micro : current.lifetime_budget_micro;
        if (Number(actual) !== Math.round(Number(chain[0]!.lifetime_budget) * 1e6)) throw new Error('campaign_budget_changed');
        if (!chain[0]!.ends_at || Date.parse(String(current.end_time)) !== Date.parse(chain[0]!.ends_at)) throw new Error('campaign_schedule_changed');
      }
      components.push({ kind: row.kind, externalId: row.external_id!, status: String(current.status) });
    }
    for (const [index,row] of chain.entries()) if(row.kind!=='campaign'||!['ending','ENDED'].includes(row.status)) await objectStore(ctx).update(row.request_key,{status:components[index]!.status});
    return deliveryState(components, 'ACTIVE', 'PAUSED');
  }
  async function enableChain(id: string, ctx: AdsAdapterContext) {
    const chain = await campaignChain('snapchat', id, ctx, objectStore(ctx));
    const account = await resolve(chain[0]!.parent!, ctx);
    try {
      for (const row of [...chain.slice(1).reverse(), chain[0]!]) {
        const collection = row.kind === 'campaign' ? 'campaigns' : row.kind === 'ad_group' ? 'adsquads' : 'ads';
        const entity = row.kind === 'campaign' ? 'campaign' : row.kind === 'ad_group' ? 'adsquad' : 'ad';
        const current = oneObject(await call(account, ctx, 'GET', `/v1/${collection}/${row.external_id}`), collection, entity);
        const path = row.kind === 'campaign' ? `/v1/adaccounts/${account.externalId}/campaigns`
          : row.kind === 'ad_group' ? `/v1/campaigns/${id}/adsquads` : `/v1/adsquads/${row.parent}/ads`;
        await objectStore(ctx).update(row.request_key, { status: 'enable_unclear' });
        const updated = oneObject(await call(account, ctx, 'PUT', path, { [collection]: [{ ...current, status: 'ACTIVE' }] }), collection, entity);
        if (updated.id !== row.external_id || updated.status !== 'ACTIVE') throw new Error('enable_unconfirmed');
      }
      const observed = await readDelivery(id, ctx);
      return { state: observed.status === 'active' ? 'confirmed' as const : 'unknown' as const };
    } catch { return { state: 'unknown' as const, detail: 'Recheck the complete campaign before another action. The wallet hold is kept.' }; }
  }
  async function protectAccount(accountId: string, ctx: AdsAdapterContext, stopAll = false) {
    const account = await resolve(accountId, ctx);
    const own = await ctx.db.from('app_ad_platform_objects').select('external_id').eq('platform','snapchat').eq('kind','campaign').eq('parent',accountId);
    if (own.error) throw new Error('account_read_failed');
    const held = await ctx.db.from('app_ad_holds').select('external_campaign_id').eq('platform','snapchat').eq('status','open');
    if (held.error) throw new Error('hold_unavailable');
    const funded = new Set((held.data ?? []).map(row => row.external_campaign_id));
    const ownIds = new Set((own.data ?? []).map(row => row.external_id).filter(id => funded.has(id)));
    let cursor: string | undefined;
    const seen = new Set<string>();
    const toPause = new Map<string, Record<string, unknown>>();
    do {
      const response = await call(account, ctx, 'GET', `/v1/adaccounts/${accountId}/campaigns`, undefined, { limit: '100', ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(response.campaigns)) throw new Error('outside_spend_unavailable');
      for (const value of response.campaigns) {
        const item = record(record(value).campaign), externalId = String(item.id ?? '');
        safeExternalId(externalId);
        if (item.ad_account_id !== accountId) throw new Error('outside_spend_unavailable');
        if (!item.deleted && !['ACTIVE','PAUSED'].includes(String(item.status))) throw new Error('outside_spend_unavailable');
        if (item.status !== 'ACTIVE' || (!stopAll && ownIds.has(externalId))) continue;
        toPause.set(externalId, item);
      }
      const next = record(response.paging).next_link;
      if (next === undefined || next === null || next === '') { cursor = undefined; }
      else {
        const url = new URL(String(next));
        if (url.origin !== 'https://adsapi.snapchat.com' || url.pathname !== `/v1/adaccounts/${accountId}/campaigns`) throw new Error('outside_spend_unavailable');
        const nextCursor = url.searchParams.get('cursor');
        if (!nextCursor || seen.has(nextCursor) || seen.size >= 10000) throw new Error('outside_spend_unavailable');
        seen.add(nextCursor); cursor = nextCursor;
      }
    } while (cursor);
    for (const [externalId, item] of toPause) {
        const updated = oneObject(await call(account, ctx, 'PUT', `/v1/adaccounts/${accountId}/campaigns`, { campaigns: [{ ...item, status: 'PAUSED' }] }), 'campaigns','campaign');
        if (updated.id !== externalId || updated.status !== 'PAUSED') throw new Error('outside_pause_unconfirmed');
    }
  }

  async function spend(id: string, range: { from: string; to: string }, ctx: AdsAdapterContext): Promise<AdsSpendRow[]> {
    checkedRange(range, 365);
    const object = await campaignObject(id, ctx, false);
    const currency = object.currency!;
    const account = await resolve(object.parent!, ctx);
    const latest = Date.parse(`${range.to}T00:00:00Z`);
    const requestedFrom = Date.parse(`${range.from}T00:00:00Z`);
    const from = new Date(Math.min(requestedFrom, latest - 2 * 86_400_000)).toISOString().slice(0, 10);
    if (!account.timezone) throw new Error('account_timezone_unavailable');
    const endExclusive = reportMidnight(reportNextDay(range.to, 1), account.timezone);
    const response = await call(account, ctx, 'GET', `/v1/campaigns/${id}/stats`, undefined, {
      granularity: 'DAY',
      start_time: reportMidnight(from, account.timezone),
      end_time: endExclusive,
      fields: 'impressions,swipes,spend',
      limit: '200',
      omit_empty: 'false',
    });
    const entries = response.timeseries_stats;
    if (!Array.isArray(entries)) throw new Error('Snapchat returned an invalid stats response.');
    const rows: AdsSpendRow[] = [];
    for (const entry of entries) {
      const container = record(record(entry).timeseries_stat);
      const series = Array.isArray(container.timeseries) ? container.timeseries : [];
      for (const point of series) {
        const item = record(point);
        const stamp = requiredText(item.start_time, 'Snapchat stats day', 40);
        if (!Number.isFinite(Date.parse(stamp))) throw new Error('Snapchat returned an invalid stats day.');
        const stats = record(item.stats);
        rows.push({
          day: reportDay(Date.parse(stamp), account.timezone),
          spend: microUnitsToSar(nonNegativeInteger(stats.spend, 'Snapchat spend micros')),
          impressions: nonNegativeInteger(stats.impressions, 'Snapchat impressions'),
          clicks: nonNegativeInteger(stats.swipes, 'Snapchat swipes'),
          currency,
        });
      }
    }
    return rows.sort((a, b) => a.day.localeCompare(b.day));
  }

  return {
    platform: 'snapchat',
    async createPaused(campaign, ctx): Promise<AdsCreateResult> {
      assertEnabled('createPaused');
      const reference = referenceOf(campaign);
      const settings = campaign.settings ?? {};
      const currency = draftCurrency(settings);
      const { sar, micro } = budgetOf(settings);
      if (sar < 20) throw new Error('Snapchat campaign lifetime caps must be at least 20.00 in the account currency (20,000,000 micro).');
      const name = requiredText(campaign.name, 'Snapchat campaign name', 375);
      const id = accountId(settings);
      const times = schedule(settings);
      squadBody(settings, 'pending-campaign', name, micro, times);
      creativeBody(settings, id, name);
      const account = await resolve(id, ctx);
      const profileId = safeExternalId(requiredText(settings.profile_id, 'Snapchat Public Profile id', 100), 'Snapchat Public Profile id');
      const profilePermitted = options.permitProfile
        ? await options.permitProfile(profileId, ctx)
        : await permitsSocialAccount('snapchat', profileId, createSocialConnectionRequest(ctx.db));
      if (!profilePermitted) throw new Error('The Snapchat Public Profile is not registered.');
      const campaignStep = await createStep({
        platform: 'snapchat', kind: 'campaign', parent: id, campaignRef: reference, requestKey: requestKey(reference, 'campaign'),
        currency, lifetimeBudget: sar, endsAt: times.end,
      }, ctx, account, `/v1/adaccounts/${id}/campaigns`, 'campaigns', 'campaign', campaignBody(settings, id, name, micro, times));
      if (campaignStep.state !== 'confirmed' || !campaignStep.id) return { state: campaignStep.state, ...(campaignStep.id ? { externalCampaignId: campaignStep.id } : {}), ...(campaignStep.detail ? { detail: campaignStep.detail } : {}) };
      const squadStep = await createStep({
        platform: 'snapchat', kind: 'ad_group', parent: campaignStep.id, campaignRef: reference,
        requestKey: requestKey(reference, 'ad_group'), currency, lifetimeBudget: sar,
      }, ctx, account, `/v1/campaigns/${campaignStep.id}/adsquads`, 'adsquads', 'adsquad', squadBody(settings, campaignStep.id, name, micro, times));
      if (squadStep.state !== 'confirmed' || !squadStep.id) return { state: squadStep.state, externalCampaignId: campaignStep.id, ...(squadStep.detail ? { detail: squadStep.detail } : {}) };
      const adStep = await createAd({
        platform: 'snapchat', kind: 'ad', parent: squadStep.id, campaignRef: reference,
        requestKey: requestKey(reference, 'ad'), currency, lifetimeBudget: sar,
      }, ctx, account, squadStep.id, settings, name);
      return { state: adStep.state, externalCampaignId: campaignStep.id, ...(adStep.detail ? { detail: adStep.detail } : {}) };
    },
    readDelivery, protectAccount,
    async activate(id, ctx) {
      assertEnabled('activate');
      if (!(options.activationEnabled ?? snapchatActivationEnabled)() || !options.beforeActivate) throw new AdapterNotEnabled('snapchat','activate');
      const delivery = await readDelivery(id,ctx);
      if (!delivery.complete || delivery.status !== 'paused') throw new Error('campaign_state_unclear');
      const object = await campaignObject(id, ctx);
      const account = await resolve(object.parent!, ctx);
      const billing = options.beforeActivate ?? (input => billBeforeActivate(ctx.db, input));
      await billing({
        platform: 'snapchat', campaignRef: object.campaign_ref, lifetimeBudgetSar: Number(object.lifetime_budget),
        subject: { kind: 'campaign', subjectRef: object.campaign_ref, platform: 'snapchat' },
        externalCampaignId: id, connectionMode: account.mode,
      });
      return enableChain(id, ctx);
    },
    async pause(id, ctx) {
      assertEnabled('pause');
      return updateCampaign(id, ctx, { status: 'PAUSED' });
    },
    async setLifetimeBudget(id, amountSar, ctx) {
      assertEnabled('setLifetimeBudget');
      const micro = sarToMicroUnits(amountSar);
      const object = await campaignObject(id, ctx);
      const previous = Number(object.lifetime_budget);
      if (microUnitsToSar(micro) <= previous) {
        if (microUnitsToSar(micro) === previous) return { state: 'confirmed' };
        throw new Error('Snapchat lifetime budget decreases require a reviewed hold-release flow.');
      }
      const account = await resolve(object.parent!, ctx);
      const billing = options.beforeBudgetIncrease ?? (input => billBeforeBudgetIncrease(ctx.db, input));
      await billing({
        platform: 'snapchat', campaignRef: object.campaign_ref, lifetimeBudgetSar: microUnitsToSar(micro),
        previousLifetimeBudgetSar: previous,
        subject: { kind: 'campaign', subjectRef: object.campaign_ref, platform: 'snapchat' },
        externalCampaignId: id, connectionMode: account.mode,
      });
      const result = await updateCampaign(id, ctx, { lifetime_spend_cap_micro: micro });
      if (result.state === 'confirmed') await objectStore(ctx).update(object.request_key, { lifetime_budget: microUnitsToSar(micro) });
      return result;
    },
    async readSpend(id, range, ctx) {
      assertEnabled('readSpend');
      return spend(id, range, ctx);
    },
    async readInsights(id, ctx) {
      assertEnabled('readInsights');
      const object = await campaignObject(id, ctx, false);
      const account = await resolve(object.parent!, ctx);
      if (!account.timezone) throw new Error('account_timezone_unavailable');
      const to = reportDay(now(), account.timezone);
      const rows = await spend(id, { from: to, to }, ctx);
      return { externalCampaignId: id, currency: rows[0]?.currency ?? 'SAR', rows: rows.map(row => ({ ...row })) };
    },
  };
}

export const snapchatAdsAdapter = createSnapchatAdsAdapter();
