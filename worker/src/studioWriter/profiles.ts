/**
 * Writing profiles: the worker's side.
 *
 *   profile_read     every post the company gave: describe each one in the AI's own
 *                    words (kept per post, so a later run describes only what is new
 *                    or changed), then let the AI find the post types itself. There
 *                    is no list of types. Stops at 'types_ready' for a person to pick.
 *   profile_build    one picked type → a draft profile (version 1), then three samples.
 *   profile_samples  a version writes three sample posts for a project; each one is
 *                    checked against the facts (no repairs) and the profile's shape.
 *
 * After either, what is still English gets its Arabic for the team.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { JSONSchema } from '../ai/index.js';
import { isAiBudgetRefusal } from '../lib/aiUsage.js';
import {
  POST_GOAL_KEYS, applyProfileArabic, applySampleArabic, cleanProfileSpec, companyLabel, dedupePosts, median, pickBuildPosts, placeEveryPost, preselectType,
  profileArabicGaps, profileShapeIssues, sampleArabicGaps, sampleGoals,
  type FoundType, type ProfileSample, type ProfileSpec, type WriterBrand,
} from './core/index.js';
import { ask, loadBrand, loadSettings, spentUsd, type JobCtx } from './context.js';
import { loadProjectFacts } from './facts.js';
import { checkWords, copyOf, loadPosts, postText, writeWithProfile, type WritingPost } from './write.js';

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;
const obj = (properties: Record<string, unknown>): JSONSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const wordsSig = (p: WritingPost) => createHash('sha1').update(`${p.slides.join('\n')}\n§\n${p.caption}`).digest('hex');

async function inParallel<T>(items: T[], n: number, run: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; await run(items[i]!, i); }
  }));
}

/* ── profile_read ────────────────────────────────────────────────────────── */

const DESCRIBE_SYSTEM = (brand: WriterBrand) => `You read social-media posts of ${companyLabel(brand)}, a real-estate company. For each post you get the words on its design (for a carousel, slide by slide) and its caption. Numbers are hidden as [رقم].

For EACH post, describe it in your own words. There is no list of categories: do not sort posts into types you know; say what this post is.
- kind: 2 to 6 English words naming what kind of post this is.
- purpose: one English sentence on what the post is trying to do for the company.
- structure: one English line on how the text is built: the pieces on the design in reading order (and slide by slide for a carousel), then how the caption is built.
Describe only what is there. If the design has no words, say so.`;

const GROUP_SYSTEM = (brand: WriterBrand) => `You get short descriptions of every post ${companyLabel(brand)} published (each with its kind, purpose and text structure, written by another reader). Find the TYPES of post this company makes.

- There is no list of types and no target number. Find the types these posts actually fall into.
- A type is a set of posts a copywriter would write the same way: the same purpose and the same way of building the text. Split a group when its posts would need different writing instructions; merge groups that would not.
- Give each type: key (snake_case), name_en and name_ar (short names, the Arabic one natural Arabic), definition_en and definition_ar (one or two sentences each), how_to_tell (what marks a post as this type), typical_structure (the usual text pieces on the design and the caption), use_tag, posts (every post id in it).
- use_tag says whether the company could write this type for one of its projects from the project's facts (units, prices, areas, location, features, delivery): "usable" when it can; "needs_offer" when the type depends on a discount, deadline, event or exhibition the project facts would not hold; "company_news" when it is about the company itself (partnerships, results, hiring, event coverage, testimonials); "other" for greetings, quotes, contests, general tips and anything else.
- Put EVERY post id in exactly one type. A post that fits no type goes in "other".`;

const GROUP_SCHEMA = obj({
  types: { type: 'array', items: obj({
    key: str, name_en: str, name_ar: str, definition_en: str, definition_ar: str, how_to_tell: str, typical_structure: str,
    use_tag: { type: 'string', enum: ['usable', 'needs_offer', 'company_news', 'other'] }, posts: strArr,
  }) },
  other: strArr,
});

async function patchRun(sb: SupabaseClient, runId: string, patch: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_writing_learn_runs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', runId);
  if (r.error) throw new Error(`run ${runId} update failed: ${r.error.message}`);
}

export async function runProfileRead(ctx: JobCtx): Promise<Record<string, unknown>> {
  const runId = typeof ctx.job.input.run_id === 'string' ? ctx.job.input.run_id : '';
  const run = await ctx.sb.from('mos_writing_learn_runs').select('id, status').eq('id', runId).maybeSingle();
  if (run.error) throw new Error(`run ${runId} read failed: ${run.error.message}`);
  const row = run.data as { id: string; status: string } | null;
  if (!row || !['queued', 'reading'].includes(row.status)) return { skipped: 'run is not waiting' };
  const [settings, brand] = await Promise.all([loadSettings(ctx.sb), loadBrand(ctx.sb)]);
  const progress: Record<string, unknown> = {};
  const report = async (stage: string, extra: Record<string, unknown> = {}) => {
    Object.assign(progress, extra);
    await ctx.step(stage);
    await patchRun(ctx.sb, runId, { status: 'reading', stage, progress, cost_usd: spentUsd(ctx.spend) });
  };

  await report('gather');
  const posts = dedupePosts(await loadPosts(ctx.sb, brand.nameAr || brand.nameEn)).filter((p) => p.slides.length || p.caption);
  if (!posts.length) throw new Error('there are no posts to learn from: add past posts or paste examples first');

  // Describe what is new or changed since the last run.
  const cached = new Map<string, { words_sig: string; kind: string; purpose: string; structure: string }>();
  for (let i = 0; i < posts.length; i += 200) {
    const c = await ctx.sb.from('mos_writing_post_reads').select('post_id, words_sig, kind, purpose, structure').in('post_id', posts.slice(i, i + 200).map((p) => p.id));
    if (c.error) throw new Error(`post descriptions read failed: ${c.error.message}`);
    for (const d of (c.data ?? []) as { post_id: string; words_sig: string; kind: string; purpose: string; structure: string }[]) cached.set(d.post_id, d);
  }
  const ref = new Map(posts.map((p, i) => [p.id, `R${i + 1}`]));
  const byRef = new Map(posts.map((p, i) => [`R${i + 1}`, p]));
  const todo = posts.filter((p) => cached.get(p.id)?.words_sig !== wordsSig(p));
  await report('describe', { posts: posts.length, described: posts.length - todo.length, to_describe: todo.length });
  const batches: WritingPost[][] = [];
  for (let i = 0; i < todo.length; i += 40) batches.push(todo.slice(i, i + 40));
  let described = posts.length - todo.length;
  await inParallel(batches, 4, async (batch) => {
    const user = batch.map((p) => `${ref.get(p.id)} (${p.type}${p.slides.length > 1 ? `, ${p.slides.length} slides with words` : ''})\n${postText(p)}`).join('\n\n---\n\n');
    const res = await ask<{ posts: { post: string; kind: string; purpose: string; structure: string }[] }>(ctx, {
      model: settings.reader_model, operation: 'profile_describe', system: DESCRIBE_SYSTEM(brand), user,
      schema: obj({ posts: { type: 'array', items: obj({ post: str, kind: str, purpose: str, structure: str }) } }), maxTokens: 12000, effort: 'low',
    });
    const rows = (res.posts ?? []).map((d) => ({ d, p: byRef.get(d.post) })).filter((x) => x.p && batch.includes(x.p))
      .map(({ d, p }) => ({ post_id: p!.id, words_sig: wordsSig(p!), kind: d.kind.slice(0, 200), purpose: d.purpose.slice(0, 600), structure: d.structure.slice(0, 1200), model: settings.reader_model, updated_at: new Date().toISOString() }));
    if (rows.length) {
      const up = await ctx.sb.from('mos_writing_post_reads').upsert(rows, { onConflict: 'post_id' });
      if (up.error) throw new Error(`post descriptions write failed: ${up.error.message}`);
      for (const r of rows) cached.set(r.post_id, r);
    }
    described += rows.length;
    await report('describe', { described });
  });

  // Find the types: no list given.
  await report('group');
  const lines = posts.map((p) => {
    const d = cached.get(p.id);
    return `${ref.get(p.id)} | ${p.type} | ${(p.published_at ?? '').slice(0, 7)} | ${p.likes} likes | ${d ? `${d.kind} | ${d.purpose} | ${d.structure}` : '(not described)'}`;
  });
  const g = await ask<{ types: FoundType[]; other: string[] }>(ctx, {
    model: settings.writer_model, operation: 'profile_group', system: GROUP_SYSTEM(brand), user: `${posts.length} POSTS:\n${lines.join('\n')}`,
    schema: GROUP_SCHEMA, maxTokens: 32000, effort: 'high',
  });
  const types = placeEveryPost(g.types ?? [], g.other ?? [], posts.map((p) => ref.get(p.id)!));

  await ctx.step('save');
  const del = await ctx.sb.from('mos_writing_types').delete().eq('run_id', runId);
  if (del.error) throw new Error(`old types delete failed: ${del.error.message}`);
  const typeRows = types.map((t) => {
    const ps = t.posts.map((r) => byRef.get(r)).filter((p): p is WritingPost => Boolean(p));
    const days = ps.map((p) => (p.published_at ?? '').slice(0, 10)).filter(Boolean).sort();
    const stats = { use_tag: t.use_tag, posts_with_words: ps.filter((p) => p.slides.length || p.caption).length };
    return {
      run_id: runId, key: t.key, name_ar: t.name_ar, name_en: t.name_en, definition_ar: t.definition_ar, definition_en: t.definition_en,
      how_to_tell: t.how_to_tell, typical_structure: t.typical_structure, use_tag: t.use_tag, post_ids: ps.map((p) => p.id), posts: ps.length,
      posts_with_words: stats.posts_with_words, median_likes: median(ps.map((p) => p.likes)), first_post: days[0] ?? null, last_post: days[days.length - 1] ?? null,
      selected: preselectType(stats),
    };
  }).sort((a, b) => b.posts - a.posts).map((t, i) => ({ ...t, sort: i }));
  if (typeRows.length) {
    const ins = await ctx.sb.from('mos_writing_types').insert(typeRows);
    if (ins.error) throw new Error(`types write failed: ${ins.error.message}`);
  }
  Object.assign(progress, { types: typeRows.length });
  await patchRun(ctx.sb, runId, { status: 'types_ready', stage: 'done', progress, cost_usd: spentUsd(ctx.spend), finished_at: new Date().toISOString() });
  return { posts: posts.length, types: typeRows.length };
}

/* ── profile_build ───────────────────────────────────────────────────────── */

const BUILD_SYSTEM = (brand: WriterBrand) => {
  const ctas = brand.ctas.map((c) => c.ar || c.en);
  return `You build a WRITING PROFILE for the AI writer of ${companyLabel(brand)}, a real-estate company. A writing profile captures ONE way of writing posts, so that the writer can write this company's posts about its own projects in that way. You are given real posts of ONE type: the words on each design (for a carousel, slide by slide) and its caption. Study them and describe their way of writing precisely enough to reproduce it: the structure and the craft, never their content.

What the writer will have for every post:
- FACTS: the project's verified facts and its AVAILABLE units per type (starting price, areas, bedrooms, bathrooms, components, floors), minutes to landmarks when recorded, the payment plan and delivery date when recorded.
- THE JOB: one or more goals (${POST_GOAL_KEYS.join(', ')}), sometimes a focus line and a note from the team, and the call to action.
The design itself shows the logo, the project name, the readiness badge, the call-to-action button and the website. Do not make pieces for those.

Produce:
- name_en and name_ar: a plain label of two or three words saying what kind of post this is, like «قائمة مزايا», «الموقع والقرب» or «إعلان مواصفات». No slogan, no adjective, no wording taken from the posts. description_en and description_ar: one or two sentences each on what the post does and how it reads.
- design.guide: the instructions for the words on the design, in English with the Arabic patterns quoted. Sections, each a few lines: VOICE (register: Saudi dialect, Modern Standard Arabic or a mix; person; tone), HEADLINES (the patterns they use and roughly how often), LINES (what each line does and in what order), NUMBERS (how prices, areas, rooms, minutes and dates are written), WORDS THEY USE, WHAT THEY NEVER DO. Be specific; count where you can ("about 6 in 10 headlines …").
- design.pieces: the text pieces of this type's design in reading order, besides the ones the design shows itself: key (snake_case), label_en, what (one sentence: what this piece does), count_min and count_max (how many items; 1 and 1 for a single line), words_max (per item), required, patterns (2–4 short Arabic patterns from the posts, numbers as [رقم], names as [مشروع] / [حي]). For a carousel type, list the pieces slide by slide (keys like s1_headline, s2_features) and say in the guide what each slide does. When the posts carry no words on the design, give no pieces and an empty design guide.
- caption: guide (VOICE, HOW IT OPENS, WHAT FOLLOWS, HOW IT ENDS), lines_min, lines_max, chars_max, emojis_max, patterns (2–4 Arabic opening or closing patterns, numbers as [رقم]).
- job.goals_suited: the goals this way of writing serves well. job.goal_notes: for each suited goal, one sentence on how this style writes a post with that goal (which piece carries what). job.default_cta: of ${ctas.map((c) => `«${c}»`).join(' / ')}, the closest to how they invite.
- extra_rules: style rules a writer must keep to stay in this style (e.g. "a headline never exceeds 6 words"). Not legal rules: those are fixed elsewhere.
- examples: up to 12 of the given posts (P…) that best show this style, covering different goals, each with the goals it fits and one short English sentence on why.

A slogan, tagline, signature line or fixed paragraph repeated across posts may be described by its ROLE ("a fixed closing paragraph", "a tagline on every design") but never quoted in the guide, the patterns or the rules, and never turned into a rule to reuse it.
Never put into the guide or the patterns: project names, districts, prices or other numbers, phone or licence numbers, websites, company names, or claims a company may not make (guarantees, returns, price rises, superlatives such as «الأفضل»). Numbers in the posts are already hidden as [رقم].`;
};

const PIECE_SCHEMA = obj({ key: str, label_en: str, what: str, count_min: { type: 'number' }, count_max: { type: 'number' }, words_max: { type: 'number' }, required: { type: 'boolean' }, patterns: strArr });
const GOAL_ENUM = { type: 'string', enum: POST_GOAL_KEYS } as const;
const buildSchema = (ctas: string[]) => obj({
  name_en: str, name_ar: str, description_en: str, description_ar: str,
  job: obj({ goals_suited: { type: 'array', items: GOAL_ENUM }, goal_notes: { type: 'array', items: obj({ goal: GOAL_ENUM, note: str }) }, default_cta: { type: 'string', enum: ctas } }),
  design: obj({ guide: str, pieces: { type: 'array', items: PIECE_SCHEMA } }),
  caption: obj({ guide: str, lines_min: { type: 'number' }, lines_max: { type: 'number' }, chars_max: { type: 'number' }, emojis_max: { type: 'number' }, patterns: strArr }),
  extra_rules: strArr,
  examples: { type: 'array', items: obj({ post: str, goals: { type: 'array', items: GOAL_ENUM }, why: str }) },
});

interface ProfileRow { id: string; type_id: string | null; status: string; sample_project_id: string | null; writer_model: string; current_version: number }
interface TypeRow { id: string; name_en: string; name_ar: string; definition_en: string; typical_structure: string; post_ids: string[]; posts: number }

async function loadProfile(sb: SupabaseClient, id: string): Promise<ProfileRow | null> {
  const r = await sb.from('mos_writing_profiles').select('id, type_id, status, sample_project_id, writer_model, current_version').eq('id', id).maybeSingle();
  if (r.error) throw new Error(`profile ${id} read failed: ${r.error.message}`);
  return r.data as ProfileRow | null;
}

async function patchProfile(sb: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  const r = await sb.from('mos_writing_profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  if (r.error) throw new Error(`profile ${id} update failed: ${r.error.message}`);
}

export async function runProfileBuild(ctx: JobCtx): Promise<Record<string, unknown>> {
  const profileId = typeof ctx.job.input.profile_id === 'string' ? ctx.job.input.profile_id : '';
  const p = await loadProfile(ctx.sb, profileId);
  if (!p || p.status !== 'building' || !p.type_id) return { skipped: 'profile is not waiting to be built' };
  const t = await ctx.sb.from('mos_writing_types').select('id, name_en, name_ar, definition_en, typical_structure, post_ids, posts').eq('id', p.type_id).maybeSingle();
  if (t.error) throw new Error(`type ${p.type_id} read failed: ${t.error.message}`);
  const type = t.data as TypeRow | null;
  if (!type) throw new Error(`type ${p.type_id} not found`);
  const [settings, brand] = await Promise.all([loadSettings(ctx.sb), loadBrand(ctx.sb)]);

  await ctx.step('read');
  const all = (await loadPosts(ctx.sb, brand.nameAr || brand.nameEn, type.post_ids)).filter((x) => x.slides.length || x.caption);
  const posts = pickBuildPosts(all);
  if (!posts.length) throw new Error('no posts of this type have words to learn from');
  const refs = posts.map((x, i) => ({ ref: `P${i + 1}`, post: x }));
  const user = `ONE TYPE OF POST from this company: ${type.name_en}: ${type.definition_en}\nTypical structure: ${type.typical_structure}\n\n${posts.length} POSTS OF THIS TYPE (most liked first, then the most recent):\n\n${refs.map(({ ref, post }) =>
    `${ref} (${post.type}, ${(post.published_at ?? '').slice(0, 7)}, ${post.likes} likes)\n${postText(post)}`).join('\n\n---\n\n')}`;

  await ctx.step('draft');
  const res = await ask<Record<string, unknown> & { examples: { post: string; goals: string[]; why: string }[] }>(ctx, {
    model: settings.writer_model, operation: 'profile_build', system: BUILD_SYSTEM(brand), user, schema: buildSchema(brand.ctas.map((c) => c.ar || c.en)), maxTokens: 16000, effort: 'high',
  });
  const byRef = new Map(refs.map((r) => [r.ref, r.post.id]));
  const spec = cleanProfileSpec({ ...res, examples: (res.examples ?? []).map((e) => ({ post_id: byRef.get(e.post) ?? '', goals: e.goals, why: e.why })) });
  if (!spec.name_en) spec.name_en = type.name_en;
  if (!spec.name_ar) spec.name_ar = type.name_ar;

  const v = await ctx.sb.from('mos_writing_profile_versions').upsert({
    profile_id: p.id, version: 1, spec, source: 'ai', created_by_user_id: ctx.job.requested_by_user_id,
    built_from: { posts_in_type: type.posts, posts_read: posts.length, model: settings.writer_model },
    samples_status: p.sample_project_id ? 'running' : 'none',
  }, { onConflict: 'profile_id,version' });
  if (v.error) throw new Error(`profile version write failed: ${v.error.message}`);
  await patchProfile(ctx.sb, p.id, { status: 'draft', current_version: 1, name_en: spec.name_en, name_ar: spec.name_ar, error: null });

  try {
    if (p.sample_project_id) await samplesFor(ctx, p, 1, spec, p.sample_project_id, brand, settings.reader_model);
  } finally {
    await fillProfileArabic(ctx, p.id, 1, brand, settings.reader_model);
  }
  return { posts_read: posts.length };
}

/* ── profile_samples ─────────────────────────────────────────────────────── */

export async function runProfileSamples(ctx: JobCtx): Promise<Record<string, unknown>> {
  const profileId = typeof ctx.job.input.profile_id === 'string' ? ctx.job.input.profile_id : '';
  const version = Number(ctx.job.input.version);
  const p = await loadProfile(ctx.sb, profileId);
  if (!p) return { skipped: 'profile not found' };
  const projectId = typeof ctx.job.input.project_id === 'string' ? ctx.job.input.project_id : p.sample_project_id;
  if (!projectId) throw new Error('no project to write the samples for');
  const v = await ctx.sb.from('mos_writing_profile_versions').select('spec').eq('profile_id', p.id).eq('version', version).maybeSingle();
  if (v.error) throw new Error(`profile version read failed: ${v.error.message}`);
  if (!v.data) return { skipped: 'version not found' };
  const [settings, brand] = await Promise.all([loadSettings(ctx.sb), loadBrand(ctx.sb)]);
  try {
    await samplesFor(ctx, p, version, cleanProfileSpec((v.data as { spec: unknown }).spec), projectId, brand, settings.reader_model);
  } finally {
    await fillProfileArabic(ctx, p.id, version, brand, settings.reader_model);
  }
  return { samples: true };
}

/** Write a version's samples and store them on it; a failure is stored too, then rethrown. */
async function samplesFor(ctx: JobCtx, p: ProfileRow, version: number, spec: ProfileSpec, projectId: string, brand: WriterBrand, checker: string): Promise<void> {
  const mark = async (patch: Record<string, unknown>) => {
    const r = await ctx.sb.from('mos_writing_profile_versions').update(patch).eq('profile_id', p.id).eq('version', version);
    if (r.error) throw new Error(`samples write failed: ${r.error.message}`);
  };
  await mark({ samples_status: 'running', samples_error: null });
  try {
    await ctx.step('samples');
    const facts = await loadProjectFacts(ctx.sb, projectId);
    const purposes: ('paid' | 'organic')[] = ['paid', 'paid', 'organic'];
    const samples: ProfileSample[] = [];
    for (const [i, goal] of sampleGoals(spec).entries()) {
      const purpose = purposes[i] ?? 'paid';
      const cta = purpose === 'paid' ? spec.job.default_cta : null;
      const started = Date.now();
      await ctx.step(`sample_${i + 1}`);
      const out = await writeWithProfile(ctx, { spec, model: p.writer_model, brand, facts, goals: [goal], cta, purpose });
      const facts_found = await checkWords(ctx, checker, brand, facts, copyOf(spec, out.words, facts, cta), purpose === 'organic');
      const shape = profileShapeIssues(spec, out.words, out.gap);
      samples.push({
        goal, purpose, project_id: projectId, project_name: facts.projectName, words: out.words, gap: out.gap, gap_ar: out.gap_ar, model: p.writer_model,
        seconds: Math.round((Date.now() - started) / 1000), fact_issues: facts_found, shape_issues: shape.map((x) => x.en), shape_issues_ar: shape.map((x) => x.ar),
      });
    }
    await mark({ samples, samples_status: 'done', samples_error: null });
  } catch (e) {
    // A budget refusal is not a failure: the job waits in its queue and the samples are written later.
    if (!isAiBudgetRefusal(e)) await mark({ samples_status: 'failed', samples_error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) });
    throw e;
  }
}

/* ── the Arabic for the team ─────────────────────────────────────────────── */

const ARABIC_SYSTEM = (brand: WriterBrand) => `You translate the working notes of a writing profile into Arabic for the marketing team of ${companyLabel(brand)}. They read these notes to understand and adjust how an AI writer writes; the writer itself keeps the English.

- Clear, plain Modern Standard Arabic. Translate the meaning, not word by word, and keep every instruction: add nothing, drop nothing, soften nothing.
- An id starting piece_label is the name of a piece of text on a design: one to four words.
- Keep what is already Arabic exactly as it is, such as quoted patterns like «تملّك [نوع الوحدة]» and placeholders like [رقم], and keep every number.
- Say a piece's name in Arabic instead of its snake_case key.
- In the guides, keep the sections and the line breaks, and give each section heading in Arabic: VOICE الأسلوب, HEADLINES العناوين, LINES الأسطر, NUMBERS الأرقام, WORDS THEY USE الكلمات المستخدمة, WHAT THEY NEVER DO ما لا يفعلونه, HOW IT OPENS كيف يبدأ, WHAT FOLLOWS ما يتبع ذلك, HOW IT ENDS كيف ينتهي.

You get a JSON list of { id, text }. Answer with items: one { id, ar } for every id.`;

/**
 * Give a version the Arabic it lacks. Never fails the job it runs in: the English
 * stays on the page and the next save asks again.
 */
export async function fillProfileArabic(ctx: JobCtx, profileId: string, version: number, brand: WriterBrand, model: string): Promise<void> {
  try {
    const v = await ctx.sb.from('mos_writing_profile_versions').select('spec, samples').eq('profile_id', profileId).eq('version', version).maybeSingle();
    if (v.error) throw new Error(`profile version read failed: ${v.error.message}`);
    const row = v.data as { spec: unknown; samples: ProfileSample[] | null } | null;
    if (!row) return;
    const spec = cleanProfileSpec(row.spec);
    const samples = row.samples ?? [];
    const asks = [...profileArabicGaps(spec), ...sampleArabicGaps(samples)];
    if (!asks.length) return;
    const out = await ask<{ items: { id: string; ar: string }[] }>(ctx, {
      model, operation: 'profile_arabic', system: ARABIC_SYSTEM(brand), user: JSON.stringify(asks),
      schema: obj({ items: { type: 'array', items: obj({ id: str, ar: str }) } }), maxTokens: 8000, effort: 'medium',
    });
    const items = Array.isArray(out.items) ? out.items : [];
    const u = await ctx.sb.from('mos_writing_profile_versions').update({ spec: applyProfileArabic(spec, items), samples: applySampleArabic(samples, items) }).eq('profile_id', profileId).eq('version', version);
    if (u.error) throw new Error(`profile Arabic write failed: ${u.error.message}`);
  } catch (e) {
    // The English is complete and stays on the page; the job's real work is not undone by a missing translation.
    console.error(`[studio-writer] profile ${profileId} v${version} Arabic failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
