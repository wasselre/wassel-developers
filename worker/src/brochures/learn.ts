/**
 * brochure_read: read one set of library brochures and find their writing types and page design types (plan
 * AI-24, ported from the source system through scripts/product/neutralize.mjs). Three steps, each saved as it goes so a failure never loses a paid read:
 *
 *   1. every page (up to the run's page cap per brochure, spread over the brochure) read off its picture
 *      (read.ts: the words as printed, the page's job, its design, every picture on it);
 *   2. a digest per brochure from its pages: how it is written (its parts in order, voice, headlines, facts)
 *      and how it is designed (system, page flow, pictures);
 *   3. the types: brochures grouped by how they are WRITTEN, pages grouped by how they are BUILT.
 *
 * The run's budget is a hard stop: reading stops before the next page would pass it, and the digests and the
 * grouping only run while money is left (they are a small share of the cost).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { askCost, LIBRARY_BUCKET, loadSettings, type JobCtx } from './context.js';
import {
  DIGEST_SCHEMA, DIGEST_SYSTEM, PAGE_SCHEMA, PAGE_SYSTEM, PAGE_TYPES_SCHEMA, PAGE_TYPES_SYSTEM, WRITING_TYPES_SCHEMA, WRITING_TYPES_SYSTEM,
  pageLines, pageTypeLine, pageUser, type BrochureDigest, type PageRead, type PageType, type WritingType,
} from './read.js';

export const BROCHURE_BUCKET = LIBRARY_BUCKET;

/** A quota, credit, rate-limit or refused-key error: one more call only burns the next attempt. */
const isStop = (msg: string) => /credit balance|insufficient_quota|exceeded your current quota|billing|daily quota|\b40[123]\b|RateLimitError|AuthenticationError|PermissionDeniedError/i.test(msg);

interface RunRow { id: string; source_ids: string[]; budget_usd: number; max_pages_per_brochure: number; status: string; cost_usd: number }
export interface SourceRow { id: string; project_name: string | null; company_label: string | null; pages: number; orientation: string | null; digest: BrochureDigest | null }
interface PageRow { source_id: string; page_no: number; image_path: string; layer_text: string | null; read: PageRead | null }

/** Which pages of a brochure to read: all of them up to the cap, else the first three, the last three and an even spread. */
export function pagesToRead(total: number, cap: number): number[] {
  if (total <= cap) return Array.from({ length: total }, (_, i) => i + 1);
  const keep = new Set<number>([1, 2, 3, total - 2, total - 1, total]);
  const middle = cap - keep.size;
  for (let i = 0; i < middle; i++) keep.add(4 + Math.round((i * (total - 7)) / Math.max(1, middle - 1)));
  return [...keep].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
}

async function patchRun(sb: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_brochure_learn_runs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  if (r.error) throw new Error(`brochure run ${id} update failed: ${r.error.message}`);
}

async function loadPages(sb: SupabaseClient, sourceIds: string[]): Promise<PageRow[]> {
  const out: PageRow[] = [];
  for (const id of sourceIds) {
    const r = await sb.from('mos_brochure_source_pages').select('source_id, page_no, image_path, layer_text, read').eq('source_id', id).order('page_no');
    if (r.error) throw new Error(`pages of ${id} read failed: ${r.error.message}`);
    out.push(...(r.data as PageRow[]));
  }
  return out;
}

export async function runBrochureRead(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const runId = String(job.input.run_id ?? '');
  const rr = await sb.from('mos_brochure_learn_runs').select('id, source_ids, budget_usd, max_pages_per_brochure, status, cost_usd').eq('id', runId).maybeSingle();
  if (rr.error) throw new Error(`brochure run read failed: ${rr.error.message}`);
  const run = rr.data as RunRow | null;
  if (!run) throw new Error(`brochure run ${runId} not found`);
  if (run.status === 'cancelled') return { cancelled: true };
  const s = await loadSettings(sb);
  const budget = Number(run.budget_usd) || 0;
  const before = Number(run.cost_usd) || 0;
  let usd = before;
  const left = () => budget - usd;
  const report = async (stage: string, progress: Record<string, unknown>) => {
    await ctx.step(`brochure:${stage}`);
    await patchRun(sb, runId, { status: 'reading', stage, progress, cost_usd: Math.round(usd * 10000) / 10000 });
  };

  const src = await sb.from('mos_brochure_sources').select('id, project_name, company_label, pages, orientation, digest').in('id', run.source_ids);
  if (src.error) throw new Error(`brochures read failed: ${src.error.message}`);
  const sources = (src.data as SourceRow[]).sort((a, b) => run.source_ids.indexOf(a.id) - run.source_ids.indexOf(b.id));
  if (!sources.length) throw new Error('this run has no brochures');
  const pages = await loadPages(sb, sources.map((x) => x.id));

  // 1. Pages. The most expensive part: the average page was measured at about $0.015 in the source system.
  const want = new Map(sources.map((x) => [x.id, new Set(pagesToRead(x.pages, run.max_pages_per_brochure))]));
  const todo = pages.filter((p) => !p.read && want.get(p.source_id)?.has(p.page_no));
  const totalWanted = [...want.values()].reduce((n, set) => n + set.size, 0);
  let read = totalWanted - todo.length, failed = 0, next = 0, budgetHit = false;
  let stop: string | null = null;
  const of = new Map(sources.map((x) => [x.id, x.pages]));
  const perPage = { usd: 0.015 };
  // What the last two steps cost, kept back from the start: a digest about $0.07 a brochure; finding the types
  // two writer calls, about $0.6 plus $0.0025 a page read (as measured in the source system).
  const typesCost = () => 0.6 + 0.0025 * totalWanted;
  const digestCost = 0.07;
  await report('pages', { brochures: sources.length, pages: totalWanted, read, failed });
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (!stop && next < todo.length) {
      // Keep enough for the digests and the grouping (about a tenth of a page each per brochure, plus two calls).
      if (left() < perPage.usd * 1.5 + digestCost * sources.length + typesCost()) { budgetHit = true; break; }
      const p = todo[next++]!;
      try {
        const dl = await sb.storage.from(BROCHURE_BUCKET).download(p.image_path);
        if (dl.error || !dl.data) throw new Error(`page picture ${p.image_path}: ${dl.error?.message ?? 'empty'}`);
        const base64 = Buffer.from(await dl.data.arrayBuffer()).toString('base64');
        const res = await askCost<PageRead>(ctx, {
          model: s.reader_model, operation: 'page_read', maxTokens: 8000, effort: 'low', system: PAGE_SYSTEM, schema: PAGE_SCHEMA,
          images: [{ base64, mime: 'image/jpeg' }], user: pageUser(p.page_no, of.get(p.source_id) ?? 0, p.layer_text ?? ''),
        });
        const cost = res.cost ?? 0;
        const up = await sb.from('mos_brochure_source_pages').update({
          read: res.output, role: res.output.role.slice(0, 200), layer_check: res.output.layer_check.slice(0, 40),
          model: res.model, cost_usd: res.cost, read_at: new Date().toISOString(),
        }).eq('source_id', p.source_id).eq('page_no', p.page_no);
        if (up.error) throw new Error(`store the page read failed: ${up.error.message}`);
        p.read = res.output;
        usd += cost;
        read += 1;
        perPage.usd = Math.max(perPage.usd, cost);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failed += 1;
        if (isStop(msg)) stop ??= msg.slice(0, 300);
        else console.error(`[brochures] page ${p.source_id}#${p.page_no} read failed: ${msg.slice(0, 300)}`);
      }
      if ((read + failed) % 6 === 0) await report('pages', { brochures: sources.length, pages: totalWanted, read, failed, budget_hit: budgetHit });
    }
  }));
  if (stop) throw new Error(`reading stopped: ${stop}`);
  await report('pages', { brochures: sources.length, pages: totalWanted, read, failed, budget_hit: budgetHit });

  // 2. A digest per brochure, from the pages that were read.
  let digested = 0;
  for (const x of sources) {
    const ps = pages.filter((p) => p.source_id === x.id && p.read).sort((a, b) => a.page_no - b.page_no);
    if (ps.length < 3) continue;
    if (x.digest) { digested += 1; continue; }
    if (left() < digestCost * 1.5 + typesCost()) { budgetHit = true; break; }
    const res = await askCost<BrochureDigest>(ctx, {
      model: s.reader_model, operation: 'digest', maxTokens: 6000, effort: 'low', system: DIGEST_SYSTEM, schema: DIGEST_SCHEMA,
      user: `BROCHURE: ${x.project_name ?? ''} by ${x.company_label ?? ''}, ${x.pages} pages, ${x.orientation ?? ''}. Pages read: ${ps.length} of ${x.pages}.\n\n${ps.map((p) => pageLines(p.page_no, p.read!)).join('\n\n')}`,
    });
    usd += res.cost ?? 0;
    const up = await sb.from('mos_brochure_sources').update({ digest: res.output, digest_model: res.model, digest_cost_usd: res.cost, digested_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', x.id);
    if (up.error) throw new Error(`store the digest failed: ${up.error.message}`);
    x.digest = res.output;
    digested += 1;
    await report('digests', { brochures: sources.length, read, failed, digested, budget_hit: budgetHit });
  }

  // 3. The types. Writing types from the digests; page types from the pages.
  await report('types', { brochures: sources.length, read, failed, digested, budget_hit: budgetHit });
  // The budget is a hard stop: the reads are saved, so a run started again with more budget only pays for the rest.
  if (left() < typesCost()) {
    throw new Error(`budget: about $${typesCost().toFixed(2)} is needed to find the types and $${Math.max(0, left()).toFixed(2)} is left; the pages read are kept, start again with a larger budget`);
  }
  const withDigest = sources.filter((x) => x.digest);
  if (withDigest.length < 2) throw new Error(`only ${withDigest.length} brochures could be digested; nothing to group`);
  const bref = new Map(withDigest.map((x, i) => [`B${i + 1}`, x]));
  const writingLines = [...bref].map(([ref, x]) => {
    const d = x.digest!;
    return [`${ref} | ${x.project_name} | ${x.company_label} | ${x.pages} pages | ${d.kind} | languages: ${d.languages}`,
      `sections: ${d.sections.map((sec) => `${sec.name} (p${sec.pages.join(',')}): ${sec.what_it_says}; ${sec.how_written}; ${sec.words} words`).join(' → ')}`,
      `voice: ${d.voice}`, `headlines: ${d.headlines}`, `facts: ${d.facts}`].join('\n');
  });
  const wt = await askCost<{ types: WritingType[] }>(ctx, {
    model: s.writer_model, operation: 'writing_types', maxTokens: 24000, effort: 'high', system: WRITING_TYPES_SYSTEM, schema: WRITING_TYPES_SCHEMA,
    user: `${withDigest.length} BROCHURES:\n\n${writingLines.join('\n\n')}`,
  });
  usd += wt.cost ?? 0;

  const readPages = pages.filter((p) => p.read);
  const pref = new Map(readPages.map((p, i) => [`P${i + 1}`, p]));
  const orient = new Map(sources.map((x) => [x.id, x.orientation]));
  const pt = await askCost<{ types: PageType[]; other: string[] }>(ctx, {
    model: s.writer_model, operation: 'page_types', maxTokens: 32000, effort: 'high', system: PAGE_TYPES_SYSTEM, schema: PAGE_TYPES_SCHEMA,
    user: `${readPages.length} PAGES:\n\n${[...pref].map(([ref, p]) => pageTypeLine(ref, p.read!, orient.get(p.source_id) ?? null)).join('\n\n')}`,
  });
  usd += pt.cost ?? 0;

  await report('save', { brochures: sources.length, read, failed, digested, budget_hit: budgetHit });
  const del = await sb.from('mos_brochure_types').delete().eq('run_id', runId);
  if (del.error) throw new Error(`old types delete failed: ${del.error.message}`);
  const placed = new Set<string>();
  const writingRows = wt.output.types.map((t, i) => {
    const members = t.brochures.map((ref) => bref.get(ref)).filter((x): x is SourceRow => Boolean(x)).filter((x) => !placed.has(x.id) && placed.add(x.id));
    const { brochures: _drop, key, name_ar, name_en, definition_ar, definition_en, ...spec } = t;
    return { run_id: runId, kind: 'writing', key: key.slice(0, 80), name_ar, name_en, definition_ar, definition_en, spec, members: members.map((x) => x.id), member_count: members.length, sort: i, model: s.writer_model };
  });
  const seen = new Set<string>();
  const pageRows = pt.output.types.map((t) => {
    const members = t.pages.map((ref) => pref.get(ref)).filter((p): p is PageRow => Boolean(p))
      .filter((p) => { const k = `${p.source_id}#${p.page_no}`; return !seen.has(k) && Boolean(seen.add(k)); });
    const { pages: _drop, key, name_ar, name_en, definition_ar, definition_en, ...spec } = t;
    return { run_id: runId, kind: 'page', key: key.slice(0, 80), name_ar, name_en, definition_ar, definition_en, spec, members: members.map((p) => ({ source_id: p.source_id, page_no: p.page_no })), member_count: members.length, sort: 0, model: s.writer_model };
  }).filter((r) => r.member_count > 0).sort((a, b) => b.member_count - a.member_count).map((r, i) => ({ ...r, sort: i }));
  const ins = await sb.from('mos_brochure_types').insert([...writingRows, ...pageRows]);
  if (ins.error) throw new Error(`types write failed: ${ins.error.message}`);
  const now = new Date().toISOString();
  await patchRun(sb, runId, {
    status: 'types_ready', stage: 'done', finished_at: now, cost_usd: Math.round(usd * 10000) / 10000,
    progress: { brochures: sources.length, pages: totalWanted, read, failed, digested, writing_types: writingRows.length, page_types: pageRows.length, other_pages: pt.output.other.length, budget_hit: budgetHit },
  });
  // This attempt's spend only: a retried run already counted what it paid before.
  return { cost_usd: usd - before, read, writing_types: writingRows.length, page_types: pageRows.length };
}
