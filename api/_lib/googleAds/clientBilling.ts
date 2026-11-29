// Customer pays Google (decision C, 29 Nov 2026): docs/marketing/wassel-pays.md, "Who pays Google".
import type { SupabaseClient } from '@supabase/supabase-js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { registryGoogleAccount, googleAdsTransport, type GoogleAccount, type GoogleTransport } from '../ads/adapters/google.js';
import { record, type AdPlatformPermit } from '../ads/adapters/direct.js';
import type { AdsAdapterContext } from '../ads/adapters/types.js';
import { billingSetupIsCurrent, billingSetupQuery, paymentsAccountResource, riyadhWallTime } from './billingLink.js';

export class GoogleClientBillingError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'GoogleClientBillingError';
  }
}

export interface ClientBillingOptions {
  transport?: GoogleTransport;
  resolveAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  permit?: AdPlatformPermit;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export interface ClientBillingSetup {
  billing_setup_id: string;
  payments_account: string | null;
  start_date_time: string;
}

/** Wassel's own billing has started (or its state is unclear) for this customer, so Google may bill Wassel. */
const WASSEL_BILLING_STARTED = ['pending', 'approved_held', 'approved', 'stop_requested', 'failed'];

export async function wasselBillingStarted(db: SupabaseClient, customerId: string): Promise<boolean> {
  const { data, error } = await db.from('app_google_ads_billing_links').select('billing_status,removal_confirmed_at')
    .eq('customer_id', customerId).maybeSingle();
  if (error) throw new GoogleClientBillingError(503, 'billing_link_unavailable');
  const row = record(data);
  return WASSEL_BILLING_STARTED.includes(String(row.billing_status ?? 'none')) && !row.removal_confirmed_at;
}

/**
 * Reads the customer's own billing setups with the customer's own Google sign-in and requires an approved, current
 * one that is not Wassel's payments account. It never uses Wassel's manager login or a login-customer-id: a customer
 * that only Wassel's manager could read is refused, not read another way.
 */
export async function requireClientBilling(db: SupabaseClient, actorId: string, customerId: string, options: ClientBillingOptions = {}): Promise<ClientBillingSetup> {
  if (!/^\d{1,20}$/.test(customerId)) throw new GoogleClientBillingError(409, 'customer_not_connected');
  if (await wasselBillingStarted(db, customerId)) throw new GoogleClientBillingError(409, 'wassel_billing_active');
  let account: GoogleAccount;
  try { account = await (options.resolveAccount ?? registryGoogleAccount)(customerId, { db, actorId }); }
  catch (error) {
    // registryGoogleAccount says "could not be reached" only for a temporary renewal failure; anything else needs a reconnect.
    if (error instanceof Error && /could not be reached/i.test(error.message)) throw new GoogleClientBillingError(503, 'client_billing_unavailable');
    throw new GoogleClientBillingError(409, 'customer_not_connected');
  }
  if (account.externalId !== customerId || account.mode !== 'client_owned' || account.managerFallback || account.managerId) {
    throw new GoogleClientBillingError(409, 'customer_not_connected');
  }
  const url = new URL(`https://googleads.googleapis.com/v26/customers/${customerId}/googleAds:search`);
  const permit = options.permit ?? ((candidate: URL, method: string, id: string) => permitsAdPlatform(candidate, method, {
    operation: 'ads', accountExternalId: id,
    permitAccount: (platform, externalId) => permitsSocialAccount(platform, externalId, createSocialConnectionRequest(db)),
  }));
  let permitted = false;
  try { permitted = await permit(url, 'POST', customerId); } catch { permitted = false; }
  if (!permitted) throw new GoogleClientBillingError(503, 'egress_refused');
  let response;
  try {
    // No login-customer-id: the customer's sign-in opens its own account directly.
    response = await (options.transport ?? googleAdsTransport)({ url: url.href, method: 'POST', token: account.token, body: { query: billingSetupQuery } });
  } catch { throw new GoogleClientBillingError(503, 'client_billing_unavailable'); }
  const body = record(response.body);
  if (response.status < 200 || response.status >= 300 || response.body === null || body.error) {
    throw new GoogleClientBillingError(503, 'client_billing_unavailable');
  }
  const rows = Array.isArray(body.results) ? body.results.map(record) : [];
  const at = riyadhWallTime((options.now ?? Date.now)());
  const current = rows.map(row => record(row.billingSetup))
    .filter(setup => /^\d+$/.test(String(setup.id ?? '')) && billingSetupIsCurrent(setup, at));
  const wassel = paymentsAccountResource(customerId, options.env ?? process.env);
  if (wassel !== null && current.some(setup => setup.paymentsAccount === wassel)) throw new GoogleClientBillingError(409, 'wassel_billing_active');
  const own = current[0];
  if (!own) throw new GoogleClientBillingError(409, 'client_billing_missing');
  return {
    billing_setup_id: String(own.id),
    payments_account: typeof own.paymentsAccount === 'string' ? own.paymentsAccount : null,
    start_date_time: String(own.startDateTime),
  };
}
