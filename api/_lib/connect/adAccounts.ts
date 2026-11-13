// B7: the Meta ad-account picker's server side (docs/marketing/platforms/meta.md §3.1).
// Built to the published spec, not observed live. Tokens never leave the database: the choose RPC copies the
// portfolio's Vault secret into the chosen ad account's own Vault secret.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MetaBusinessDiscovery } from './discovery/meta.js';

type RpcClient = Pick<SupabaseClient, 'rpc'>;

export type AdAccountStatus = 'active' | 'disabled' | 'unsettled' | 'review' | 'grace' | 'closing' | 'closed' | 'unknown';

/** What the browser receives: no token, no secret name, no Wassel user id. */
export interface MetaAdAccountOption {
  id: string;
  businessName: string;
  relation: 'owned' | 'client';
  accountName: string;
  /** The account's number without `act_`, shown only when two accounts share a name. */
  accountNumber: string;
  currency: string | null;
  status: AdAccountStatus;
  hasFundingSource: boolean;
  chosen: boolean;
  /** For the chosen account: `connected`, or a state that needs the client to reconnect Meta. */
  chosenHealth: string | null;
  /** The Meta login the account was listed through. */
  loginHealth: string | null;
}

/** A Page or Instagram account found through the same Meta login (BW-1). */
export interface MetaIdentityOption {
  id: string;
  kind: 'page' | 'ig_account';
  name: string;
  /** The Page's own id for an Instagram account, so the screen can pair them. Never a token. */
  pageKey: string;
  health: string;
  chosen: boolean;
}

export interface MetaSwitchBlocker {
  name: string;
  state: 'active' | 'paused_with_budget' | 'creating';
}

export interface MetaAdAccountList {
  accounts: MetaAdAccountOption[];
  identities: MetaIdentityOption[];
  /** Campaigns on the account in use that stop a switch to another account (BW-2). */
  blockers: MetaSwitchBlocker[];
  /** A Wassel-managed Meta account is registered, so campaigns run there and nothing can be chosen. */
  managedPresent: boolean;
}

export type MetaChoiceErrorCode =
  | 'choice_not_found' | 'business_not_connected' | 'account_not_active' | 'managed_account_present'
  | 'campaigns_active' | 'page_not_found' | 'instagram_not_linked' | 'managed_row_protected' | 'unavailable';

export class MetaAdAccountChoiceError extends Error {
  constructor(public readonly code: MetaChoiceErrorCode) {
    super(code);
    this.name = 'MetaAdAccountChoiceError';
  }
}

/** account_status values from the AdAccount reference (meta.md §3.1). */
export function adAccountStatus(value: unknown): AdAccountStatus {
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

function row(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const KNOWN_ERRORS: MetaChoiceErrorCode[] = ['choice_not_found', 'business_not_connected', 'account_not_active',
  'managed_account_present', 'campaigns_active', 'page_not_found', 'instagram_not_linked', 'managed_row_protected'];

async function rpc(client: RpcClient, name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new MetaAdAccountChoiceError(KNOWN_ERRORS.find(code => error.message?.includes(code)) ?? 'unavailable');
  return data;
}

/**
 * Saves what one Meta login could see. A successful read replaces the list (and keeps the chosen account in step);
 * a failed read keeps the list and only moves the chosen account to the new login's token (BW-3, F3).
 */
export async function saveMetaLogin(
  client: RpcClient,
  businessConnectionId: string,
  portfolios: MetaBusinessDiscovery | null,
): Promise<void> {
  if (portfolios) {
    await rpc(client, 'app_meta_ad_account_choices_replace', {
      p_business_connection: businessConnectionId,
      p_choices: portfolios.choices,
      p_complete: portfolios.complete,
    });
  } else {
    await rpc(client, 'app_meta_login_refresh', { p_business_connection: businessConnectionId });
  }
}

/**
 * B7, R1: after the callback recorded who this login came from (B12's linkMetaIdentity), the ad account chosen
 * through it carries the same person. Never fails the connection.
 */
export async function followMetaLoginIdentity(client: RpcClient, businessConnectionId: string): Promise<void> {
  await client.rpc('app_meta_login_identity_follow', { p_business_connection: businessConnectionId }).then(() => undefined, () => undefined);
}

/** Records the Pages and Instagram accounts found at this login, then retires older Meta logins (BW-8). */
export async function finishMetaLogin(client: RpcClient, businessConnectionId: string, pages: string[] | null, instagram: string[] | null): Promise<void> {
  await rpc(client, 'app_meta_login_assets_replace', { p_business_connection: businessConnectionId, p_pages: pages, p_instagram: instagram });
  await rpc(client, 'app_meta_login_supersede', { p_business_connection: businessConnectionId });
}

export async function listMetaAdAccountChoices(client: RpcClient): Promise<MetaAdAccountList> {
  const [accountRows, identityRows, blockerRows] = await Promise.all([
    rpc(client, 'app_meta_ad_account_choices_list'),
    rpc(client, 'app_meta_campaign_identity_options'),
    rpc(client, 'app_meta_ad_account_switch_blockers'),
  ]);
  if (!Array.isArray(accountRows) || !Array.isArray(identityRows) || !Array.isArray(blockerRows)) {
    throw new MetaAdAccountChoiceError('unavailable');
  }
  let managedPresent = false;
  const accounts: MetaAdAccountOption[] = [];
  for (const value of accountRows) {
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
      loginHealth: typeof item.login_health === 'string' ? item.login_health : null,
    });
  }
  const identities: MetaIdentityOption[] = [];
  for (const value of identityRows) {
    const item = row(value);
    if (typeof item.connection_id !== 'string' || (item.kind !== 'page' && item.kind !== 'ig_account')) continue;
    identities.push({
      id: item.connection_id,
      kind: item.kind,
      name: typeof item.display_name === 'string' ? item.display_name : '',
      pageKey: String((item.kind === 'page' ? item.external_id : item.parent_external_id) ?? ''),
      health: typeof item.health === 'string' ? item.health : 'error',
      chosen: item.chosen === true,
    });
  }
  const blockers: MetaSwitchBlocker[] = blockerRows.map(row).map(item => ({
    name: typeof item.name === 'string' ? item.name : '',
    state: item.state === 'active' || item.state === 'creating' ? item.state : 'paused_with_budget',
  }));
  return { accounts, identities, blockers, managedPresent };
}

export async function chooseMetaAdAccount(client: RpcClient, choiceId: string, connectedBy: string | null): Promise<string> {
  const data = await rpc(client, 'app_meta_ad_account_choose', { p_choice: choiceId, p_connected_by: connectedBy });
  if (typeof data !== 'string') throw new MetaAdAccountChoiceError('unavailable');
  return data;
}

export async function chooseMetaCampaignIdentity(client: RpcClient, pageId: string, instagramId: string, chosenBy: string | null): Promise<void> {
  await rpc(client, 'app_meta_campaign_identity_choose', { p_page: pageId, p_instagram: instagramId, p_chosen_by: chosenBy });
}

/**
 * After a login (UI 10, BW-10): when nothing is chosen yet, no Wassel-managed account exists and there is exactly
 * one ACTIVE ad account, it is chosen; when the login found exactly one Page with exactly one linked Instagram
 * account and none is chosen, they are chosen. Anything else waits for the client. Failures change nothing.
 */
export async function autoChooseAfterLogin(client: RpcClient, chosenBy: string | null): Promise<void> {
  let list: MetaAdAccountList;
  try { list = await listMetaAdAccountChoices(client); } catch { return; }
  if (!list.managedPresent && !list.accounts.some(account => account.chosen)) {
    const active = list.accounts.filter(account => account.status === 'active');
    if (active.length === 1) await chooseMetaAdAccount(client, active[0]!.id, chosenBy).catch(() => undefined);
  }
  if (!list.identities.some(identity => identity.chosen)) {
    const pages = list.identities.filter(identity => identity.kind === 'page' && identity.health === 'connected');
    const page = pages.length === 1 ? pages[0]! : null;
    const instagram = page
      ? list.identities.filter(identity => identity.kind === 'ig_account' && identity.pageKey === page.pageKey && identity.health === 'connected')
      : [];
    if (page && instagram.length === 1) await chooseMetaCampaignIdentity(client, page.id, instagram[0]!.id, chosenBy).catch(() => undefined);
  }
}
