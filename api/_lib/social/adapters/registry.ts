import adapterMap from '../../../../config/social-adapters.json';
import { isSocialPlatform } from '../../instagram/provider.js';
import { createBundleAdapter, type BundleProvider } from './bundle.js';
import { facebookMetaAdapter, metaAdapter } from './meta.js';
import { tiktokAdapter } from './tiktok.js';
import { snapchatAdapter } from './snapchat.js';
import { linkedinAdapter } from './linkedin.js';
import { xAdapter } from './x.js';
import { disabledSocialAdapter, SOCIAL_ADAPTER_PLATFORMS, type SocialAdapter, type SocialAdapterPlatform } from './types.js';

export type SocialAdapterName = 'bundle' | 'meta' | 'tiktok' | 'snapchat' | 'linkedin' | 'x' | 'none';
export const SOCIAL_ADAPTERS = adapterMap as Record<SocialAdapterPlatform, SocialAdapterName>;

export function isSocialAdapterPlatform(value: unknown): value is SocialAdapterPlatform {
  return typeof value === 'string' && (SOCIAL_ADAPTER_PLATFORMS as readonly string[]).includes(value);
}

export function getSocialAdapter(
  platform: SocialAdapterPlatform,
  options: { bundleProvider?: BundleProvider } = {},
): SocialAdapter {
  const selected = SOCIAL_ADAPTERS[platform];
  if (selected === 'bundle' && isSocialPlatform(platform)) return createBundleAdapter(platform, options.bundleProvider);
  if (selected === 'meta') {
    if (platform === 'instagram') return metaAdapter;
    if (platform === 'facebook') return facebookMetaAdapter;
  }
  if (selected === 'tiktok' && platform === 'tiktok') return tiktokAdapter;
  if (selected === 'snapchat' && platform === 'snapchat') return snapchatAdapter;
  if (selected === 'linkedin' && platform === 'linkedin') return linkedinAdapter;
  if (selected === 'x' && platform === 'x') return xAdapter;
  return disabledSocialAdapter(platform);
}
