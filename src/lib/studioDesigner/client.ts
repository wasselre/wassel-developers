/**
 * The Studio's designer in the browser. Reads go straight to the rows through row
 * security (designer.view). Writes go to /api/marketing-studio, which checks each
 * action's own permission. AI work is a job the endpoint queues: the screens follow
 * the rows through Realtime, so nothing waits on a request. Drawn pictures are
 * private and shown through short signed links (`design_urls`). Nothing here
 * reads a cost: people see AI use on Settings > AI use (docs/ai-billing.md).
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { writerApi } from '@/lib/studioWriter/client';
import type { DesignSettings, FormatKey, Issue } from './core';

export interface DesignerSetup {
  enabled: boolean; picture_edits_enabled: boolean;
  brand_named: boolean; logo_set: boolean; colors: number; examples: number; approved_words: number; approved_profiles: number;
}
export interface DesignExample { id: string; file_id: string; source: 'upload' | 'content'; platform: string | null; published_on: string | null; note: string; created_at: string }
export type RunStatus = 'queued' | 'reading' | 'types_ready' | 'failed' | 'cancelled';
export interface DesignRun {
  id: string; status: RunStatus; stage: string | null; progress: { examples?: number; read?: number; failed?: number; types?: number }; error: string | null; created_at: string; finished_at: string | null;
}
export interface DesignType {
  id: string; run_id: string; key: string; name_ar: string; name_en: string; definition_ar: string; definition_en: string; how_to_tell: string; typical_layout: string;
  use_tag: 'drawable' | 'needs_offer' | 'company_news' | 'other'; example_ids: string[]; examples: number; selected: boolean; merged_into: string | null; sort: number;
}
export type ProfileStatus = 'building' | 'draft' | 'approved' | 'archived' | 'failed';
export interface DesignProfileRow {
  id: string; profile_no: number; type_id: string | null; name_ar: string; name_en: string; status: ProfileStatus; error: string | null;
  current_version: number; approved_version: number | null; sample_project_id: string | null; updated_at: string;
}
export interface DrawnPicture {
  format: FormatKey; path: string; width: number; height: number; picture_file_id: string; verdict: 'pass' | 'warn' | 'fail'; issues: Issue[]; repairs: string[];
}
export interface DesignSample extends DrawnPicture { headline: string }
export interface DesignProfileVersion {
  profile_id: string; version: number; settings: DesignSettings; directions: Record<string, { ar: string; en: string }>; summary_ar: string; summary_en: string;
  source: 'ai' | 'human'; built_from: Record<string, unknown>; samples: DesignSample[]; samples_status: 'none' | 'queued' | 'running' | 'done' | 'failed'; samples_error: string | null; created_at: string;
}
export type DesignStep = 'brief' | 'drawing' | 'review' | 'approved';
export interface DesignRow {
  id: string; card_id: string | null; project_id: string; profile_id: string; profile_version: number; purpose: 'paid' | 'organic'; formats: FormatKey[]; step: DesignStep;
  words: { headline: string; sub: string; benefits: string[]; caption: string } | null; renders: DrawnPicture[]; attention: string | null;
  content_id: string | null; approved_at: string | null; created_at: string; updated_at: string;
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

export const designerApi = {
  setup: async () => must(await db().rpc('app_designer_setup')) as DesignerSetup,
  examples: () => pages<DesignExample>((a, b) => db().from('mos_design_learn_examples').select('*').is('archived_at', null).order('created_at', { ascending: false }).order('id').range(a, b)),
  latestRun: async () => must(await db().from('mos_design_learn_runs').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle()) as DesignRun | null,
  types: async (runId: string) => must(await db().from('mos_design_types').select('*').eq('run_id', runId).is('merged_into', null).order('sort')) as DesignType[],
  /** With a client id, that marketing client's only; without, every client the person sees. */
  profiles: (clientId?: string | null) => pages<DesignProfileRow>((a, b) => { const q = db().from('mos_design_profiles').select('*'); return (clientId ? q.eq('mkt_client_id', clientId) : q).order('profile_no').range(a, b); }),
  profile: async (id: string) => {
    const p = must(await db().from('mos_design_profiles').select('*').eq('id', id).maybeSingle()) as DesignProfileRow | null;
    if (!p) return null;
    const versions = must(await db().from('mos_design_profile_versions').select('*').eq('profile_id', id).order('version', { ascending: false })) as DesignProfileVersion[];
    return { profile: p, versions };
  },
  currentVersions: async (rows: Pick<DesignProfileRow, 'id' | 'current_version'>[]) => {
    const out: DesignProfileVersion[] = [];
    const ids = rows.filter((p) => p.current_version > 0).map((p) => p.id);
    for (let i = 0; i < ids.length; i += 100) {
      out.push(...(must(await db().from('mos_design_profile_versions').select('*').in('profile_id', ids.slice(i, i + 100))) as DesignProfileVersion[]));
    }
    return out.filter((v) => rows.some((p) => p.id === v.profile_id && p.current_version === v.version));
  },
  designs: (clientId?: string | null) => pages<DesignRow>((a, b) => { const q = db().from('mos_designs').select('*').is('archived_at', null); return (clientId ? q.eq('mkt_client_id', clientId) : q).order('updated_at', { ascending: false }).order('id').range(a, b); }),
  design: async (id: string) => must(await db().from('mos_designs').select('*').eq('id', id).is('archived_at', null).maybeSingle()) as DesignRow | null,
  /** The same endpoint and refusal shape as the writer's. */
  act: <T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}) => writerApi.act<T>(action, payload),
  urls: async (paths: string[], exampleFileIds: string[] = []): Promise<Record<string, string>> => {
    if (!paths.length && !exampleFileIds.length) return {};
    return (await writerApi.act<{ urls: Record<string, string> }>('design_urls', { paths, example_file_ids: exampleFileIds })).urls;
  },
  subscribe: (tables: string[], onChange: () => void) => writerApi.subscribe(tables, onChange),
};
export type DesignerApi = typeof designerApi;

const DesignerApiContext = createContext<DesignerApi>(designerApi);
/** Previews and tests pass their own; production uses the database. */
export const DesignerApiProvider = DesignerApiContext.Provider;
export const useDesignerApi = () => useContext(DesignerApiContext);

/** Re-reads whenever the designer's rows change, so a page follows a job without asking. */
export function useDesignerLive(tables: string[], onChange: () => void): void {
  const api = useDesignerApi();
  const latest = useRef(onChange);
  latest.current = onChange;
  const key = tables.join(',');
  useEffect(() => api.subscribe(key.split(','), () => latest.current()), [api, key]);
}

/**
 * Signed links for the pictures on a page; a missing one stays missing (the picture shows its alt text), never a
 * guessed address. Links last ten minutes, and a page asks again when its list of pictures changes.
 */
export function useSignedUrls(paths: string[], exampleFileIds: string[] = []): { urls: Record<string, string>; error: string | null } {
  const api = useDesignerApi();
  const key = useMemo(() => JSON.stringify([[...new Set(paths)].sort(), [...new Set(exampleFileIds)].sort()]), [paths, exampleFileIds]);
  const [state, setState] = useState<{ urls: Record<string, string>; error: string | null }>({ urls: {}, error: null });
  useEffect(() => {
    let live = true;
    const [p, e] = JSON.parse(key) as [string[], string[]];
    api.urls(p, e)
      .then((urls) => { if (live) setState({ urls, error: null }); })
      .catch((err: unknown) => {
        console.error('[designer] picture links', err);
        if (live) setState({ urls: {}, error: err instanceof Error ? err.message : String(err) });
      });
    return () => { live = false; };
  }, [api, key]);
  return state;
}
