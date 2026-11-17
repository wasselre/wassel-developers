// B14 Snapchat: the client's own ad accounts, read with the client's Snapchat login (snapchat.md §3.3–3.4 and
// "Ads writes" S1–S2). Built to the published spec, not observed live.
import type { SupabaseClient } from '@supabase/supabase-js';
import { freshConnectionToken, RefreshConnectionError } from '../connect/freshToken.js';
import type { DirectAdAccount } from '../ads/adapters/direct.js';
import { permitsSnapchatAdsSetup } from '../../../src/lib/isolation/tiktokSnapchatAds.js';
import { AdRouteError, EXTERNAL_ID } from '../adRoutes/http.js';

export const SNAPCHAT_ADS_API = 'https://adsapi.snapchat.com/v1';

export interface SnapchatAvailableAccount {
  id: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
  organization_name: string | null;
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
    test_account: account.test === true, organization_name: listed.organization_name, added_by: actorId,
  };
  const { error } = await db.from('app_ad_platform_accounts').upsert(row, { onConflict: 'platform,external_id' });
  if (error) throw new AdRouteError(503, 'accounts_unavailable');
  return { id: adAccountId, name: row.name, currency: row.currency, test_account: row.test_account };
}

/** The adapter's account: an added ad account, with its login's current token (renewed when near expiry). */
export function snapchatAccountResolver(db: SupabaseClient, options: SnapchatFetchOptions = {}) {
  return async (adAccountId: string): Promise<DirectAdAccount> => {
    const { data, error } = await db.from('app_ad_platform_accounts').select('external_id,connection_id')
      .eq('platform', 'snapchat').eq('external_id', adAccountId).maybeSingle();
    if (error || !data) throw new Error('The selected ad account needs reconnection.');
    let token: string;
    try {
      token = await (options.token ?? freshConnectionToken)(db, data.connection_id as string);
    } catch {
      throw new Error('The selected ad account needs reconnection.');
    }
    return { externalId: adAccountId, token, mode: 'client_owned' };
  };
}
