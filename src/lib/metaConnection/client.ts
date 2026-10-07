import { supabase } from '../supabase';
import type { MetaConnectionStatus } from './types';
import type { MetaCampaignDraft } from './drafts';

export async function loadMetaConnection(): Promise<MetaConnectionStatus> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to check the Meta connection.');
  const response = await fetch('/api/meta', { headers: { Authorization: `Bearer ${session.data.session.access_token}` }, signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    if (response.status === 403) throw new Error('Marketing administrator access is required.');
    if (response.status === 401) throw new Error('Sign in again to check the Meta connection.');
    throw new Error('The Meta connection service is unavailable on this version.');
  }
  return response.json() as Promise<MetaConnectionStatus>;
}

export async function metaCampaignRequest(campaignId: string, action?: 'create_paused' | 'retry_paused' | 'recheck'): Promise<MetaCampaignDraft> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to manage Meta campaign drafts.');
  const response = await fetch(action ? '/api/meta' : `/api/meta?campaign_id=${encodeURIComponent(campaignId)}`, {
    method: action ? 'POST' : 'GET', signal: AbortSignal.timeout(65000),
    headers: { Authorization: `Bearer ${session.data.session.access_token}`, ...(action ? { 'Content-Type': 'application/json' } : {}) },
    ...(action ? { body: JSON.stringify({ action, campaign_id: campaignId }) } : {}),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error ?? 'Meta campaign request could not be confirmed.');
  }
  return response.json() as Promise<MetaCampaignDraft>;
}
