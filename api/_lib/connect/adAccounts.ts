// B7: the Meta ad-account picker's server side (docs/marketing/platforms/meta.md §3.1).
// Built to the published spec, not observed live. Tokens never leave the database: the choose RPC copies the
// portfolio's Vault secret into the chosen ad account's own Vault secret.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetaAdAccountChoice } from './discovery/meta.js';

type RpcClient = Pick<SupabaseClient, 'rpc'>;

/** What the browser receives: no token, no secret name, no Wassel user id. */
export interface MetaAdAccountOption {
  id: string;
  businessName: string;
  relation: 'owned' | 'client';
  accountName: string;
  /** The account's number without `act_`, shown only when two accounts share a name. */
  accountNumber: string;
  currency: string | null;
  status: 'active' | 'disabled' | 'unsettled' | 'review' | 'grace' | 'closing' | 'closed' | 'unknown';
  hasFundingSource: boolean;
  chosen: boolean;
  chosenHealth: string | null;
}

export interface MetaAdAccountList {
  accounts: MetaAdAccountOption[];
  /** A Wassel-managed Meta account is registered, so campaigns run there and nothing can be chosen. */
  managedPresent: boolean;
}

export class MetaAdAccountChoiceError extends Error {
  constructor(public readonly code: 'choice_not_found' | 'business_not_connected' | 'account_not_active' | 'managed_account_present' | 'unavailable') {
    super(code);
    this.name = 'MetaAdAccountChoiceError';
  }
}

/** account_status values from the AdAccount reference (meta.md §3.1). */
export function adAccountStatus(value: unknown): MetaAdAccountOption['status'] {
  switch (value) {
    // 201 ANY_ACTIVE and 202 ANY_CLOSED are filter values; only 1 can run campaigns (the choose RPC agrees).
    case 1: return 'active';
    case 2: return 'disabled';
    case 3: return 'unsettled';
    case 7: case 8: return 'review';
    case 9: return 'grace';
    case 100: return 'closing';
    case 101: case 202: return 'closed';
    default: return 'unknown';
  }
}

export async function replaceMetaAdAccountChoices(client: RpcClient, businessConnectionId: string, choices: MetaAdAccountChoice[]): Promise<number> {
  const { data, error } = await client.rpc('app_meta_ad_account_choices_replace', {
    p_business_connection: businessConnectionId,
    p_choices: choices,
  });
  if (error) throw new Error('The Meta ad account list could not be saved.');
  return typeof data === 'number' ? data : 0;
}

function row(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function listMetaAdAccountChoices(client: RpcClient): Promise<MetaAdAccountList> {
  const { data, error } = await client.rpc('app_meta_ad_account_choices_list');
  if (error || !Array.isArray(data)) throw new MetaAdAccountChoiceError('unavailable');
  let managedPresent = false;
  const accounts: MetaAdAccountOption[] = [];
  for (const value of data) {
    const item = row(value);
    if (item.managed_present === true) managedPresent = true;
    const id = typeof item.id === 'string' ? item.id : null;
    const adAccountId = typeof item.ad_account_id === 'string' && /^act_\d+$/.test(item.ad_account_id) ? item.ad_account_id : null;
    if (!id || !adAccountId) continue;
    accounts.push({
      id,
      businessName: typeof item.business_name === 'string' ? item.business_name : '',
      relation: item.relation === 'client' ? 'client' : 'owned',
      accountName: typeof item.account_name === 'string' ? item.account_name : '',
      accountNumber: adAccountId.slice(4),
      currency: typeof item.currency === 'string' ? item.currency : null,
      status: adAccountStatus(item.account_status),
      hasFundingSource: item.has_funding_source === true,
      chosen: item.chosen === true,
      chosenHealth: typeof item.chosen_health === 'string' ? item.chosen_health : null,
    });
  }
  return { accounts, managedPresent };
}

const CHOOSE_ERRORS = ['choice_not_found', 'business_not_connected', 'account_not_active', 'managed_account_present'] as const;

export async function chooseMetaAdAccount(client: RpcClient, choiceId: string, connectedBy: string | null): Promise<string> {
  const { data, error } = await client.rpc('app_meta_ad_account_choose', { p_choice: choiceId, p_connected_by: connectedBy });
  if (error) {
    const code = CHOOSE_ERRORS.find(candidate => error.message?.includes(candidate));
    throw new MetaAdAccountChoiceError(code ?? 'unavailable');
  }
  if (typeof data !== 'string') throw new MetaAdAccountChoiceError('unavailable');
  return data;
}
