import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearMetaRegistryBinding, metaAds, setMetaRegistryBinding,
} from '../../../src/lib/isolation/deployment.js';
import { connectionToken } from '../socialConnections/index.js';
import { getServiceSupabase } from '../supabaseServer.js';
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
  /** Client-owned only: the Page and Instagram account the client chose for campaigns (BW-1). */
  page?: ManagedMetaRow & { display_name?: string };
  instagram?: ManagedMetaRow & { display_name?: string };
}
export type ConnectionMode = 'wassel_managed' | 'client_owned';
export type MetaChoiceNeed = 'ad_account' | 'page_and_instagram';
export type ResolvedMetaConfig =
  | { kind: 'legacy'; config: MetaConfig | null; mode: ConnectionMode }
  | { kind: 'legacy_invalid' }
  | { kind: 'managed'; config: MetaConfig; mode: ConnectionMode }
  | { kind: 'managed_unavailable' }
  | { kind: 'choice_required'; need: MetaChoiceNeed };

/**
 * B7, BW-3: the client has a live Meta login but has not chosen what campaigns use. Never answered with the
 * environment's account.
 */
export class MetaChoiceRequiredError extends Error {
  constructor(public readonly need: MetaChoiceNeed) {
    super(`Meta choice required: ${need}`);
    this.name = 'MetaChoiceRequiredError';
  }
}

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

const ROW_FIELDS = 'id,account_kind,external_id,parent_external_id,health,token_expires_at,mode,platform,display_name';

/**
 * B7: the client-owned ad account the client chose through the Meta picker, the client's Meta business login it
 * came from, and the Page and Instagram account chosen for campaigns. Read only while
 * `metaAdAccountPickerEnabled` is on and no Wassel-managed account exists. Null means there is no live client
 * Meta login, so the environment may be used. With a live login, anything missing or ambiguous throws
 * (choice required or unusable): never the environment's account (BW-3). Revoked rows are history.
 */
async function readChosenClientMetaAccount(client: MetaRegistryClient): Promise<ManagedMetaRegistry | null> {
  const { data, error } = await client.from('app_social_connections').select(ROW_FIELDS).eq('mode', 'client_owned');
  if (error) {
    if (missingRegistry(error)) return null;
    throw new Error('Meta connection registry is unavailable.');
  }
  type Row = ManagedMetaRow & { mode?: string; platform?: string; display_name?: string };
  const rows = (Array.isArray(data) ? data as Row[] : []).filter(row => row?.mode === 'client_owned' && row.health !== 'revoked');
  const meta = rows.filter(row => (row.platform ?? 'meta') === 'meta');
  const logins = meta.filter(row => row.account_kind === 'business');
  const accounts = meta.filter(row => row.account_kind === 'ad_account');
  if (logins.length === 0 && accounts.length === 0) return null;
  if (accounts.length === 0) throw new MetaChoiceRequiredError('ad_account');
  const adAccount = accounts[0];
  if (accounts.length !== 1 || !adAccount) throw new Error('Meta client account choice is ambiguous.');
  const businesses = logins.filter(row => row.external_id === adAccount.parent_external_id);
  const business = businesses[0];
  if (businesses.length !== 1 || !business) throw new Error('Meta client account is not linked to its login.');
  if (!validRow(business) || !validRow(adAccount)) throw new Error('Meta client account is not usable.');

  const [identity, assets] = await Promise.all([
    client.from('app_meta_campaign_identity').select('page_connection_id,ig_connection_id'),
    client.from('app_meta_login_assets').select('connection_id,kind').eq('business_connection_id', business.id),
  ]);
  if (identity.error || assets.error) throw new Error('Meta campaign identity is unavailable.');
  const chosen = (Array.isArray(identity.data) ? identity.data[0] : null) as { page_connection_id?: string | null; ig_connection_id?: string | null } | null;
  const linked = new Set((Array.isArray(assets.data) ? assets.data as { connection_id?: string }[] : []).map(item => item.connection_id));
  const page = rows.find(row => row.id === chosen?.page_connection_id && row.platform === 'facebook' && row.account_kind === 'page' && linked.has(row.id));
  const instagram = page && rows.find(row => row.id === chosen?.ig_connection_id && row.platform === 'instagram'
    && row.account_kind === 'ig_account' && row.parent_external_id === page.external_id && linked.has(row.id));
  if (!page || !instagram) throw new MetaChoiceRequiredError('page_and_instagram');
  if (!validRow(page) || !validRow(instagram)) throw new Error('Meta campaign Page or Instagram account is not usable.');
  return { business, adAccount, mode: 'client_owned', page, instagram };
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
  // Revoked rows are history, as in the database's own checks (release F1).
  const live = (Array.isArray(data) ? data : []).filter(row => row?.health !== 'revoked');
  if (live.length === 0) return pickerOn ? readChosenClientMetaAccount(client) : null;
  const accounts = live.filter(row => row.account_kind === 'ad_account');
  const businesses = live.filter(row => row.account_kind === 'business');
  if (accounts.length === 0 && businesses.length === 1 && typeof businesses[0]?.id === 'string') {
    return pickerOn ? readChosenClientMetaAccount(client) : null;
  }
  if (accounts.length === 0) throw new Error('Meta managed connection is incomplete.');
  if (!live.every(validRow)) throw new Error('Meta managed connection is invalid.');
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
  let registry: ManagedMetaRegistry | null;
  try {
    registry = await readManagedMetaRegistry(client);
  } catch (error) {
    if (error instanceof MetaChoiceRequiredError) return { kind: 'choice_required', need: error.need };
    throw error;
  }
  if (!registry) {
    // The environment's account is Wassel's own advertising account (judgment call, BW-4).
    try { return { kind: 'legacy', config: loadMetaConfig(env), mode: 'wassel_managed' }; }
    catch { return { kind: 'legacy_invalid' }; }
  }
  let token: string | null;
  const clientOwned = registry.mode === 'client_owned';
  // A chosen client account carries its own Vault copy of the client's system-user token (B7).
  const tokenRow = clientOwned ? registry.adAccount : registry.business;
  try { token = await readToken(tokenRow.id); } catch { return { kind: 'managed_unavailable' }; }
  const appId = env.META_APP_ID?.trim() ?? '';
  const appSecret = env.META_APP_SECRET?.trim() ?? '';
  if (!token || !appId || !appSecret) return { kind: 'managed_unavailable' };
  const config: MetaConfig = {
    appId, appSecret, token,
    adAccountId: registry.adAccount.external_id.replace(/^act_/, ''),
    // A client-owned account advertises the client's own Page and Instagram account, never the environment's (BW-1).
    pageId: clientOwned ? registry.page?.external_id ?? null : env.META_PAGE_ID?.trim() || null,
    instagramId: clientOwned ? registry.instagram?.external_id ?? null : env.META_INSTAGRAM_ID?.trim() || null,
    graphVersion: env.META_GRAPH_VERSION?.trim() || metaAds.graphVersion,
  };
  setMetaRegistryBinding({
    appId, adAccountId: config.adAccountId, pageId: config.pageId ?? '',
    instagramId: config.instagramId ?? '',
    instagramHandle: clientOwned ? '' : env.META_INSTAGRAM_HANDLE?.trim() ?? '',
  });
  return { kind: 'managed', config, mode: registry.mode ?? 'wassel_managed' };
}

/**
 * The Meta configuration a campaign action uses. With the picker switch off this is exactly the old environment
 * configuration (`loadMetaConfig`). With it on, the registry decides: a Wassel-managed account, the client's chosen
 * account, Page and Instagram account, or a refusal; never the environment while a client Meta login is live.
 * Throws `MetaConfigUnavailable` with a status and plain message for the route to return.
 */
export class MetaConfigUnavailable extends Error {
  constructor(public readonly status: number, message: string, public readonly need?: MetaChoiceNeed) {
    super(message);
    this.name = 'MetaConfigUnavailable';
  }
}

export async function campaignMetaConfig(
  env: NodeJS.ProcessEnv = process.env,
  client?: MetaRegistryClient,
): Promise<MetaConfig | null> {
  if (!metaAdAccountPickerEnabled()) return loadMetaConfig(env);
  let resolved: ResolvedMetaConfig;
  try {
    resolved = await resolveMetaConnectionConfig(env, client ?? getServiceSupabase());
  } catch {
    throw new MetaConfigUnavailable(503, 'The Meta connection could not be checked. Try again.');
  }
  if (resolved.kind === 'choice_required') {
    throw new MetaConfigUnavailable(409, resolved.need === 'ad_account'
      ? 'Choose the Meta ad account for campaigns on the connections page first.'
      : 'Choose the Facebook Page and Instagram account for campaigns on the connections page first.', resolved.need);
  }
  if (resolved.kind === 'managed_unavailable') throw new MetaConfigUnavailable(503, 'The Meta connection needs reconnecting.');
  if (resolved.kind === 'legacy_invalid') throw new MetaConfigUnavailable(503, 'Meta asset settings do not match this deployment.');
  return resolved.config;
}
