import { metaAdsAdapter } from './meta.js';
import { tiktokAdsAdapter } from './tiktok.js';
import { snapchatAdsAdapter } from './snapchat.js';
import { googleAdsAdapter } from './google.js';
import { linkedinAdsAdapter } from './linkedin.js';
import { xAdsAdapter } from './x.js';
import { ADS_ADAPTER_PLATFORMS, type AdsAdapter, type AdsAdapterPlatform } from './types.js';

export function isAdsAdapterPlatform(value: unknown): value is AdsAdapterPlatform {
  return typeof value === 'string' && (ADS_ADAPTER_PLATFORMS as readonly string[]).includes(value);
}

export function getAdsAdapter(platform: AdsAdapterPlatform): AdsAdapter {
  if (platform === 'meta') return metaAdsAdapter;
  if (platform === 'tiktok') return tiktokAdsAdapter;
  if (platform === 'snapchat') return snapchatAdsAdapter;
  if (platform === 'google_ads') return googleAdsAdapter;
  if (platform === 'linkedin') return linkedinAdsAdapter;
  return xAdsAdapter;
}
