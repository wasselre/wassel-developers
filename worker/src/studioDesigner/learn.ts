/**
 * Design profiles, the worker's side of learning.
 *
 *   design_read   every example design the company gave: the AI describes each one
 *                 in its own words (kept per example, so a later run reads only what
 *                 is new), then finds the design types itself. There is no list of
 *                 types. Stops at 'types_ready' for a person to pick.
 *   design_build  one picked type → the AI drafts the profile's settings from the
 *                 type's examples (version 1, a draft), then its samples are queued.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RoleImage } from '../ai/index.js';
import { companyLabel } from '../studioWriter/core/index.js';
import { cleanDesignSettings } from './core/index.js';
import {
  draftProfile, groupExamples, PART_KEYS, readExample, readSettingsJson, READ_KEYS, type ExampleRead, type GroupedType,
} from './ai.js';
import { downloadFile, loadDesignerBrand, loadSettings, spentUsd, type JobCtx } from './context.js';
import { smallJpeg } from './img.js';

/** A quota, credit, rate-limit or refused-key error: one more call only burns the next attempt. */
const isStop = (msg: string) => /credit balance|insufficient_quota|exceeded your current quota|billing|daily quota|\b40[123]\b|RateLimitError|AuthenticationError|PermissionDeniedError/i.test(msg);

interface Example { id: string; file_id: string; platform: string | null; published_on: string | null; note: string; created_at: string; size: number }

async function loadExamples(sb: SupabaseClient, ids?: string[]): Promise<Example[]> {
  const out: Example[] = [];
  for (let from = 0; ; from += 500) {
    let q = sb.from('mos_design_learn_examples').select('id, file_id, platform, published_on, note, created_at, files(size_bytes)').is('archived_at', null);
    if (ids) q = q.in('id', ids);
    const r = await q.order('created_at', { ascending: false }).order('id').range(from, from + 499);
    if (r.error) throw new Error(`examples read failed: ${r.error.message}`);
    const page = (r.data ?? []) as unknown as (Omit<Example, 'size'> & { files: { size_bytes: number } | null })[];
    out.push(...page.map((e) => ({ id: e.id, file_id: e.file_id, platform: e.platform, published_on: e.published_on, note: e.note, created_at: e.created_at, size: Number(e.files?.size_bytes ?? 0) })));
    if (page.length < 500) break;
  }
  return out;
}

/** Changes when the example's picture does: a replaced file is read again. */
const sigOf = (e: Example) => `${e.file_id}:${e.size}`;

async function patchRun(sb: SupabaseClient, runId: string, patch: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_design_learn_runs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', runId);
  if (r.error) throw new Error(`design run ${runId} update failed: ${r.error.message}`);
}

/** Every design in exactly one type, unknown ids dropped, keys unique; what no type took becomes "other". */
export function placeEveryDesign(found: GroupedType[], other: string[], refs: string[]): GroupedType[] {
  const known = new Set(refs), placed = new Set<string>(), keys = new Set<string>();
  const out: GroupedType[] = [];
  for (const t of found) {
    const designs = t.designs.filter((r) => known.has(r) && !placed.has(r));
    designs.forEach((r) => placed.add(r));
    if (!designs.length) continue;
    let key = (t.key || 'type').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'type';
    for (let n = 2; keys.has(key); n++) key = `${key.replace(/_\d+$/, '')}_${n}`;
    keys.add(key);
    out.push({ ...t, key, designs });
  }
  // `other` is what the AI left out on purpose; it lands here with anything it forgot.
  void other;
  const rest = refs.filter((r) => !placed.has(r));
  if (rest.length) {
    let key = 'other';
    for (let n = 2; keys.has(key); n++) key = `other_${n}`;
    out.push({ key, name_en: 'Other', name_ar: 'أخرى', definition_en: 'Designs that fit no other type.', definition_ar: 'تصاميم لا تنتمي إلى نوع آخر.',
      how_to_tell: '', typical_layout: '', use_tag: 'other', designs: rest });
  }
  return out;
}

const pictureOf = async (sb: SupabaseClient, fileId: string): Promise<RoleImage> => smallJpeg((await downloadFile(sb, fileId)).bytes, 1280);

/* ── design_read ─────────────────────────────────────────────────────────── */

export async function runDesignRead(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const runId = String(job.input.run_id ?? '');
  const r = await sb.from('mos_design_learn_runs').select('id, status').eq('id', runId).maybeSingle();
  if (r.error) throw new Error(`design run read failed: ${r.error.message}`);
  const run = r.data as { id: string; status: string } | null;
  if (!run) throw new Error(`design run ${runId} not found`);
  if (run.status === 'cancelled') return { cancelled: true };
  const s = await loadSettings(sb);
  const brand = await loadDesignerBrand(sb);
  const company = companyLabel(brand);
  const report = async (stage: string, progress: Record<string, unknown>) => {
    await ctx.step(`design:${stage}`);
    await patchRun(sb, runId, { status: 'reading', stage, progress, cost_usd: spentUsd(ctx.spend) });
  };

  await report('gather', {});
  const examples = await loadExamples(sb);
  if (examples.length < 3) throw new Error('add at least three of the company\'s own designs before reading');

  // 1. Read each example once; one whose picture has not changed keeps its read.
  const done = new Map<string, string>();
  for (let i = 0; i < examples.length; i += 200) {
    const c = await sb.from('mos_design_learn_example_reads').select('example_id, file_sig').in('example_id', examples.slice(i, i + 200).map((e) => e.id));
    if (c.error) throw new Error(`read check failed: ${c.error.message}`);
    for (const d of c.data as { example_id: string; file_sig: string }[]) done.set(d.example_id, d.file_sig);
  }
  const todo = examples.filter((e) => done.get(e.id) !== sigOf(e));
  let read = examples.length - todo.length, failed = 0, next = 0;
  let stop: string | null = null;
  await report('read', { examples: examples.length, read, failed });
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (!stop && next < todo.length) {
      const e = todo[next++]!;
      try {
        const out = await readExample(ctx, s.reader_model, company, await pictureOf(sb, e.file_id));
        // Saved one by one, so a failure later never loses a paid read.
        const up = await sb.from('mos_design_learn_example_reads').upsert({ example_id: e.id, file_sig: sigOf(e), read: out, model: s.reader_model, updated_at: new Date().toISOString() }, { onConflict: 'example_id' });
        if (up.error) throw new Error(`store the read failed: ${up.error.message}`);
        read += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failed += 1;
        if (isStop(msg)) stop ??= msg.slice(0, 300);
        else console.error(`[studio-designer] design read failed for example ${e.id}: ${msg.slice(0, 300)}`);
      }
      if ((read + failed) % 6 === 0) await report('read', { examples: examples.length, read, failed });
    }
  }));
  if (stop) throw new Error(`reading stopped: ${stop}`);

  // 2. The types, found by the AI with no list given.
  await report('group', { examples: examples.length, read, failed });
  const reads = new Map<string, ExampleRead>();
  for (let i = 0; i < examples.length; i += 200) {
    const c = await sb.from('mos_design_learn_example_reads').select('example_id, read').in('example_id', examples.slice(i, i + 200).map((e) => e.id));
    if (c.error) throw new Error(`reads read failed: ${c.error.message}`);
    for (const d of c.data as { example_id: string; read: ExampleRead }[]) reads.set(d.example_id, d.read);
  }
  const readable = examples.filter((e) => reads.has(e.id));
  if (readable.length < 3) throw new Error(`only ${readable.length} designs could be read; nothing to group`);
  const ref = new Map(readable.map((e, i) => [e.id, `D${i + 1}`]));
  const byRef = new Map(readable.map((e, i) => [`D${i + 1}`, e]));
  const lines = readable.map((e) => {
    const d = reads.get(e.id)!;
    const head = [ref.get(e.id), e.platform, (e.published_on ?? '').slice(0, 7), e.note].filter(Boolean).join(' | ');
    return [head, ...READ_KEYS.filter((k) => d[k]).map((k) => `${k}: ${d[k]}`)].join('\n');
  });
  const grouped = await groupExamples(ctx, s.builder_model, company, lines);
  const types = placeEveryDesign(grouped.types, grouped.other, readable.map((e) => ref.get(e.id)!));
  await report('save', { examples: examples.length, read, failed, types: types.length });
  const del = await sb.from('mos_design_types').delete().eq('run_id', runId);
  if (del.error) throw new Error(`old types delete failed: ${del.error.message}`);
  const rows = types.map((t) => {
    const es = t.designs.map((x) => byRef.get(x)).filter((e): e is Example => Boolean(e));
    const days = es.map((e) => e.published_on ?? '').filter(Boolean).sort();
    return {
      run_id: runId, key: t.key, name_ar: t.name_ar, name_en: t.name_en, definition_ar: t.definition_ar, definition_en: t.definition_en,
      how_to_tell: t.how_to_tell, typical_layout: t.typical_layout, use_tag: t.use_tag,
      example_ids: es.map((e) => e.id), examples: es.length, first_example: days[0] ?? null, last_example: days[days.length - 1] ?? null,
    };
  }).sort((a, b) => b.examples - a.examples).map((t, i) => ({ ...t, sort: i }));
  const ins = await sb.from('mos_design_types').insert(rows);
  if (ins.error) throw new Error(`types write failed: ${ins.error.message}`);
  await patchRun(sb, runId, {
    status: 'types_ready', stage: 'done', finished_at: new Date().toISOString(), cost_usd: spentUsd(ctx.spend),
    progress: { examples: examples.length, read, failed, types: rows.length },
  });
  return { types: rows.length, read, failed };
}

/* ── design_build ────────────────────────────────────────────────────────── */

interface ProfileRow { id: string; type_id: string | null; status: string; name_ar: string; name_en: string; sample_project_id: string | null; created_by_user_id: string | null }

async function patchProfile(sb: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_design_profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  if (r.error) throw new Error(`design profile ${id} update failed: ${r.error.message}`);
}

export async function runDesignBuild(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const p = await sb.from('mos_design_profiles').select('id, type_id, status, name_ar, name_en, sample_project_id, created_by_user_id').eq('id', String(job.input.profile_id ?? '')).maybeSingle();
  if (p.error) throw new Error(`design profile read failed: ${p.error.message}`);
  const profile = p.data as ProfileRow | null;
  if (!profile) throw new Error('the design profile is gone');
  if (profile.status !== 'building') return { skipped: profile.status };
  if (!profile.type_id) throw new Error('this profile has no design type to build from');
  const s = await loadSettings(sb);
  const brand = await loadDesignerBrand(sb);
  await ctx.step('design:build');
  const t = await sb.from('mos_design_types').select('id, name_ar, name_en, definition_en, how_to_tell, typical_layout, example_ids').eq('id', profile.type_id).maybeSingle();
  if (t.error) throw new Error(`design type read failed: ${t.error.message}`);
  const type = t.data as { id: string; name_ar: string; name_en: string; definition_en: string; how_to_tell: string; typical_layout: string; example_ids: string[] } | null;
  if (!type) throw new Error('the design type is gone');
  const examples = (await loadExamples(sb, type.example_ids)).slice(0, 6);
  if (!examples.length) throw new Error('none of this type\'s example designs are still there');
  const reads = await sb.from('mos_design_learn_example_reads').select('example_id, read').in('example_id', examples.map((e) => e.id));
  if (reads.error) throw new Error(`example reads failed: ${reads.error.message}`);
  const readOf = new Map((reads.data as { example_id: string; read: ExampleRead }[]).map((r) => [r.example_id, r.read]));
  const images: RoleImage[] = [];
  for (const e of examples) images.push(await pictureOf(sb, e.file_id));
  const user = [
    `DESIGN TYPE: ${type.name_en} (${type.name_ar})`, `Definition: ${type.definition_en}`, `How to tell: ${type.how_to_tell}`, `How it is built: ${type.typical_layout}`, '',
    ...examples.map((e, i) => {
      const d = readOf.get(e.id);
      return `Example ${i + 1} (image ${i + 1}):\n${d ? READ_KEYS.filter((k) => d[k]).map((k) => `${k}: ${d[k]}`).join('\n') : '(not read)'}`;
    }),
  ].join('\n');
  await ctx.step('design:draft');
  const out = await draftProfile(ctx, s.builder_model, companyLabel(brand), user, images);
  if (!out.drawable) {
    await patchProfile(sb, profile.id, { status: 'failed', error: `This type cannot be drawn from a project's pictures: ${out.not_drawable_reason || 'no reason given'}`.slice(0, 2000) });
    return { drawable: false, reason: out.not_drawable_reason };
  }
  const raw = readSettingsJson(out.settings_json);
  if (!raw) throw new Error('the AI wrote settings that could not be read as JSON');
  const settings = cleanDesignSettings(raw);
  const directions: Record<string, { ar: string; en: string }> = {};
  for (const k of PART_KEYS) {
    const d = out.directions.find((x) => x.part.trim().toLowerCase() === k);
    directions[k] = { ar: d?.ar ?? '', en: d?.en ?? '' };
  }
  const v = await sb.from('mos_design_profile_versions').insert({
    profile_id: profile.id, version: 1, settings, directions, summary_ar: out.summary_ar, summary_en: out.summary_en, source: 'ai',
    built_from: { examples: examples.length, example_ids: examples.map((e) => e.id), model: s.builder_model }, samples_status: 'queued',
    created_by_user_id: profile.created_by_user_id,
  });
  if (v.error) throw new Error(`profile version write failed: ${v.error.message}`);
  await patchProfile(sb, profile.id, { status: 'draft', error: null, current_version: 1, name_ar: out.name_ar || profile.name_ar, name_en: out.name_en || profile.name_en });
  // The samples are their own job, so a drawing failure never loses the paid draft.
  const j = await sb.from('mos_design_jobs').insert({ kind: 'design_samples', input: { profile_id: profile.id, version: 1, project_id: profile.sample_project_id }, requested_by_user_id: job.requested_by_user_id });
  if (j.error && (j.error as { code?: string }).code !== '23505') throw new Error(`samples enqueue failed: ${j.error.message}`);
  return { version: 1, examples: examples.length };
}
