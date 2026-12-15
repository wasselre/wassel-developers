/**
 * Marketing Engagement (docs/marketing/engagement.md): the inbox of comments and messages, sending a person to Sales and
 * the analysis of what people say. Every read and decision is a database function of
 * 20261220700000_marketing_engagement.sql that checks its own permission and the chosen marketing client; what talks
 * to a platform or to the AI goes through /api/marketing-engagement. These calls only carry what a person chose.
 */
import { supabase } from '@/lib/supabase';

export type EngagementPlatform = 'facebook' | 'instagram' | 'tiktok' | 'snapchat' | 'linkedin' | 'x';
export type Sentiment = 'positive' | 'neutral' | 'negative' | 'mixed';
export type Box = 'needs_reply' | 'open' | 'done' | 'all';
export type SendState = 'received' | 'queued' | 'sent' | 'failed' | 'unclear';

export interface PersonRef { id: string; name_ar: string | null; name_en: string | null }

export interface EngagementMe {
  inbox_scope: 'none' | 'own' | 'team' | 'all';
  /** The company's own marketing client: only its conversations go to the company's Sales. */
  company_client_id: string;
  /** The caller sees Sales clients (their names are shown only then). */
  sales_names: boolean;
  can: { inbox: boolean; reply: boolean; moderate: boolean; assign: boolean; close: boolean; to_sales: boolean; analysis: boolean; analysis_run: boolean; settings: boolean };
  settings: { analysis_enabled: boolean; analysis_on_arrival: boolean };
  topics: string[];
  accounts: { id: string; platform: string; account_kind: string; name: string | null; health: string | null; client_id: string | null }[];
}

export interface ThreadSummary {
  id: string;
  platform: EngagementPlatform;
  kind: 'comment' | 'message';
  status: 'open' | 'done';
  client_id: string | null;
  account: { id: string; name: string | null; health: string | null } | null;
  person_name: string | null;
  person_handle: string | null;
  post_url: string | null;
  post_excerpt: string | null;
  content: { id: string; title: string | null } | null;
  campaign: { id: string; name: string | null } | null;
  project: { id: string; name: string | null } | null;
  assigned: PersonRef | null;
  last_item_at: string;
  last_in_at: string | null;
  last_out_at: string | null;
  needs_reply: boolean;
  sentiment: Sentiment | null;
  topics: string[] | null;
  buying_signal: boolean;
  sales_client_id: string | null;
  sent_to_sales_at: string | null;
  last: { direction: 'in' | 'out'; body: string | null; sent_at: string; send_state: SendState; hidden: boolean } | null;
}

export interface ThreadItem {
  id: string;
  direction: 'in' | 'out';
  body: string | null;
  author_name: string | null;
  sent_at: string;
  parent_external_id: string | null;
  external_id: string;
  send_state: SendState;
  send_error: string | null;
  sent_by: PersonRef | null;
  hidden: boolean;
  hide_state: 'idle' | 'queued' | 'failed' | null;
  hide_error: string | null;
  sentiment: Exclude<Sentiment, 'mixed'> | null;
  topics: string[] | null;
  buying_signal: boolean | null;
  is_question: boolean | null;
  read_by: 'ai' | 'person' | null;
}

export interface ThreadDetail extends ThreadSummary {
  phone_hint: string | null;
  sales_client: { id: string; name: string | null } | null;
  sent_to_sales_by: PersonRef | null;
  done_by: PersonRef | null;
  done_at: string | null;
  items: ThreadItem[];
}

export interface InboxQuery {
  box: Box;
  q?: string;
  client_id?: string | null;
  project_id?: string | null;
  platform?: string | null;
  kind?: 'comment' | 'message' | null;
  sentiment?: Sentiment | 'unread' | null;
  topic?: string | null;
  assigned?: 'me' | 'none' | string | null;
  buying?: boolean | null;
  before?: string | null;
  limit?: number;
}

export interface InboxPage { counts: Record<Box, number>; threads: ThreadSummary[]; next: string | null }

export interface Mention { thread_id: string; item_id: string; platform: EngagementPlatform; person_name: string | null; body: string; sent_at: string; topics: string[] | null }

export interface Analysis {
  from: string;
  to: string;
  total: number;
  read: number;
  unread: number;
  sentiment: { positive: number; neutral: number; negative: number };
  questions: number;
  buying: number;
  buying_threads: number;
  sent_to_sales: number;
  replied: number;
  conversations: number;
  platforms: { platform: EngagementPlatform; total: number; read: number; positive: number; neutral: number; negative: number }[];
  topics: { topic: string; total: number; positive: number; neutral: number; negative: number }[];
  days: { day: string; total: number; positive: number; neutral: number; negative: number; unread: number }[];
  projects: { project_id: string; name: string | null; total: number; positive: number; negative: number }[];
  negatives: Mention[];
  questions_list: Mention[];
  digest: Digest | null;
}

export interface Digest {
  id: string;
  from: string;
  to: string;
  summary_ar: string;
  summary_en: string;
  points: { topic: string; sentiment: Sentiment; ar: string; en: string }[];
  item_count: number;
  created_at: string;
  created_by: PersonRef | null;
}

export interface AnalysisQuery { from: string; to: string; client_id?: string | null; project_id?: string | null; platform?: string | null }

export interface SyncStatus {
  synced_at: string | null;
  platforms: Record<string, { posts?: number; no_account?: number; failed?: number; error?: string }>;
}

/** A refusal with the database's or the server's reason, for the screen to put in plain words. */
export class EngagementError extends Error {
  constructor(message: string, readonly reason: string | null, readonly status: number | null = null) { super(message); this.name = 'EngagementError'; }
}

function client() {
  if (!supabase) throw new EngagementError('backend_unavailable', 'backend_unavailable');
  return supabase;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) {
    const reason = /^(mkt_[a-z_]+):/.exec(error.message)?.[1] ?? (error.code === '42501' || error.code === 'WS403' ? 'forbidden' : null);
    throw new EngagementError(error.message, reason);
  }
  return data as T;
}

/** Leaves out what is not chosen, so the database reads its defaults. */
const clean = (p: object) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== ''));

async function act<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  const session = await client().auth.getSession();
  const token = session.data.session?.access_token;
  if (!token) throw new EngagementError('Sign in again.', 'signed_out');
  let response: Response;
  try {
    response = await fetch('/api/marketing-engagement', {
      method: 'POST', signal: AbortSignal.timeout(90_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, action }),
    });
  } catch {
    throw new EngagementError('No answer', 'no_answer');
  }
  const body = await response.json().catch(() => ({})) as { error?: string; reason?: string };
  if (!response.ok) throw new EngagementError(body.error ?? 'Not done', body.reason ?? (response.status === 403 ? 'forbidden' : null), response.status);
  return body as T;
}

export const engagementApi = {
  me: () => rpc<EngagementMe>('app_mkt_eng_me', {}),
  /** The timer answered with its switch on within 2 hours: reading on arrival works for this company. */
  timerReady: () => rpc<boolean>('app_mkt_eng_timer_ready', {}),
  /** The timer's last poll, per platform: posts read and those no connected account matched. */
  syncStatus: () => rpc<SyncStatus>('app_mkt_eng_sync_status', {}),
  inbox: (q: InboxQuery) => rpc<InboxPage>('app_mkt_eng_inbox', { p: clean(q) }),
  thread: (id: string) => rpc<ThreadDetail>('app_mkt_eng_thread', { p_thread: id }),
  /** People who work the inbox; for a thread, the people it may be given to (inbox and its client). */
  people: (threadId?: string) => rpc<{ user_id: string; name_ar: string | null; name_en: string | null }[]>('app_mkt_eng_people', { p_thread: threadId ?? null }),
  analysis: (q: AnalysisQuery) => rpc<Analysis>('app_mkt_eng_analysis', { p: clean(q) }),
  assign: (thread: string, user: string | null) => rpc<ThreadSummary>('app_mkt_eng_assign', { p_thread: thread, p_user: user }),
  setStatus: (thread: string, status: 'open' | 'done') => rpc<ThreadSummary>('app_mkt_eng_set_status', { p_thread: thread, p_status: status }),
  label: (item: string, sentiment: Exclude<Sentiment, 'mixed'>, topics: string[], buying: boolean, question: boolean) =>
    rpc<unknown>('app_mkt_eng_label', { p_item: item, p_sentiment: sentiment, p_topics: topics, p_buying: buying, p_question: question }),
  toSales: (p: { thread_id: string; phone: string; name?: string | null; project_id?: string | null; note?: string | null }) =>
    rpc<{ client_id: string; existing: boolean; caller: PersonRef | null }>('app_mkt_eng_to_sales', { p: clean(p) }),
  saveSettings: (p: { analysis_enabled?: boolean; analysis_on_arrival?: boolean }) => rpc<EngagementMe['settings']>('app_mkt_eng_settings_save', { p: clean(p) }),
  reply: (threadId: string, text: string, parentId?: string | null) =>
    act<{ state: SendState; error: string | null }>('reply', { threadId, text, parentId: parentId ?? null }),
  hide: (itemId: string, hide: boolean) => act<{ state: SendState; error: string | null }>('hide', { itemId, hide }),
  /** Reads one batch of what nobody has read yet, in the chosen client, project and platform. */
  analyse: (q: { client_id?: string | null; project_id?: string | null; platform?: string | null }) =>
    act<{ read: number; remaining: number }>('analyse', { clientId: q.client_id ?? null, projectId: q.project_id ?? null, platform: q.platform ?? null }),
  summarise: (q: AnalysisQuery) => act<{ saved: unknown }>('summarise', { clientId: q.client_id ?? null, projectId: q.project_id ?? null, platform: q.platform ?? null, from: q.from, to: q.to }),
};

export type EngagementApi = typeof engagementApi;
