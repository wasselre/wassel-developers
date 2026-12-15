/**
 * What the Studio's endpoint can do. Each action names the one permission it needs;
 * the endpoint checks it with the caller's own session before anything here runs.
 * Long AI work never holds this request: an action inserts a job and answers 202,
 * the writer's worker claims it, and the browser follows the rows through Realtime.
 *
 * Reads go straight from the browser through row security (studio.view).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Need } from '../workspaceAccess.js';
import { studioWriter } from '../../../config/runtimeBindings.js';
import {
  EMPTY_BRIEF, WRITER_MODELS, cleanBrief, cleanPieceWords, cleanProfileSpec, median, postGoal, profilePiecesToLines, profileProblems, splitPastedPosts,
  type CardDraft,
} from '../../../src/lib/studioWriter/core/index.js';

export interface StudioCtx {
  /** Service role: every write here happens after the caller's permission was checked. */
  svc: SupabaseClient;
  /** The caller's own session, for writes the database checks itself. */
  user: SupabaseClient;
  /** public.users.id of the caller; null for an account with no app user. */
  actor: string | null;
  body: Record<string, unknown>;
}

export interface StudioReply { status: number; body: unknown }
const ok = (body: unknown, status = 200): StudioReply => ({ status, body });

/** A refusal a person can read, in both languages. */
export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly ar: string, en: string, readonly extra: Record<string, unknown> = {}) { super(en); }
}
const fail = (what: string, e: { message: string }): Error => new Error(`${what}: ${e.message}`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
const need = (v: unknown, name: string): string => {
  const id = uuid(v);
  if (!id) throw new Refused(400, 'bad_request', `${name} مطلوب.`, `${name} is required.`);
  return id;
};
const pgCode = (e: unknown) => (e as { code?: string }).code;

async function writerSwitch(svc: SupabaseClient): Promise<{ is_enabled: boolean; default_profile_id: string | null }> {
  const r = await svc.from('mos_writing_settings').select('is_enabled, default_profile_id').eq('id', true).maybeSingle();
  if (r.error) throw fail('writer settings read', r.error);
  if (!r.data) throw new Error('writer settings row is missing');
  return r.data as { is_enabled: boolean; default_profile_id: string | null };
}

/** Nothing is queued that nothing would run: the person is told now, not after a wait. */
async function requireWriterOn(svc: SupabaseClient): Promise<void> {
  if (!studioWriter.activation.enabled || !(await writerSwitch(svc)).is_enabled) {
    throw new Refused(409, 'writer_off', 'الكاتب غير مفعّل لهذه الشركة بعد. يفعّله مسؤول الذكاء الاصطناعي من الإعدادات.',
      'The writer is not switched on for this company yet. An AI manager switches it on in Settings.');
  }
}

type JobKind = 'profile_read' | 'profile_build' | 'profile_samples' | 'write';

async function insertJob(svc: SupabaseClient, kind: JobKind, input: Record<string, unknown>, actor: string | null, cardId: string | null = null): Promise<void> {
  const j = await svc.from('mos_writing_jobs').insert({ kind, input, card_id: cardId, requested_by_user_id: actor });
  if (!j.error) return;
  // The same work is already queued or running: that job will do it.
  if (pgCode(j.error) === '23505') return;
  throw fail('job enqueue', j.error);
}

/* ── the posts a profile learns from ─────────────────────────────────────── */

const POST_TYPES = ['image', 'carousel', 'video', 'text'];

function cleanPost(raw: unknown, source: 'pasted' | 'own_post', actor: string | null): Record<string, unknown> | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const caption = typeof r.caption === 'string' ? r.caption.trim().slice(0, 6000) : '';
  const slides = (Array.isArray(r.slides) ? r.slides : []).filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().slice(0, 2000)).slice(0, 12);
  if (!caption && !slides.length) return null;
  const likes = Math.max(0, Math.round(Number(r.likes)));
  const day = typeof r.published_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.published_on) ? r.published_on : null;
  return {
    source, caption, slides, post_type: POST_TYPES.includes(String(r.post_type)) ? r.post_type : slides.length > 1 ? 'carousel' : slides.length ? 'image' : 'text',
    platform: typeof r.platform === 'string' ? r.platform.trim().slice(0, 40) || null : null, likes: Number.isFinite(likes) ? likes : 0, published_on: day,
    post_url: typeof r.post_url === 'string' && /^https:\/\//.test(r.post_url) ? r.post_url.slice(0, 500) : null, created_by_user_id: actor,
  };
}

async function postsAdd({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const source = body.source === 'own_post' ? 'own_post' : 'pasted';
  const pasted = typeof body.text === 'string' ? splitPastedPosts(body.text).map((caption) => ({ caption })) : [];
  const given = Array.isArray(body.posts) ? body.posts.slice(0, 200) : [];
  const rows = [...pasted, ...given].map((p) => cleanPost(p, source, actor)).filter((p): p is Record<string, unknown> => Boolean(p));
  if (!rows.length) throw new Refused(400, 'no_posts', 'لم نجد منشورات في ما أدخلته.', 'No posts were found in what you entered.');
  const r = await svc.from('mos_writing_posts').insert(rows).select('id');
  if (r.error) throw fail('posts insert', r.error);
  return ok({ added: (r.data ?? []).length });
}

/** Past posts the team already wrote here: every approved content item with a caption. */
async function postsImport({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  // Only posts of the clients the caller sees (or the one chosen): a style learns from its own client's work.
  const clients = await shownClients(user, body.client_id);
  const rows: { id: string; data: Record<string, unknown>; target_publish_at: string | null; format: string | null }[] = [];
  for (let from = 0; ; from += 500) {
    const r = await svc.from('mos_content').select('id, data, target_publish_at, format').is('archived_at', null).in('mkt_client_id', clients).order('id').range(from, from + 499);
    if (r.error) throw fail('content read', r.error);
    const page = (r.data ?? []) as typeof rows;
    rows.push(...page);
    if (page.length < 500) break;
  }
  const usable = rows.filter((c) => c.data?.app_approval && typeof c.data.caption === 'string' && c.data.caption.trim());
  const known = new Set<string>();
  for (let i = 0; i < usable.length; i += 200) {
    const k = await svc.from('mos_writing_posts').select('content_id').in('content_id', usable.slice(i, i + 200).map((c) => c.id)).is('archived_at', null);
    if (k.error) throw fail('posts read', k.error);
    for (const x of (k.data ?? []) as { content_id: string }[]) known.add(x.content_id);
  }
  const fresh = usable.filter((c) => !known.has(c.id)).map((c) => {
    const headlines = typeof c.data.headlines === 'string' ? c.data.headlines.split('\n').map((l) => l.trim()).filter(Boolean) : [];
    return {
      source: 'content', content_id: c.id, caption: String(c.data.caption).trim().slice(0, 6000), slides: headlines.length ? [headlines.join('\n').slice(0, 2000)] : [],
      post_type: c.format === 'carousel' ? 'carousel' : c.format === 'video' ? 'video' : 'image', published_on: c.target_publish_at?.slice(0, 10) ?? null, created_by_user_id: actor,
    };
  });
  if (fresh.length) {
    const ins = await svc.from('mos_writing_posts').insert(fresh);
    if (ins.error) throw fail('posts import', ins.error);
  }
  return ok({ added: fresh.length, already: usable.length - fresh.length });
}

async function postDelete({ svc, body }: StudioCtx): Promise<StudioReply> {
  const r = await svc.from('mos_writing_posts').update({ archived_at: new Date().toISOString() }).eq('id', need(body.post_id, 'post_id'));
  if (r.error) throw fail('post archive', r.error);
  return ok({ removed: true });
}

/* ── a reading: find the post types ──────────────────────────────────────── */

async function runStart({ svc, actor }: StudioCtx): Promise<StudioReply> {
  await requireWriterOn(svc);
  const n = await svc.from('mos_writing_posts').select('id', { count: 'exact', head: true }).is('archived_at', null);
  if (n.error) throw fail('posts count', n.error);
  if (!n.count) throw new Refused(409, 'no_posts', 'أضف منشورات سابقة أو أمثلة أولًا.', 'Add past posts or pasted examples first.');
  const run = await svc.from('mos_writing_learn_runs').insert({ requested_by_user_id: actor }).select('id').maybeSingle();
  if (run.error) {
    if (pgCode(run.error) === '23505') throw new Refused(409, 'running', 'القراءة جارية الآن.', 'A reading is running right now.');
    throw fail('run start', run.error);
  }
  const id = (run.data as { id: string }).id;
  try {
    await insertJob(svc, 'profile_read', { run_id: id }, actor);
  } catch (e) {
    // No job means nothing will ever read it: the run must not sit waiting.
    const message = e instanceof Error ? e.message : String(e);
    const r = await svc.from('mos_writing_learn_runs').update({ status: 'failed', error: message, finished_at: new Date().toISOString() }).eq('id', id);
    if (r.error) console.error(`[studio] run ${id} fail write failed: ${r.error.message}`);
    throw e;
  }
  return ok({ run_id: id }, 202);
}

async function runCancel({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.run_id, 'run_id');
  const now = new Date().toISOString();
  const r = await svc.from('mos_writing_learn_runs').update({ status: 'cancelled', finished_at: now, updated_at: now }).eq('id', id).in('status', ['queued', 'reading']).select('id');
  if (r.error) throw fail('run cancel', r.error);
  // The job sees the cancel at its next step and stops.
  const j = await svc.from('mos_writing_jobs').update({ status: 'cancelled', finished_at: now, updated_at: now }).eq('kind', 'profile_read').filter('input->>run_id', 'eq', id).in('status', ['queued', 'running']);
  if (j.error) throw fail('job cancel', j.error);
  return ok({ cancelled: (r.data ?? []).length });
}

async function typeUpdate({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.type_id, 'type_id');
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.selected === 'boolean') patch.selected = body.selected;
  for (const k of ['name_ar', 'name_en'] as const) {
    const v = body[k];
    if (typeof v === 'string' && v.trim()) patch[k] = v.trim().slice(0, 120);
  }
  const r = await svc.from('mos_writing_types').update(patch).eq('id', id).select('id');
  if (r.error) throw fail('type update', r.error);
  return ok({ updated: (r.data ?? []).length });
}

async function typeMerge({ svc, body }: StudioCtx): Promise<StudioReply> {
  const from = need(body.from_id, 'from_id'), into = need(body.into_id, 'into_id');
  if (from === into) throw new Refused(400, 'bad_request', 'اختر نوعين مختلفين.', 'Choose two different types.');
  const r = await svc.from('mos_writing_types').select('id, run_id, post_ids, merged_into').in('id', [from, into]);
  if (r.error) throw fail('types read', r.error);
  const rows = (r.data ?? []) as { id: string; run_id: string; post_ids: string[]; merged_into: string | null }[];
  const a = rows.find((x) => x.id === from), b = rows.find((x) => x.id === into);
  if (!a || !b || a.run_id !== b.run_id || a.merged_into || b.merged_into) throw new Refused(409, 'not_mergeable', 'لا يمكن دمج هذين النوعين.', 'These two types cannot be merged.');
  const ids = [...new Set([...b.post_ids, ...a.post_ids])];
  const posts: { id: string; likes: number; published_on: string | null; slides: string[]; caption: string }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const p = await svc.from('mos_writing_posts').select('id, likes, published_on, slides, caption').in('id', ids.slice(i, i + 200));
    if (p.error) throw fail('posts read', p.error);
    posts.push(...((p.data ?? []) as typeof posts));
  }
  const days = posts.map((x) => x.published_on ?? '').filter(Boolean).sort();
  const now = new Date().toISOString();
  const up = await svc.from('mos_writing_types').update({
    post_ids: ids, posts: ids.length, posts_with_words: posts.filter((x) => x.slides.length || x.caption).length,
    median_likes: median(posts.map((x) => x.likes)), first_post: days[0] ?? null, last_post: days[days.length - 1] ?? null, updated_at: now,
  }).eq('id', into);
  if (up.error) throw fail('type merge', up.error);
  const gone = await svc.from('mos_writing_types').update({ merged_into: into, selected: false, updated_at: now }).eq('id', from);
  if (gone.error) throw fail('type merge', gone.error);
  return ok({ merged: true });
}

/** A draft profile for every ticked type of a run, with sample posts for one project. */
async function profilesBuild({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireWriterOn(svc);
  const runId = need(body.run_id, 'run_id'), projectId = need(body.project_id, 'project_id');
  const model = (WRITER_MODELS as readonly unknown[]).includes(body.writer_model) ? body.writer_model as string : WRITER_MODELS[0];
  const t = await svc.from('mos_writing_types').select('id, name_ar, name_en').eq('run_id', runId).eq('selected', true).is('merged_into', null);
  if (t.error) throw fail('types read', t.error);
  const types = (t.data ?? []) as { id: string; name_ar: string; name_en: string }[];
  if (!types.length) throw new Refused(400, 'none_selected', 'اختر نوعًا واحدًا على الأقل.', 'Pick at least one type.');
  let made = 0, already = 0;
  for (const x of types) {
    const p = await svc.from('mos_writing_profiles').insert({ type_id: x.id, name_ar: x.name_ar, name_en: x.name_en, sample_project_id: projectId, writer_model: model, created_by_user_id: actor }).select('id').maybeSingle();
    if (p.error) {
      if (pgCode(p.error) === '23505') { already++; continue; }
      throw fail('profile create', p.error);
    }
    const id = (p.data as { id: string }).id;
    try {
      await insertJob(svc, 'profile_build', { profile_id: id }, actor);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const r = await svc.from('mos_writing_profiles').update({ status: 'failed', error: message }).eq('id', id);
      if (r.error) console.error(`[studio] profile ${id} fail write failed: ${r.error.message}`);
      throw e;
    }
    made++;
  }
  return ok({ made, already }, 202);
}

/* ── profiles ────────────────────────────────────────────────────────────── */

interface ProfileRow { id: string; status: string; current_version: number; approved_version: number | null; sample_project_id: string | null; writer_model: string }
const PROFILE_COLS = 'id, status, current_version, approved_version, sample_project_id, writer_model';

async function loadProfile(svc: SupabaseClient, id: string): Promise<ProfileRow | null> {
  const p = await svc.from('mos_writing_profiles').select(PROFILE_COLS).eq('id', id).maybeSingle();
  if (p.error) throw fail('profile read', p.error);
  return p.data as ProfileRow | null;
}

/** An edit is a new version. An approved profile keeps writing with its approved version until someone approves the new one. */
async function profileSave({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const spec = cleanProfileSpec(body.spec);
  const problems = profileProblems(spec);
  if (problems.length) throw new Refused(422, 'incomplete', `أكمل: ${problems.join('، ')}`, `Fill in: ${problems.join(', ')}`, { problems });
  const profile = await loadProfile(svc, id);
  if (!profile || profile.status === 'building') throw new Refused(409, 'not_editable', 'لا يمكن تعديل هذا الملف الآن.', 'This profile cannot be edited right now.');
  const model = (WRITER_MODELS as readonly unknown[]).includes(body.writer_model) ? body.writer_model as string : profile.writer_model;
  const projectId = uuid(body.sample_project_id) ?? profile.sample_project_id;
  const version = profile.current_version + 1;
  const stale = () => new Refused(409, 'version_mismatch', 'حُفظت نسخة أخرى للتو؛ أعد التحميل.', 'Another version was just saved; reload.');
  // Samples cost money, so they are written only when the writer is on.
  const on = projectId ? await writerSwitch(svc).then((s) => s.is_enabled && studioWriter.activation.enabled) : false;
  const v = await svc.from('mos_writing_profile_versions').insert({
    profile_id: id, version, spec, source: 'human', created_by_user_id: actor, samples_status: on ? 'queued' : 'none', built_from: { edited_from: profile.current_version },
  });
  if (v.error) {
    if (pgCode(v.error) === '23505') throw stale();
    throw fail('profile version save', v.error);
  }
  const u = await svc.from('mos_writing_profiles').update({
    current_version: version, name_ar: spec.name_ar, name_en: spec.name_en, writer_model: model, sample_project_id: projectId,
    status: profile.status === 'failed' || profile.status === 'archived' ? 'draft' : profile.status, updated_at: new Date().toISOString(),
  }).eq('id', id).eq('current_version', profile.current_version).select('id');
  if (u.error) throw fail('profile update', u.error);
  if (!(u.data ?? []).length) throw stale();
  if (on) await insertJob(svc, 'profile_samples', { profile_id: id, version }, actor);
  return ok({ version }, on ? 202 : 200);
}

async function profileSamples({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireWriterOn(svc);
  const id = need(body.profile_id, 'profile_id');
  const profile = await loadProfile(svc, id);
  if (!profile || profile.current_version < 1) throw new Refused(409, 'no_version', 'لا توجد نسخة لهذا الملف بعد.', 'This profile has no version yet.');
  const projectId = uuid(body.project_id) ?? profile.sample_project_id;
  if (!projectId) throw new Refused(400, 'bad_request', 'اختر مشروعًا للعينات.', 'Choose a project for the samples.');
  if (projectId !== profile.sample_project_id) {
    const u = await svc.from('mos_writing_profiles').update({ sample_project_id: projectId, updated_at: new Date().toISOString() }).eq('id', id);
    if (u.error) throw fail('profile update', u.error);
  }
  const v = await svc.from('mos_writing_profile_versions').update({ samples_status: 'queued', samples_error: null }).eq('profile_id', id).eq('version', profile.current_version)
    .in('samples_status', ['none', 'done', 'failed']).select('version');
  if (v.error) throw fail('samples queue', v.error);
  if (!(v.data ?? []).length) throw new Refused(409, 'running', 'العينات تُكتب الآن.', 'The samples are being written right now.');
  await insertJob(svc, 'profile_samples', { profile_id: id, version: profile.current_version, project_id: projectId }, actor);
  return ok({ queued: true }, 202);
}

/** Approving takes the current version. */
async function profileApprove({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const profile = await loadProfile(svc, id);
  if (!profile) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'Profile not found.');
  if (profile.current_version < 1 || profile.status === 'building') throw new Refused(409, 'not_ready', 'الملف لم يكتمل بعد.', 'The profile is not ready yet.');
  const v = await svc.from('mos_writing_profile_versions').select('spec').eq('profile_id', id).eq('version', profile.current_version).maybeSingle();
  if (v.error) throw fail('profile version read', v.error);
  const problems = v.data ? profileProblems(cleanProfileSpec((v.data as { spec: unknown }).spec)) : ['version'];
  if (problems.length) throw new Refused(422, 'incomplete', `أكمل: ${problems.join('، ')}`, `Fill in: ${problems.join(', ')}`, { problems });
  const now = new Date().toISOString();
  const u = await svc.from('mos_writing_profiles').update({ status: 'approved', approved_version: profile.current_version, approved_by_user_id: actor, approved_at: now, error: null, updated_at: now })
    .eq('id', id).eq('current_version', profile.current_version).select('id');
  if (u.error) throw fail('profile approve', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'version_mismatch', 'حُفظت نسخة أخرى للتو؛ أعد التحميل.', 'Another version was just saved; reload.');
  return ok({ status: 'approved', approved_version: profile.current_version });
}

async function profileLifecycle({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const op = body.op;
  const profile = await loadProfile(svc, id);
  if (!profile) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'Profile not found.');
  const now = new Date().toISOString();
  const duplicate = () => new Refused(409, 'duplicate', 'يوجد ملف آخر لهذا النوع.', 'Another profile exists for this type.');
  if (op === 'retry') {
    await requireWriterOn(svc);
    if (profile.status !== 'failed' || profile.current_version > 0) throw new Refused(409, 'not_failed', 'هذا الملف لم يتعثر.', 'This profile did not fail.');
    const u = await svc.from('mos_writing_profiles').update({ status: 'building', error: null, updated_at: now }).eq('id', id).eq('status', 'failed').select('id');
    if (u.error) {
      if (pgCode(u.error) === '23505') throw duplicate();
      throw fail('profile retry', u.error);
    }
    await insertJob(svc, 'profile_build', { profile_id: id }, actor);
    return ok({ status: 'building' }, 202);
  }
  if (op === 'archive') {
    if (profile.status === 'building') throw new Refused(409, 'building', 'الملف قيد الإنشاء.', 'The profile is still being drafted.');
    const u = await svc.from('mos_writing_profiles').update({ status: 'archived', updated_at: now }).eq('id', id);
    if (u.error) throw fail('profile archive', u.error);
    return ok({ status: 'archived' });
  }
  if (op !== 'restore') throw new Refused(400, 'bad_request', 'إجراء غير معروف.', 'Unknown action.');
  if (profile.status !== 'archived') throw new Refused(409, 'not_archived', 'هذا الملف ليس في الأرشيف.', 'This profile is not archived.');
  const back = profile.approved_version ? 'approved' : profile.current_version > 0 ? 'draft' : 'failed';
  const u = await svc.from('mos_writing_profiles').update({ status: back, updated_at: now }).eq('id', id).select('id');
  if (u.error) {
    if (pgCode(u.error) === '23505') throw duplicate();
    throw fail('profile restore', u.error);
  }
  return ok({ status: back });
}

/* ── cards ───────────────────────────────────────────────────────────────── */

interface CardRow { id: string; step: string; brief: unknown; draft: CardDraft | null; project_id: string; content_id: string | null }
const CARD_COLS = 'id, step, brief, draft, project_id, content_id';

async function loadCard(svc: SupabaseClient, id: string): Promise<CardRow> {
  const c = await svc.from('mos_writing_cards').select(CARD_COLS).eq('id', id).is('archived_at', null).maybeSingle();
  if (c.error) throw fail('card read', c.error);
  if (!c.data) throw new Refused(404, 'not_found', 'البطاقة غير موجودة.', 'Card not found.');
  return c.data as CardRow;
}

/** Move a card only from the step the person saw. */
async function moveCard(svc: SupabaseClient, id: string, from: string, patch: Record<string, unknown>): Promise<void> {
  const u = await svc.from('mos_writing_cards').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('step', from).select('id');
  if (u.error) throw fail('card update', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'card_moved', 'تغيّرت البطاقة للتو؛ أعد التحميل.', 'The card just changed; reload.');
}

/**
 * The project's marketing client and that client's default styles, read under the caller's own session: refused when the
 * caller does not see the client (docs/marketing/clients.md). A new card starts in its client's own writing style
 * (app_private.mkt_client_style), never the company-wide default for another client's project; a client with no
 * default leaves the style for the person to choose.
 */
export interface ContentTarget { client_id: string; project_name: string | null; writing: string | null; design: string | null; brochure: string | null }
/** The clients a list shows: those the caller sees, or the one they chose among them. */
export async function shownClients(user: SupabaseClient, chosen: unknown): Promise<string[]> {
  const r = await user.rpc('app_mkt_my_clients');
  if (r.error) throw fail('clients read', r.error);
  const seen = (r.data ?? []) as string[];
  if (typeof chosen !== 'string' || !chosen) return seen;
  if (!seen.includes(chosen)) throw new Refused(403, 'mkt_client_denied', 'لست مكلّفًا بهذا العميل.', 'You are not assigned to this client.');
  return [chosen];
}

export async function contentTarget(user: SupabaseClient, projectId: string): Promise<ContentTarget> {
  const r = await user.rpc('app_mkt_content_target', { p_project: projectId });
  if (r.error) {
    if (/mkt_client_denied/.test(r.error.message)) throw clientDenied();
    throw fail('content target read', r.error);
  }
  return r.data as ContentTarget;
}
export const clientDenied = () => new Refused(403, 'mkt_client_denied', 'لست مكلّفًا بهذا العميل.', 'You are not assigned to this client.');

async function cardCreate({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  const projectId = need(body.project_id, 'project_id');
  const target = await contentTarget(user, projectId);
  const brief = cleanBrief(body.brief, { ...EMPTY_BRIEF, writing_profile_id: target.writing });
  const c = await svc.from('mos_writing_cards').insert({ project_id: projectId, purpose: body.purpose === 'organic' ? 'organic' : 'paid', brief, created_by_user_id: actor }).select('id').single();
  if (c.error) throw fail('card create', c.error);
  return ok({ card_id: (c.data as { id: string }).id });
}

async function cardBrief({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.card_id, 'card_id');
  const card = await loadCard(svc, id);
  if (card.step !== 'brief') throw new Refused(409, 'card_moved', 'الموجز يُعدّل قبل الكتابة فقط.', 'The brief can only change before writing.');
  await moveCard(svc, id, 'brief', { brief: cleanBrief(body.brief, cleanBrief(card.brief)), purpose: body.purpose === 'organic' ? 'organic' : 'paid' });
  return ok({ saved: true });
}

async function cardWrite({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireWriterOn(svc);
  const id = need(body.card_id, 'card_id');
  const card = await loadCard(svc, id);
  const brief = cleanBrief(card.brief);
  if (!brief.goals.some((g) => postGoal(g))) throw new Refused(422, 'no_goal', 'اختر هدفًا واحدًا على الأقل.', 'Choose at least one goal.');
  if (!brief.writing_profile_id) throw new Refused(422, 'no_profile', 'اختر ملف كتابة معتمدًا.', 'Choose an approved writing profile.');
  const p = await svc.from('mos_writing_profiles').select('status').eq('id', brief.writing_profile_id).maybeSingle();
  if (p.error) throw fail('profile read', p.error);
  if ((p.data as { status: string } | null)?.status !== 'approved') throw new Refused(409, 'profile_not_approved', 'ملف الكتابة لم يعد معتمدًا؛ اختر غيره.', 'That writing profile is no longer approved; choose another.');
  const note = typeof body.rewrite_note === 'string' ? body.rewrite_note.trim().slice(0, 600) : '';
  if (card.step !== 'brief' && !(card.step === 'words' && note)) throw new Refused(409, 'card_moved', 'تغيّرت البطاقة للتو؛ أعد التحميل.', 'The card just changed; reload.');
  await moveCard(svc, id, card.step, { step: 'writing', attention: null });
  try {
    await insertJob(svc, 'write', note ? { rewrite_note: note } : {}, actor, id);
  } catch (e) {
    await moveCard(svc, id, 'writing', { step: card.step, attention: 'The writing could not be queued. Try again.' });
    throw e;
  }
  return ok({ step: 'writing' }, 202);
}

/** A person's edit of the words. Only the profile's pieces and the caption can change. */
async function cardWords({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.card_id, 'card_id');
  const card = await loadCard(svc, id);
  if (card.step !== 'words' || !card.draft) throw new Refused(409, 'card_moved', 'لا توجد كلمات للتعديل الآن.', 'There are no words to edit right now.');
  const pieces = cleanPieceWords(card.draft.profile.pieces, body.pieces);
  const lines = profilePiecesToLines(card.draft.profile.pieces, pieces);
  const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 3000) : card.draft.caption;
  await moveCard(svc, id, 'words', { draft: { ...card.draft, ...lines, pieces, caption, edited: true } });
  return ok({ saved: true });
}

/**
 * What else moves when words are approved: a package's design starts on them (contentActions.ts registers it, so this
 * file does not import the Content actions). It never undoes the approval: a failure is the package's to show.
 */
export const afterCardApproved: Array<(ctx: StudioCtx, cardId: string) => Promise<void>> = [];

async function cardApprove(ctx: StudioCtx): Promise<StudioReply> {
  const { svc, body, actor } = ctx;
  const id = need(body.card_id, 'card_id');
  await moveCard(svc, id, 'words', { step: 'approved', approved_by_user_id: actor, approved_at: new Date().toISOString(), attention: null });
  for (const next of afterCardApproved) {
    try { await next(ctx, id); } catch (e) { console.error(`[studio] after approving card ${id}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return ok({ step: 'approved' });
}

async function cardReopen({ svc, body }: StudioCtx): Promise<StudioReply> {
  await moveCard(svc, need(body.card_id, 'card_id'), 'approved', { step: 'words', approved_by_user_id: null, approved_at: null });
  return ok({ step: 'words' });
}

async function cardArchive({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.card_id, 'card_id');
  const u = await svc.from('mos_writing_cards').update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).neq('step', 'writing').select('id');
  if (u.error) throw fail('card archive', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'card_moved', 'البطاقة تُكتب الآن.', 'The card is being written right now.');
  return ok({ archived: true });
}

/**
 * Approved words go to a content item through app_marketing, under the caller's own
 * session, so the database applies its own rules: it must have an open step, and the
 * caption must be confirmed again by whoever holds that step.
 */
async function cardSend({ svc, user, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.card_id, 'card_id'), contentId = need(body.content_id, 'content_id');
  const card = await loadCard(svc, id);
  if (card.step !== 'approved' || !card.draft) throw new Refused(409, 'not_approved', 'اعتمد الكلمات أولًا.', 'Approve the words first.');
  const c = await user.from('mos_content').select('id, updated_at').eq('id', contentId).maybeSingle();
  if (c.error) throw fail('content read', c.error);
  if (!c.data) throw new Refused(404, 'not_found', 'المحتوى غير متاح.', 'That content is not available.');
  const headlines = [card.draft.headline, card.draft.sub, ...card.draft.benefits].filter(Boolean).join('\n');
  const r = await user.rpc('app_marketing', { p_action: 'content_save', p_payload: { id: contentId, expected_updated_at: c.data.updated_at, data: { headlines, caption: card.draft.caption } } });
  if (r.error) throw new Refused(409, 'content_refused', r.error.message, r.error.message);
  const u = await svc.from('mos_writing_cards').update({ content_id: contentId, updated_at: new Date().toISOString() }).eq('id', id);
  if (u.error) throw fail('card link', u.error);
  return ok({ content_id: contentId });
}

/* ── the switch, and the profile new cards start with ────────────────────── */

async function writerSwitchSave({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const patch: Record<string, unknown> = { updated_by: actor, updated_at: new Date().toISOString() };
  if (typeof body.is_enabled === 'boolean') patch.is_enabled = body.is_enabled;
  for (const k of ['writer_model', 'reader_model'] as const) {
    if ((WRITER_MODELS as readonly unknown[]).includes(body[k])) patch[k] = body[k];
  }
  const u = await svc.from('mos_writing_settings').update(patch).eq('id', true);
  if (u.error) throw fail('writer settings save', u.error);
  return ok({ saved: true });
}

async function defaultProfile({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = body.profile_id === null ? null : need(body.profile_id, 'profile_id');
  if (id) {
    const p = await svc.from('mos_writing_profiles').select('status').eq('id', id).maybeSingle();
    if (p.error) throw fail('profile read', p.error);
    if ((p.data as { status: string } | null)?.status !== 'approved') throw new Refused(409, 'profile_not_approved', 'اختر ملفًا معتمدًا.', 'Choose an approved profile.');
  }
  const u = await svc.from('mos_writing_settings').update({ default_profile_id: id, updated_by: actor, updated_at: new Date().toISOString() }).eq('id', true);
  if (u.error) throw fail('default profile save', u.error);
  return ok({ saved: true });
}

export const STUDIO_ACTIONS: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }> = {
  posts_add: { need: ['marketing', 'studio.make'], run: postsAdd },
  posts_import: { need: ['marketing', 'studio.make'], run: postsImport },
  post_delete: { need: ['marketing', 'studio.make'], run: postDelete },
  run_start: { need: ['marketing', 'studio.make'], run: runStart },
  run_cancel: { need: ['marketing', 'studio.make'], run: runCancel },
  type_update: { need: ['marketing', 'studio.make'], run: typeUpdate },
  type_merge: { need: ['marketing', 'studio.make'], run: typeMerge },
  profiles_build: { need: ['marketing', 'studio.make'], run: profilesBuild },
  profile_save: { need: ['marketing', 'studio.make'], run: profileSave },
  profile_samples: { need: ['marketing', 'studio.make'], run: profileSamples },
  profile_lifecycle: { need: ['marketing', 'studio.make'], run: profileLifecycle },
  profile_approve: { need: ['marketing', 'studio.approve'], run: profileApprove },
  card_create: { need: ['marketing', 'studio.make'], run: cardCreate },
  card_brief: { need: ['marketing', 'studio.make'], run: cardBrief },
  card_write: { need: ['marketing', 'studio.make'], run: cardWrite },
  card_words: { need: ['marketing', 'studio.make'], run: cardWords },
  card_archive: { need: ['marketing', 'studio.make'], run: cardArchive },
  card_send: { need: ['marketing', 'studio.make'], run: cardSend },
  card_approve: { need: ['marketing', 'studio.approve'], run: cardApprove },
  card_reopen: { need: ['marketing', 'studio.approve'], run: cardReopen },
  default_profile: { need: ['marketing', 'studio.brand'], run: defaultProfile },
  writer_switch: { need: ['technical', 'ai.manage'], run: writerSwitchSave },
};
