// LinkedIn ads that Wassel pays for (B14 LinkedIn, B24). Contract: docs/marketing/platforms/linkedin.md, "Ads writes".
import { linkedinAdsWasselPays as manifest } from '../../../config/runtimeBindings.js';
import { adPlatformCapability, adPlatformEnabled } from './adPlatforms.js';

export interface LinkedinAdsWasselPaysCapability {
  campaignsEnabled: boolean;
  billingAdminGuideEnabled: boolean;
  wasselBillingEnabled: boolean;
  _comment?: string;
}

export const linkedinAdsWasselPaysCapability: LinkedinAdsWasselPaysCapability = manifest;
export const LINKEDIN_API_VERSION = '202610';
export const LINKEDIN_ADS_SCOPES = ['rw_ads', 'r_ads_reporting'] as const;
export const LINKEDIN_ANALYTICS_FIELDS = 'dateRange,pivotValues,impressions,clicks,costInLocalCurrency';

type Environment = Record<string, string | undefined>;
const serverEnv = (): Environment | undefined => typeof process !== 'undefined' ? process.env : undefined;
const egressEnv = (): Environment => typeof process !== 'undefined' ? process.env : {};

/** Wassel's billing-admin member, `urn:li:person:{id}` (adAccountUsers `user`). Non-secret, never hard-coded. */
export function linkedinWasselBillingAdmin(env: Environment | undefined = serverEnv()): string | null {
  const urn = env?.APP_LINKEDIN_ADS_BILLING_ADMIN_PERSON?.trim();
  return urn && /^urn:li:person:[A-Za-z0-9_-]{1,64}$/.test(urn) ? urn : null;
}

/**
 * Campaign routes (B14). `env === undefined` is the browser: the compiled config alone decides whether the
 * screens render; every server route also needs the environment switches.
 */
export function linkedinCampaignsEnabled(
  env: Environment | undefined = serverEnv(),
  config: LinkedinAdsWasselPaysCapability = linkedinAdsWasselPaysCapability,
): boolean {
  const configured = config.campaignsEnabled === true && adPlatformCapability.platforms.linkedin?.adsEnabled === true;
  if (!configured) return false;
  if (env === undefined) return true;
  return adPlatformEnabled('linkedin', 'ads', env) && env.APP_LINKEDIN_ADS_CAMPAIGNS_ENABLED === 'true';
}

/** The guided billing-admin screen and its "Check again" read (B24). */
export function linkedinBillingAdminGuideEnabled(
  env: Environment | undefined = serverEnv(),
  config: LinkedinAdsWasselPaysCapability = linkedinAdsWasselPaysCapability,
): boolean {
  if (!linkedinCampaignsEnabled(env, config) || config.billingAdminGuideEnabled !== true) return false;
  return env === undefined || linkedinWasselBillingAdmin(env) !== null;
}

/** Wassel paying LinkedIn: turn-on, holds and the Wassel-token pause. Off until the wassel-pays.md preconditions hold. */
export function linkedinWasselBillingEnabled(
  env: Environment | undefined = serverEnv(),
  config: LinkedinAdsWasselPaysCapability = linkedinAdsWasselPaysCapability,
): boolean {
  if (!linkedinBillingAdminGuideEnabled(env, config) || config.wasselBillingEnabled !== true) return false;
  return env === undefined || env.APP_LINKEDIN_ADS_BILLING_ENABLED === 'true';
}

export function linkedinAdsPathEnabled(path: string): boolean {
  return path === '/api/linkedin-ads' && linkedinCampaignsEnabled();
}

export type LinkedinRouteKind =
  | 'campaign_search' | 'member_accounts' | 'account_users' | 'account' | 'group_create' | 'campaign_create' | 'creative_create'
  | 'campaign_update' | 'creative_update' | 'campaign_read' | 'analytics_campaign' | 'analytics_account' | 'locations';

export interface LinkedinRoute {
  kind: LinkedinRouteKind;
  /** The ad account in the path or query, when the request names one. */
  account: string | null;
  /** The campaign id for analytics by campaign; bound to the registry by the caller. */
  campaign: string | null;
  method: 'GET' | 'POST';
}

function exactKeys(url: URL, expected: Record<string, string | RegExp>): boolean {
  const keys = [...url.searchParams.keys()];
  if (keys.length !== Object.keys(expected).length || new Set(keys).size !== keys.length) return false;
  return Object.entries(expected).every(([key, value]) => {
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) return false;
    return typeof value === 'string' ? values[0] === value : value.test(values[0]!);
  });
}

const DATE_RANGE = /^\(start:\(year:\d{4},month:\d{1,2},day:\d{1,2}\),end:\(year:\d{4},month:\d{1,2},day:\d{1,2}\)\)$/;

/** The exact reviewed LinkedIn ads calls. Anything else, including any extra query key, is refused. */
export function linkedinAdsRoute(url: URL, method: string): LinkedinRoute | null {
  if (url.protocol !== 'https:' || url.origin !== 'https://api.linkedin.com' || url.username || url.password || url.hash) return null;
  const verb = method.toUpperCase();
  const path = url.pathname;
  const route = (kind: LinkedinRouteKind, account: string | null, campaign: string | null = null): LinkedinRoute =>
    ({ kind, account, campaign, method: verb as 'GET' | 'POST' });
  if (verb === 'GET') {
    if (path === '/rest/adAccountUsers') {
      if (exactKeys(url, { q: 'authenticatedUser' })) return route('member_accounts', null);
      const match = url.searchParams.get('accounts')?.match(/^urn:li:sponsoredAccount:(\d{1,20})$/);
      return match && exactKeys(url, { q: 'accounts', accounts: /^urn:li:sponsoredAccount:\d{1,20}$/ }) ? route('account_users', match[1]!) : null;
    }
    const account = path.match(/^\/rest\/adAccounts\/(\d{1,20})$/);
    if (account) return url.search === '' ? route('account', account[1]!) : null;
    const searchAccount=path.match(/^\/rest\/adAccounts\/(\d{1,20})\/adCampaigns$/);
    if(searchAccount){
      const expected:Record<string,string|RegExp>={q:'search',search:'(status:(values:List(ACTIVE)))',pageSize:'100'};
      if(url.searchParams.has('pageToken'))expected.pageToken=/^[^\u0000-\u001f]{1,2048}$/;
      return exactKeys(url,expected)?route('campaign_search',searchAccount[1]!):null;
    }
    const campaign = path.match(/^\/rest\/adAccounts\/(\d{1,20})\/adCampaigns\/(\d{1,20})$/);
    if (campaign) return url.search === '' ? route('campaign_read', campaign[1]!, campaign[2]!) : null;
    if (path === '/rest/adAnalytics') {
      const base = { q: 'analytics', pivot: 'CAMPAIGN', timeGranularity: 'DAILY', dateRange: DATE_RANGE, fields: LINKEDIN_ANALYTICS_FIELDS };
      const byCampaign = url.searchParams.get('campaigns')?.match(/^List\(urn:li:sponsoredCampaign:(\d{1,20})\)$/);
      if (byCampaign && exactKeys(url, { ...base, campaigns: /^List\(urn:li:sponsoredCampaign:\d{1,20}\)$/ })) return route('analytics_campaign', null, byCampaign[1]!);
      const byAccount = url.searchParams.get('accounts')?.match(/^List\(urn:li:sponsoredAccount:(\d{1,20})\)$/);
      if (byAccount && exactKeys(url, { ...base, accounts: /^List\(urn:li:sponsoredAccount:\d{1,20}\)$/ })) return route('analytics_account', byAccount[1]!);
      return null;
    }
    if (path === '/rest/adTargetingEntities') {
      return exactKeys(url, {
        q: 'typeahead', facet: 'urn:li:adTargetingFacet:locations', query: /^[^\u0000-\u001f]{2,60}$/,
        queryVersion: 'QUERY_USES_URNS', 'locale.language': 'en', 'locale.country': 'US',
      }) ? route('locations', null) : null;
    }
    return null;
  }
  if (verb !== 'POST' || url.search !== '') return null;
  const collection = path.match(/^\/rest\/adAccounts\/(\d{1,20})\/(adCampaignGroups|adCampaigns|creatives)$/);
  if (collection) {
    const kind = collection[2] === 'adCampaignGroups' ? 'group_create' : collection[2] === 'adCampaigns' ? 'campaign_create' : 'creative_create';
    return route(kind, collection[1]!);
  }
  const campaign = path.match(/^\/rest\/adAccounts\/(\d{1,20})\/adCampaigns\/(\d{1,20})$/);
  if (campaign) return route('campaign_update', campaign[1]!, campaign[2]!);
  const creative = path.match(/^\/rest\/adAccounts\/(\d{1,20})\/creatives\/urn%3Ali%3AsponsoredCreative%3A(\d{1,20})$/);
  return creative ? route('creative_update', creative[1]!) : null;
}

/** Global egress gate: the reviewed paths only, and only while the campaign switches are on. */
export function permitsLinkedinAdsWasselPays(
  url: URL,
  method: string,
  env: Environment = egressEnv(),
  config: LinkedinAdsWasselPaysCapability = linkedinAdsWasselPaysCapability,
): boolean {
  if (!linkedinCampaignsEnabled(env, config)) return false;
  const route = linkedinAdsRoute(url, method);
  if (!route) return false;
  if (route.kind === 'account_users') return linkedinBillingAdminGuideEnabled(env, config);
  return true;
}

/** The only body Wassel's own billing-admin token may send: a status-only pause. */
export function pauseOnlyBody(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const root = body as Record<string, unknown>;
  if (Object.keys(root).length !== 1 || !root.patch || typeof root.patch !== 'object' || Array.isArray(root.patch)) return false;
  const patch = root.patch as Record<string, unknown>;
  if (Object.keys(patch).length !== 1 || !patch.$set || typeof patch.$set !== 'object' || Array.isArray(patch.$set)) return false;
  const set = patch.$set as Record<string, unknown>;
  return Object.keys(set).length === 1 && set.status === 'PAUSED';
}

/**
 * Wassel's billing-admin token: campaign status reads, analytics, the billing-admin read and the status-only
 * pause, on an ad account whose billing admin Wassel has verified. Never creates or turns anything on.
 * Analytics by campaign name no account in the URL, so the campaign must be Wassel's own, under that account.
 */
export async function permitsLinkedinWasselFallback(
  url: URL,
  method: string,
  accountId: string,
  verified: (accountId: string) => Promise<boolean>,
  body?: unknown,
  env: Environment = egressEnv(),
  config: LinkedinAdsWasselPaysCapability = linkedinAdsWasselPaysCapability,
  owned: (campaignId: string, accountId: string) => Promise<boolean> = async () => false,
): Promise<boolean> {
  if (!linkedinWasselBillingEnabled(env, config) || !/^\d{1,20}$/.test(accountId)) return false;
  const route = linkedinAdsRoute(url, method);
  if (!route) return false;
  const allowed = route.kind === 'account' || route.kind === 'campaign_search' || route.kind === 'campaign_read' || route.kind === 'analytics_campaign' || route.kind === 'analytics_account'
    || route.kind === 'account_users' || (route.kind === 'campaign_update' && pauseOnlyBody(body));
  if (!allowed || (route.account !== null && route.account !== accountId)) return false;
  try {
    if (route.kind === 'analytics_campaign' && !await owned(route.campaign!, accountId)) return false;
    return await verified(accountId);
  } catch { return false; }
}
