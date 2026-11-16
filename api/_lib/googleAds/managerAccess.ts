import type { SupabaseClient } from '@supabase/supabase-js';
import { googleAdsManagerId, googleWasselBillingEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { record } from '../ads/adapters/direct.js';
import type { GoogleAccount } from '../ads/adapters/google.js';
import type { AdsAdapterContext } from '../ads/adapters/types.js';
import { managerAccessToken } from './managerToken.js';

type Environment = Record<string, string | undefined>;

export interface ActiveManagerLink {
  managerId: string;
  billingStatus: string;
  billingStartDateTime: string | null;
}

export async function activeGoogleManagerLink(
  db: SupabaseClient,
  customerId: string,
  env: Environment = process.env,
): Promise<ActiveManagerLink> {
  const managerId = googleAdsManagerId(env);
  if (!/^\d{1,20}$/.test(customerId) || !managerId || !googleWasselBillingEnabled(env)) throw new Error('Wassel manager access is not configured.');
  const { data, error } = await db.from('app_google_ads_billing_links')
    .select('manager_id,link_status,billing_status,billing_start_date_time').eq('customer_id', customerId).maybeSingle();
  const row = record(data);
  if (error || row.manager_id !== managerId || row.link_status !== 'active') throw new Error('An active Wassel manager link is required.');
  return {
    managerId,
    billingStatus: String(row.billing_status ?? 'none'),
    billingStartDateTime: typeof row.billing_start_date_time === 'string' ? row.billing_start_date_time : null,
  };
}

export async function managerGoogleAccount(externalId: string, ctx: AdsAdapterContext): Promise<GoogleAccount> {
  const link = await activeGoogleManagerLink(ctx.db, externalId);
  const token = await managerAccessToken();
  return { externalId, token, managerId: link.managerId, mode: 'client_owned', managerFallback: true };
}
