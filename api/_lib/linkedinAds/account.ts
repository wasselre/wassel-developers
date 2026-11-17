// The LinkedIn ad account campaigns use (B14, B24). Read from the database, never from the request body.
import type { SupabaseClient } from '@supabase/supabase-js';
import { connectionToken } from '../socialConnections/index.js';
import { LINKEDIN_ADS_SCOPES, linkedinCampaignsEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { LINKEDIN_API, linkedinSend, linkedinTransport, record, type LinkedinPermit, type LinkedinTransport } from './transport.js';

export type LinkedinAccountCode = 'account_not_connected' | 'reconnect_for_ads' | 'currency_not_sar' | 'account_not_active' | 'test_account';

export class LinkedinAccountError extends Error {
  constructor(readonly code: LinkedinAccountCode | 'campaigns_active' | 'account_not_listed' | 'linkedin_unavailable', readonly status = 409) {
    super(code);
    this.name = 'LinkedinAccountError';
  }
}

export interface ChosenLinkedinAccount {
  connectionId: string;
  adAccountId: string;
  name: string;
  currency: string | null;
  status: string | null;
  type: string | null;
  test: boolean;
  role: string | null;
  connected: boolean;
  adsScopes: boolean;
}

export async function chosenLinkedinAccount(db: SupabaseClient): Promise<ChosenLinkedinAccount | null> {
  const choice = await db.from('app_linkedin_ads_campaign_account')
    .select('connection_id,ad_account_id,name,currency,account_status,account_type,test,member_role').eq('id', true).maybeSingle();
  if (choice.error) throw new LinkedinAccountError('linkedin_unavailable', 503);
  const row = record(choice.data);
  if (typeof row.connection_id !== 'string' || typeof row.ad_account_id !== 'string' || !/^\d{1,20}$/.test(row.ad_account_id)) return null;
  const login = await db.from('app_social_connections').select('id,health,scopes,mode,token_expires_at')
    .eq('id', row.connection_id).eq('platform', 'linkedin').eq('account_kind', 'profile').maybeSingle();
  if (login.error) throw new LinkedinAccountError('linkedin_unavailable', 503);
  const connection = record(login.data);
  const scopes = Array.isArray(connection.scopes) ? connection.scopes : [];
  const expires = connection.token_expires_at;
  const fresh = expires === null || (typeof expires === 'string' && Number.isFinite(Date.parse(expires)) && Date.parse(expires) > Date.now());
  return {
    connectionId: row.connection_id,
    adAccountId: row.ad_account_id,
    name: typeof row.name === 'string' && row.name ? row.name : row.ad_account_id,
    currency: typeof row.currency === 'string' ? row.currency : null,
    status: typeof row.account_status === 'string' ? row.account_status : null,
    type: typeof row.account_type === 'string' ? row.account_type : null,
    test: row.test === true,
    role: typeof row.member_role === 'string' ? row.member_role : null,
    connected: connection.health === 'connected' && connection.mode === 'client_owned' && fresh,
    adsScopes: LINKEDIN_ADS_SCOPES.every(scope => scopes.includes(scope)),
  };
}

/** A client-owned, connected, ACTIVE, SAR ad account whose sign-in granted the Advertising scopes. */
export function requireChosenLinkedinAccount(chosen: ChosenLinkedinAccount | null, sar = true): ChosenLinkedinAccount {
  if (!chosen || !chosen.connected) throw new LinkedinAccountError('account_not_connected');
  if (!chosen.adsScopes) throw new LinkedinAccountError('reconnect_for_ads');
  if (chosen.status !== 'ACTIVE') throw new LinkedinAccountError('account_not_active');
  if (sar && chosen.currency !== 'SAR') throw new LinkedinAccountError('currency_not_sar');
  return chosen;
}

export async function clientToken(db: SupabaseClient, chosen: ChosenLinkedinAccount): Promise<string> {
  const token = await connectionToken(db, chosen.connectionId);
  if (!token) throw new LinkedinAccountError('account_not_connected');
  return token;
}

/** Client-token calls may name only the chosen ad account. */
export function chosenAccountPermit(db: SupabaseClient): LinkedinPermit {
  return async (url, method, accountId) => {
    const { linkedinAdsRoute, permitsLinkedinAdsWasselPays } = await import('../../../src/lib/isolation/linkedinAdsWasselPays.js');
    if (!permitsLinkedinAdsWasselPays(url, method)) return false;
    const route = linkedinAdsRoute(url, method);
    if (!route) return false;
    const chosen = await chosenLinkedinAccount(db);
    if (!chosen?.connected || chosen.adAccountId !== accountId) return false;
    if (route.kind === 'member_accounts' || route.kind === 'locations') return true;
    if (route.kind === 'analytics_campaign') {
      const { data, error } = await db.from('app_ad_platform_objects').select('parent')
        .eq('platform', 'linkedin').eq('kind', 'campaign').eq('external_id', route.campaign!).maybeSingle();
      return !error && data?.parent === accountId;
    }
    return route.account === accountId;
  };
}

export interface LinkedinAccountChoice {
  ad_account_id: string;
  name: string;
  currency: string | null;
  status: string | null;
  type: string | null;
  test: boolean;
  role: string;
  serving_statuses: string[];
  usable: boolean;
}

export interface AccountListOptions {
  transport?: LinkedinTransport;
  permit?: (url: URL, method: string) => boolean;
  enabled?: () => boolean;
  token?: (db: SupabaseClient, connectionId: string) => Promise<string | null>;
}

const WRITE_ROLES = ['ACCOUNT_BILLING_ADMIN', 'ACCOUNT_MANAGER', 'CAMPAIGN_MANAGER', 'CREATIVE_MANAGER'];

/** The client's LinkedIn sign-in (the newest connected profile that granted the Advertising scopes). */
export async function linkedinLogin(db: SupabaseClient): Promise<{ id: string; adsScopes: boolean } | null> {
  const { data, error } = await db.from('app_social_connections').select('id,health,scopes,mode,created_at')
    .eq('platform', 'linkedin').eq('account_kind', 'profile').eq('mode', 'client_owned').eq('health', 'connected')
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new LinkedinAccountError('linkedin_unavailable', 503);
  const row = record((data ?? [])[0]);
  if (typeof row.id !== 'string') return null;
  const scopes = Array.isArray(row.scopes) ? row.scopes : [];
  return { id: row.id, adsScopes: LINKEDIN_ADS_SCOPES.every(scope => scopes.includes(scope)) };
}

/**
 * Lists the ad accounts the signed-in member holds a role on (adAccountUsers q=authenticatedUser), then each
 * account's own fields (GET adAccounts/{id}). Read live; nothing is stored until the client chooses.
 */
export async function listLinkedinAccounts(db: SupabaseClient, options: AccountListOptions = {}): Promise<{ login: boolean; ads_scopes: boolean; accounts: LinkedinAccountChoice[] }> {
  if (!(options.enabled ?? linkedinCampaignsEnabled)()) throw new LinkedinAccountError('linkedin_unavailable', 503);
  const login = await linkedinLogin(db);
  if (!login) return { login: false, ads_scopes: false, accounts: [] };
  if (!login.adsScopes) return { login: true, ads_scopes: false, accounts: [] };
  const token = await (options.token ?? connectionToken)(db, login.id);
  if (!token) throw new LinkedinAccountError('account_not_connected');
  const transport = options.transport ?? linkedinTransport;
  const { permitsLinkedinAdsWasselPays } = await import('../../../src/lib/isolation/linkedinAdsWasselPays.js');
  const globalPermit = options.permit ?? ((url: URL, method: string) => permitsLinkedinAdsWasselPays(url, method));
  const permit: LinkedinPermit = async (url, method) => globalPermit(url, method);
  let users;
  try {
    users = await linkedinSend(transport, permit, { method: 'GET', url: `${LINKEDIN_API}/adAccountUsers?q=authenticatedUser`, token }, '');
  } catch { throw new LinkedinAccountError('linkedin_unavailable', 503); }
  const elements = Array.isArray(record(users.body).elements) ? record(users.body).elements as unknown[] : [];
  const roles = new Map<string, string>();
  for (const element of elements) {
    const item = record(element);
    const id = typeof item.account === 'string' ? item.account.match(/^urn:li:sponsoredAccount:(\d{1,20})$/)?.[1] : undefined;
    if (id && typeof item.role === 'string' && !roles.has(id)) roles.set(id, item.role);
    if (roles.size >= 25) break;
  }
  const accounts: LinkedinAccountChoice[] = [];
  for (const [id, role] of roles) {
    try {
      const response = await linkedinSend(transport, permit, { method: 'GET', url: `${LINKEDIN_API}/adAccounts/${id}`, token }, id);
      const account = record(response.body);
      const currency = typeof account.currency === 'string' && /^[A-Z]{3}$/.test(account.currency) ? account.currency : null;
      const status = typeof account.status === 'string' ? account.status : null;
      const serving = Array.isArray(account.servingStatuses) ? account.servingStatuses.filter((value): value is string => typeof value === 'string') : [];
      accounts.push({
        ad_account_id: id,
        name: typeof account.name === 'string' && account.name.trim() ? account.name.trim().slice(0, 200) : id,
        currency, status, type: typeof account.type === 'string' ? account.type : null, test: account.test === true, role,
        serving_statuses: serving,
        usable: WRITE_ROLES.includes(role) && status === 'ACTIVE' && currency === 'SAR' && account.test !== true,
      });
    } catch {
      accounts.push({ ad_account_id: id, name: id, currency: null, status: null, type: null, test: false, role, serving_statuses: [], usable: false });
    }
  }
  return { login: true, ads_scopes: true, accounts };
}

export async function chooseLinkedinAccount(db: SupabaseClient, actorId: string, adAccountId: string, options: AccountListOptions = {}) {
  if (!/^\d{1,20}$/.test(adAccountId)) throw new LinkedinAccountError('account_not_listed', 400);
  const listed = await listLinkedinAccounts(db, options);
  const login = await linkedinLogin(db);
  const account = listed.accounts.find(item => item.ad_account_id === adAccountId);
  if (!login || !account) throw new LinkedinAccountError('account_not_listed', 404);
  if (!account.usable) {
    throw new LinkedinAccountError(account.test ? 'test_account' : account.currency !== 'SAR' ? 'currency_not_sar' : 'account_not_active');
  }
  const { error } = await db.rpc('app_linkedin_ads_account_choose', {
    p_connection: login.id, p_ad_account: adAccountId, p_name: account.name, p_currency: account.currency,
    p_status: account.status, p_type: account.type, p_test: account.test, p_role: account.role, p_chosen_by: actorId,
  });
  if (error) {
    if (error.message.includes('campaigns_active')) throw new LinkedinAccountError('campaigns_active');
    throw new LinkedinAccountError(error.message.includes('not_connected') ? 'account_not_connected' : 'linkedin_unavailable', error.message.includes('not_connected') ? 409 : 503);
  }
  return { chosen: account };
}
