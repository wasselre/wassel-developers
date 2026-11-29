import { googleAdsWasselPays as manifest } from '../../../config/runtimeBindings.js';
import { adPlatformCapability, adPlatformEnabled } from './adPlatforms.js';
import { adsFeeNoticeEnabled } from './adsFeeNotice.js';

export interface GoogleAdsWasselPaysCapability {
  campaignsEnabled: boolean;
  wasselBillingEnabled: boolean;
  /** Decision C (29 Nov 2026): the customer's own Google Ads billing pays Google; nothing is held in the wallet. */
  clientPaysEnabled?: boolean;
  _comment?: string;
}

export const googleAdsWasselPaysCapability: GoogleAdsWasselPaysCapability = manifest;
type Environment = Record<string, string | undefined>;
const serverEnv = (): Environment | undefined => typeof process !== 'undefined' ? process.env : undefined;
const egressEnv = (): Environment => typeof process !== 'undefined' ? process.env : {};

export function googleAdsManagerId(env: Environment | undefined = serverEnv()): string | null {
  const id = env?.APP_GOOGLE_ADS_MANAGER_ID;
  return id && /^\d{10}$/.test(id) ? id : null;
}

export function googleCampaignsEnabled(
  env: Environment | undefined = serverEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  const configured = config.campaignsEnabled === true && adPlatformCapability.platforms.google_ads?.adsEnabled === true;
  if (!configured) return false;
  if (env === undefined) return true;
  return adPlatformEnabled('google_ads', 'ads', env) && env.APP_GOOGLE_ADS_CAMPAIGNS_ENABLED === 'true';
}

export function googleWasselBillingEnabled(
  env: Environment | undefined = serverEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  if (!googleCampaignsEnabled(env, config) || config.wasselBillingEnabled !== true) return false;
  return env === undefined || (env.APP_GOOGLE_ADS_BILLING_ENABLED === 'true' && googleAdsManagerId(env) !== null);
}

/**
 * The customer-pays turn-on (decision C). Separate from `wasselBillingEnabled`: either, both or neither may be on.
 * It never opens manager egress; the customer's own billing is read with the customer's own Google sign-in.
 */
export function googleClientPaysEnabled(
  env: Environment | undefined = serverEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  if (!googleCampaignsEnabled(env, config) || config.clientPaysEnabled !== true) return false;
  return env === undefined || env.APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED === 'true';
}

export function googleAdsPathEnabled(path: string): boolean {
  return path === '/api/google-ads' && googleCampaignsEnabled();
}

export function adsFeeNoticePathEnabled(path: string): boolean {
  return path === '/api/ads-fee-notice' && adsFeeNoticeEnabled();
}

/** Only the reviewed v26 manager-link, payments and billing calls, plus the manager's token exchange. */
export function permitsGoogleAdsWasselBilling(
  url: URL,
  method: string,
  env: Environment = egressEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  if (!googleWasselBillingEnabled(env, config) || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return false;
  const manager = googleAdsManagerId(env)!;
  if (url.origin === 'https://oauth2.googleapis.com') return method === 'POST' && url.pathname === '/token';
  if (url.origin !== 'https://googleads.googleapis.com') return false;
  const path = url.pathname;
  if (method === 'POST' && path === `/v26/customers/${manager}/customerClientLinks:mutate`) return true;
  if (method === 'POST' && path === `/v26/customers/${manager}/googleAds:search`) return true;
  if (method === 'POST' && /^\/v26\/customers\/\d{1,20}\/customerManagerLinks:mutate$/.test(path)) return true;
  if (method === 'GET' && /^\/v26\/customers\/\d{1,20}\/paymentsAccounts$/.test(path)) return true;
  return method === 'POST' && /^\/v26\/customers\/\d{1,20}\/billingSetups:mutate$/.test(path);
}

export async function permitsGoogleAdsWasselBillingCustomer(
  url: URL,
  method: string,
  customerId: string,
  permitChosenCustomer: (customerId: string) => Promise<boolean>,
  env: Environment = egressEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): Promise<boolean> {
  if (!permitsGoogleAdsWasselBilling(url, method, env, config)) return false;
  const pathCustomer = url.pathname.match(/^\/v26\/customers\/(\d{1,20})\//)?.[1];
  return pathCustomer === customerId && await permitChosenCustomer(customerId);
}

function pauseOnlyBody(body: unknown, customerId: string): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const root = body as Record<string, unknown>;
  if (Object.keys(root).length !== 1 || !Array.isArray(root.operations) || !root.operations.length) return false;
  return root.operations.every(operation => {
    if (!operation || typeof operation !== 'object' || Array.isArray(operation)) return false;
    const candidate = operation as Record<string, unknown>;
    if (Object.keys(candidate).length !== 2 || Object.keys(candidate).sort().join(',') !== 'update,updateMask' || candidate.updateMask !== 'status') return false;
    const update = candidate.update;
    if (!update || typeof update !== 'object' || Array.isArray(update)) return false;
    const value = update as Record<string, unknown>;
    return Object.keys(value).length === 2 && Object.keys(value).sort().join(',') === 'resourceName,status'
      && value.status === 'PAUSED' && typeof value.resourceName === 'string'
      && /^customers\/\d{1,20}\/campaigns\/\d+$/.test(value.resourceName)
      && value.resourceName === `customers/${customerId}/campaigns/${value.resourceName.split('/')[3]}`;
  });
}

export async function permitsGoogleAdsManagerFallback(
  url: URL,
  method: string,
  customerId: string,
  permitActiveLink: (customerId: string) => Promise<boolean>,
  env: Environment = egressEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
  body?: unknown,
): Promise<boolean> {
  if (!googleWasselBillingEnabled(env, config) || method !== 'POST' || url.origin !== 'https://googleads.googleapis.com'
    || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return false;
  const search = url.pathname === `/v26/customers/${customerId}/googleAds:search`;
  const mutation = url.pathname === `/v26/customers/${customerId}/campaigns:mutate`;
  if (!search && !mutation) return false;
  if (mutation && !pauseOnlyBody(body, customerId)) return false;
  return /^\d{1,20}$/.test(customerId) && await permitActiveLink(customerId);
}
