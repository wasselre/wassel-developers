/**
 * The Studio's writer in the browser. Reads go straight to the rows through row
 * security (studio.view). Writes go to /api/marketing-studio, which checks each
 * action's own permission. AI work is a job the endpoint queues: the screens follow
 * the rows through Realtime, so nothing waits on a request.
 */
import { createContext, useContext, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { EMPTY_BRAND, type BrandSettings, type CardBrief, type CardDraft, type CardStep, type CompanyFacts, type ProfileSample, type ProfileSpec } from './core';

export interface WriterSetup {
  enabled: boolean; default_profile_id: string | null; writer_model: string; reader_model: string;
  brand_named: boolean; projects_with_facts: number; approved_profiles: number;
}
export interface WritingPost {
  id: string; source: 'own_post' | 'pasted' | 'content'; post_type: string; platform: string | null; slides: string[]; caption: string; likes: number; published_on: string | null; created_at: string;
}
export type RunStatus = 'queued' | 'reading' | 'types_ready' | 'failed' | 'cancelled';
export interface LearnRun {
  id: string; status: RunStatus; stage: string | null; progress: { posts?: number; described?: number; to_describe?: number; types?: number }; cost_usd: number | null; error: string | null; created_at: string; finished_at: string | null;
}
export interface FoundType {
  id: string; run_id: string; key: string; name_ar: string; name_en: string; definition_ar: string; definition_en: string; how_to_tell: string; typical_structure: string;
  use_tag: 'usable' | 'needs_offer' | 'company_news' | 'other'; post_ids: string[]; posts: number; posts_with_words: number; median_likes: number | null; selected: boolean; merged_into: string | null; sort: number;
}
export type ProfileStatus = 'building' | 'draft' | 'approved' | 'archived' | 'failed';
export interface ProfileRow {
  id: string; profile_no: number; type_id: string | null; origin: 'learned' | 'starter'; name_ar: string; name_en: string; status: ProfileStatus; error: string | null;
  current_version: number; approved_version: number | null; sample_project_id: string | null; writer_model: string; updated_at: string;
}
export interface ProfileVersion {
  profile_id: string; version: number; spec: ProfileSpec; source: 'ai' | 'human' | 'starter'; built_from: Record<string, unknown>;
  samples: ProfileSample[]; samples_status: 'none' | 'queued' | 'running' | 'done' | 'failed'; samples_error: string | null; created_at: string;
}
export interface WritingCard {
  id: string; project_id: string; purpose: 'paid' | 'organic'; step: CardStep; brief: CardBrief; draft: CardDraft | null; attention: string | null;
  ai_cost_usd: number | null; content_id: string | null; approved_at: string | null; created_at: string; updated_at: string;
}
export interface WriterJob { id: string; kind: string; status: string; card_id: string | null; stage: string | null; error: string | null; input: Record<string, unknown>; created_at: string }

export class WriterError extends Error {
  constructor(message: string, readonly ar: string | null, readonly code: string | null) { super(message); }
}
/**
 * Messages the database writes on a card, run or profile when a job gives up, in English; their
 * Arabic here. AI-12: a job that timed out twice on Vercel where there is no Fly worker
 * (migration 20261112500005, app_private.writing_job_too_large), one message per job kind. The
 * first entry is the earlier single message, kept for any job that still carries it.
 */
const GAVE_UP_AR: Readonly<Record<string, string>> = {
  'This job is too large to finish here. Split the posts into smaller batches.': 'هذه المهمة أكبر من أن تكتمل هنا. قسّم المنشورات إلى دفعات أصغر.',
  'Too many posts to read at once. Paste them in smaller batches.': 'المنشورات أكثر من أن تُقرأ دفعة واحدة. الصقها على دفعات أصغر.',
  'Writing this card took too long and stopped. Your brief is kept; shorten it and write again.': 'توقفت كتابة هذه البطاقة لطول المدة. طلبك محفوظ؛ اختصره ثم اكتبها من جديد.',
  'This took too long and stopped. Try again; if it stops again, contact support.': 'استغرق هذا وقتًا طويلًا فتوقف. أعد المحاولة، وإن توقف مجددًا فتواصل مع الدعم.',
};
/** A job's give-up message in the reader's language; any other text as it is. */
export const writerAttentionText = (text: string, ar: boolean): string => (ar ? GAVE_UP_AR[text.trim()] ?? text : text);

/** A refusal in the reader's language. */
export const writerErrorText = (e: unknown, ar: boolean): string => (e instanceof WriterError && ar && e.ar ? e.ar : e instanceof Error ? e.message : String(e));

export interface WriterApi {
  setup(): Promise<WriterSetup>;
  brand(): Promise<BrandSettings>;
  company(): Promise<CompanyFacts | null>;
  saveBrand(brand: BrandSettings): Promise<BrandSettings>;
  /** With a client id, that marketing client's only; without, every client the person sees. */
  cards(clientId?: string | null): Promise<WritingCard[]>;
  card(id: string): Promise<WritingCard | null>;
  profiles(clientId?: string | null): Promise<ProfileRow[]>;
  profile(id: string): Promise<{ profile: ProfileRow; versions: ProfileVersion[] } | null>;
  currentVersions(ids: string[]): Promise<ProfileVersion[]>;
  posts(): Promise<WritingPost[]>;
  latestRun(): Promise<LearnRun | null>;
  types(runId: string): Promise<FoundType[]>;
  jobs(): Promise<WriterJob[]>;
  act<T = Record<string, unknown>>(action: string, payload?: Record<string, unknown>): Promise<T>;
  /** Calls back when one of these tables changes. Returns the way to stop. */
  subscribe(tables: string[], onChange: () => void): () => void;
}

const db = () => {
  if (!supabase) throw new Error('Backend is not configured.');
  return supabase;
};
const must = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** Every page, in a total order: PostgREST caps a response at 1,000 rows. */
async function pages<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await read(from, from + 999)) as T[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export const writerApi: WriterApi = {
  setup: async () => must(await db().rpc('app_writer_setup')) as WriterSetup,
  brand: async () => ({ ...EMPTY_BRAND, ...(must(await db().from('app_marketing_brand').select('*').eq('id', true).maybeSingle()) as Partial<BrandSettings> | null) }),
  company: async () => {
    // A deployment without the company profile writes from the brand alone.
    const r = await db().rpc('app_company_profile_public');
    if (r.error) {
      if (r.error.code !== 'PGRST202' && r.error.code !== '42883') console.error('[writer] company profile', r.error.message);
      return null;
    }
    return r.data as CompanyFacts | null;
  },
  saveBrand: async (brand) => {
    const row = must(await db().rpc('app_marketing_brand_save', { p_brand: brand, p_base_version: brand.version }));
    return { ...EMPTY_BRAND, ...(row as Partial<BrandSettings>) };
  },
  cards: (clientId) => pages<WritingCard>((a, b) => { const q = db().from('mos_writing_cards').select('*').is('archived_at', null); return (clientId ? q.eq('mkt_client_id', clientId) : q).order('updated_at', { ascending: false }).order('id').range(a, b); }),
  card: async (id) => must(await db().from('mos_writing_cards').select('*').eq('id', id).is('archived_at', null).maybeSingle()) as WritingCard | null,
  profiles: (clientId) => pages<ProfileRow>((a, b) => { const q = db().from('mos_writing_profiles').select('*'); return (clientId ? q.eq('mkt_client_id', clientId) : q).order('profile_no').range(a, b); }),
  profile: async (id) => {
    const p = must(await db().from('mos_writing_profiles').select('*').eq('id', id).maybeSingle()) as ProfileRow | null;
    if (!p) return null;
    const versions = must(await db().from('mos_writing_profile_versions').select('*').eq('profile_id', id).order('version', { ascending: false })) as ProfileVersion[];
    return { profile: p, versions };
  },
  currentVersions: async (ids) => {
    const out: ProfileVersion[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      out.push(...(must(await db().from('mos_writing_profile_versions').select('*').in('profile_id', ids.slice(i, i + 100))) as ProfileVersion[]));
    }
    return out;
  },
  posts: () => pages<WritingPost>((a, b) => db().from('mos_writing_posts').select('*').is('archived_at', null).order('created_at', { ascending: false }).order('id').range(a, b)),
  latestRun: async () => must(await db().from('mos_writing_learn_runs').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle()) as LearnRun | null,
  types: async (runId) => must(await db().from('mos_writing_types').select('*').eq('run_id', runId).is('merged_into', null).order('sort')) as FoundType[],
  jobs: async () => must(await db().from('mos_writing_jobs').select('id, kind, status, card_id, stage, error, input, created_at').in('status', ['queued', 'running']).order('created_at', { ascending: false }).limit(200)) as WriterJob[],
  act: async <T,>(action: string, payload: Record<string, unknown> = {}): Promise<T> => {
    const session = await db().auth.getSession();
    if (!session.data.session) throw new Error('Sign in again.');
    const response = await fetch('/api/marketing-studio', {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${session.data.session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, action }),
    });
    const body = await response.json().catch(() => ({})) as { error?: string; error_ar?: string; code?: string };
    if (!response.ok) throw new WriterError(body.error ?? 'The Studio could not finish that.', body.error_ar ?? null, body.code ?? null);
    return body as T;
  },
  subscribe: (tables, onChange) => {
    if (!supabase) return () => undefined;
    const client = supabase;
    let timer: number | undefined;
    const fire = () => { window.clearTimeout(timer); timer = window.setTimeout(onChange, 300); };
    const channel = client.channel(`writer:${tables.join(',')}:${Math.random().toString(36).slice(2)}`);
    for (const table of tables) channel.on('postgres_changes' as never, { event: '*', schema: 'public', table } as never, fire as never);
    channel.subscribe();
    return () => { window.clearTimeout(timer); void client.removeChannel(channel); };
  },
};

const WriterApiContext = createContext<WriterApi>(writerApi);
export const WriterApiProvider = WriterApiContext.Provider;
export const useWriterApi = () => useContext(WriterApiContext);

/** Re-reads whenever the writer's rows change, so a page follows a job without asking. */
export function useWriterLive(tables: string[], onChange: () => void): void {
  const api = useWriterApi();
  const latest = useRef(onChange);
  latest.current = onChange;
  const key = tables.join(',');
  useEffect(() => api.subscribe(key.split(','), () => latest.current()), [api, key]);
}
