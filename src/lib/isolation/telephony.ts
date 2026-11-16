import { telephony } from '../../../config/runtimeBindings.js';

export const telephonyCapability = telephony;
export type TelephonyProvider = keyof typeof telephony.providers;

/**
 * Automatic Hatif onboarding through Hatif's Partner API (Sales V1 S6). Its own switch, off until Wassel holds a
 * partner key, and only ever on together with the calling capability itself.
 */
export function telephonyOnboardingEnabled(enabled = telephony.enabled, onboarding = telephony.partnerOnboarding.enabled): boolean {
  return enabled && onboarding;
}

export function telephonyPathEnabled(path: string, enabled = telephony.enabled, onboarding = telephony.partnerOnboarding.enabled): boolean {
  if (path === telephony.partnerOnboarding.apiPath) return telephonyOnboardingEnabled(enabled, onboarding);
  return enabled && (telephony.apiPaths as readonly string[]).includes(path);
}

export function telephonyProviderEnabled(provider: TelephonyProvider, enabled = telephony.enabled): boolean {
  return enabled && telephony.providers[provider].enabled;
}

export function validMaqsamApiOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash
      && new RegExp(telephony.providers.maqsam.apiOriginPattern).test(url.origin);
  } catch { return false; }
}

export function maqsamPortalOrigin(apiOrigin: string): string {
  if (!validMaqsamApiOrigin(apiOrigin)) throw new Error('Invalid Maqsam API origin.');
  const url = new URL(apiOrigin);
  url.hostname = url.hostname.replace(/^api\./, 'portal.');
  return url.origin;
}

export function telephonyEdgeEnabled(provider: TelephonyProvider, env: Record<string, string | undefined> = process.env): boolean {
  return telephonyProviderEnabled(provider) && env.TELEPHONY_ENABLED === 'true';
}
