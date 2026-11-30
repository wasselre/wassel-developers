// TikTok ads region relay (TikTok track B2, docs/marketing/platforms/tiktok.md "Ads calls leave from Singapore").
//
// TikTok's API for Business answers an Indian address with 403 "Client IP address is in banned Country list."
// Every deployment runs its functions in Mumbai (vercel.json `regions`, bom1), next to its Supabase project, so
// every TikTok ads call (advertiser token swap, set-up reads, paused creates, status changes, reports and the
// ads monitor) would fail there. Checked live on 2026-11-29 from Vercel: bom1 refused; sin1, fra1 and iad1
// answered; sin1 was the fastest to TikTok's ads hosts and is the nearest to Mumbai.
//
// So only those calls move. The function that wants TikTok keeps running in Mumbai, passes its own egress
// permit there, and then hands the one HTTP request, signed, to /api/tiktok-ads-relay, the only function
// pinned to sin1 (vercel.json `functions`). The relay checks the signature and the host, sends the request
// through its own network guard (the same permits run again there) and gives back TikTok's status and body.
// No database row, file or other platform's call moves; the relay stores nothing.

import { adPlatformCapability, adPlatformEnabled, type AdPlatformCapability } from './adPlatforms.js';

export const TIKTOK_ADS_RELAY_PATH = '/api/tiktok-ads-relay';
/** The Vercel region the relay function runs in (vercel.json `functions`). */
export const TIKTOK_ADS_RELAY_REGION = 'sin1';
/** TikTok's API for Business hosts: production and the ads sandbox. Organic posting hosts are not relayed. */
export const TIKTOK_ADS_HOSTS: readonly string[] = ['business-api.tiktok.com', 'sandbox-ads.tiktok.com'];

type Environment = Record<string, string | undefined>;
const serverEnv = (): Environment => typeof process !== 'undefined' ? process.env : {};

/** The relay carries only TikTok ads calls, so it exists only while TikTok ads are on for this deployment. */
export function tiktokAdsRelayEnabled(env: Environment = serverEnv(), config: AdPlatformCapability = adPlatformCapability): boolean {
  return adPlatformEnabled('tiktok', 'ads', env, config);
}

export function tiktokAdsRelayPathEnabled(path: string, env: Environment = serverEnv(), config: AdPlatformCapability = adPlatformCapability): boolean {
  return path === TIKTOK_ADS_RELAY_PATH && tiktokAdsRelayEnabled(env, config);
}

export function isTikTokAdsHost(url: URL): boolean {
  return TIKTOK_ADS_HOSTS.includes(url.hostname.toLowerCase());
}

/**
 * True on Vercel anywhere but the relay's own region. Off Vercel (local work, tests, scripts) calls go direct.
 * A Vercel function with no region in its environment is relayed: the relay itself refuses to run anywhere
 * but sin1, so a request can never loop.
 */
export function tiktokAdsRelayNeeded(env: Environment = serverEnv()): boolean {
  const region = env.VERCEL_REGION?.trim();
  if (region) return region !== TIKTOK_ADS_RELAY_REGION;
  return env.VERCEL === '1';
}
