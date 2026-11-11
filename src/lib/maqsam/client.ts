import { supabase } from '@/lib/supabase';
import { maqsam as binding } from '../../../config/runtimeBindings.js';

export interface MaqsamSettingsData {
  context: { user_id: string; is_manager: boolean; email: string | null };
  agents?: { email: string; name: string; active: boolean; outgoingEnabled: boolean; incomingEnabled: boolean }[];
  mappings?: { user_id: string; email: string; enabled: boolean }[];
  sync?: { last_success_at: string | null; last_error: string | null; page: number };
}
export interface RecordingData { state: 'ready' | 'pending' | 'fetching' | 'error'; url?: string; expiresIn?: number; nextRetryAt?: string }
export interface SyncData { ingested: number; complete: boolean; busy?: boolean; pendingRecordings: number; recordingFailures: number; errors: string[] }
export interface AgentStatus { email: string; incomingEnabled: boolean; outgoingEnabled: boolean; state: string }
let preview: ((path: string, body?: unknown) => Promise<unknown>) | null = null;
export function installMaqsamPreview(fn: NonNullable<typeof preview>) {
  if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only.'); preview = fn;
}
export function maqsamEnabled() { return binding.enabled || (import.meta.env.DEV && !!preview); }
export async function maqsamApi<T>(path: string, body?: unknown): Promise<T> {
  if (import.meta.env.DEV && preview) return await preview(path, body) as T;
  if (!binding.enabled) throw new Error('Maqsam setup is pending activation.');
  if (!supabase) throw new Error('Sign in to use Maqsam.');
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session) throw new Error('Please sign in again.');
  const response = await fetch(`/api/maqsam/${path}`, {
    method: body == null ? 'GET' : 'POST', signal: AbortSignal.timeout(65_000),
    headers: { Authorization: `Bearer ${session.access_token}`, ...(body == null ? {} : { 'Content-Type': 'application/json' }) },
    ...(body == null ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Maqsam operation failed.');
  return result as T;
}
export const syncCalls = (phone?: string) => maqsamApi<SyncData>('sync-calls', phone ? { phone } : {});
export const syncAgentCalls = () => maqsamApi<SyncData>('sync-calls', { agent: true });
export const getRecording = (id: string, retry = false) => maqsamApi<RecordingData>(`recording?id=${encodeURIComponent(id)}`, retry ? {} : undefined);
export function validSessionUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (import.meta.env.DEV && preview && url.origin === window.location.origin && url.pathname === '/maqsam-preview.html') return true;
    return /^https:\/\/portal\.[a-z0-9-]+\.maqsam\.com$/.test(url.origin) && !url.username && !url.password && url.pathname === '/autologin' && !!url.searchParams.get('auth_token');
  } catch { return false; }
}
