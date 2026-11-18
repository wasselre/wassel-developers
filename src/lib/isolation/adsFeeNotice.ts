import { adsFeeNotice as manifest } from '../../../config/runtimeBindings.js';

export const AD_FEE_ROUTES = ['google_ads', 'linkedin', 'tiktok', 'snapchat', 'x'] as const;
export type AdFeeRoute = (typeof AD_FEE_ROUTES)[number];

export interface AdsFeeNoticeCapability {
  enabled: boolean;
  version: string;
  termsUrl: string;
}

export const adsFeeNoticeCapability: AdsFeeNoticeCapability = manifest;

export function adsFeeNoticeEnabled(config: AdsFeeNoticeCapability = adsFeeNoticeCapability): boolean {
  return config.enabled === true;
}

export function isAdFeeRoute(value: unknown): value is AdFeeRoute {
  return typeof value === 'string' && (AD_FEE_ROUTES as readonly string[]).includes(value);
}
