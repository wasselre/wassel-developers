/**
 * Writing one post with a profile, and checking it. The words are never repaired:
 * a repair would rewrite the profile's words in another voice, so what the checks
 * find stays on the card for a person to edit or send back.
 *
 *   write   a card's brief → its approved profile writes the words → 'words'
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkCopy, cleanBrief, cleanExampleText, cleanProfileSpec, companyLabel, postGoal, profilePiecesToLines, profileShapeIssues, profileWriteSchema, statusProblems, writerRulesText,
  type CardDraft, type CheckedCopy, type Issue, type PostGoal, type PostGoalKey, type ProfileSpec, type ProfileWords, type WriterBrand,
} from './core/index.js';
import { ask, loadBrand, loadSettings, type JobCtx } from './context.js';
import { factsCatalog, loadProjectFacts, type ProjectFacts } from './facts.js';

/* ── the words of an example post ────────────────────────────────────────── */

export interface WritingPost {
  id: string;
  type: string;
  published_at: string | null;
  likes: number;
  /** The cleaned words on each slide: numbers hidden, contact and licence lines gone. */
  slides: string[];
  caption: string;
}

interface PostRow { id: string; post_type: string; slides: string[]; caption: string; likes: number; published_on: string | null }

const cleanPost = (p: PostRow, company: string): WritingPost => ({
  id: p.id, type: p.post_type, published_at: p.published_on, likes: p.likes,
  slides: [...new Set((p.slides ?? []).map((s) => cleanExampleText(s, 400, { org: company })))].filter((t) => t.length >= 3).slice(0, 8),
  caption: cleanExampleText(p.caption, 600, { org: company }),
});

/** The company's posts (or the given ones), cleaned. */
export async function loadPosts(sb: SupabaseClient, company: string, ids?: string[]): Promise<WritingPost[]> {
  const cols = 'id, post_type, slides, caption, likes, published_on';
  const out: PostRow[] = [];
  if (ids) {
    for (let i = 0; i < ids.length; i += 100) {
      const r = await sb.from('mos_writing_posts').select(cols).in('id', ids.slice(i, i + 100));
      if (r.error) throw new Error(`posts read failed: ${r.error.message}`);
      out.push(...((r.data ?? []) as PostRow[]));
    }
  } else {
    for (let from = 0; ; from += 500) {
      const r = await sb.from('mos_writing_posts').select(cols).is('archived_at', null)
        .order('published_on', { ascending: false, nullsFirst: false }).order('id').range(from, from + 499);
      if (r.error) throw new Error(`posts read failed: ${r.error.message}`);
      const page = (r.data ?? []) as PostRow[];
      out.push(...page);
      if (page.length < 500) break;
    }
  }
  return out.map((p) => cleanPost(p, company));
}

export function postText(p: WritingPost): string {
  const design = p.slides.length
    ? p.slides.map((s, k) => (p.slides.length > 1 ? `[slide ${k + 1}] ${s}` : s)).join('\n')
    : '(no words on the design)';
  return `ON THE DESIGN:\n${design}\nCAPTION:\n${p.caption || '(none)'}`;
}

/* ── the prompt ──────────────────────────────────────────────────────────── */

/** The fixed frame around every profile: who writes, and the rules a profile cannot drop. */
export function writerFrame(brand: WriterBrand): string {
  return `You write ONE post for ${companyLabel(brand)}, a real-estate company: the words on its design and its caption, in the WRITING PROFILE given below. A person set the JOB (the goals, sometimes a focus and a note) and approves your words before anything is designed. The design itself shows the logo, the project name, the readiness badge, the call-to-action button and the website; you write the pieces the profile lists, nothing else on the design.

THE FACTS
${writerRulesText('facts', brand)}

HOUSE RULES (always, in every profile)
${writerRulesText('house', brand)}
- gap: if the facts cannot support the first goal or a piece, say so in one short English sentence and write the closest honest post; otherwise "".
- gap_ar: the same note as one short plain Arabic sentence for the team, calling a piece by what it is, not by its key; otherwise "".`;
}

const STANDS: Record<ProjectFacts['readiness'], string> = {
  off_plan: 'off-plan («على الخارطة»)', ready: 'ready to move in («جاهز للسكن»)', unknown: 'unknown: do not say either', conflict: 'unclear in the records: do not say either',
};

export function profileBlock(p: ProfileSpec, goals: string[]): string {
  const notes = p.job.goal_notes.filter((n) => goals.includes(n.goal));
  return [
    `WRITING PROFILE: ${p.name_en}: ${p.description_en}`,
    p.design.pieces.length ? `DESIGN GUIDE:\n${p.design.guide}` : 'DESIGN: this profile puts no words on the design; write only the caption.',
    p.design.pieces.length ? `DESIGN PIECES (fill exactly these, in this order):\n${p.design.pieces.map((x) =>
      `- ${x.key} (${x.label_en}): ${x.what} ${x.count_max > 1 ? `${x.count_min}–${x.count_max} items` : 'one line'}, at most ${x.words_max} words each${x.required ? '' : ', may be empty'}. Patterns: ${x.patterns.map((t) => `«${t}»`).join(' ')}`).join('\n')}` : '',
    `CAPTION GUIDE:\n${p.caption.guide}\nCaption: ${p.caption.lines_min}–${p.caption.lines_max} lines, at most ${p.caption.chars_max} characters, at most ${p.caption.emojis_max} emojis. Patterns: ${p.caption.patterns.map((t) => `«${t}»`).join(' ')}`,
    notes.length ? `HOW THIS PROFILE WRITES THIS GOAL:\n${notes.map((n) => `- ${n.goal}: ${n.note}`).join('\n')}` : '',
    p.extra_rules.length ? `PROFILE RULES:\n${p.extra_rules.map((r) => `- ${r}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

export interface WriteInput {
  spec: ProfileSpec;
  model: string;
  brand: WriterBrand;
  facts: ProjectFacts;
  /** The first leads. */
  goals: PostGoalKey[];
  focus?: string | null;
  note?: string | null;
  cta: string | null;
  purpose: 'paid' | 'organic';
  /** A rewrite: the words sent back and what the team wants changed. */
  previous?: ProfileWords | null;
  rewriteNote?: string | null;
}

export interface WriteResult {
  words: ProfileWords;
  gap: string;
  gap_ar: string;
  claims: { wording: string; fact_ids: string[]; where: string }[];
  example_ids: string[];
  /** Exactly the examples the writer was given (E1…). */
  shown: { id: string; post_id: string; text: string }[];
}

export async function writeWithProfile(ctx: JobCtx, input: WriteInput): Promise<WriteResult> {
  const { spec, facts, goals, cta, purpose, brand } = input;
  const picked = [...spec.examples].sort((a, b) => Number(b.goals.some((g) => goals.includes(g))) - Number(a.goals.some((g) => goals.includes(g)))).slice(0, 6);
  const lib = new Map((await loadPosts(ctx.sb, brand.nameAr || brand.nameEn, picked.map((e) => e.post_id))).map((x) => [x.id, x]));
  const shown = picked.map((e, k) => ({ id: `E${k + 1}`, post: lib.get(e.post_id), e })).filter((x) => x.post);
  const goal = (g: PostGoalKey): PostGoal | null => postGoal(g, brand.goals) ?? postGoal(g);
  const user = [
    `PROJECT: ${facts.projectName}`,
    `WHERE IT STANDS: ${STANDS[facts.readiness]}`,
    `FACTS AND UNIT DETAILS (id · key · rendered · source · flag):\n${factsCatalog(facts)}`,
    `THE JOB\n- This post is ${purpose === 'paid' ? 'a paid ad (the caption is its primary text)' : 'an organic social post'}.\n- Goals (the first leads): ${goals.map((g) => { const x = goal(g); return x ? `${g} — ${x.label_en}: ${x.brief_en}` : g; }).join(' | ')}\n- Call to action (shown by the design; do not write it on the design): ${cta ? `«${cta}»` : 'none'}`,
    input.focus ? `FOCUS from the team: «${input.focus}»` : '',
    input.note ? `NOTE from the team to the writer: «${input.note}»` : '',
    shown.length ? `EXAMPLES of this profile (earlier posts; their numbers hidden):\n\n${shown.map((x) => `${x.id} (fits: ${x.e.goals.join(', ')})\n${postText(x.post!)}`).join('\n\n')}` : '',
    input.previous ? `THE WORDS YOU WROTE BEFORE (sent back):\n${JSON.stringify(input.previous, null, 1)}` : '',
    input.rewriteNote ? `WHAT THE TEAM WANTS CHANGED: «${input.rewriteNote}». Change exactly that; keep what was not criticised.` : '',
  ].filter(Boolean).join('\n\n');
  const out = await ask<Record<string, unknown>>(ctx, {
    model: input.model, operation: 'write', system: `${writerFrame(brand)}\n\n${profileBlock(spec, goals)}`, user,
    schema: profileWriteSchema(spec), maxTokens: 8000, effort: 'medium',
  });
  const words = { caption: String(out.caption ?? '') } as ProfileWords;
  for (const p of spec.design.pieces) {
    const v = out[p.key];
    words[p.key] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? v : '';
  }
  return {
    words,
    gap: typeof out.gap === 'string' ? out.gap : '',
    gap_ar: typeof out.gap_ar === 'string' ? out.gap_ar : '',
    claims: Array.isArray(out.claims) ? out.claims as WriteResult['claims'] : [],
    example_ids: Array.isArray(out.example_ids) ? (out.example_ids as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    shown: shown.map((x) => ({ id: x.id, post_id: x.post!.id, text: x.post!.slides.join('\n') || x.post!.caption })),
  };
}

/* ── the fact check ──────────────────────────────────────────────────────── */

const MEANING_SYSTEM = (brand: WriterBrand) => `You are a strict compliance checker for real-estate ads. Given verified facts and ad copy, list every statement the facts do not support, including statements whose numbers are valid but whose meaning is not (for example "starting from" applied to a maximum, "ready" for an off-plan project, a feature the facts do not list, an implied discount). Ignore pure style. The invitation to contact us (message or chat with us, ask for details, book a visit or a call) is always supported: it opens a conversation with ${companyLabel(brand)}. Do not list it unless it promises something else the facts do not support (a discount, a gift, a deadline). Return an empty list when everything is supported.`;

const str = { type: 'string' } as const;

export function copyOf(spec: ProfileSpec, words: ProfileWords, facts: ProjectFacts, cta: string | null): CheckedCopy {
  const lines = profilePiecesToLines(spec.design.pieces, words);
  return { project: facts.projectName, headline: lines.headline, sub: lines.sub || undefined, benefits: lines.benefits, cta: cta ?? '', caption: words.caption };
}

/** Numbers and promise words by code, then meaning by a model. Reports only. */
export async function checkWords(ctx: JobCtx, model: string, brand: WriterBrand, facts: ProjectFacts, copy: CheckedCopy, organic: boolean): Promise<string[]> {
  const code = [
    ...checkCopy(copy, facts.facts).map((p) => `${p.where}: ${p.detail} — «${p.text.slice(0, 80)}»`),
    ...(organic ? statusProblems(copy.caption, facts.readiness).map((d) => `caption: ${d}`) : []),
  ];
  const out = await ask<{ problems: { where: string; text: string; reason: string }[] }>(ctx, {
    model, operation: 'fact_check', system: MEANING_SYSTEM(brand),
    user: `FACTS:\n${factsCatalog(facts)}\n\nAD COPY (JSON):\n${JSON.stringify(copy, null, 1)}`,
    schema: { type: 'object', properties: { problems: { type: 'array', items: { type: 'object', properties: { where: str, text: str, reason: str }, required: ['where', 'text', 'reason'], additionalProperties: false } } }, required: ['problems'], additionalProperties: false },
    maxTokens: 1500, effort: 'low',
  });
  return [...code, ...(out.problems ?? []).map((m) => `${m.where}: ${m.reason} — «${m.text.slice(0, 80)}»`)];
}

const factIssue = (t: string): Issue => ({ code: 'claim_unsupported', severity: 'error', message_ar: `غير مدعوم بالمعلومات: ${t}`, message_en: `Not supported by the facts: ${t}` });

/* ── the approved profile a card asked for ───────────────────────────────── */

export async function loadApprovedProfile(sb: SupabaseClient, id: string): Promise<{ id: string; version: number; spec: ProfileSpec; model: string }> {
  const p = await sb.from('mos_writing_profiles').select('id, status, approved_version, writer_model').eq('id', id).maybeSingle();
  if (p.error) throw new Error(`writing profile ${id} read failed: ${p.error.message}`);
  const row = p.data as { id: string; status: string; approved_version: number | null; writer_model: string } | null;
  if (!row || row.status !== 'approved' || !row.approved_version) {
    throw new Error('the chosen writing profile is not approved any more: choose another one in the brief');
  }
  const v = await sb.from('mos_writing_profile_versions').select('spec').eq('profile_id', id).eq('version', row.approved_version).maybeSingle();
  if (v.error) throw new Error(`writing profile version read failed: ${v.error.message}`);
  if (!v.data) throw new Error('the approved version of the writing profile is missing');
  return { id, version: row.approved_version, spec: cleanProfileSpec((v.data as { spec: unknown }).spec), model: row.writer_model };
}

/* ── write ───────────────────────────────────────────────────────────────── */

interface CardRow { id: string; project_id: string; purpose: 'paid' | 'organic'; step: string; brief: unknown; draft: CardDraft | null; ai_cost_usd: number | null }

/** Write to a card only while it is still at the step the job was queued for. */
async function patchWhileWriting(sb: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<boolean> {
  const r = await sb.from('mos_writing_cards').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('step', 'writing').select('id');
  if (r.error) throw new Error(`card ${id} update failed: ${r.error.message}`);
  return (r.data ?? []).length > 0;
}

export async function runWrite(ctx: JobCtx): Promise<Record<string, unknown>> {
  const { sb, job } = ctx;
  const c = await sb.from('mos_writing_cards').select('id, project_id, purpose, step, brief, draft, ai_cost_usd').eq('id', job.card_id!).maybeSingle();
  if (c.error) throw new Error(`card read failed: ${c.error.message}`);
  const card = c.data as CardRow | null;
  if (!card || card.step !== 'writing') return { skipped: `card is at ${card?.step ?? 'nothing'}` };
  const brief = cleanBrief(card.brief);
  if (!brief.writing_profile_id) throw new Error('this card has no writing profile: choose one in the brief');
  const goals = brief.goals.filter((g): g is PostGoalKey => Boolean(postGoal(g)));
  if (!goals.length) throw new Error('this card has no goal: choose what the post is about');

  await ctx.step('profile');
  const prof = await loadApprovedProfile(sb, brief.writing_profile_id);
  const [brand, settings] = await Promise.all([loadBrand(sb), loadSettings(sb)]);
  await ctx.step('facts');
  const facts = await loadProjectFacts(sb, card.project_id);

  await ctx.step('write');
  const rewriteNote = typeof job.input.rewrite_note === 'string' ? job.input.rewrite_note : null;
  const prev = rewriteNote && card.draft?.pieces ? { ...card.draft.pieces, caption: card.draft.caption } as ProfileWords : null;
  const out = await writeWithProfile(ctx, {
    spec: prof.spec, model: prof.model, brand, facts, goals, focus: brief.focus, note: brief.writer_note, cta: brief.cta,
    purpose: card.purpose, previous: prev, rewriteNote,
  });

  await ctx.step('check');
  const problems = await checkWords(ctx, settings.reader_model, brand, facts, copyOf(prof.spec, out.words, facts, brief.cta), card.purpose === 'organic');
  const shape = profileShapeIssues(prof.spec, out.words, out.gap);
  const lines = profilePiecesToLines(prof.spec.design.pieces, out.words);
  const { caption, ...pieces } = out.words;
  const draft: CardDraft = {
    headline: lines.headline, sub: lines.sub, benefits: lines.benefits, caption, pieces,
    claims: out.claims, example_ids: out.example_ids,
    issues: [
      ...problems.map(factIssue),
      ...shape.map((t) => ({ code: 'profile_shape', severity: 'warning' as const, message_ar: `شكل الملف: ${t.ar}`, message_en: `Profile shape: ${t.en}` })),
    ],
    gap: out.gap, gap_ar: out.gap_ar, written_at: new Date().toISOString(), edited: false, shown: out.shown,
    profile: {
      id: prof.id, version: prof.version, name_ar: prof.spec.name_ar, name_en: prof.spec.name_en,
      pieces: prof.spec.design.pieces.map((p) => ({ key: p.key, label_en: p.label_en, ...(p.label_ar ? { label_ar: p.label_ar } : {}), count_max: p.count_max })),
    },
  };
  const known = ctx.spend.unknown === 0;
  const cost = known ? Math.round(((card.ai_cost_usd ?? 0) + ctx.spend.usd) * 10_000) / 10_000 : card.ai_cost_usd;
  const moved = await patchWhileWriting(sb, card.id, { draft, step: 'words', attention: null, ai_cost_usd: cost });
  return { moved, issues: draft.issues.length, profile_id: prof.id, profile_version: prof.version };
}
