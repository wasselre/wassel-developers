// Platform contract: docs/marketing/platforms/google-ads.md §§2–8. Published-spec fakes only.
import { microUnitsToSar, sarToMicroUnits } from '../currency.js';
import { beforeActivate as billBeforeActivate, type ActivationBillingInput, type BillingHold } from '../billing.js';
import { connectionToken, createSocialConnectionRequest, permitsSocialAccount } from '../../socialConnections/index.js';
import { freshConnectionToken, RefreshConnectionError } from '../../connect/freshToken.js';
import { adPlatformEnabled, permitsAdPlatform } from '../../../../src/lib/isolation/adPlatforms.js';
import { permitsGoogleAdsManagerFallback } from '../../../../src/lib/isolation/googleAdsWasselPays.js';
import { AdapterNotEnabled, type AdsAdapter, type AdsAdapterContext, type AdsCampaign, type AdsCreateResult, type AdsSpendRow } from './types.js';
import { checkedRange, httpsUrl, nonNegativeInteger, optionalText, record, requiredText, safeExternalId, sarNumber, stringArray, type AdPlatformPermit, type DirectAdAccount } from './direct.js';
import { supabaseAdObjectStore, type AdObjectStore, type AdPlatformObject } from './objects.js';
import { chosenGoogleCustomer, requireChosenGoogleCustomer, type ChosenGoogleCustomer } from '../../googleAds/account.js';
import { activeGoogleManagerLink, managerGoogleAccount } from '../../googleAds/managerAccess.js';
import { pauseGoogleCampaignsWithManager, type ManagerPauseResult } from '../../googleAds/managerPause.js';

export interface GoogleAccount extends DirectAdAccount {
  managerId?: string;
  managerFallback?: boolean;
}

export type GoogleCampaignStatusResult =
  | { state: 'confirmed'; status: 'PAUSED' | 'ENABLED'; detail?: string }
  | { state: 'failed' | 'unknown'; detail?: string };

export interface GoogleAdsAdapter extends AdsAdapter {
  changeStatus(id: string, ctx: AdsAdapterContext, status: 'PAUSED' | 'ENABLED'): Promise<GoogleCampaignStatusResult>;
  readStatus(id: string, ctx: AdsAdapterContext): Promise<GoogleCampaignStatusResult>;
}

export const googleCampaignStatusQuery = (id: string) => `SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = ${id}`;

export interface GoogleTransportRequest {
  signal?: AbortSignal;
  url: string;
  token: string;
  managerId?: string;
  loginCustomerId?: string;
  method?: 'GET' | 'POST';
  body?: Record<string, unknown>;
}

export interface GoogleTransportResponse {
  status: number;
  body: unknown;
}

export type GoogleTransport = (request: GoogleTransportRequest) => Promise<GoogleTransportResponse>;
export interface GoogleAdsAdapterOptions {
  enabled?: () => boolean;
  transport?: GoogleTransport;
  resolveAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  resolveManagerAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  permit?: AdPlatformPermit;
  managerPause?: typeof pauseGoogleCampaignsWithManager;
  store?: AdObjectStore;
  beforeActivate?: (input: ActivationBillingInput) => Promise<BillingHold | null>;
  chosenAccount?: (ctx: AdsAdapterContext) => Promise<ChosenGoogleCustomer | null>;
  now?: () => number;
}

class GoogleProviderError extends Error {
  constructor(readonly unclear: boolean, message: string) {
    super(message);
    this.name = 'GoogleProviderError';
  }
}

export async function googleAdsTransport(request: GoogleTransportRequest): Promise<GoogleTransportResponse> {
  const loginCustomerId = request.loginCustomerId ?? request.managerId;
  const response = await fetch(request.url, {
    method: request.method ?? 'POST',
    headers: {
      Authorization: `Bearer ${request.token}`,
      ...(request.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}),
    },
    ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
    redirect: 'manual',
    signal: request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000)]) : AbortSignal.timeout(request.method === 'GET' ? 15_000 : 45_000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

export async function registryGoogleAccount(externalId: string, ctx: AdsAdapterContext): Promise<GoogleAccount> {
  if (!/^\d+$/.test(externalId)) throw new Error('A numeric Google Ads customer id is required.');
  const { data, error } = await ctx.db.from('app_social_connections')
    .select('id,external_id,parent_external_id,health,token_expires_at,mode')
    .eq('platform', 'google_ads').eq('account_kind', 'customer').eq('external_id', externalId).single();
  const account = record(data);
  if (error || typeof account.id !== 'string' || account.external_id !== externalId || account.health !== 'connected') throw new Error('The Google Ads customer needs reconnection.');
  if (account.mode === 'client_owned') {
    const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(ctx.db));
    if (chosen.customerId !== externalId) throw new Error('The Google Ads customer is not the chosen campaign customer.');
    // B13: a client's customer holds no token; its Google login does, and is renewed here when it is about to
    // expire. Every such customer came from listAccessibleCustomers, so it is opened directly (no login-customer-id).
    let token: string;
    try { token = await freshConnectionToken(ctx.db, account.id); }
    catch (error) {
      // N3: a temporary failure is retried; only a refused or missing grant asks for a reconnect.
      if (error instanceof RefreshConnectionError && error.code === 'unavailable') throw new Error('Google could not be reached; this will be retried.');
      throw new Error('The Google Ads customer needs reconnection.');
    }
    if (!await permitsSocialAccount('google_ads', externalId, createSocialConnectionRequest(ctx.db))) throw new Error('The Google Ads customer is not registered.');
    return { externalId, token, mode: 'client_owned' };
  }
  const expires = account.token_expires_at;
  const fresh = expires === null || (typeof expires === 'string' && Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now());
  if (!fresh) throw new Error('The Google Ads customer needs reconnection.');
  if (!await permitsSocialAccount('google_ads', externalId, createSocialConnectionRequest(ctx.db))) throw new Error('The Google Ads customer is not registered.');
  const token = await connectionToken(ctx.db, account.id);
  if (!token) throw new Error('The Google Ads customer needs reconnection.');
  const managerId = typeof account.parent_external_id === 'string' && /^\d+$/.test(account.parent_external_id) ? account.parent_external_id : undefined;
  return { externalId, token, managerId, mode: 'wassel_managed' };
}

function customerId(settings: Record<string, unknown>): string {
  const id = requiredText(settings.ad_account_id ?? settings.customer_id, 'Google Ads customer id', 20);
  if (!/^\d+$/.test(id)) throw new Error('Google Ads customer ids contain digits only, without hyphens.');
  return id;
}

function campaignRef(campaign: AdsCampaign): string {
  const value = requiredText(campaign.campaignRef, 'A local campaign reference', 80);
  if (!/^[A-Za-z0-9:_-]+$/.test(value)) throw new Error('The Google campaign reference contains unsupported characters.');
  return value;
}

function requestKey(reference: string): string {
  return `google_ads:${reference}:search_atomic`;
}

function wallTime(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) throw new Error(`${label} must use yyyy-MM-dd HH:mm:ss in the customer account's time zone.`);
  const [day, time] = value.split(' ');
  const date = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== day || Number(time!.slice(0, 2)) > 23 || Number(time!.slice(3, 5)) > 59 || Number(time!.slice(6, 8)) > 59) throw new Error(`${label} is not a valid date and time.`);
  return value;
}

function zonedEnd(value: string, timeZone: string): string {
  let timestamp = Date.parse(`${value.replace(' ', 'T')}Z`);
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(part => [part.type, part.value]));
    const represented = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
    timestamp += Date.parse(`${value.replace(' ', 'T')}Z`) - represented;
  }
  return new Date(timestamp).toISOString();
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Google runs a campaign in whole days of the customer's time zone: the start must be 00:00:00 and the end
 * 23:59:59 (DATE_RANGE_ERROR_START_TIME_MUST_BE_THE_START_OF_A_DAY and DATE_RANGE_ERROR_END_TIME_MUST_BE_THE_END_OF_A_DAY,
 * both seen live on 2 Dec 2026). The chosen times are narrowed to the whole days inside them, so a campaign never
 * runs outside what the person chose: a start after midnight moves to the next day's 00:00:00, and an end that is
 * not 23:59:59 moves back to 23:59:59 the day before (an end of 00:00:00 is the same moment, one second earlier).
 */
function schedule(settings: Record<string, unknown>): { start: string; end: string } {
  const start = wallTime(settings.start_date_time ?? settings.start_time, 'Google campaign start');
  const end = wallTime(settings.end_date_time ?? settings.end_time, 'Google campaign end');
  if (start >= end) throw new Error('Google campaign end must follow its start.');
  const [startDay, startClock] = start.split(' ') as [string, string];
  const [endDay, endClock] = end.split(' ') as [string, string];
  const first = startClock === '00:00:00' ? startDay : shiftDay(startDay, 1);
  const last = endClock === '23:59:59' ? endDay : shiftDay(endDay, -1);
  if (first > last) throw new Error('Google runs campaigns in whole days. Choose a start and an end at least one full day apart, from 12:00 am to 12:00 am.');
  return { start: `${first} 00:00:00`, end: `${last} 23:59:59` };
}

function budget(settings: Record<string, unknown>): { sar: number; micros: number } {
  if (settings.budget_mode !== undefined && !['CUSTOM_PERIOD', 'LIFETIME', 'TOTAL'].includes(String(settings.budget_mode))) throw new Error('Google Search creation supports a CUSTOM_PERIOD lifetime-style budget only.');
  const sar = sarNumber(settings.lifetime_budget ?? settings.budget);
  const micros = sarToMicroUnits(String(sar));
  return { sar: microUnitsToSar(micros), micros };
}

function texts(value: unknown, label: string, minimum: number, maximum: number, length: number): string[] {
  const values = stringArray(value, label);
  if (values.length < minimum || values.length > maximum || values.some(text => text.length > length) || new Set(values).size !== values.length) throw new Error(`${label} must contain ${minimum}–${maximum} distinct values of at most ${length} characters.`);
  return values;
}

function keywords(settings: Record<string, unknown>): { text: string; matchType: string }[] {
  const input = settings.keywords;
  if (!Array.isArray(input) || !input.length) throw new Error('At least one Google Search keyword is required.');
  return input.map(item => {
    if (typeof item === 'string') return { text: requiredText(item, 'Google keyword', 80), matchType: 'EXACT' };
    const keyword = record(item);
    const matchType = requiredText(keyword.matchType ?? keyword.match_type ?? 'EXACT', 'Google keyword match type', 10);
    if (!['EXACT', 'PHRASE', 'BROAD'].includes(matchType)) throw new Error('Google keyword match type is invalid.');
    return { text: requiredText(keyword.text, 'Google keyword', 80), matchType };
  });
}

/** Google fills {campaignid} on every click (ValueTrack); the site keeps utm_id with the request. */
export const GOOGLE_CAMPAIGN_URL_SUFFIX = 'utm_id={campaignid}';

/**
 * Default targeting for every Search campaign Wassel creates (board E8c, 2 Dec 2026). Without a location Google
 * shows ads in every country, and the customer pays for those clicks. So each campaign is limited to people in
 * Saudi Arabia, Arabic and English searches, and Google Search only (no search partners, no Display Network).
 * Google's ids: geo target 2682 = Saudi Arabia; languages 1019 = Arabic, 1000 = English. There is no picker yet.
 */
export const GOOGLE_DEFAULT_TARGETING = Object.freeze({
  geoTargetConstant: 'geoTargetConstants/2682',
  languageConstants: Object.freeze(['languageConstants/1019', 'languageConstants/1000']),
  networkSettings: Object.freeze({ targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false }),
  geoTargetTypeSetting: Object.freeze({ positiveGeoTargetType: 'PRESENCE', negativeGeoTargetType: 'PRESENCE' }),
});

function createBody(settings: Record<string, unknown>, id: string, name: string, micros: number, times: { start: string; end: string }): Record<string, unknown> {
  const group = `customers/${id}/adGroups/-3`;
  return {
    mutateOperations: [
      { campaignBudgetOperation: { create: {
        resourceName: `customers/${id}/campaignBudgets/-1`, name: `${name} — الميزانية الكلية`, deliveryMethod: 'STANDARD',
        period: 'CUSTOM_PERIOD', totalAmountMicros: String(micros), explicitlyShared: false,
      } } },
      { campaignOperation: { create: {
        resourceName: `customers/${id}/campaigns/-2`, name, status: 'PAUSED', advertisingChannelType: 'SEARCH',
        containsEuPoliticalAdvertising: settings.contains_eu_political_advertising === 'CONTAINS_EU_POLITICAL_ADVERTISING' ? 'CONTAINS_EU_POLITICAL_ADVERTISING' : 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        campaignBudget: `customers/${id}/campaignBudgets/-1`, targetSpend: {}, startDateTime: times.start, endDateTime: times.end,
        // Every click lands with this campaign's id, so the company website credits the lead to it (20261129700100).
        finalUrlSuffix: GOOGLE_CAMPAIGN_URL_SUFFIX,
        // Google Search only, shown to people in the targeted country (not people merely interested in it).
        networkSettings: { ...GOOGLE_DEFAULT_TARGETING.networkSettings },
        geoTargetTypeSetting: { ...GOOGLE_DEFAULT_TARGETING.geoTargetTypeSetting },
      } } },
      // Saudi Arabia, then Arabic and English, in the same atomic request as the paused campaign.
      { campaignCriterionOperation: { create: {
        campaign: `customers/${id}/campaigns/-2`, location: { geoTargetConstant: GOOGLE_DEFAULT_TARGETING.geoTargetConstant },
      } } },
      ...GOOGLE_DEFAULT_TARGETING.languageConstants.map(languageConstant => ({ campaignCriterionOperation: { create: {
        campaign: `customers/${id}/campaigns/-2`, language: { languageConstant },
      } } })),
      { adGroupOperation: { create: {
        resourceName: group, campaign: `customers/${id}/campaigns/-2`, name: optionalText(settings.ad_group_name, 'Google ad-group name', 255) ?? `${name} — مجموعة`, status: 'ENABLED', type: 'SEARCH_STANDARD',
      } } },
      ...keywords(settings).map(keyword => ({ adGroupCriterionOperation: { create: { adGroup: group, status: 'ENABLED', keyword } } })),
      { adGroupAdOperation: { create: {
        adGroup: group, status: 'ENABLED', ad: {
          responsiveSearchAd: {
            headlines: texts(settings.headlines, 'Google responsive Search headlines', 3, 15, 30).map(text => ({ text })),
            descriptions: texts(settings.descriptions, 'Google responsive Search descriptions', 2, 4, 90).map(text => ({ text })),
          },
          finalUrls: [httpsUrl(settings.landing_page_url ?? settings.final_url, 'Google client landing page')],
        },
      } } },
    ],
  };
}

function results(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body.flatMap(item => Array.isArray(record(item).results) ? record(item).results as Record<string, unknown>[] : []);
  return Array.isArray(record(body).results) ? record(body).results as Record<string, unknown>[] : [];
}

export function createGoogleAdsAdapter(options: GoogleAdsAdapterOptions = {}): GoogleAdsAdapter {
  const enabled = options.enabled ?? (() => adPlatformEnabled('google_ads', 'ads'));
  const transport = options.transport ?? googleAdsTransport;
  const resolve = options.resolveAccount ?? registryGoogleAccount;
  const resolveManager = options.resolveManagerAccount ?? managerGoogleAccount;
  const chosenAccount = options.chosenAccount ?? (ctx => chosenGoogleCustomer(ctx.db));
  const store = options.store;
  const now = options.now ?? Date.now;

  async function resolveForReadOrPause(externalId: string, ctx: AdsAdapterContext): Promise<GoogleAccount> {
    try { return await resolve(externalId, ctx); }
    catch { return resolveManager(externalId, ctx); }
  }

  function objects(ctx: AdsAdapterContext): AdObjectStore {
    return store ?? supabaseAdObjectStore(ctx.db);
  }

  function assertEnabled(operation: string): void {
    if (!enabled()) throw new AdapterNotEnabled('google_ads', operation);
  }

  async function call(account: GoogleAccount, ctx: AdsAdapterContext, path: string, body: Record<string, unknown>, bindAccount = true): Promise<GoogleTransportResponse> {
    const url = new URL(`https://googleads.googleapis.com/v26${path}`);
    const permit = options.permit ?? (account.managerFallback
      ? (candidate: URL, method: string, externalId: string) => permitsGoogleAdsManagerFallback(candidate, method, externalId,
        async customerId => { await activeGoogleManagerLink(ctx.db, customerId); return true; })
      : (candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
        operation: 'ads', ...(bindAccount ? { accountExternalId: externalId } : {}),
        permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(ctx.db)),
      }));
    let permitted = false;
    try { permitted = await permit(url, 'POST', account.externalId); }
    catch { throw new GoogleProviderError(false, 'Google Ads egress could not be checked; nothing was sent.'); }
    if (!permitted) throw new GoogleProviderError(false, 'Google Ads egress was refused for this registered customer and reviewed path.');
    let response;
    try { response = await transport({ url: url.href, token: account.token, ...(account.managerId ? { managerId: account.managerId } : {}), body }); }
    catch { throw new GoogleProviderError(true, 'Google Ads did not give a clear answer. Reconcile the existing request before any retry.'); }
    if (response.status >= 500 || response.status === 429 || response.body === null) throw new GoogleProviderError(true, 'Google Ads did not confirm the outcome. No second create will be sent.');
    if (response.status < 200 || response.status >= 300 || record(response.body).error) throw new GoogleProviderError(false, 'Google Ads refused this request. Review access, budget, schedule and ad content.');
    return response;
  }

  async function campaignObject(id: string, ctx: AdsAdapterContext): Promise<AdPlatformObject> {
    safeExternalId(id, 'Google campaign id');
    if (!/^\d+$/.test(id)) throw new Error('Google campaign ids are numeric.');
    const object = await objects(ctx).findExternal('google_ads', 'campaign', id);
    if (!object?.parent || object.currency !== 'SAR' || object.lifetime_budget === null) throw new Error('The Google campaign needs its durable customer, SAR currency and lifetime budget.');
    return object;
  }

  async function changeStatus(id: string, ctx: AdsAdapterContext, status: 'PAUSED' | 'ENABLED'): Promise<GoogleCampaignStatusResult> {
    const object = await campaignObject(id, ctx);
    if (status === 'ENABLED' && object.status === 'ENABLED') return { state: 'confirmed', status };
    if (status === 'ENABLED' && (object.status === 'enabling' || object.status === 'enable_unclear')) {
      return { state: 'unknown', detail: 'An earlier enable has no confirmed outcome. Reconcile it at Google; no second enable was sent.' };
    }
    if (status === 'ENABLED' && object.status !== 'PAUSED') return { state: 'unknown', detail: 'The durable campaign state does not permit an enable.' };
    const account = status === 'PAUSED' ? await resolveForReadOrPause(object.parent!, ctx) : await resolve(object.parent!, ctx);
    if (status === 'ENABLED') await objects(ctx).update(object.request_key, { status: 'enabling' });
    try {
      if (status === 'PAUSED' && account.managerFallback) {
        const [paused]: ManagerPauseResult[] = await (options.managerPause ?? pauseGoogleCampaignsWithManager)(
          ctx.db, ctx.actorId ?? 'server', account.externalId, [id],
          { transport, resolveManagerAccount: async () => account, ...(options.permit ? { permit: options.permit } : {}) },
        );
        if (paused?.state !== 'confirmed') throw new GoogleProviderError(paused?.state !== 'failed', paused?.detail ?? 'Google did not confirm the manager pause.');
      } else {
        await call(account, ctx, `/customers/${account.externalId}/campaigns:mutate`, {
          operations: [{ update: { resourceName: `customers/${account.externalId}/campaigns/${id}`, status }, updateMask: 'status' }],
        });
      }
    } catch (error) {
      const failed = error instanceof GoogleProviderError && !error.unclear;
      const detail = error instanceof Error ? error.message : 'Google campaign status could not be confirmed.';
      if (status === 'ENABLED') {
        try { await objects(ctx).update(object.request_key, { status: failed ? 'PAUSED' : 'enable_unclear' }); }
        catch {
          if (failed) { try { await objects(ctx).update(object.request_key, { status: 'enable_unclear' }); } catch { /* Keep the original enabling checkpoint. */ } }
          return { state: 'unknown', detail: 'The provider outcome could not be checkpointed; reconcile before any retry.' };
        }
      }
      return { state: failed ? 'failed' : 'unknown', detail };
    }
    try {
      await objects(ctx).update(object.request_key, { status: object.status === 'ending' || object.status === 'ENDED' ? object.status : status });
      return { state: 'confirmed', status };
    } catch {
      if (status === 'ENABLED') { try { await objects(ctx).update(object.request_key, { status: 'enable_unclear' }); } catch { /* Keep the original enabling checkpoint. */ } }
      return { state: 'unknown', detail: 'Google answered, but the campaign state could not be checkpointed. Reconcile before any retry.' };
    }
  }

  async function readStatus(id: string, ctx: AdsAdapterContext): Promise<GoogleCampaignStatusResult> {
    const object = await campaignObject(id, ctx);
    const account = await resolveForReadOrPause(object.parent!, ctx);
    try {
      const response = await call(account, ctx, `/customers/${account.externalId}/googleAds:search`, { query: googleCampaignStatusQuery(id) });
      const matches = results(response.body).filter(result => String(record(record(result).campaign).id ?? '') === id);
      if (matches.length !== 1) return { state: 'unknown', detail: 'Google did not return exactly one campaign status.' };
      const status = record(matches[0]!.campaign).status;
      if (status !== 'ENABLED' && status !== 'PAUSED') return { state: 'unknown', detail: 'Google returned no confirmed enabled or paused state.' };
      await objects(ctx).update(object.request_key, { status: object.status === 'ending' || object.status === 'ENDED' ? object.status : status });
      return { state: 'confirmed', status };
    } catch (error) {
      return { state: 'unknown', detail: error instanceof Error ? error.message : 'Google campaign status could not be read.' };
    }
  }

  async function spend(id: string, range: { from: string; to: string }, ctx: AdsAdapterContext): Promise<AdsSpendRow[]> {
    checkedRange(range, 365);
    const object = await campaignObject(id, ctx);
    const account = await resolveForReadOrPause(object.parent!, ctx);
    const rows: AdsSpendRow[] = [];
    let token = '';
    let pages = 0;
    do {
      const response = await call(account, ctx, `/customers/${account.externalId}/googleAds:search`, {
        query: `SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks FROM campaign WHERE campaign.id = ${id} AND segments.date BETWEEN '${range.from}' AND '${range.to}'`,
        ...(token ? { pageToken: token } : {}),
      });
      for (const result of results(response.body)) {
        const item = record(result);
        if (String(record(item.campaign).id ?? '') !== id) continue;
        const metrics = record(item.metrics);
        const day = String(item.segments && record(item.segments).date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < range.from || day > range.to) throw new GoogleProviderError(false, 'Google returned an invalid reporting day.');
        rows.push({ day, spend: microUnitsToSar(nonNegativeInteger(metrics.costMicros ?? 0, 'Google cost micros')), impressions: nonNegativeInteger(metrics.impressions ?? 0, 'Google impressions'), clicks: nonNegativeInteger(metrics.clicks ?? 0, 'Google clicks'), currency: 'SAR' });
      }
      token = typeof record(response.body).nextPageToken === 'string' ? record(response.body).nextPageToken as string : '';
      if (++pages > 10_000) throw new Error('Google returned too many reporting pages.');
    } while (token);
    return rows.sort((a, b) => a.day.localeCompare(b.day));
  }

  return {
    platform: 'google_ads',
    changeStatus,
    readStatus,
    async createPaused(campaign, ctx): Promise<AdsCreateResult> {
      assertEnabled('createPaused');
      const settings = campaign.settings ?? {};
      const reference = campaignRef(campaign);
      const id = customerId(settings);
      const name = requiredText(campaign.name, 'Google campaign name', 255);
      const { sar, micros } = budget(settings);
      if (settings.currency !== 'SAR') throw new Error('Google Ads wallet-funded campaigns require a SAR customer account.');
      const times = schedule(settings);
      const body = createBody(settings, id, name, micros, times);
      const account = await resolve(id, ctx);
      if (account.mode === 'client_owned') {
        const chosen = requireChosenGoogleCustomer(await chosenAccount(ctx), true);
        if (chosen.customerId !== id) throw new Error('The Google Ads customer is not the chosen campaign customer.');
      }
      const key = requestKey(reference);
      const claimed = await objects(ctx).claim({ platform: 'google_ads', kind: 'campaign', parent: id, campaignRef: reference, requestKey: key, currency: 'SAR', lifetimeBudget: sar, endsAt: zonedEnd(times.end, requiredText(settings.time_zone ?? 'Asia/Riyadh', 'Google customer time zone', 100)) });
      if (!claimed.fresh) {
        if (claimed.object.external_id && claimed.object.status === 'PAUSED') return { state: 'confirmed', externalCampaignId: claimed.object.external_id };
        return { state: claimed.object.status === 'refused' ? 'failed' : 'unknown', ...(claimed.object.external_id ? { externalCampaignId: claimed.object.external_id } : {}), detail: 'The atomic Google campaign request already has a durable checkpoint. It will not be created again.' };
      }
      try {
        await call(account, ctx, `/customers/${id}/googleAds:mutate`, body);
        const response = await call(account, ctx, `/customers/${id}/googleAds:search`, { query: `SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` });
        const matches = results(response.body).filter(result => record(record(result).campaign).name === name && record(record(result).campaign).status === 'PAUSED');
        if (matches.length !== 1) throw new GoogleProviderError(true, 'Google did not identify exactly one created campaign. Reconcile it before any retry.');
        const externalId = String(record(matches[0]!.campaign).id ?? '');
        if (!/^\d+$/.test(externalId)) throw new GoogleProviderError(true, 'Google returned no valid campaign id. Reconcile the atomic request before any retry.');
        await objects(ctx).update(key, { external_id: externalId, status: 'PAUSED' });
        return { state: 'confirmed', externalCampaignId: externalId };
      } catch (error) {
        const unclear = !(error instanceof GoogleProviderError) || error.unclear;
        try { await objects(ctx).update(key, { status: unclear ? 'uncertain' : 'refused' }); } catch { /* The durable creating state still prevents another create. */ }
        return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'Google campaign creation could not be confirmed.' };
      }
    },
    async activate(id, ctx) {
      assertEnabled('activate');
      const object = await campaignObject(id, ctx);
      const account = await resolve(object.parent!, ctx);
      const billing = options.beforeActivate ?? (input => billBeforeActivate(ctx.db, input));
      if (!object.ends_at) throw new Error('The Google campaign needs its durable scheduled end before activation.');
      await billing({ platform: 'google_ads', campaignRef: object.campaign_ref, lifetimeBudgetSar: Number(object.lifetime_budget), endsAt: object.ends_at, subject: { kind: 'campaign', subjectRef: object.campaign_ref, platform: 'google_ads' }, externalCampaignId: id, connectionMode: account.mode });
      return changeStatus(id, ctx, 'ENABLED');
    },
    async pause(id, ctx) {
      assertEnabled('pause');
      return changeStatus(id, ctx, 'PAUSED');
    },
    async setLifetimeBudget() {
      assertEnabled('setLifetimeBudget');
      // SPEC GAP: the campaign's concrete budget resource is not retained by the reviewed atomic create response.
      throw new AdapterNotEnabled('google_ads', 'setLifetimeBudget');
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

export const googleAdsAdapter = createGoogleAdsAdapter();
