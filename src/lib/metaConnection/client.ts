import { supabase } from '../supabase';
import type { MetaConnectionStatus } from './types';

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
