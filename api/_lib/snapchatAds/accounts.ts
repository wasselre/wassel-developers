// B14 Snapchat: the client's own ad accounts, read with the client's Snapchat login (snapchat.md §3.3–3.4 and
// "Ads writes" S1–S2). Built to the published spec, not observed live.
import type { SupabaseClient } from '@supabase/supabase-js';
import { freshConnectionToken, RefreshConnectionError } from '../connect/freshToken.js';
import type { DirectAdAccount } from '../ads/adapters/direct.js';
import { permitsSnapchatAdsSetup } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import { AdRouteError, EXTERNAL_ID } from '../adRoutes/http.js';

export const SNAPCHAT_ADS_API = 'https://adsapi.snapchat.com/v1';
export const SNAPCHAT_BUSINESS_API = 'https://businessapi.snapchat.com/v1';

export interface SnapchatAvailableAccount {
  id: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
  organization_name: string | null;
  organization_id: string | null;
  roles: string[];
  added: boolean;
}

export interface SnapchatFetchOptions {
  fetch?: typeof fetch;
  permit?: (url: URL, method: string) => boolean;
  token?: (db: SupabaseClient, connectionId: string) => Promise<string>;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, maximum: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : null;
}

/** The client's connected Snapchat login that granted the Marketing API scope (the newest one). */
export async function snapchatLogin(db: SupabaseClient): Promise<{ id: string } | null> {
  const { data, error } = await db.from('app_social_connections').select('id,scopes,health,mode,updated_at')
    .eq('platform', 'snapchat').eq('account_kind', 'profile').eq('mode', 'client_owned').eq('health', 'connected')
    .order('updated_at', { ascending: false }).limit(10);
  if (error) throw new AdRouteError(503, 'accounts_unavailable');
  const login = (data ?? []).find(row => Array.isArray(row.scopes) && row.scopes.includes('snapchat-marketing-api'));
  return login ? { id: login.id as string } : null;
}

async function loginToken(db: SupabaseClient, connectionId: string, options: SnapchatFetchOptions): Promise<string> {
  try {
    return await (options.token ?? freshConnectionToken)(db, connectionId);
  } catch (error) {
    if (error instanceof RefreshConnectionError && error.code === 'unavailable') throw new AdRouteError(503, 'snapchat_unavailable');
    throw new AdRouteError(409, 'snapchat_login_required');
  }
}

async function snapGet(url: URL, token: string, options: SnapchatFetchOptions): Promise<Record<string, unknown>> {
  if (!(options.permit ?? permitsSnapchatAdsSetup)(url, 'GET')) throw new AdRouteError(503, 'egress_refused');
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AdRouteError(502, 'snapchat_unavailable');
  }
  const body = record(await response.json().catch(() => null));
  if (response.status === 401) throw new AdRouteError(409, 'snapchat_login_required');
  // snapchat.md §3.1: request_status case varies between examples; compare without case.
  if (!response.ok || String(body.request_status ?? '').toUpperCase() !== 'SUCCESS') throw new AdRouteError(502, 'snapchat_unavailable');
  return body;
}

/** GET /v1/me/organizations?with_ad_accounts=true, flattened to the ad accounts the login reaches. */
export async function availableSnapchatAccounts(db: SupabaseClient, options: SnapchatFetchOptions = {}): Promise<{ loginId: string; accounts: SnapchatAvailableAccount[] }> {
  const login = await snapchatLogin(db);
  if (!login) throw new AdRouteError(409, 'snapchat_login_required');
  const token = await loginToken(db, login.id, options);
  const url = new URL(`${SNAPCHAT_ADS_API}/me/organizations`);
  url.searchParams.set('with_ad_accounts', 'true');
  const body = await snapGet(url, token, options);
  if (!Array.isArray(body.organizations)) throw new AdRouteError(502, 'snapchat_unavailable');
  const added = await db.from('app_ad_platform_accounts').select('external_id').eq('platform', 'snapchat');
  if (added.error) throw new AdRouteError(503, 'accounts_unavailable');
  const addedIds = new Set((added.data ?? []).map(row => row.external_id as string));
  const accounts: SnapchatAvailableAccount[] = [];
  for (const entry of body.organizations) {
    const organization = record(record(entry).organization);
    for (const value of Array.isArray(organization.ad_accounts) ? organization.ad_accounts : []) {
      const account = record(value);
      const id = typeof account.id === 'string' && EXTERNAL_ID.test(account.id) ? account.id : null;
      if (!id || accounts.some(row => row.id === id)) continue;
      accounts.push({
        id, name: text(account.name, 200) ?? id,
        currency: typeof account.currency === 'string' && /^[A-Z]{3}$/.test(account.currency) ? account.currency : null,
        timezone: text(account.timezone, 64), status: text(account.status, 64), organization_name: text(organization.name, 200),
        organization_id: typeof organization.id === 'string' && EXTERNAL_ID.test(organization.id) ? organization.id : null,
        roles: Array.isArray(account.roles) ? account.roles.filter((role): role is string => typeof role === 'string').slice(0, 10) : [],
        added: addedIds.has(id),
      });
    }
  }
  return { loginId: login.id, accounts };
}

/**
 * Adds one ad account the login reaches. GET /v1/adaccounts/{id} supplies Snap's `test` flag (a test account
 * "can never serve live ads", snapchat.md §3.4) and the currency; the row keeps the login as its token holder.
 */
export async function addSnapchatAdAccount(db: SupabaseClient, actorId: string, adAccountId: string, options: SnapchatFetchOptions = {}) {
  const { loginId, accounts } = await availableSnapchatAccounts(db, options);
  const listed = accounts.find(row => row.id === adAccountId);
  if (!listed) throw new AdRouteError(404, 'ad_account_not_found');
  const token = await loginToken(db, loginId, options);
  const body = await snapGet(new URL(`${SNAPCHAT_ADS_API}/adaccounts/${adAccountId}`), token, options);
  const entry = record(Array.isArray(body.adaccounts) ? body.adaccounts[0] : null);
  const account = record(entry.adaccount);
  if (account.id !== adAccountId || (entry.sub_request_status !== undefined && String(entry.sub_request_status).toUpperCase() !== 'SUCCESS')) {
    throw new AdRouteError(502, 'snapchat_unavailable');
  }
  const row = {
    platform: 'snapchat', external_id: adAccountId, connection_id: loginId, name: text(account.name, 200) ?? listed.name,
    currency: typeof account.currency === 'string' && /^[A-Z]{3}$/.test(account.currency) ? account.currency : listed.currency,
    timezone: text(account.timezone, 64) ?? listed.timezone, status: text(account.status, 64) ?? listed.status,
    test_account: account.test === true, organization_name: listed.organization_name, organization_id: listed.organization_id, added_by: actorId,
  };
  const { error } = await db.from('app_ad_platform_accounts').upsert(row, { onConflict: 'platform,external_id' });
  if (error) throw new AdRouteError(503, 'accounts_unavailable');
  return { id: adAccountId, name: row.name, currency: row.currency, test_account: row.test_account };
}

export interface SnapchatMediaChoice { id: string; name: string }
export interface SnapchatProfileChoice { id: string; display_name: string }

/**
 * The videos and Public Profiles the form offers (snapchat.md §5.1 S3–S4): GET /v1/adaccounts/{id}/media?type=VIDEO
 * (READY videos only) and GET businessapi /v1/organizations/{organization_id}/public_profiles?limit=50. A refused
 * profile list (the Public Profile API may need Snap's approval first) is reported, never guessed.
 */
export async function snapchatCreativeChoices(db: SupabaseClient, adAccountId: string, options: SnapchatFetchOptions = {}) {
  const { data, error } = await db.from('app_ad_platform_accounts').select('external_id,connection_id,organization_id')
    .eq('platform', 'snapchat').eq('external_id', adAccountId).maybeSingle();
  if (error) throw new AdRouteError(503, 'accounts_unavailable');
  if (!data) throw new AdRouteError(409, 'account_not_connected');
  const token = await loginToken(db, data.connection_id as string, options);
  const mediaUrl = new URL(`${SNAPCHAT_ADS_API}/adaccounts/${adAccountId}/media`);
  mediaUrl.searchParams.set('type', 'VIDEO');
  const mediaBody = await snapGet(mediaUrl, token, options);
  const media: SnapchatMediaChoice[] = (Array.isArray(mediaBody.media) ? mediaBody.media : []).flatMap(entry => {
    const item = record(record(entry).media);
    const id = typeof item.id === 'string' && EXTERNAL_ID.test(item.id) ? item.id : null;
    if (!id || item.type !== 'VIDEO' || item.media_status !== 'READY') return [];
    return [{ id, name: text(item.name, 200) ?? text(item.file_name, 200) ?? id }];
  });
  let profiles: SnapchatProfileChoice[] = [];
  let profilesReadable = false;
  const organizationId = typeof data.organization_id === 'string' ? data.organization_id : null;
  if (organizationId) {
    const profileUrl = new URL(`${SNAPCHAT_BUSINESS_API}/organizations/${organizationId}/public_profiles`);
    profileUrl.searchParams.set('limit', '50');
    try {
      const body = await snapGet(profileUrl, token, options);
      profiles = (Array.isArray(body.public_profiles) ? body.public_profiles : []).flatMap(entry => {
        const item = record(record(entry).public_profile);
        const id = typeof item.id === 'string' && EXTERNAL_ID.test(item.id) ? item.id : null;
        return id ? [{ id, display_name: text(item.display_name, 200) ?? id }] : [];
      });
      profilesReadable = true;
    } catch (cause) {
      if (cause instanceof AdRouteError && cause.code === 'egress_refused') throw cause;
    }
  }
  return { media, profiles, profiles_readable: profilesReadable };
}

/** The adapter's account: an added ad account, with its login's current token (renewed when near expiry). */
export function snapchatAccountResolver(db: SupabaseClient, options: SnapchatFetchOptions = {}) {
  return async (adAccountId: string): Promise<DirectAdAccount> => {
    const { data, error } = await db.from('app_ad_platform_accounts').select('external_id,connection_id,timezone')
      .eq('platform', 'snapchat').eq('external_id', adAccountId).maybeSingle();
    if (error || !data) throw new Error('The selected ad account needs reconnection.');
    let token: string;
    try {
      token = await (options.token ?? freshConnectionToken)(db, data.connection_id as string);
    } catch {
      throw new Error('The selected ad account needs reconnection.');
    }
    return { externalId: adAccountId, token, mode: 'client_owned', timezone: data.timezone as string | undefined };
  };
}
