import { supabase } from '@/lib/supabase';
import type { ConnectPlatform } from '@/lib/isolation/socialConnect';
import type { Connection } from '@/lib/socialConnections';

export async function listConnections(): Promise<Connection[]> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data, error } = await supabase.rpc('app_social_connections_list');
  if (error) throw error;
  return (data ?? []) as Connection[];
}

async function connectRequest(path: string, body: Record<string, string>): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('sign_in_required');
  const response = await fetch(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.code === 'string' ? result.code : typeof result.error === 'string' ? result.error : 'connection_request_failed';
    throw new Error(code.toLowerCase());
  }
  return result;
}

export async function startConnection(platform: ConnectPlatform): Promise<string> {
  const result = await connectRequest('/api/connect/start', { platform });
  if (typeof result.url !== 'string') throw new Error('connection_request_failed');
  const url = new URL(result.url);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('connection_request_failed');
  return url.href;
}

export async function disconnectConnection(id: string): Promise<void> {
  await connectRequest('/api/connect/disconnect', { id });
}

/** B7: one Meta ad account found at the client's last Meta login (api/connect/ad-accounts.ts). */
export interface MetaAdAccountOption {
  id: string;
  businessName: string;
  relation: 'owned' | 'client';
  accountName: string;
  accountNumber: string;
  currency: string | null;
  status: 'active' | 'disabled' | 'unsettled' | 'review' | 'grace' | 'closing' | 'closed' | 'unknown';
  hasFundingSource: boolean;
  chosen: boolean;
  chosenHealth: string | null;
  loginHealth: string | null;
}

export interface MetaIdentityOption {
  id: string;
  kind: 'page' | 'ig_account';
  name: string;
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
  blockers: MetaSwitchBlocker[];
  managedPresent: boolean;
}

/** A refused picker request: its HTTP status, the server's code, and for a refused switch the campaigns to pause. */
export class PickerRequestError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly campaigns: MetaSwitchBlocker[] = []) {
    super(code);
    this.name = 'PickerRequestError';
  }
}

async function pickerFetch(init: RequestInit = {}): Promise<Record<string, unknown>> {
  if (!supabase) throw new PickerRequestError(0, 'backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new PickerRequestError(401, 'sign_in_required');
  let response: Response;
  try {
    response = await fetch('/api/connect/ad-accounts', {
      ...init,
      headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new PickerRequestError(0, 'network');
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    // A module refusal carries `code`; a choice refusal carries `error` as its code.
    const code = typeof result.code === 'string' ? result.code : typeof result.error === 'string' && /^[a-z_]+$/.test(result.error) ? result.error : 'request_failed';
    throw new PickerRequestError(response.status, code, Array.isArray(result.campaigns) ? result.campaigns as MetaSwitchBlocker[] : []);
  }
  return result;
}

export async function listMetaAdAccounts(): Promise<MetaAdAccountList> {
  const result = await pickerFetch();
  if (!Array.isArray(result.accounts)) throw new PickerRequestError(502, 'request_failed');
  return {
    accounts: result.accounts as MetaAdAccountOption[],
    identities: Array.isArray(result.identities) ? result.identities as MetaIdentityOption[] : [],
    blockers: Array.isArray(result.blockers) ? result.blockers as MetaSwitchBlocker[] : [],
    managedPresent: result.managedPresent === true,
  };
}

export async function chooseMetaAdAccount(id: string): Promise<void> {
  await pickerFetch({ method: 'POST', body: JSON.stringify({ id }) });
}

export async function chooseMetaIdentity(pageId: string, instagramId: string): Promise<void> {
  await pickerFetch({ method: 'POST', body: JSON.stringify({ pageId, instagramId }) });
}

/** B13: one Google Ads account found at the client's Google login (api/connect/google-ads-account.ts). */
export interface GoogleAdsAccountOption {
  id: string;
  displayName: string;
  customerId: string;
  manager: boolean;
  currency: string | null;
  readable: boolean;
  connected: boolean;
  chosen: boolean;
}

async function googleAccountFetch(init: RequestInit = {}): Promise<Record<string, unknown>> {
  if (!supabase) throw new PickerRequestError(0, 'backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new PickerRequestError(401, 'sign_in_required');
  let response: Response;
  try {
    response = await fetch('/api/connect/google-ads-account', {
      ...init,
      headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new PickerRequestError(0, 'network');
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof result.code === 'string' ? result.code : typeof result.error === 'string' && /^[a-z_]+$/.test(result.error) ? result.error : 'request_failed';
    throw new PickerRequestError(response.status, code);
  }
  return result;
}

export async function listGoogleAdsAccounts(): Promise<GoogleAdsAccountOption[]> {
  const result = await googleAccountFetch();
  if (!Array.isArray(result.accounts)) throw new PickerRequestError(502, 'request_failed');
  return result.accounts as GoogleAdsAccountOption[];
}

export async function chooseGoogleAdsAccount(id: string): Promise<void> {
  await googleAccountFetch({ method: 'POST', body: JSON.stringify({ id }) });
}

export async function readdGoogleAdsAccount(id: string): Promise<void> {
  await googleAccountFetch({ method: 'POST', body: JSON.stringify({ id, action: 'readd' }) });
}

export async function unmarkGoogleAdsAccount(id: string): Promise<void> {
  await googleAccountFetch({ method: 'POST', body: JSON.stringify({ id, action: 'unmark' }) });
}
