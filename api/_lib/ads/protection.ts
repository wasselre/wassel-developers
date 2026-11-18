import type { SupabaseClient } from '@supabase/supabase-js';
import { adsMonitorEnabled } from '../../../src/lib/isolation/adsBilling.js';

export class AdsProtectionError extends Error {
  readonly status = 409;
  readonly code = 'spending_protection_unavailable';
  constructor() { super('Spending protection must be running and healthy before turning on a paid campaign.'); }
}

export async function requireFreshProtection(db: SupabaseClient, platform: string, accountId: string,
  enabled: () => boolean = adsMonitorEnabled): Promise<void> {
  if (!enabled()) throw new AdsProtectionError();
  const { data, error } = await db.rpc('app_ads_monitor_ready', { p_platform: platform, p_account: accountId });
  if (error || data !== true) throw new AdsProtectionError();
}
