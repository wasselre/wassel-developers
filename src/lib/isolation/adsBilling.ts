import { adsBilling as manifest } from '../../../config/runtimeBindings.js';

export interface AdsBillingCapability {
  monitorEnabled?: boolean;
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

/** Monitoring warms up before any paid campaign can be activated. */
export function adsMonitorEnabled(
  env: Record<string, string | undefined> = serverEnv(),
  config: AdsBillingCapability = adsBillingCapability,
): boolean {
  return config.monitorEnabled === true && env.APP_ADS_MONITOR_ENABLED === 'true';
}

export function adsMonitorPathEnabled(path:string):boolean { return path==='/api/cron/ads' && adsMonitorEnabled(); }
