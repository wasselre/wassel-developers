// Wassel's own billing-admin member on a client's LinkedIn ad account. Its token only reads campaign state and
// reports and pauses campaigns (status-only), never creates or turns anything on.
import type { SupabaseClient } from '@supabase/supabase-js';
import { linkedinWasselBillingEnabled, permitsLinkedinWasselFallback } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { record, type LinkedinPermit } from './transport.js';

type Environment = Record<string, string | undefined>;

export interface LinkedinAccount {
  externalId: string;
  token: string;
  mode: 'client_owned';
  /** True when this is Wassel's billing-admin token rather than the client's. */
  wassel?: boolean;
}

export class WasselTokenError extends Error {
  constructor(readonly code: 'wassel_token_unavailable' | 'billing_admin_required') {
    super(code);
    this.name = 'WasselTokenError';
  }
}

/**
 * Wassel was read back as billing admin at least once. A later unreadable check does not take away Wassel's
 * ability to pause; if the client removed Wassel, LinkedIn itself refuses Wassel's token.
 */
export async function wasselVerified(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data, error } = await db.from('app_linkedin_ads_billing_admin').select('wassel_since').eq('ad_account_id', accountId).maybeSingle();
  if (error) return false;
  return typeof record(data).wassel_since === 'string';
}

export async function wasselLinkedinAccount(db: SupabaseClient, accountId: string, env: Environment = process.env): Promise<LinkedinAccount> {
  if (!linkedinWasselBillingEnabled(env)) throw new WasselTokenError('wassel_token_unavailable');
  const token = env.APP_LINKEDIN_ADS_WASSEL_ACCESS_TOKEN?.trim();
  if (!token) throw new WasselTokenError('wassel_token_unavailable');
  if (!/^\d{1,20}$/.test(accountId) || !await wasselVerified(db, accountId)) throw new WasselTokenError('billing_admin_required');
  return { externalId: accountId, token, mode: 'client_owned', wassel: true };
}

/** The campaign is Wassel's own, registered under this ad account. */
export async function campaignInAccount(db: SupabaseClient, campaignId: string, accountId: string): Promise<boolean> {
  const { data, error } = await db.from('app_ad_platform_objects').select('parent')
    .eq('platform', 'linkedin').eq('kind', 'campaign').eq('external_id', campaignId).maybeSingle();
  return !error && record(data).parent === accountId;
}

export function wasselPermit(db: SupabaseClient): LinkedinPermit {
  return (url, method, accountId, body) => permitsLinkedinWasselFallback(url, method, accountId, id => wasselVerified(db, id), body,
    undefined, undefined, (campaignId, id) => campaignInAccount(db, campaignId, id));
}
