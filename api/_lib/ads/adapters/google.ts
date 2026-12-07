// Platform contract: docs/marketing/platforms/google-ads.md §§2–8. Published-spec fakes only.
import { microUnitsToSar, sarToMicroUnits, sarToMinorUnits } from '../currency.js';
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

export const GOOGLE_MATCH_TYPES = ['EXACT', 'PHRASE', 'BROAD'] as const;
export type GoogleMatchType = (typeof GOOGLE_MATCH_TYPES)[number];

/**
 * The limits a Wassel Search campaign keeps, the same for create and for edits: Google's responsive search ad
 * takes 3–15 headlines of up to 30 characters and 2–4 descriptions of up to 90; a keyword is up to 80 characters.
 * Wassel's create takes 1–20 keywords, so an edited ad group keeps between 1 and 20 too.
 */
export const GOOGLE_SEARCH_LIMITS = Object.freeze({
  keywords: 20, keywordLength: 80,
  headlinesMin: 3, headlinesMax: 15, headlineLength: 30,
  descriptionsMin: 2, descriptionsMax: 4, descriptionLength: 90,
});

export interface GoogleKeywordInput { text: string; matchType: GoogleMatchType }
export interface GoogleKeyword extends GoogleKeywordInput {
  criterionId: string;
  status: 'ENABLED' | 'PAUSED';
  approvalStatus: string | null;
}
export interface GoogleSearchAd {
  adId: string;
  headlines: string[];
  descriptions: string[];
  finalUrl: string | null;
  reviewStatus: string | null;
  approvalStatus: string | null;
}
/** What the edit screen shows, read live from Google. */
export interface GoogleCampaignEditView {
  externalCampaignId: string;
  customerId: string;
  budget: { budgetId: string; amountSar: number };
  adGroupId: string;
  keywords: GoogleKeyword[];
  ad: GoogleSearchAd;
}
/**
 * confirmed: Google answered and the read-back shows the change. failed: Google refused it, nothing changed.
 * unknown: it may have reached Google, but the read-back doesn't show it. `before` is what Google showed just before
 * the request was sent (for the change log); `reason` is Google's own words for a refusal.
 */
export interface GoogleEditResult {
  state: 'confirmed' | 'failed' | 'unknown';
  detail?: string;
  reason?: string;
  before?: Record<string, unknown>;
}

/**
 * An edit refused before anything was sent to Google, because the campaign at Google is not the shape Wassel made
 * (a shared or daily budget, more or fewer than one ad group or ad, a budget swapped outside Wassel) or the request
 * does not fit it (an unknown keyword or ad, a duplicate keyword, the keyword limit, the last keyword).
 */
export class GoogleEditRefusal extends Error {
  constructor(readonly code: string, message = code) {
    super(message);
    this.name = 'GoogleEditRefusal';
  }
}

export interface GoogleAdsAdapter extends AdsAdapter {
  changeStatus(id: string, ctx: AdsAdapterContext, status: 'PAUSED' | 'ENABLED'): Promise<GoogleCampaignStatusResult>;
  readStatus(id: string, ctx: AdsAdapterContext): Promise<GoogleCampaignStatusResult>;
  setLifetimeBudget(id: string, amountSar: number, ctx: AdsAdapterContext): Promise<GoogleEditResult>;
  readEditView(id: string, ctx: AdsAdapterContext): Promise<GoogleCampaignEditView>;
  addKeywords(id: string, keywords: GoogleKeywordInput[], ctx: AdsAdapterContext): Promise<GoogleEditResult>;
  setKeywordStatus(id: string, criterionId: string, status: 'ENABLED' | 'PAUSED', ctx: AdsAdapterContext): Promise<GoogleEditResult>;
  removeKeyword(id: string, criterionId: string, ctx: AdsAdapterContext): Promise<GoogleEditResult>;
  updateAd(id: string, adId: string, copy: { headlines: string[]; descriptions: string[] }, ctx: AdsAdapterContext): Promise<GoogleEditResult>;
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

export class GoogleProviderError extends Error {
  constructor(readonly unclear: boolean, message: string, readonly reason?: string) {
    super(message);
    this.name = 'GoogleProviderError';
  }
}

/**
 * What Google adds to some refusals, kept with its words: the smallest total budget Google would take for the chosen
 * dates (BUDGET_BELOW_PER_DAY_MINIMUM's BudgetPerDayMinimumErrorDetails) and the ad-policy topics it found
 * (PolicyFindingDetails). The screen turns these into plain words.
 */
function refusalExtra(item: Record<string, unknown>): string {
  const details = record(item.details);
  const minimum = record(details.budgetPerDayMinimumErrorDetails);
  const micros = String(minimum.minimumBudgetTotalAmountMicros ?? '');
  const currency = typeof minimum.currencyCode === 'string' && /^[A-Z]{3}$/.test(minimum.currencyCode) ? ` ${minimum.currencyCode}` : '';
  if (/^\d{1,15}$/.test(micros)) return ` (minimum total: ${(Number(micros) / 1_000_000).toFixed(2)}${currency})`;
  const entries = record(details.policyFindingDetails).policyTopicEntries;
  const topics = (Array.isArray(entries) ? entries : []).map(entry => record(entry).topic)
    .filter((topic): topic is string => typeof topic === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(topic));
  if (topics.length) return ` (policy: ${[...new Set(topics)].slice(0, 4).join(', ')})`;
  // The field Google points at (location.fieldPathElements), e.g. end_date_time, when it names one.
  const path = record(item.location).fieldPathElements;
  const field = (Array.isArray(path) ? [...path].reverse() : []).map(element => record(element).fieldName)
    .find((name): name is string => typeof name === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(name));
  return field ? ` (field: ${field})` : '';
}

/**
 * In an atomic request one refusal makes every later operation that points at it fail with RESOURCE_NOT_FOUND
 * (live on TEST, 7 Dec 2026). Those knock-on errors and repeats are left out, so the cause fits in the kept line.
 */
function causes(parts: string[]): string[] {
  const unique = [...new Set(parts)];
  const own = unique.filter(part => !part.startsWith('RESOURCE_NOT_FOUND:'));
  return own.length ? own : unique;
}

/** Google's own words for a refusal (its error code and message), short and on one line, for the person to act on. */
export function googleRefusalReason(body: unknown): string | undefined {
  // Google wraps the failure in "error"; the documented key tree shows its inside (code, message, details).
  const error = Object.keys(record(record(body).error)).length ? record(record(body).error) : record(body);
  const parts: string[] = [];
  for (const detail of Array.isArray(error.details) ? error.details : []) {
    for (const item of Array.isArray(record(detail).errors) ? record(detail).errors as unknown[] : []) {
      const code = Object.values(record(record(item).errorCode)).find(value => typeof value === 'string');
      const message = record(item).message;
      const text = [code, typeof message === 'string' ? message : ''].filter(Boolean).join(': ');
      if (text) parts.push(`${text}${refusalExtra(record(item))}`);
    }
  }
  if (!parts.length && typeof error.message === 'string') parts.push(error.message);
  const reason = causes(parts).join(' · ').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return reason ? reason.slice(0, 240) : undefined;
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
 * Saudi Arabia (geo target 2682) and to Google Search only (no search partners, no Display Network). There is no
 * picker yet. No language criteria: Google removed campaign-level language targeting from Search campaigns in late
 * September 2026 and picks the language from the ad text (and landing page) instead; it asks API callers to stop
 * sending language criteria for new Search campaigns
 * (https://developers.google.com/ads/blog/posts/2026/08/google-ads-language-targeting-changes).
 */
export const GOOGLE_DEFAULT_TARGETING = Object.freeze({
  geoTargetConstant: 'geoTargetConstants/2682',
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
      // Saudi Arabia, in the same atomic request as the paused campaign.
      { campaignCriterionOperation: { create: {
        campaign: `customers/${id}/campaigns/-2`, location: { geoTargetConstant: GOOGLE_DEFAULT_TARGETING.geoTargetConstant },
      } } },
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

/** The budget id in customers/<customer>/campaignBudgets/<id>, only when it belongs to that customer. */
function budgetIdOf(resourceName: unknown, customer: string): string | null {
  const match = typeof resourceName === 'string' ? resourceName.match(/^customers\/(\d+)\/campaignBudgets\/(\d{1,20})$/) : null;
  return match && match[1] === customer ? match[2]! : null;
}

/** The atomic create answers in operation order, and the first operation is the campaign budget. */
function createdBudgetId(body: unknown, customer: string): string | null {
  const responses = record(body).mutateOperationResponses;
  return Array.isArray(responses) ? budgetIdOf(record(record(responses[0]).campaignBudgetResult).resourceName, customer) : null;
}

function matchType(value: unknown): GoogleMatchType {
  if (typeof value !== 'string' || !(GOOGLE_MATCH_TYPES as readonly string[]).includes(value)) throw new Error('Google keyword match type is invalid.');
  return value as GoogleMatchType;
}

/** Keywords to add: 1–20 per request, each up to 80 characters, no two the same. */
export function googleKeywordInputs(value: unknown): GoogleKeywordInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > GOOGLE_SEARCH_LIMITS.keywords) throw new Error(`Add 1–${GOOGLE_SEARCH_LIMITS.keywords} Google keywords at a time.`);
  const keywords = value.map(item => {
    const keyword = record(item);
    return { text: requiredText(keyword.text, 'Google keyword', GOOGLE_SEARCH_LIMITS.keywordLength), matchType: matchType(keyword.matchType ?? keyword.match_type) };
  });
  if (new Set(keywords.map(keywordKey)).size !== keywords.length) throw new Error('The same Google keyword appears twice.');
  return keywords;
}

/** Google treats keywords without regard to letter case or repeated spaces. */
function keywordKey(keyword: GoogleKeywordInput): string {
  return `${keyword.matchType}:${keyword.text.toLocaleLowerCase('en').replace(/\s+/g, ' ')}`;
}

/** The ad copy, with the same counts and lengths as create. */
export function googleAdCopy(copy: { headlines: unknown; descriptions: unknown }): { headlines: string[]; descriptions: string[] } {
  const limits = GOOGLE_SEARCH_LIMITS;
  return {
    headlines: texts(copy.headlines, 'Google responsive Search headlines', limits.headlinesMin, limits.headlinesMax, limits.headlineLength),
    descriptions: texts(copy.descriptions, 'Google responsive Search descriptions', limits.descriptionsMin, limits.descriptionsMax, limits.descriptionLength),
  };
}

function sameTexts(a: string[], b: string[]): boolean {
  return a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
}

const keywordQuery = (id: string) => 'SELECT ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.keyword.text, '
  + 'ad_group_criterion.keyword.match_type, ad_group_criterion.approval_status FROM ad_group_criterion '
  + `WHERE campaign.id = ${id} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status IN ('ENABLED', 'PAUSED')`;
const adGroupQuery = (id: string) => `SELECT ad_group.id, ad_group.status FROM ad_group WHERE campaign.id = ${id} AND ad_group.status IN ('ENABLED', 'PAUSED')`;
const adQuery = (id: string) => 'SELECT ad_group.id, ad_group_ad.status, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, '
  + 'ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, '
  + 'ad_group_ad.policy_summary.review_status, ad_group_ad.policy_summary.approval_status FROM ad_group_ad '
  + `WHERE campaign.id = ${id} AND ad_group_ad.status IN ('ENABLED', 'PAUSED') AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'`;
export const googleCampaignBudgetQuery = (id: string) => 'SELECT campaign.id, campaign.campaign_budget, campaign_budget.id, campaign_budget.period, '
  + `campaign_budget.total_amount_micros, campaign_budget.explicitly_shared FROM campaign WHERE campaign.id = ${id}`;
const budgetReadBackQuery = (budgetId: string) => `SELECT campaign_budget.id, campaign_budget.total_amount_micros FROM campaign_budget WHERE campaign_budget.id = ${budgetId}`;

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function parseKeywords(rows: Record<string, unknown>[]): (GoogleKeyword & { adGroupId: string })[] {
  return rows.map(row => {
    const criterion = record(row.adGroupCriterion);
    const keyword = record(criterion.keyword);
    const criterionId = String(criterion.criterionId ?? '');
    const adGroupId = String(record(row.adGroup).id ?? '');
    const status = criterion.status;
    if (!/^\d{1,20}$/.test(criterionId) || !/^\d{1,20}$/.test(adGroupId) || (status !== 'ENABLED' && status !== 'PAUSED') || typeof keyword.text !== 'string'
      || !(GOOGLE_MATCH_TYPES as readonly unknown[]).includes(keyword.matchType)) {
      throw new GoogleProviderError(true, 'Google returned a keyword Wassel could not read.');
    }
    return {
      criterionId, adGroupId, text: keyword.text, matchType: keyword.matchType as GoogleMatchType, status,
      approvalStatus: optionalString(criterion.approvalStatus),
    };
  });
}

function parseAds(rows: Record<string, unknown>[]): GoogleSearchAd[] {
  return rows.map(row => {
    const groupAd = record(row.adGroupAd);
    const ad = record(groupAd.ad);
    const search = record(ad.responsiveSearchAd);
    const assetTexts = (value: unknown) => (Array.isArray(value) ? value : []).map(asset => record(asset).text).filter((text): text is string => typeof text === 'string');
    const adId = String(ad.id ?? '');
    if (!/^\d{1,20}$/.test(adId)) throw new GoogleProviderError(true, 'Google returned an ad Wassel could not read.');
    const policy = record(groupAd.policySummary);
    const finalUrls = Array.isArray(ad.finalUrls) ? ad.finalUrls : [];
    return {
      adId, headlines: assetTexts(search.headlines), descriptions: assetTexts(search.descriptions),
      finalUrl: optionalString(finalUrls[0]), reviewStatus: optionalString(policy.reviewStatus), approvalStatus: optionalString(policy.approvalStatus),
    };
  });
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
    if (response.status < 200 || response.status >= 300 || record(response.body).error) throw new GoogleProviderError(false, 'Google Ads refused this request. Review access, budget, schedule and ad content.', googleRefusalReason(response.body));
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

  async function searchAll(account: GoogleAccount, ctx: AdsAdapterContext, query: string): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    let pageToken = '';
    let pages = 0;
    do {
      const response = await call(account, ctx, `/customers/${account.externalId}/googleAds:search`, { query, ...(pageToken ? { pageToken } : {}) });
      rows.push(...results(response.body));
      pageToken = typeof record(response.body).nextPageToken === 'string' ? record(response.body).nextPageToken as string : '';
      if (++pages > 20) throw new GoogleProviderError(true, 'Google returned too many pages.');
    } while (pageToken);
    return rows;
  }

  /** Edits use the customer's own Google sign-in (never the manager fallback) on a campaign Wassel created. */
  async function editTarget(id: string, ctx: AdsAdapterContext): Promise<{ object: AdPlatformObject; account: GoogleAccount }> {
    const object = await campaignObject(id, ctx);
    return { object, account: await resolve(object.parent!, ctx) };
  }

  /**
   * The campaign's own total budget at Google. It must be the CUSTOM_PERIOD budget Wassel created, not shared, and
   * the same one Wassel kept. A campaign made before budgets were kept has it looked up here once and saved.
   */
  async function liveBudget(object: AdPlatformObject, account: GoogleAccount, ctx: AdsAdapterContext): Promise<{ budgetId: string; resourceName: string; micros: number }> {
    const id = object.external_id!;
    const rows = (await searchAll(account, ctx, googleCampaignBudgetQuery(id))).filter(row => String(record(row.campaign).id ?? '') === id);
    if (rows.length !== 1) throw new GoogleProviderError(true, 'Google did not return exactly one campaign budget.');
    const budgetId = budgetIdOf(record(rows[0]!.campaign).campaignBudget, account.externalId);
    const budget = record(rows[0]!.campaignBudget);
    if (!budgetId || String(budget.id ?? budgetId) !== budgetId) throw new GoogleProviderError(true, 'Google returned no budget for this campaign.');
    if (budget.period !== 'CUSTOM_PERIOD' || budget.explicitlyShared === true) {
      throw new GoogleEditRefusal('budget_not_campaign_total', 'The campaign no longer spends from its own total budget at Google.');
    }
    if (object.budget_external_id && object.budget_external_id !== budgetId) {
      throw new GoogleEditRefusal('budget_changed_outside', 'The campaign spends from a different budget than the one Wassel created.');
    }
    let micros: number;
    try { micros = nonNegativeInteger(budget.totalAmountMicros, 'Google total budget'); }
    catch { throw new GoogleProviderError(true, 'Google returned a budget amount Wassel could not read.'); }
    if (!object.budget_external_id) {
      try { await objects(ctx).update(object.request_key, { budget_external_id: budgetId }); }
      catch { /* Looked up from Google again on the next edit. */ }
    }
    return { budgetId, resourceName: `customers/${account.externalId}/campaignBudgets/${budgetId}`, micros };
  }

  function onlyAdGroup(rows: Record<string, unknown>[]): string {
    const ids = [...new Set(rows.map(row => String(record(row.adGroup).id ?? '')))];
    if (ids.length !== 1 || !/^\d{1,20}$/.test(ids[0]!)) {
      throw new GoogleEditRefusal('campaign_shape_changed', 'The campaign no longer has exactly one ad group at Google.');
    }
    return ids[0]!;
  }

  async function liveKeywords(id: string, account: GoogleAccount, ctx: AdsAdapterContext) {
    return parseKeywords(await searchAll(account, ctx, keywordQuery(id)));
  }

  async function liveAd(id: string, account: GoogleAccount, ctx: AdsAdapterContext): Promise<GoogleSearchAd> {
    const ads = parseAds(await searchAll(account, ctx, adQuery(id)));
    if (ads.length !== 1) throw new GoogleEditRefusal('campaign_shape_changed', 'The campaign no longer has exactly one responsive search ad at Google.');
    return ads[0]!;
  }

  /** A failure while sending: a clear refusal changed nothing; anything else may have reached Google. */
  function sendFailure(error: unknown): GoogleEditResult {
    if (error instanceof GoogleProviderError && !error.unclear) return { state: 'failed', detail: error.message, ...(error.reason ? { reason: error.reason } : {}) };
    return { state: 'unknown', detail: error instanceof Error ? error.message : 'Google did not confirm the change.' };
  }

  /** Every edit is read back from Google before Wassel calls it done. */
  async function readBack(check: () => Promise<string | null>): Promise<GoogleEditResult> {
    let problem: string | null;
    try { problem = await check(); }
    catch { return { state: 'unknown', detail: 'Google answered, but the change could not be read back. Open the campaign again to check it.' }; }
    return problem ? { state: 'unknown', detail: problem } : { state: 'confirmed' };
  }

  async function setLifetimeBudget(id: string, amountSar: number, ctx: AdsAdapterContext): Promise<GoogleEditResult> {
    assertEnabled('setLifetimeBudget');
    const sar = sarNumber(amountSar);
    const micros = sarToMinorUnits(String(sar)) * 10_000;
    const { object, account } = await editTarget(id, ctx);
    const budget = await liveBudget(object, account, ctx);
    const keep = async () => {
      if (Number(object.lifetime_budget) === microUnitsToSar(micros)) return null;
      try { await objects(ctx).update(object.request_key, { lifetime_budget: microUnitsToSar(micros) }); return null; }
      catch { return 'Google shows the new budget, but Wassel could not save it. Open the campaign again.'; }
    };
    const before = { budget_id: budget.budgetId, amount_sar: microUnitsToSar(budget.micros) };
    if (budget.micros === micros) return { ...await readBack(keep), before };
    try {
      await call(account, ctx, `/customers/${account.externalId}/campaignBudgets:mutate`, {
        operations: [{ update: { resourceName: budget.resourceName, totalAmountMicros: String(micros) }, updateMask: 'totalAmountMicros' }],
      });
    } catch (error) { return { ...sendFailure(error), before }; }
    return { ...await readBack(async () => {
      const live = (await searchAll(account, ctx, budgetReadBackQuery(budget.budgetId))).map(row => record(row.campaignBudget))
        .filter(item => String(item.id ?? '') === budget.budgetId);
      if (live.length !== 1 || String(live[0]!.totalAmountMicros ?? '') !== String(micros)) return 'Google answered, but its budget does not show the new amount yet.';
      return keep();
    }), before };
  }

  async function readEditView(id: string, ctx: AdsAdapterContext): Promise<GoogleCampaignEditView> {
    assertEnabled('readEditView');
    const { object, account } = await editTarget(id, ctx);
    const [budget, groups, current, ad] = await Promise.all([
      liveBudget(object, account, ctx), searchAll(account, ctx, adGroupQuery(id)), liveKeywords(id, account, ctx), liveAd(id, account, ctx),
    ]);
    const adGroupId = onlyAdGroup(groups);
    if (current.some(keyword => keyword.adGroupId !== adGroupId)) throw new GoogleEditRefusal('campaign_shape_changed', 'Google shows keywords outside the campaign’s ad group.');
    return {
      externalCampaignId: id, customerId: account.externalId,
      budget: { budgetId: budget.budgetId, amountSar: microUnitsToSar(budget.micros) }, adGroupId,
      keywords: current.map(({ adGroupId: _group, ...keyword }) => keyword), ad,
    };
  }

  async function addKeywords(id: string, input: GoogleKeywordInput[], ctx: AdsAdapterContext): Promise<GoogleEditResult> {
    assertEnabled('addKeywords');
    const keywords = googleKeywordInputs(input);
    const { account } = await editTarget(id, ctx);
    const [groups, current] = await Promise.all([searchAll(account, ctx, adGroupQuery(id)), liveKeywords(id, account, ctx)]);
    const adGroupId = onlyAdGroup(groups);
    const existing = new Set(current.map(keywordKey));
    if (keywords.some(keyword => existing.has(keywordKey(keyword)))) throw new GoogleEditRefusal('keyword_exists', 'That keyword is already in the campaign with the same match type.');
    if (current.length + keywords.length > GOOGLE_SEARCH_LIMITS.keywords) throw new GoogleEditRefusal('keyword_limit', `A Wassel Search campaign keeps at most ${GOOGLE_SEARCH_LIMITS.keywords} keywords.`);
    const adGroup = `customers/${account.externalId}/adGroups/${adGroupId}`;
    const before = { keyword_count: current.length };
    try {
      await call(account, ctx, `/customers/${account.externalId}/adGroupCriteria:mutate`, {
        operations: keywords.map(keyword => ({ create: { adGroup, status: 'ENABLED', keyword: { text: keyword.text, matchType: keyword.matchType } } })),
      });
    } catch (error) { return { ...sendFailure(error), before }; }
    return { ...await readBack(async () => {
      const after = new Set((await liveKeywords(id, account, ctx)).filter(keyword => keyword.status === 'ENABLED').map(keywordKey));
      return keywords.every(keyword => after.has(keywordKey(keyword))) ? null : 'Google answered, but not every new keyword shows yet.';
    }), before };
  }

  async function keywordTarget(id: string, criterionId: string, ctx: AdsAdapterContext) {
    if (!/^\d{1,20}$/.test(criterionId)) throw new Error('Google keyword ids are numeric.');
    const { account } = await editTarget(id, ctx);
    const current = await liveKeywords(id, account, ctx);
    const keyword = current.find(item => item.criterionId === criterionId);
    if (!keyword) throw new GoogleEditRefusal('keyword_not_found', 'That keyword is no longer in the campaign at Google.');
    const before = { criterion_id: criterionId, text: keyword.text, match_type: keyword.matchType, status: keyword.status };
    return { account, current, keyword, before, resourceName: `customers/${account.externalId}/adGroupCriteria/${keyword.adGroupId}~${criterionId}` };
  }

  async function setKeywordStatus(id: string, criterionId: string, status: 'ENABLED' | 'PAUSED', ctx: AdsAdapterContext): Promise<GoogleEditResult> {
    assertEnabled('setKeywordStatus');
    if (status !== 'ENABLED' && status !== 'PAUSED') throw new Error('A Google keyword is either turned on or paused.');
    const { account, keyword, before, resourceName } = await keywordTarget(id, criterionId, ctx);
    if (keyword.status === status) return { state: 'confirmed', before };
    try {
      await call(account, ctx, `/customers/${account.externalId}/adGroupCriteria:mutate`, {
        operations: [{ update: { resourceName, status }, updateMask: 'status' }],
      });
    } catch (error) { return { ...sendFailure(error), before }; }
    return { ...await readBack(async () => {
      const after = (await liveKeywords(id, account, ctx)).find(item => item.criterionId === criterionId);
      return after?.status === status ? null : 'Google answered, but the keyword does not show the new state yet.';
    }), before };
  }

  async function removeKeyword(id: string, criterionId: string, ctx: AdsAdapterContext): Promise<GoogleEditResult> {
    assertEnabled('removeKeyword');
    const { account, current, before, resourceName } = await keywordTarget(id, criterionId, ctx);
    if (current.length <= 1) throw new GoogleEditRefusal('last_keyword', 'A Search campaign keeps at least one keyword.');
    try {
      await call(account, ctx, `/customers/${account.externalId}/adGroupCriteria:mutate`, { operations: [{ remove: resourceName }] });
    } catch (error) { return { ...sendFailure(error), before }; }
    return { ...await readBack(async () => (await liveKeywords(id, account, ctx)).some(item => item.criterionId === criterionId)
      ? 'Google answered, but the keyword still shows.' : null), before };
  }

  async function updateAd(id: string, adId: string, copy: { headlines: string[]; descriptions: string[] }, ctx: AdsAdapterContext): Promise<GoogleEditResult> {
    assertEnabled('updateAd');
    const next = googleAdCopy(copy);
    if (!/^\d{1,20}$/.test(adId)) throw new Error('Google ad ids are numeric.');
    const { account } = await editTarget(id, ctx);
    const current = await liveAd(id, account, ctx);
    if (current.adId !== adId) throw new GoogleEditRefusal('ad_not_found', 'That ad is no longer the campaign’s ad at Google.');
    const before = { ad_id: adId, headlines: current.headlines, descriptions: current.descriptions };
    if (sameTexts(current.headlines, next.headlines) && sameTexts(current.descriptions, next.descriptions)) return { state: 'confirmed', before };
    try {
      // AdService updates the responsive search ad in place: same ad id, and Google reviews the new text again.
      await call(account, ctx, `/customers/${account.externalId}/ads:mutate`, {
        operations: [{
          update: {
            resourceName: `customers/${account.externalId}/ads/${adId}`,
            responsiveSearchAd: { headlines: next.headlines.map(text => ({ text })), descriptions: next.descriptions.map(text => ({ text })) },
          },
          updateMask: 'responsiveSearchAd.headlines,responsiveSearchAd.descriptions',
        }],
      });
    } catch (error) { return { ...sendFailure(error), before }; }
    return { ...await readBack(async () => {
      const after = await liveAd(id, account, ctx);
      return after.adId === adId && sameTexts(after.headlines, next.headlines) && sameTexts(after.descriptions, next.descriptions)
        ? null : 'Google answered, but the ad does not show the new text yet.';
    }), before };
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
        const kept = claimed.object.status === 'refused' && typeof claimed.object.refusal_reason === 'string' && claimed.object.refusal_reason ? { reason: claimed.object.refusal_reason } : {};
        return { state: claimed.object.status === 'refused' ? 'failed' : 'unknown', ...(claimed.object.external_id ? { externalCampaignId: claimed.object.external_id } : {}), detail: 'The atomic Google campaign request already has a durable checkpoint. It will not be created again.', ...kept };
      }
      let answered = false;
      try {
        const created = await call(account, ctx, `/customers/${id}/googleAds:mutate`, body);
        // Google accepted the create; anything that fails after this leaves a campaign that may exist at Google.
        answered = true;
        const response = await call(account, ctx, `/customers/${id}/googleAds:search`, { query: `SELECT campaign.id, campaign.name, campaign.status, campaign.campaign_budget FROM campaign WHERE campaign.name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` });
        const matches = results(response.body).filter(result => record(record(result).campaign).name === name && record(record(result).campaign).status === 'PAUSED');
        if (matches.length !== 1) throw new GoogleProviderError(true, 'Google did not identify exactly one created campaign. Reconcile it before any retry.');
        const externalId = String(record(matches[0]!.campaign).id ?? '');
        if (!/^\d+$/.test(externalId)) throw new GoogleProviderError(true, 'Google returned no valid campaign id. Reconcile the atomic request before any retry.');
        await objects(ctx).update(key, { external_id: externalId, status: 'PAUSED' });
        // Keep the campaign's own budget so "Change budget" can find it. The campaign read names it; the atomic
        // create's first answer is the same budget. A miss here is looked up again on the first edit.
        const budgetId = budgetIdOf(record(matches[0]!.campaign).campaignBudget, id) ?? createdBudgetId(created.body, id);
        if (budgetId) {
          try { await objects(ctx).update(key, { budget_external_id: budgetId }); }
          catch { /* The campaign is confirmed; the budget is looked up from Google on its first edit. */ }
        }
        return { state: 'confirmed', externalCampaignId: externalId };
      } catch (error) {
        // Only a refusal of the create itself is 'refused'; a failed read after Google accepted it is unclear.
        const unclear = answered || !(error instanceof GoogleProviderError) || error.unclear;
        try { await objects(ctx).update(key, { status: unclear ? 'uncertain' : 'refused' }); } catch { /* The durable creating state still prevents another create. */ }
        // Google's own words for a refusal stay with the refused row, so "Your Google campaigns" can show them later.
        const reason = !unclear && error instanceof GoogleProviderError && error.reason ? error.reason : undefined;
        if (reason) {
          try { await objects(ctx).update(key, { refusal_reason: Array.from(reason).slice(0, 300).join('') }); }
          catch { /* The refusal stands; the person still sees the reason in this answer. */ }
        }
        return { state: unclear ? 'unknown' : 'failed', detail: error instanceof Error ? error.message : 'Google campaign creation could not be confirmed.', ...(reason ? { reason } : {}) };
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
    setLifetimeBudget,
    readEditView,
    addKeywords,
    setKeywordStatus,
    removeKeyword,
    updateAd,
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
