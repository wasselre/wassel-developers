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
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'connection_request_failed');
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
}

export interface MetaAdAccountList {
  accounts: MetaAdAccountOption[];
  managedPresent: boolean;
}

async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error('backend_unavailable');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('sign_in_required');
  const response = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    signal: AbortSignal.timeout(25_000),
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'connection_request_failed');
  return result;
}

export async function listMetaAdAccounts(): Promise<MetaAdAccountList> {
  const result = await authorizedFetch('/api/connect/ad-accounts');
  if (!Array.isArray(result.accounts)) throw new Error('connection_request_failed');
  return { accounts: result.accounts as MetaAdAccountOption[], managedPresent: result.managedPresent === true };
}

export async function chooseMetaAdAccount(id: string): Promise<void> {
  await authorizedFetch('/api/connect/ad-accounts', { method: 'POST', body: JSON.stringify({ id }) });
}
