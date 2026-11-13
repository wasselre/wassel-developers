import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearMetaRegistryBinding, metaAds, setMetaRegistryBinding,
} from '../../../src/lib/isolation/deployment.js';
import { connectionToken } from '../socialConnections/index.js';
import { metaAdAccountPickerEnabled } from '../../../src/lib/isolation/socialConnect.js';
import { loadMetaConfig, type MetaConfig } from '../marketing/metaMarketingApi.js';

export type MetaRegistryClient = Pick<SupabaseClient, 'from' | 'rpc'>;
export interface ManagedMetaRow {
  id: string;
  account_kind: string;
  external_id: string;
  parent_external_id: string | null;
  health: string;
  token_expires_at: string | null;
}
export interface ManagedMetaRegistry {
  business: ManagedMetaRow;
  adAccount: ManagedMetaRow;
  /** `client_owned`: the ad account the client chose on /m/connections (B7). */
  mode?: 'wassel_managed' | 'client_owned';
}
export type ResolvedMetaConfig =
  | { kind: 'legacy'; config: MetaConfig | null }
  | { kind: 'legacy_invalid' }
  | { kind: 'managed'; config: MetaConfig }
  | { kind: 'managed_unavailable' };

function missingRegistry(error: { code?: string; message?: string }): boolean {
  return error.code === '42P01' || (error.code === 'PGRST205' && error.message?.includes('app_social_connections') === true);
}

function validRow(value: unknown): value is ManagedMetaRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ManagedMetaRow>;
  const externalId = row.account_kind === 'business' && typeof row.external_id === 'string'
    ? /^(?:\d+|[0-9a-f-]{36})$/i.test(row.external_id)
    : typeof row.external_id === 'string' && /^\d+$/.test(row.external_id.replace(/^act_/, ''));
  return typeof row.id === 'string' && !!row.id && typeof row.account_kind === 'string'
    && externalId
    && (row.parent_external_id === null || typeof row.parent_external_id === 'string')
    && row.health === 'connected'
    && (row.token_expires_at === null || (typeof row.token_expires_at === 'string'
      && Number.isFinite(Date.parse(row.token_expires_at)) && Date.parse(row.token_expires_at) > Date.now()));
}

/**
 * B7: the client-owned ad account the client chose through the Meta picker, with the client's Meta business
 * login it came from. Read only while `metaAdAccountPickerEnabled` is on and no Wassel-managed account exists.
 * Null means none was chosen. Revoked rows are history and never count.
 */
async function readChosenClientMetaAccount(client: MetaRegistryClient): Promise<ManagedMetaRegistry | null> {
  const { data, error } = await client.from('app_social_connections')
    .select('id,account_kind,external_id,parent_external_id,health,token_expires_at,mode')
    .eq('platform', 'meta').eq('mode', 'client_owned');
  if (error) {
    if (missingRegistry(error)) return null;
    throw new Error('Meta connection registry is unavailable.');
  }
  const rows = (Array.isArray(data) ? data : []).filter(row => row?.mode === 'client_owned' && row.health !== 'revoked');
  const accounts = rows.filter(row => row.account_kind === 'ad_account');
  if (accounts.length === 0) return null;
  const adAccount = accounts[0];
  if (accounts.length !== 1 || !adAccount) throw new Error('Meta client account choice is ambiguous.');
  const businesses = rows.filter(row => row.account_kind === 'business' && row.external_id === adAccount.parent_external_id);
  const business = businesses[0];
  if (businesses.length !== 1 || !business) throw new Error('Meta client account is not linked to its login.');
  if (!validRow(business) || !validRow(adAccount)) throw new Error('Meta client account is not usable.');
  return { business, adAccount, mode: 'client_owned' };
}

/** Null means there is no managed ad-account configuration and the legacy environment may be used. */
export async function readManagedMetaRegistry(client: MetaRegistryClient): Promise<ManagedMetaRegistry | null> {
  const { data, error } = await client.from('app_social_connections')
    .select('id,account_kind,external_id,parent_external_id,health,token_expires_at')
    .eq('platform', 'meta').eq('mode', 'wassel_managed');
  if (error) {
    if (missingRegistry(error)) return null;
    throw new Error('Meta connection registry is unavailable.');
  }
  const pickerOn = metaAdAccountPickerEnabled();
  if (!Array.isArray(data) || data.length === 0) return pickerOn ? readChosenClientMetaAccount(client) : null;
  const accounts = data.filter(row => row.account_kind === 'ad_account');
  const businesses = data.filter(row => row.account_kind === 'business');
  if (accounts.length === 0 && businesses.length === 1 && typeof businesses[0]?.id === 'string') {
    return pickerOn ? readChosenClientMetaAccount(client) : null;
  }
  if (accounts.length === 0) throw new Error('Meta managed connection is incomplete.');
  if (!data.every(validRow)) throw new Error('Meta managed connection is invalid.');
  const business = businesses[0];
  const adAccount = accounts[0];
  if (businesses.length !== 1 || accounts.length !== 1 || !business || !adAccount) throw new Error('Meta managed connection is incomplete.');
  if (adAccount.parent_external_id !== business.external_id) throw new Error('Meta managed assets are not linked.');
  return { business, adAccount, mode: 'wassel_managed' };
}

export async function resolveMetaConnectionConfig(
  env: NodeJS.ProcessEnv,
  client: MetaRegistryClient,
  readToken: (id: string) => Promise<string | null> = id => connectionToken(client as SupabaseClient, id),
): Promise<ResolvedMetaConfig> {
  clearMetaRegistryBinding();
  const registry = await readManagedMetaRegistry(client);
  if (!registry) {
    try { return { kind: 'legacy', config: loadMetaConfig(env) }; }
    catch { return { kind: 'legacy_invalid' }; }
  }
  let token: string | null;
  // A chosen client account carries its own Vault copy of the client's system-user token (B7).
  const tokenRow = registry.mode === 'client_owned' ? registry.adAccount : registry.business;
  try { token = await readToken(tokenRow.id); } catch { return { kind: 'managed_unavailable' }; }
  const appId = env.META_APP_ID?.trim() ?? '';
  const appSecret = env.META_APP_SECRET?.trim() ?? '';
  if (!token || !appId || !appSecret) return { kind: 'managed_unavailable' };
  const config: MetaConfig = {
    appId, appSecret, token,
    adAccountId: registry.adAccount.external_id.replace(/^act_/, ''),
    pageId: env.META_PAGE_ID?.trim() || null,
    instagramId: env.META_INSTAGRAM_ID?.trim() || null,
    graphVersion: env.META_GRAPH_VERSION?.trim() || metaAds.graphVersion,
  };
  setMetaRegistryBinding({
    appId, adAccountId: config.adAccountId, pageId: config.pageId ?? '',
    instagramId: config.instagramId ?? '', instagramHandle: env.META_INSTAGRAM_HANDLE?.trim() ?? '',
  });
  return { kind: 'managed', config };
}
