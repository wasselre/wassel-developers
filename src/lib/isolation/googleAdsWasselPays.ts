import { googleAdsWasselPays as manifest } from '../../../config/runtimeBindings.js';
import { adPlatformEnabled } from './adPlatforms.js';
import { adsFeeNoticeEnabled } from './adsFeeNotice.js';

export interface GoogleAdsWasselPaysCapability {
  campaignsEnabled: boolean;
  wasselBillingEnabled: boolean;
}

export const googleAdsWasselPaysCapability: GoogleAdsWasselPaysCapability = manifest;
type Environment = Record<string, string | undefined>;
const serverEnv = (): Environment => typeof process !== 'undefined' ? process.env : {};

export function googleAdsManagerId(env: Environment = serverEnv()): string | null {
  const id = env.APP_GOOGLE_ADS_MANAGER_ID;
  return id && /^\d{10}$/.test(id) ? id : null;
}

export function googleCampaignsEnabled(
  env: Environment = serverEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  return config.campaignsEnabled === true
    && adPlatformEnabled('google_ads', 'ads', env)
    && env.APP_GOOGLE_ADS_CAMPAIGNS_ENABLED === 'true';
}

export function googleWasselBillingEnabled(
  env: Environment = serverEnv(),
  config: GoogleAdsWasselPaysCapability = googleAdsWasselPaysCapability,
): boolean {
  return googleCampaignsEnabled(env, config)
    && config.wasselBillingEnabled === true
    && env.APP_GOOGLE_ADS_BILLING_ENABLED === 'true'
    && googleAdsManagerId(env) !== null;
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
  env: Environment = serverEnv(),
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
