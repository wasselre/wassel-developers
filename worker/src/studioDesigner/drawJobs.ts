/**
 * The two jobs that draw.
 *
 *   design_samples  a profile version draws three samples, each on a different
 *                   picture of the sample project (and the first also as a 9:16),
 *                   with the real renderer, checks and fixes, so a person judges
 *                   what the profile will make before approving it.
 *   design_make     a design's approved words and approved profile become each
 *                   size it asks for, on the project's best picture for the profile.
 *
 * Words come from the writer: a design draws a card's approved words; samples draw
 * the project's newest approved words, or its facts alone when it has none yet.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CardDraft } from '../studioWriter/core/index.js';
import { loadProjectFacts } from '../studioWriter/facts.js';
import { cleanDesignSettings, type FormatKey } from './core/index.js';
import { loadDesignerBrand, loadSettings, spentUsd, type JobCtx } from './context.js';
import { copyFor, DrawKit, profileCard, type DrawnFormat, type ProfileVersionRow } from './draw.js';
import { ensureReads, listProjectPictures, picturesFor } from './pictures.js';

const SUBJECT_AR: Record<string, string> = { exterior: 'الواجهة الخارجية', facade: 'الواجهة', aerial: 'الجوية', interior: 'الداخلية', courtyard: 'الفناء', amenity: 'المرافق', night: 'الليلية' };

async function loadVersion(sb: SupabaseClient, profileId: string, version: number): Promise<ProfileVersionRow & { samples_status: string }> {
  const r = await sb.from('mos_design_profile_versions').select('profile_id, version, settings, directions, summary_ar, summary_en, samples_status')
    .eq('profile_id', profileId).eq('version', version).maybeSingle();
  if (r.error) throw new Error(`profile version read failed: ${r.error.message}`);
  if (!r.data) throw new Error(`version ${version} of the profile is gone`);
  const row = r.data as ProfileVersionRow & { samples_status: string };
  return { ...row, settings: cleanDesignSettings(row.settings) };
}

async function profileNames(sb: SupabaseClient, id: string): Promise<{ ar: string; en: string; sample_project_id: string | null }> {
  const r = await sb.from('mos_design_profiles').select('name_ar, name_en, sample_project_id').eq('id', id).maybeSingle();
  if (r.error) throw new Error(`design profile read failed: ${r.error.message}`);
  const row = r.data as { name_ar: string; name_en: string; sample_project_id: string | null } | null;
  if (!row) throw new Error('the design profile is gone');
  return { ar: row.name_ar, en: row.name_en, sample_project_id: row.sample_project_id };
}

/** The project's newest approved words, or its newest written words, or none. */
async function projectWords(sb: SupabaseClient, projectId: string): Promise<CardDraft | null> {
  const r = await sb.from('mos_writing_cards').select('step, draft').eq('project_id', projectId).is('archived_at', null).not('draft', 'is', null)
    .order('updated_at', { ascending: false }).limit(20);
  if (r.error) throw new Error(`the project's words read failed: ${r.error.message}`);
  const rows = (r.data ?? []) as { step: string; draft: CardDraft }[];
  return (rows.find((x) => x.step === 'approved') ?? rows[0])?.draft ?? null;
}

/** Pictures of the subjects the profile asks for; a clear refusal when the project has none. */
async function picturesForProfile(ctx: JobCtx, model: string, projectId: string, v: ProfileVersionRow, n: number): Promise<string[]> {
  const pics = await ensureReads(ctx, model, projectId, await listProjectPictures(ctx.sb, projectId));
  const fit = picturesFor(pics, v.settings.picture.subjects, v.settings.picture.bright);
  if (!fit.length) {
    const wanted = (v.settings.picture.subjects.length ? v.settings.picture.subjects : ['exterior']).map((x) => SUBJECT_AR[x] ?? x).join('، ');
    throw new Error(pics.length
      ? `this project has no pictures this profile draws on (${v.settings.picture.subjects.join(', ') || 'exterior'}; Arabic: ${wanted}). Add such pictures to the project or pick another project.`
      : 'this project has no pictures. Add pictures to the project first.');
  }
  return fit.slice(0, n).map((p) => p.fileId);
}

const sampleOf = (d: DrawnFormat, headline: string) => ({
  format: d.format, path: d.path, width: d.width, height: d.height, picture_file_id: d.picture_file_id, verdict: d.verdict, issues: d.issues, repairs: d.repairs, headline,
});

export async function runDesignSamples(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const profileId = String(job.input.profile_id ?? ''), version = Number(job.input.version);
  const v = await loadVersion(sb, profileId, version);
  if (!['queued', 'running'].includes(v.samples_status)) return { skipped: v.samples_status };
  const names = await profileNames(sb, profileId);
  const projectId = typeof job.input.project_id === 'string' && job.input.project_id ? job.input.project_id : names.sample_project_id;
  if (!projectId) throw new Error('pick a sample project for this profile first');
  const mark = await sb.from('mos_design_profile_versions').update({ samples_status: 'running', samples_error: null }).eq('profile_id', profileId).eq('version', version);
  if (mark.error) throw new Error(`samples mark failed: ${mark.error.message}`);
  const s = await loadSettings(sb);
  const brand = await loadDesignerBrand(sb);
  await ctx.step('samples:pictures');
  const facts = await loadProjectFacts(sb, projectId);
  const copy = copyFor(brand, facts, await projectWords(sb, projectId));
  const pictures = await picturesForProfile(ctx, s.reader_model, projectId, v, 3);
  const card = profileCard(v, names);
  const kit = new DrawKit(ctx, s, brand, { kind: 'design_profile', id: profileId });
  const samples: ReturnType<typeof sampleOf>[] = [];
  try {
    for (const [i, pic] of pictures.entries()) {
      for (const f of (i === 0 ? ['4x5', '9x16'] : ['4x5']) as FormatKey[]) {
        await ctx.step(`samples:draw ${samples.length + 1}`);
        const d = await kit.draw(card, f, copy, pic, 'organic', `samples/${profileId}/v${version}/${i + 1}-${f}.jpg`);
        samples.push(sampleOf(d, copy.headline));
      }
    }
  } finally {
    await kit.close();
  }
  const u = await sb.from('mos_design_profile_versions').update({ samples, samples_status: 'done', samples_error: null })
    .eq('profile_id', profileId).eq('version', version).in('samples_status', ['queued', 'running']);
  if (u.error) throw new Error(`samples write failed: ${u.error.message}`);
  return { samples: samples.length, cost_usd: spentUsd(ctx.spend) };
}

interface DesignRow { id: string; card_id: string | null; project_id: string; profile_id: string; profile_version: number; purpose: 'paid' | 'organic'; formats: FormatKey[]; step: string }

export async function runDesignMake(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const r = await sb.from('mos_designs').select('id, card_id, project_id, profile_id, profile_version, purpose, formats, step').eq('id', job.design_id ?? '').maybeSingle();
  if (r.error) throw new Error(`design read failed: ${r.error.message}`);
  const design = r.data as DesignRow | null;
  if (!design) throw new Error('the design is gone');
  if (design.step !== 'drawing') return { skipped: design.step };
  if (!design.card_id) throw new Error('this design has no words to draw: pick approved words from the writer');
  const c = await sb.from('mos_writing_cards').select('step, draft').eq('id', design.card_id).maybeSingle();
  if (c.error) throw new Error(`words read failed: ${c.error.message}`);
  const words = c.data as { step: string; draft: CardDraft | null } | null;
  if (!words?.draft || words.step !== 'approved') throw new Error('the words are no longer approved: approve them again in the writer');
  const s = await loadSettings(sb);
  const brand = await loadDesignerBrand(sb);
  const v = await loadVersion(sb, design.profile_id, design.profile_version);
  const names = await profileNames(sb, design.profile_id);
  await ctx.step('make:pictures');
  const facts = await loadProjectFacts(sb, design.project_id);
  const copy = copyFor(brand, facts, words.draft);
  const [picture] = await picturesForProfile(ctx, s.reader_model, design.project_id, v, 1);
  const card = profileCard(v, names);
  const kit = new DrawKit(ctx, s, brand, { kind: 'design', id: design.id });
  const renders: Omit<DrawnFormat, never>[] = [];
  try {
    for (const f of design.formats) {
      await ctx.step(`make:draw ${f}`);
      renders.push(await kit.draw(card, f, copy, picture!, design.purpose, `designs/${design.id}/${Date.now().toString(36)}-${f}.jpg`));
    }
  } finally {
    await kit.close();
  }
  const words_drawn = { headline: copy.headline, sub: copy.sub ?? '', benefits: copy.benefits ?? [], caption: copy.caption, project: copy.project, price: copy.price ?? null };
  // Only a design still drawing takes the result: a person who moved it on meanwhile wins.
  const u = await sb.from('mos_designs').update({
    step: 'review', renders, words: words_drawn, attention: null, ai_cost_usd: spentUsd(ctx.spend), updated_at: new Date().toISOString(),
  }).eq('id', design.id).eq('step', 'drawing').select('id');
  if (u.error) throw new Error(`design write failed: ${u.error.message}`);
  return { renders: renders.length, written: (u.data ?? []).length, cost_usd: spentUsd(ctx.spend) };
}
