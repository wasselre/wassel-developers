import { supabase } from '@/lib/supabase';
import type { AgentAction } from './types';

export interface TryMessage { role: 'customer' | 'agent'; text: string }
export interface TryResult {
  opening: string | null;
  reply: string | null;
  actions: AgentAction[];
  guard_problems: string[];
  fallback: boolean;
  model_used: boolean;
  model_off: boolean;
  mode: string;
  reply_hours_open: boolean;
}
export interface TryApi { run: (messages: TryMessage[]) => Promise<TryResult> }

const POLL_MS = 1500;
const POLL_LIMIT = 100;

/** Starts a try and follows its row: the request never waits for the model. */
async function run(messages: TryMessage[]): Promise<TryResult> {
  if (!supabase) throw new Error('not_configured');
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  if (!token) throw new Error('not_signed_in');
  const response = await fetch('/api/whatsapp/agent-try', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ messages }) });
  if (response.status !== 202) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `status_${response.status}`);
  }
  const { id } = (await response.json()) as { id: string };
  for (let i = 0; i < POLL_LIMIT; i += 1) {
    await new Promise((done) => setTimeout(done, POLL_MS));
    const { data, error } = await supabase.rpc('app_wa_agent_try_get', { p_id: id });
    if (error) throw new Error(error.message);
    const row = data as { status: string; result: TryResult | null; error: string | null };
    if (row.status === 'done' && row.result) return row.result;
    if (row.status === 'failed') throw new Error(row.error ?? 'try_failed');
  }
  throw new Error('timed_out');
}

export const tryApi: TryApi = { run };
