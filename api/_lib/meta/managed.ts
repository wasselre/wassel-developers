import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearMetaRegistryBinding, metaAds, setMetaRegistryBinding,
} from '../../../src/lib/isolation/deployment.js';
import { connectionToken } from '../socialConnections/index.js';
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

/** Null means there is no managed ad-account configuration and the legacy environment may be used. */
export async function readManagedMetaRegistry(client: MetaRegistryClient): Promise<ManagedMetaRegistry | null> {
  const { data, error } = await client.from('app_social_connections')
    .select('id,account_kind,external_id,parent_external_id,health,token_expires_at')
    .eq('platform', 'meta').eq('mode', 'wassel_managed');
  if (error) {
    if (missingRegistry(error)) return null;
    throw new Error('Meta connection registry is unavailable.');
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const accounts = data.filter(row => row.account_kind === 'ad_account');
  const businesses = data.filter(row => row.account_kind === 'business');
  if (accounts.length === 0 && businesses.length === 1 && typeof businesses[0]?.id === 'string') return null;
  if (accounts.length === 0) throw new Error('Meta managed connection is incomplete.');
  if (!data.every(validRow)) throw new Error('Meta managed connection is invalid.');
  const business = businesses[0];
  const adAccount = accounts[0];
  if (businesses.length !== 1 || accounts.length !== 1 || !business || !adAccount) throw new Error('Meta managed connection is incomplete.');
  if (adAccount.parent_external_id !== business.external_id) throw new Error('Meta managed assets are not linked.');
  return { business, adAccount };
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
  try { token = await readToken(registry.business.id); } catch { return { kind: 'managed_unavailable' }; }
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
