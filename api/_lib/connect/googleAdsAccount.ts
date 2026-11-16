import type { SupabaseClient } from '@supabase/supabase-js';

/** One Google Ads customer found through the client's Google login (20261112301600). */
export interface GoogleAdsAccountChoice {
  id: string;
  displayName: string;
  customerId: string;
  manager: boolean;
  currency: string | null;
  /** False when Google did not return the customer's details; such a customer cannot be chosen. */
  readable: boolean;
  /** The customer and the Google login it came from are both connected. */
  connected: boolean;
  chosen: boolean;
}

export type GoogleAdsChoiceErrorCode = 'choice_not_found' | 'manager_account' | 'account_unreadable' | 'not_connected' | 'campaigns_active' | 'unavailable';

export class GoogleAdsChoiceError extends Error {
  constructor(readonly code: GoogleAdsChoiceErrorCode) {
    super(code);
    this.name = 'GoogleAdsChoiceError';
  }
}

const CODES: readonly GoogleAdsChoiceErrorCode[] = ['choice_not_found', 'manager_account', 'account_unreadable', 'not_connected', 'campaigns_active'];

export async function listGoogleAdsAccountChoices(client: SupabaseClient): Promise<GoogleAdsAccountChoice[]> {
  const { data, error } = await client.rpc('app_google_ads_customer_choices_list');
  if (error) throw new GoogleAdsChoiceError('unavailable');
  return ((data ?? []) as Record<string, unknown>[]).map(row => ({
    id: String(row.id),
    displayName: String(row.display_name),
    customerId: String(row.customer_id),
    manager: row.manager === true,
    currency: typeof row.currency === 'string' ? row.currency : null,
    readable: row.readable === true,
    connected: row.health === 'connected' && row.login_health === 'connected',
    chosen: row.chosen === true,
  }));
}

export async function chooseGoogleAdsAccount(client: SupabaseClient, id: string, chosenBy: string): Promise<void> {
  const { error } = await client.rpc('app_google_ads_customer_choose', { p_connection: id, p_chosen_by: chosenBy });
  if (!error) return;
  const code = CODES.find(candidate => error.message?.includes(candidate));
  throw new GoogleAdsChoiceError(code ?? 'unavailable');
}

export async function readdGoogleAdsAccount(client: SupabaseClient, id: string): Promise<void> {
  const registryId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
  const { error } = registryId
    ? await client.rpc('app_google_ads_customer_readd', { p_connection: id })
    : await client.rpc('app_google_ads_customer_readd_by_external_id', { p_customer: id });
  if (!error) return;
  const code = CODES.find(candidate => error.message?.includes(candidate));
  throw new GoogleAdsChoiceError(code ?? 'unavailable');
}

export async function unmarkGoogleAdsAccount(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.rpc('app_google_ads_customer_unmark', { p_connection: id });
  if (error) throw new GoogleAdsChoiceError('unavailable');
}
