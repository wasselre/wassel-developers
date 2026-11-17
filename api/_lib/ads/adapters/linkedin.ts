// Platform contract: docs/marketing/platforms/linkedin.md, "Ads writes" (Marketing API 202610). Built to the
// published spec with fakes only, not observed live. Off unless config/linkedin-ads-wassel-pays.json and its
// environment switches are on. Every create step is checkpointed in app_ad_platform_objects before it is sent,
// so an unclear answer never authorizes a second create.
import { LINKEDIN_ANALYTICS_FIELDS, linkedinCampaignsEnabled } from '../../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { AdapterNotEnabled, type AdsAdapter, type AdsAdapterContext, type AdsCampaign, type AdsCreateResult, type AdsSpendRow } from './types.js';
import { checkedRange, requiredText, sarNumber } from './direct.js';
import { supabaseAdObjectStore, type AdObjectStore, type AdPlatformObject } from './objects.js';
import { chosenAccountPermit, chosenLinkedinAccount, clientToken, requireChosenLinkedinAccount, type ChosenLinkedinAccount } from '../../linkedinAds/account.js';
import {
  accountUrn, analyticsDay, count, dateRange, encodedList, LINKEDIN_API, linkedinSend, linkedinTransport, localCost,
  LinkedinProviderError, pivotCampaign, record, type LinkedinPermit, type LinkedinTransport,
} from '../../linkedinAds/transport.js';
import { wasselLinkedinAccount, wasselPermit, type LinkedinAccount } from '../../linkedinAds/wasselAccess.js';
import { pauseLinkedinCampaignsWithWassel, type WasselPauseResult } from '../../linkedinAds/wasselPause.js';

export type LinkedinStatusResult =
  | { state: 'confirmed'; status: 'PAUSED' | 'ENABLED'; linkedinStatus?: string; detail?: string }
  | { state: 'failed' | 'unknown'; detail?: string };

export interface LinkedinAdsAdapter extends AdsAdapter {
  changeStatus(id: string, ctx: AdsAdapterContext, status: 'PAUSED' | 'ENABLED'): Promise<LinkedinStatusResult>;
  readStatus(id: string, ctx: AdsAdapterContext): Promise<LinkedinStatusResult>;
}

export interface LinkedinAdsAdapterOptions {
  enabled?: () => boolean;
  transport?: LinkedinTransport;
  resolveAccount?: (accountId: string, ctx: AdsAdapterContext) => Promise<LinkedinAccount>;
  resolveWasselAccount?: (accountId: string, ctx: AdsAdapterContext) => Promise<LinkedinAccount>;
  permit?: LinkedinPermit;
  wasselPermit?: LinkedinPermit;
  wasselPause?: typeof pauseLinkedinCampaignsWithWassel;
  store?: AdObjectStore;
  chosenAccount?: (ctx: AdsAdapterContext) => Promise<ChosenLinkedinAccount | null>;
}

export async function registryLinkedinAccount(accountId: string, ctx: AdsAdapterContext): Promise<LinkedinAccount> {
  const chosen = requireChosenLinkedinAccount(await chosenLinkedinAccount(ctx.db));
  if (chosen.adAccountId !== accountId) throw new Error('The LinkedIn ad account is not the chosen campaign account.');
  return { externalId: accountId, token: await clientToken(ctx.db, chosen), mode: 'client_owned' };
}

/** Supported LinkedIn locales (shared/references/reference-tables/language-codes): en_US and ar_AE. */
export const LINKEDIN_LOCALES = { ar: { country: 'AE', language: 'ar' }, en: { country: 'US', language: 'en' } } as const;

function campaignRef(campaign: AdsCampaign): string {
  const value = requiredText(campaign.campaignRef, 'A local campaign reference', 80);
  if (!/^[A-Za-z0-9:_-]+$/.test(value)) throw new Error('The LinkedIn campaign reference contains unsupported characters.');
  return value;
}

/** LinkedIn names may not exceed 200 bytes in UTF-8 (campaign groups schema). */
export function byteLimited(value: string, bytes = 200): string {
  const encoder = new TextEncoder();
  let result = '';
  for (const char of value) {
    if (encoder.encode(result + char).length > bytes) break;
    result += char;
  }
  return result;
}

function amount(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

export interface LinkedinCreateSettings {
  accountId: string;
  /** Checkpoint generation: 0 for the first create of a Wassel campaign, then 1, 2… after a refusal or an end. */
  attempt: number;
  budget: number;
  start: number;
  end: number;
  endsAt: string;
  locale: { country: string; language: string };
  locations: string[];
  postUrn: string;
}

function createSettings(settings: Record<string, unknown>): LinkedinCreateSettings {
  const accountId = requiredText(settings.ad_account_id, 'LinkedIn ad account id', 20);
  if (!/^\d{1,20}$/.test(accountId)) throw new Error('LinkedIn ad account ids are numeric.');
  if (settings.currency !== 'SAR') throw new Error('Wallet-funded LinkedIn campaigns need an ad account in SAR.');
  const budget = sarNumber(settings.lifetime_budget);
  if (Math.abs(Math.round(budget * 100) - budget * 100) > 0.000001) throw new Error('The LinkedIn budget has at most two decimals.');
  const start = Number(settings.start_ms), end = Number(settings.end_ms);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= start) throw new Error('The LinkedIn run schedule is invalid.');
  const locale = settings.locale === 'ar' ? LINKEDIN_LOCALES.ar : settings.locale === 'en' ? LINKEDIN_LOCALES.en : null;
  if (!locale) throw new Error('The LinkedIn campaign language is ar or en.');
  const locations = Array.isArray(settings.location_urns) ? settings.location_urns : [];
  if (!locations.length || locations.length > 10 || locations.some(value => typeof value !== 'string' || !/^urn:li:geo:\d{1,20}$/.test(value))) {
    throw new Error('Choose 1 to 10 LinkedIn locations.');
  }
  const postUrn = typeof settings.post_urn === 'string' ? settings.post_urn : '';
  if (!/^urn:li:(?:share|ugcPost):\d{1,30}$/.test(postUrn)) throw new Error('A LinkedIn Page post is required.');
  const attempt = settings.attempt === undefined ? 0 : Number(settings.attempt);
  if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt > 999) throw new Error('The LinkedIn create attempt is invalid.');
  return { accountId, attempt, budget, start, end, endsAt: new Date(end).toISOString(), locale, locations: [...new Set(locations as string[])], postUrn };
}

/** Campaign group: the documented create sample's fields, ACTIVE so DRAFT campaigns may sit in it; it caps total spend. */
export function campaignGroupBody(name: string, input: LinkedinCreateSettings): Record<string, unknown> {
  return {
    elements: [{
      account: accountUrn(input.accountId),
      name: byteLimited(name),
      runSchedule: { end: input.end, start: input.start },
      status: 'ACTIVE',
      totalBudget: { amount: amount(input.budget), currencyCode: 'SAR' },
    }],
  };
}

/** Campaign: created DRAFT ("not eligible for serving"), total budget with a fixed schedule and lifetime pacing. */
export function campaignBody(name: string, groupId: string, input: LinkedinCreateSettings): Record<string, unknown> {
  return {
    account: accountUrn(input.accountId),
    campaignGroup: `urn:li:sponsoredCampaignGroup:${groupId}`,
    audienceExpansionEnabled: false,
    costType: 'CPC',
    creativeSelection: 'OPTIMIZED',
    locale: input.locale,
    name: byteLimited(name),
    offsiteDeliveryEnabled: false,
    optimizationTargetType: 'MAX_CLICK',
    pacingStrategy: 'LIFETIME',
    politicalIntent: 'NOT_POLITICAL',
    runSchedule: { end: input.end, start: input.start },
    status: 'DRAFT',
    targetingCriteria: { include: { and: [{ or: { 'urn:li:adTargetingFacet:locations': input.locations } }] } },
    totalBudget: { amount: amount(input.budget), currencyCode: 'SAR' },
    type: 'SPONSORED_UPDATES',
    unitCost: { amount: '0', currencyCode: 'SAR' },
  };
}

/** Creative: sponsors an existing Page post, DRAFT, so review starts only at turn-on. */
export function creativeBody(campaignId: string, postUrn: string): Record<string, unknown> {
  return { elements: [{ content: { reference: postUrn }, campaign: `urn:li:sponsoredCampaign:${campaignId}`, intendedStatus: 'DRAFT' }] };
}

/** BATCH_CREATE answers `{elements:[{status:201,id}]}`; anything else is unclear. */
function batchCreatedId(body: unknown, pattern: RegExp): string {
  const elements = record(body).elements;
  const first = Array.isArray(elements) && elements.length === 1 ? record(elements[0]) : null;
  if (!first || first.status !== 201 || typeof first.id !== 'string' || !pattern.test(first.id)) {
    if (first && typeof first.status === 'number' && first.status >= 400 && first.status < 500) throw new LinkedinProviderError(false, 'LinkedIn refused the create.');
    throw new LinkedinProviderError(true, 'LinkedIn did not return the created id. Reconcile before any retry.');
  }
  return first.id.match(pattern)![1]!;
}

/** Durable request keys of one create attempt; attempt 0 keeps the first release's keys. */
export function linkedinRequestKeys(reference: string, attempt: number) {
  const prefix = attempt > 0 ? `linkedin:${reference}:a${attempt}` : `linkedin:${reference}`;
  return { group: `${prefix}:campaign_group`, campaign: `${prefix}:campaign`, creative: `${prefix}:creative` };
}

type StepResult = { id: string } | { state: 'unknown' | 'failed'; detail: string };

export function createLinkedinAdsAdapter(options: LinkedinAdsAdapterOptions = {}): LinkedinAdsAdapter {
  const enabled = options.enabled ?? (() => linkedinCampaignsEnabled());
  const transport = options.transport ?? linkedinTransport;
  const resolve = options.resolveAccount ?? registryLinkedinAccount;
  const resolveWassel = options.resolveWasselAccount ?? ((id: string, ctx: AdsAdapterContext) => wasselLinkedinAccount(ctx.db, id));
  const chosenAccount = options.chosenAccount ?? (ctx => chosenLinkedinAccount(ctx.db));

  const objects = (ctx: AdsAdapterContext): AdObjectStore => options.store ?? supabaseAdObjectStore(ctx.db);
  const assertEnabled = (operation: string) => { if (!enabled()) throw new AdapterNotEnabled('linkedin', operation); };
  const permitFor = (account: LinkedinAccount, ctx: AdsAdapterContext): LinkedinPermit => account.wassel
    ? options.wasselPermit ?? wasselPermit(ctx.db)
    : options.permit ?? chosenAccountPermit(ctx.db);

  async function resolveForReadOrPause(accountId: string, ctx: AdsAdapterContext): Promise<LinkedinAccount> {
    try { return await resolve(accountId, ctx); }
    catch { return resolveWassel(accountId, ctx); }
  }

  async function campaignObject(id: string, ctx: AdsAdapterContext): Promise<AdPlatformObject> {
    if (!/^\d{1,20}$/.test(id)) throw new Error('LinkedIn campaign ids are numeric.');
    const object = await objects(ctx).findExternal('linkedin', 'campaign', id);
    if (!object?.parent || object.currency !== 'SAR' || object.lifetime_budget === null) throw new Error('The LinkedIn campaign needs its durable ad account, SAR currency and lifetime budget.');
    return object;
  }

  async function update(account: LinkedinAccount, ctx: AdsAdapterContext, path: string, body: Record<string, unknown>): Promise<void> {
    await linkedinSend(transport, permitFor(account, ctx), {
      method: 'POST', url: `${LINKEDIN_API}${path}`, token: account.token, restliMethod: 'PARTIAL_UPDATE', body,
    }, account.externalId);
  }

  async function readStatus(id: string, ctx: AdsAdapterContext): Promise<LinkedinStatusResult> {
    assertEnabled('readStatus');
    const object = await campaignObject(id, ctx);
    try {
      const account = await resolveForReadOrPause(object.parent!, ctx);
      const response = await linkedinSend(transport, permitFor(account, ctx), {
        method: 'GET', url: `${LINKEDIN_API}/adAccounts/${object.parent}/adCampaigns/${id}`, token: account.token,
      }, account.externalId);
      const campaign = record(response.body);
      if (String(campaign.id ?? '') !== id || typeof campaign.status !== 'string') return { state: 'unknown', detail: 'LinkedIn did not return this campaign.' };
      const linkedinStatus = campaign.status;
      const status = linkedinStatus === 'ACTIVE' ? 'ENABLED' : linkedinStatus === 'PAUSED' || linkedinStatus === 'DRAFT' ? 'PAUSED' : null;
      if (!status) return { state: 'unknown', detail: 'LinkedIn returned no confirmed active, paused or draft state.' };
      await objects(ctx).update(object.request_key, { status: object.status === 'ending' || object.status === 'ENDED' ? object.status : status });
      return { state: 'confirmed', status, linkedinStatus };
    } catch (error) {
      return { state: 'unknown', detail: error instanceof Error ? error.message : 'LinkedIn campaign status could not be read.' };
    }
  }

  async function activateCreative(object: AdPlatformObject, account: LinkedinAccount, ctx: AdsAdapterContext): Promise<void> {
    if (!object.creative_external_id || !/^\d{1,20}$/.test(object.creative_external_id)) {
      throw new LinkedinProviderError(false, 'The LinkedIn campaign has no recorded creative.');
    }
    const creative = await objects(ctx).findExternal('linkedin', 'ad', object.creative_external_id);
    if (creative?.status === 'ACTIVE') return;
    await update(account, ctx, `/adAccounts/${object.parent}/creatives/${encodeURIComponent(`urn:li:sponsoredCreative:${object.creative_external_id}`)}`,
      { patch: { $set: { intendedStatus: 'ACTIVE' } } });
    if (creative) await objects(ctx).update(creative.request_key, { status: 'ACTIVE' });
  }

  async function changeStatus(id: string, ctx: AdsAdapterContext, status: 'PAUSED' | 'ENABLED'): Promise<LinkedinStatusResult> {
    assertEnabled(status === 'ENABLED' ? 'activate' : 'pause');
    const object = await campaignObject(id, ctx);
    if (status === 'ENABLED' && object.status === 'ENABLED') return { state: 'confirmed', status };
    if (status === 'ENABLED' && (object.status === 'enabling' || object.status === 'enable_unclear')) {
      return { state: 'unknown', detail: 'An earlier turn-on has no confirmed outcome. Reconcile it at LinkedIn; nothing was sent again.' };
    }
    if (status === 'ENABLED' && object.status !== 'PAUSED') return { state: 'unknown', detail: 'The durable campaign state does not permit a turn-on.' };
    if (status === 'PAUSED' && object.status === 'PAUSED') {
      // A campaign that never turned on is still DRAFT at LinkedIn: nothing to pause.
      const current = await readStatus(id, ctx);
      if (current.state === 'confirmed' && current.status === 'PAUSED') return current;
    }
    // Turning on never falls back to Wassel's token; pausing may.
    let account: LinkedinAccount;
    try { account = status === 'PAUSED' ? await resolveForReadOrPause(object.parent!, ctx) : await resolve(object.parent!, ctx); }
    catch (error) { return { state: 'unknown', detail: error instanceof Error ? error.message : 'No LinkedIn access for this account.' }; }
    if (status === 'ENABLED') await objects(ctx).update(object.request_key, { status: 'enabling' });
    try {
      if (status === 'PAUSED' && account.wassel) {
        const [paused]: WasselPauseResult[] = await (options.wasselPause ?? pauseLinkedinCampaignsWithWassel)(ctx.db, object.parent!, [id], {
          transport, resolveWasselAccount: async () => account, ...(options.wasselPermit ? { permit: options.wasselPermit } : {}),
        });
        if (paused?.state !== 'confirmed') throw new LinkedinProviderError(paused?.state !== 'failed', paused?.detail ?? 'LinkedIn did not confirm the pause.');
      } else {
        if (status === 'ENABLED') await activateCreative(object, account, ctx);
        await update(account, ctx, `/adAccounts/${object.parent}/adCampaigns/${id}`, { patch: { $set: { status: status === 'ENABLED' ? 'ACTIVE' : 'PAUSED' } } });
      }
    } catch (error) {
      const failed = error instanceof LinkedinProviderError && !error.unclear;
      const detail = error instanceof Error ? error.message : 'The LinkedIn campaign status could not be confirmed.';
      if (status === 'ENABLED') {
        try { await objects(ctx).update(object.request_key, { status: failed ? 'PAUSED' : 'enable_unclear' }); }
        catch {
          if (failed) { try { await objects(ctx).update(object.request_key, { status: 'enable_unclear' }); } catch { /* Keep the enabling checkpoint. */ } }
          return { state: 'unknown', detail: 'The LinkedIn answer could not be checkpointed; reconcile before any retry.' };
        }
      }
      return { state: failed ? 'failed' : 'unknown', detail };
    }
    try {
      await objects(ctx).update(object.request_key, { status: object.status === 'ending' || object.status === 'ENDED' ? object.status : status });
      return { state: 'confirmed', status };
    } catch {
      if (status === 'ENABLED') { try { await objects(ctx).update(object.request_key, { status: 'enable_unclear' }); } catch { /* Keep the enabling checkpoint. */ } }
      return { state: 'unknown', detail: 'LinkedIn answered, but the campaign state could not be checkpointed. Reconcile before any retry.' };
    }
  }

  async function spend(id: string, range: { from: string; to: string }, ctx: AdsAdapterContext): Promise<AdsSpendRow[]> {
    checkedRange(range, 365);
    const object = await campaignObject(id, ctx);
    const account = await resolveForReadOrPause(object.parent!, ctx);
    const url = `${LINKEDIN_API}/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY&dateRange=${dateRange(range.from, range.to)}`
      + `&campaigns=${encodedList(`urn:li:sponsoredCampaign:${id}`)}&fields=${LINKEDIN_ANALYTICS_FIELDS}`;
    const response = await linkedinSend(transport, permitFor(account, ctx), { method: 'GET', url, token: account.token }, account.externalId);
    const elements = record(response.body).elements;
    if (!Array.isArray(elements)) throw new LinkedinProviderError(true, 'LinkedIn returned no report rows.');
    const rows = new Map<string, AdsSpendRow>();
    for (const value of elements) {
      const element = record(value);
      if (pivotCampaign(element) !== id) continue;
      const day = analyticsDay(element);
      const cost = localCost(element.costInLocalCurrency), impressions = count(element.impressions), clicks = count(element.clicks);
      if (!day || day < range.from || day > range.to || cost === null || impressions === null || clicks === null || rows.has(day)) {
        throw new LinkedinProviderError(false, 'LinkedIn returned an invalid report row.');
      }
      rows.set(day, { day, spend: cost, impressions, clicks, currency: 'SAR' });
    }
    return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  async function step(ctx: AdsAdapterContext, key: string, kind: 'ad_group' | 'campaign' | 'ad',
    attempt: { parent: string; ref: string; budget: number; endsAt?: string }, send: () => Promise<string>): Promise<StepResult> {
    const claimed = await objects(ctx).claim({ platform: 'linkedin', kind, parent: attempt.parent, campaignRef: attempt.ref, requestKey: key,
      currency: 'SAR', lifetimeBudget: attempt.budget, ...(attempt.endsAt ? { endsAt: attempt.endsAt } : {}) });
    if (!claimed.fresh) {
      if (claimed.object.external_id && claimed.object.status !== 'uncertain' && claimed.object.status !== 'refused') return { id: claimed.object.external_id };
      return { state: claimed.object.status === 'refused' ? 'failed' : 'unknown', detail: 'This LinkedIn create step already has a durable checkpoint. It will not be sent again.' };
    }
    try {
      const id = await send();
      await objects(ctx).update(key, { external_id: id, status: kind === 'campaign' ? 'creative_pending' : kind === 'ad' ? 'DRAFT' : 'created' });
      return { id };
    } catch (error) {
      const unclear = !(error instanceof LinkedinProviderError) || error.unclear;
      try { await objects(ctx).update(key, { status: unclear ? 'uncertain' : 'refused' }); } catch { /* The creating checkpoint still blocks a resend. */ }
      return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'The LinkedIn create could not be confirmed.' };
    }
  }

  return {
    platform: 'linkedin',
    changeStatus,
    readStatus,
    async createPaused(campaign, ctx): Promise<AdsCreateResult> {
      assertEnabled('createPaused');
      const reference = campaignRef(campaign);
      const name = requiredText(campaign.name, 'LinkedIn campaign name', 255);
      const input = createSettings(campaign.settings ?? {});
      const chosen = requireChosenLinkedinAccount(await chosenAccount(ctx));
      if (chosen.adAccountId !== input.accountId) throw new Error('The LinkedIn ad account is not the chosen campaign account.');
      const account = await resolve(input.accountId, ctx);
      const permit = permitFor(account, ctx);
      const base = { parent: input.accountId, ref: reference, budget: input.budget };
      const key = linkedinRequestKeys(reference, input.attempt);
      const group = await step(ctx, key.group, 'ad_group', base, async () => {
        const response = await linkedinSend(transport, permit, {
          method: 'POST', url: `${LINKEDIN_API}/adAccounts/${input.accountId}/adCampaignGroups`, token: account.token,
          restliMethod: 'BATCH_CREATE', body: campaignGroupBody(name, input),
        }, input.accountId);
        return batchCreatedId(response.body, /^(\d{1,20})$/);
      });
      if (!('id' in group)) return { state: group.state, detail: group.detail };
      const created = await step(ctx, key.campaign, 'campaign', { ...base, endsAt: input.endsAt }, async () => {
        const response = await linkedinSend(transport, permit, {
          method: 'POST', url: `${LINKEDIN_API}/adAccounts/${input.accountId}/adCampaigns`, token: account.token,
          body: campaignBody(name, group.id, input),
        }, input.accountId);
        const id = response.restliId?.match(/^(?:urn:li:sponsoredCampaign:)?(\d{1,20})$/)?.[1];
        if (response.status !== 201 || !id) throw new LinkedinProviderError(true, 'LinkedIn did not return the campaign id. Reconcile before any retry.');
        return id;
      });
      if (!('id' in created)) return { state: created.state, detail: created.detail };
      const campaignRow = await objects(ctx).find('linkedin', key.campaign);
      if (campaignRow?.status === 'PAUSED' && campaignRow.creative_external_id) return { state: 'confirmed', externalCampaignId: created.id };
      const creative = await step(ctx, key.creative, 'ad', base, async () => {
        const response = await linkedinSend(transport, permit, {
          method: 'POST', url: `${LINKEDIN_API}/adAccounts/${input.accountId}/creatives`, token: account.token,
          restliMethod: 'BATCH_CREATE', body: creativeBody(created.id, input.postUrn),
        }, input.accountId);
        return batchCreatedId(response.body, /^urn:li:sponsoredCreative:(\d{1,20})$/);
      });
      if (!('id' in creative)) return { state: creative.state, externalCampaignId: created.id, detail: creative.detail };
      try {
        await objects(ctx).update(key.campaign, { status: 'PAUSED', creative_external_id: creative.id });
      } catch {
        return { state: 'unknown', externalCampaignId: created.id, detail: 'LinkedIn created the campaign, but it could not be checkpointed.' };
      }
      return { state: 'confirmed', externalCampaignId: created.id };
    },
    async activate() {
      // Turn-on happens only through /api/linkedin-ads, after the fee, billing-admin, outside-spend and hold checks.
      throw new AdapterNotEnabled('linkedin', 'activate');
    },
    async pause(id, ctx) {
      assertEnabled('pause');
      return changeStatus(id, ctx, 'PAUSED');
    },
    async setLifetimeBudget() {
      assertEnabled('setLifetimeBudget');
      throw new AdapterNotEnabled('linkedin', 'setLifetimeBudget');
    },
    async readSpend(id, range, ctx) {
      assertEnabled('readSpend');
      return spend(id, range, ctx);
    },
    async readInsights(id, ctx) {
      assertEnabled('readInsights');
      const to = new Date().toISOString().slice(0, 10);
      const from = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
      const rows = await spend(id, { from, to }, ctx);
      return { externalCampaignId: id, currency: 'SAR', rows: rows.map(row => ({ ...row })) };
    },
  };
}

export const linkedinAdsAdapter = createLinkedinAdsAdapter();
