import manifest from '../../../config/ads-billing.json' with { type: 'json' };

export interface AdsBillingCapability {
  holdsEnabled: boolean;
  settlementEnabled: boolean;
}

export const adsBillingCapability: AdsBillingCapability = manifest;
const serverEnv = (): Record<string, string | undefined> => (typeof process !== 'undefined' && process.env ? process.env : {});

export function adsHoldsEnabled(
  env: Record<string, string | undefined> = serverEnv(),
  config: AdsBillingCapability = adsBillingCapability,
): boolean {
  return config.holdsEnabled === true && env.APP_ADS_HOLDS_ENABLED === 'true';
}

export function adsSettlementEnabled(
  env: Record<string, string | undefined> = serverEnv(),
  config: AdsBillingCapability = adsBillingCapability,
): boolean {
  return adsHoldsEnabled(env, config) && config.settlementEnabled === true;
}
