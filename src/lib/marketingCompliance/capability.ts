import manifest from '../../../config/marketing-compliance.json' with { type: 'json' };
import { publicHttpsLandingUrl } from './preflight.js';

export interface MarketingComplianceCapability {
  aiPolicyReadingEnabled: boolean;
  landingPageChecksEnabled: boolean;
}

export const marketingComplianceCapability: MarketingComplianceCapability = manifest;

export function marketingLandingCheckEnabled(
  enabled = typeof process !== 'undefined' && process.env?.APP_MARKETING_LANDING_CHECK_ENABLED === 'true',
  config: MarketingComplianceCapability = marketingComplianceCapability,
): boolean {
  return enabled && config.landingPageChecksEnabled === true;
}

export function permitsMarketingLandingPage(url: URL, method: string, enabled = marketingLandingCheckEnabled()): boolean {
  return enabled && method === 'HEAD' && publicHttpsLandingUrl(url.href)?.href === url.href;
}
