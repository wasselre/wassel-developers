/**
 * brochure_profile: turn what the reading found into a brochure profile (plan AI-24, ported from the source
 * system through scripts/product/neutralize.mjs). One writing type (how a
 * kind of brochure is written: its parts in order, voice, headlines, facts) plus the page design types its
 * brochures use become ONE profile: the writing plan, and a page plan drawn with our own layouts (layouts.ts)
 * in the company's brand. Then a sample brochure is made for the profile's sample project, so a person judges the
 * profile by a real brochure, not by its settings.
 *
 * Input: { profile_id }. The profile row says which run and writing type it comes from.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBrand } from '../studioWriter/context.js';
import { companyLabel, WRITER_RULES, fillCompany } from '../studioWriter/core/index.js';
import { askCost, loadSettings, type JobCtx } from './context.js';
import { LAYOUT_KEYS, LAYOUTS, PALETTE_KEYS, PALETTE_NOTES } from './layouts.js';
import type { BrochureDigest } from './read.js';
import { cleanSpec, type BrochureSpec } from './spec.js';

const str = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false } as Record<string, unknown>);

/** The creative director's brief, written for one company: its name, never a vendor's. */
export function profileSystem(company: string): string {
  return `You are the creative director of ${company}, a Saudi real-estate company. You are shown how a kind of brochure by other companies is WRITTEN (its parts in order, voice, headline and fact rules, real lines) and how such brochures are DESIGNED (their page flow, visual system, how they use pictures, and the page design types they are built from). Set up a brochure profile that makes this KIND of brochure for ${company}'s own projects, in ${company}'s own brand.

You learn STRUCTURE, never the other company's brand: the fonts are only Amiri (an elegant calligraphic Arabic serif) and Tajawal (a clean Arabic sans); the colours are only ${company}'s page tones; the logo is ${company}'s; the words come from our writer and our verified facts.

OUR PAGE LAYOUTS (the only pages we can draw):
${LAYOUT_KEYS.map((k) => `- ${k}: ${LAYOUTS[k].use}. Pictures ${LAYOUTS[k].pictures[0]}-${LAYOUTS[k].pictures[1]}. Words: ${LAYOUTS[k].words}.`).join('\n')}

PAGE SETTINGS (params, all optional): tone (${PALETTE_KEYS.join(', ')}: the page's own colours, to alternate light and dark pages the way the other brochures do), words_at (top, bottom, center: cover and full_picture), picture (none, start, end, top, bottom, background, strip: where the picture sits on statement, split, features, numbers, location), picture_share (0.35 to 0.65: split), items_style (grid, pills, list: features), align (start, center).

THEME: palette (${PALETTE_KEYS.map((k) => `${k}: ${PALETTE_NOTES[k]}`).join('; ')}), headline_font (Amiri or Tajawal: the one closest to the other brochures' headline type), decoration (none, rule: a short accent line under headlines, triangles: a band of small triangles), page_numbers (true or false), margins (airy or tight).

Write spec_json: ONE JSON object with exactly this shape (the values are only an example):
{"writing":{"voice":"...","headline_rule":"...","facts_rule":"...","languages":"ar","prices":"show","sections":[{"key":"cover","name_ar":"الغلاف","name_en":"Cover","purpose":"...","content":"...","style":"...","words":10,"required":true}],"examples":["a real line quoted from the brochures"],"rules":["a rule of this profile, on top of the fixed rules"]},"design":{"orientation":"portrait","theme":{"palette":"light","headline_font":"Amiri","decoration":"rule","page_numbers":true,"margins":"airy"},"pages":[{"key":"cover","name_ar":"الغلاف","name_en":"Cover","layout":"cover","section":"cover","params":{"words_at":"bottom"},"picture_note":"the whole building in golden light","required":true},{"key":"unit","name_ar":"النماذج","name_en":"Unit types","layout":"unit","section":"units","repeat":"unit_types","params":{},"picture_note":"the unit type's floor plan","required":true}],"picture_rules":["..."]}}

The fixed rules shape the plan (a profile can never drop one):
${WRITER_RULES.filter((r) => r.group === 'house').map((r) => `- ${fillCompany(r.en, company)}`).join('\n')}
So plan no warranty or guarantee page, even when the other brochures have one; a developer page speaks of the developer only as the project's facts name it, and is optional, because the developer's facts are often missing; prices are printed only as the project's facts give them.

Rules for the plan:
- Follow the other brochures' page flow and rhythm (how many pages, what comes first, where pictures dominate, where words do) with our layouts; 9 to 16 pages before the unit pages.
- Use "repeat":"unit_types" on ONE unit page: the code makes one page per available unit type. Only the unit layout repeats.
- Every page's "section" is the key of the writing part it carries.
- required: true only for pages every brochure of this kind has (cover, the main story, location, unit types, back cover); pages that need facts we may not have (payment, numbers) are false.
- picture_note: what picture that page wants (subject, light, framing), written for a picture editor choosing among the project's own photographs and renders.
- picture_rules: how this kind of brochure uses pictures overall (how many, real photos or renders, which subjects lead, how words meet them).
- examples: up to six real lines from the brochures, quoted exactly, that show the way of writing.
- languages: ar unless the brochures are bilingual (ar_en).
- prices: "show" when this kind of brochure prints prices, "hide" when it invites the reader to ask for them instead.
- The back cover (closing layout) prints by itself the credit line and ${company}'s contact lines from its company profile: its part asks only for an invitation, never for roles, phone numbers, websites or addresses.
Language: write voice, headline_rule, facts_rule, rules, every section's purpose, content and style, every picture_note and every picture_rule in natural Arabic (the marketing manager reads and edits them; the writer reads Arabic too). Keys and layout names stay as given. Examples stay exactly as printed.
Only JSON in spec_json, no other text.

Also write name_ar and name_en (a short name for this kind of brochure; the Arabic natural Arabic), and summary_ar and summary_en (one sentence each saying what this profile makes and when to use it). The summary describes YOUR plan, not the other brochures: never promise a page the plan does not have (no warranty pages), and say whether it prints prices.`;
}

export const PROFILE_SCHEMA = obj({ name_ar: str, name_en: str, summary_ar: str, summary_en: str, spec_json: str });

interface ProfileRow { id: string; run_id: string | null; writing_type_id: string | null; status: string; sample_project_id: string | null; created_by_user_id: string | null; current_version: number | null }
interface TypeRow { id: string; kind: string; key: string; name_en: string; definition_en: string | null; spec: Record<string, unknown>; members: unknown; member_count: number }

async function patchProfile(sb: SupabaseClient, id: string, p: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_brochure_profiles').update({ ...p, updated_at: new Date().toISOString() }).eq('id', id);
  if (r.error) throw new Error(`brochure profile ${id} update failed: ${r.error.message}`);
}

/** Where each page type is used: how many of the writing type's own brochures have it. */
function pageTypeLines(types: TypeRow[], own: Set<string>): string {
  return types.filter((t) => t.kind === 'page').map((t) => {
    const m = (Array.isArray(t.members) ? t.members : []) as { source_id: string }[];
    const inOwn = new Set(m.filter((x) => own.has(x.source_id)).map((x) => x.source_id)).size;
    const sp = t.spec as { build?: string; picture_needs?: string; words?: string; uses?: string[] };
    return `- ${t.key} (${t.name_en}): ${t.member_count} pages in all, in ${inOwn} of these brochures. ${t.definition_en ?? ''} Build: ${sp.build ?? ''} Pictures: ${sp.picture_needs ?? ''} Words: ${sp.words ?? ''} Uses: ${(sp.uses ?? []).join(', ')}`;
  }).join('\n');
}

export async function runBrochureProfile(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const id = String(job.input.profile_id ?? '');
  const pr = await sb.from('mos_brochure_profiles').select('id, run_id, writing_type_id, status, sample_project_id, created_by_user_id, current_version').eq('id', id).maybeSingle();
  if (pr.error) throw new Error(`brochure profile read failed: ${pr.error.message}`);
  const prof = pr.data as ProfileRow | null;
  if (!prof) throw new Error(`brochure profile ${id} not found`);
  if (!prof.run_id || !prof.writing_type_id) throw new Error('this profile has no reading to learn from');
  const s = await loadSettings(sb);
  const brand = await loadBrand(sb);
  let usd = 0;
  await ctx.step('brochure:profile');
  const t = await sb.from('mos_brochure_types').select('id, kind, key, name_en, definition_en, spec, members, member_count').eq('run_id', prof.run_id);
  if (t.error) throw new Error(`types read failed: ${t.error.message}`);
  const types = t.data as TypeRow[];
  const wt = types.find((x) => x.id === prof.writing_type_id);
  if (!wt) throw new Error('the writing type is gone');
  const own = new Set((Array.isArray(wt.members) ? wt.members : []) as string[]);
  const src = await sb.from('mos_brochure_sources').select('id, project_name, company_label, pages, orientation, digest').in('id', [...own]);
  if (src.error) throw new Error(`brochures read failed: ${src.error.message}`);
  const sources = src.data as { id: string; project_name: string | null; company_label: string | null; pages: number; orientation: string | null; digest: BrochureDigest | null }[];
  const orient = sources.map((x) => x.orientation).filter(Boolean);
  const portrait = orient.filter((o) => o === 'portrait').length;
  const user = [
    `THE WRITING TYPE: ${wt.name_en}. ${wt.definition_en ?? ''}\n${JSON.stringify(wt.spec)}`,
    `ITS BROCHURES (${sources.length}; ${portrait} portrait, ${orient.length - portrait} landscape):\n${sources.map((x) => {
      const d = x.digest;
      return d ? `- ${x.project_name} by ${x.company_label}, ${x.pages} pages, ${x.orientation}. Flow: ${d.page_flow}\n  System: ${d.system}\n  Pictures: ${d.pictures}\n  Strengths: ${d.strengths.join('; ')}` : `- ${x.project_name}: not digested`;
    }).join('\n')}`,
    `THE PAGE DESIGN TYPES FOUND IN ALL THE BROCHURES READ:\n${pageTypeLines(types, own)}`,
    `Orientation: ${portrait >= orient.length - portrait ? 'portrait' : 'landscape'} (the one most of these brochures use).`,
  ].join('\n\n');
  const res = await askCost<{ name_ar: string; name_en: string; summary_ar: string; summary_en: string; spec_json: string }>(ctx, {
    model: s.writer_model, operation: 'profile_build', maxTokens: 12000, effort: 'high', system: profileSystem(companyLabel(brand)), schema: PROFILE_SCHEMA, user,
  });
  usd += res.cost ?? 0;
  let raw: unknown;
  try {
    raw = JSON.parse(res.output.spec_json);
  } catch (e) {
    throw new Error(`the profile's settings are not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const spec: BrochureSpec = cleanSpec(raw);
  const version = (prof.current_version ?? 0) + 1;
  const ins = await sb.from('mos_brochure_profile_versions').insert({ profile_id: id, version, spec, source: 'ai', note: `learned from ${sources.length} brochures` });
  if (ins.error) throw new Error(`profile version write failed: ${ins.error.message}`);
  await patchProfile(sb, id, {
    status: 'draft', error: null, current_version: version, name_ar: res.output.name_ar.slice(0, 120), name_en: res.output.name_en.slice(0, 120),
    summary_ar: res.output.summary_ar.slice(0, 600), summary_en: res.output.summary_en.slice(0, 600),
  });

  // A sample brochure on the profile's sample project, so the profile is judged by what it makes.
  let sample: string | null = null;
  if (prof.sample_project_id) {
    const b = await sb.from('mos_brochures').insert({
      project_id: prof.sample_project_id, profile_id: id, profile_version: version, orientation: spec.design.orientation,
      language: spec.writing.languages === 'ar_en' ? 'ar_en' : 'ar', is_sample: true, requested_by_user_id: prof.created_by_user_id,
    }).select('id').single();
    if (b.error) throw new Error(`sample brochure create failed: ${b.error.message}`);
    sample = (b.data as { id: string }).id;
    const j = await sb.from('mos_brochure_jobs').insert({ kind: 'brochure_make', input: { brochure_id: sample }, requested_by_user_id: prof.created_by_user_id });
    if (j.error) throw new Error(`sample brochure job enqueue failed: ${j.error.message}`);
  }
  return { cost_usd: usd, version, pages: spec.design.pages.length, sample };
}
