/**
 * What the Studio's endpoint can do for the designer. Each action names the one
 * permission it needs (designer.view / .make / .approve); the endpoint checks it
 * with the caller's own session before anything here runs. Long work never holds
 * this request: an action inserts a job and answers 202, the designer's worker
 * claims it, and the browser follows the rows through Realtime.
 *
 * Reads go straight from the browser through row security (designer.view). The
 * drawn pictures live in the private bucket studio-designer, shown through the
 * short signed links `design_urls` makes.
 */
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Need } from '../workspaceAccess.js';
import { studioDesigner } from '../../../config/runtimeBindings.js';
import { cleanDesignSettings, FORMAT_KEYS, type FormatKey } from '../../../src/lib/studioDesigner/core/index.js';
import { FILES_BUCKET } from '../filesBucket.js';
import { NOT_IN_PLAN } from '../../../src/lib/aiPlanText.js';
import { Refused, type StudioCtx, type StudioReply } from './actions.js';

const ok = (body: unknown, status = 200): StudioReply => ({ status, body });
const fail = (what: string, e: { message: string }): Error => new Error(`${what}: ${e.message}`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
const need = (v: unknown, name: string): string => {
  const id = uuid(v);
  if (!id) throw new Refused(400, 'bad_request', `${name} مطلوب.`, `${name} is required.`);
  return id;
};
const pgCode = (e: unknown) => (e as { code?: string }).code;
const now = () => new Date().toISOString();

export const DESIGNER_BUCKET = 'studio-designer';

async function designerSwitch(svc: SupabaseClient): Promise<{ is_enabled: boolean }> {
  const r = await svc.from('mos_design_settings').select('is_enabled').eq('id', true).maybeSingle();
  if (r.error) throw fail('designer settings read', r.error);
  if (!r.data) throw new Error('designer settings row is missing');
  return r.data as { is_enabled: boolean };
}

/**
 * Whether the company's plan offers image design (app_private.ai_feature_in_plan, read through
 * ai_worker_features_in_plan, service role only, migration 20261112500006). Before that function
 * reaches the company every feature counts as offered, and each job's own budget hold still says no.
 */
export async function designerInPlan(svc: SupabaseClient): Promise<boolean> {
  const r = await svc.rpc('ai_worker_features_in_plan', { p_features: ['image_design'] });
  if (r.error) {
    if (pgCode(r.error) === 'PGRST202' || pgCode(r.error) === '42883') return true;
    throw fail('plan read', r.error);
  }
  return (r.data as Record<string, unknown> | null)?.image_design === true;
}

export const notInPlan = () => new Refused(409, 'not_in_plan', NOT_IN_PLAN.ar, NOT_IN_PLAN.en);

/** Nothing is queued that nothing would run: the person is told now, not after a wait. */
async function requireDesignerOn(svc: SupabaseClient): Promise<void> {
  // Outside the plan no worker would take the job: refuse before it is queued (AI-23 r1, BW-1).
  if (!(await designerInPlan(svc))) throw notInPlan();
  if (!studioDesigner.activation.enabled || !(await designerSwitch(svc)).is_enabled) {
    throw new Refused(409, 'designer_off', 'المصمم غير مفعّل لهذه الشركة بعد. يفعّله مسؤول الذكاء الاصطناعي من الإعدادات.',
      'The designer is not switched on for this company yet. An AI manager switches it on in Settings.');
  }
}

type JobKind = 'design_read' | 'design_build' | 'design_samples' | 'design_make';

async function insertJob(svc: SupabaseClient, kind: JobKind, input: Record<string, unknown>, actor: string | null, designId: string | null = null): Promise<void> {
  const j = await svc.from('mos_design_jobs').insert({ kind, input, design_id: designId, requested_by_user_id: actor });
  if (!j.error) return;
  // The same work is already queued or running: that job will do it.
  if (pgCode(j.error) === '23505') return;
  throw fail('job enqueue', j.error);
}

/* ── the designs a profile learns from ───────────────────────────────────── */

async function examplesAdd({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  const ids = (Array.isArray(body.file_ids) ? body.file_ids : []).map(uuid).filter((x): x is string => Boolean(x)).slice(0, 100);
  if (!ids.length) throw new Refused(400, 'no_files', 'أضف صورة تصميم واحدة على الأقل.', 'Add at least one design image.');
  // Read under the caller's own session: only files the person may see can become examples.
  const f = await user.from('files').select('id, mime_type').in('id', ids);
  if (f.error) throw fail('files read', f.error);
  const images = ((f.data ?? []) as { id: string; mime_type: string }[]).filter((x) => /^image\/(jpeg|png|webp)$/.test(x.mime_type)).map((x) => x.id);
  if (!images.length) throw new Refused(422, 'not_images', 'الملفات ليست صور JPG أو PNG أو WebP.', 'Those files are not JPG, PNG or WebP images.');
  const platform = typeof body.platform === 'string' ? body.platform.trim().slice(0, 40) || null : null;
  const published = typeof body.published_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.published_on) ? body.published_on : null;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
  let added = 0;
  for (const id of images) {
    const r = await svc.from('mos_design_learn_examples').insert({ file_id: id, source: 'upload', platform, published_on: published, note, created_by_user_id: actor });
    if (!r.error) added += 1;
    // The same picture is already an example.
    else if (pgCode(r.error) !== '23505') throw fail('example add', r.error);
  }
  return ok({ added, skipped: ids.length - added });
}

/** The final images of the company's own content become examples, once each. */
async function examplesImport({ svc, actor }: StudioCtx): Promise<StudioReply> {
  const links = await svc.from('mos_asset_links').select('content_id, role, mos_assets(file_id, kind)').like('role', 'final%').order('created_at', { ascending: false }).limit(400);
  if (links.error) throw fail('content files read', links.error);
  const rows = (links.data ?? []) as unknown as { content_id: string | null; mos_assets: { file_id: string | null; kind: string } | null }[];
  const picks = rows.filter((r) => r.mos_assets?.file_id && r.mos_assets.kind === 'photo');
  let added = 0;
  for (const r of picks) {
    const ins = await svc.from('mos_design_learn_examples').insert({ file_id: r.mos_assets!.file_id, source: 'content', content_id: r.content_id, created_by_user_id: actor });
    if (!ins.error) added += 1;
    else if (pgCode(ins.error) !== '23505') throw fail('example import', ins.error);
  }
  return ok({ added, found: picks.length });
}

async function exampleDelete({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.id, 'id');
  const u = await svc.from('mos_design_learn_examples').update({ archived_at: now(), updated_at: now() }).eq('id', id).is('archived_at', null);
  if (u.error) throw fail('example delete', u.error);
  return ok({ deleted: true });
}

/* ── reading and the types ───────────────────────────────────────────────── */

async function runStart({ svc, actor }: StudioCtx): Promise<StudioReply> {
  await requireDesignerOn(svc);
  const n = await svc.from('mos_design_learn_examples').select('id', { count: 'exact', head: true }).is('archived_at', null);
  if (n.error) throw fail('examples count', n.error);
  if ((n.count ?? 0) < 3) throw new Refused(409, 'too_few_examples', 'أضف ثلاثة تصاميم على الأقل من تصاميم الشركة قبل القراءة.', 'Add at least three of the company\'s own designs before reading.');
  const r = await svc.from('mos_design_learn_runs').insert({ requested_by_user_id: actor }).select('id').single();
  if (r.error) {
    if (pgCode(r.error) === '23505') throw new Refused(409, 'run_active', 'هناك قراءة جارية بالفعل.', 'A reading is already running.');
    throw fail('run create', r.error);
  }
  const id = (r.data as { id: string }).id;
  await insertJob(svc, 'design_read', { run_id: id }, actor);
  return ok({ run_id: id }, 202);
}

async function runCancel({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.run_id, 'run_id');
  const u = await svc.from('mos_design_learn_runs').update({ status: 'cancelled', finished_at: now(), updated_at: now() }).eq('id', id).in('status', ['queued', 'reading']);
  if (u.error) throw fail('run cancel', u.error);
  const j = await svc.from('mos_design_jobs').update({ status: 'cancelled', finished_at: now(), updated_at: now() })
    .eq('kind', 'design_read').eq('input->>run_id', id).in('status', ['queued', 'running']);
  if (j.error) throw fail('job cancel', j.error);
  return ok({ cancelled: true });
}

async function typeUpdate({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.id, 'id');
  const patch: Record<string, unknown> = { updated_at: now() };
  if (typeof body.selected === 'boolean') patch.selected = body.selected;
  for (const k of ['name_ar', 'name_en'] as const) {
    if (typeof body[k] === 'string' && body[k].trim()) patch[k] = (body[k] as string).trim().slice(0, 120);
  }
  const u = await svc.from('mos_design_types').update(patch).eq('id', id);
  if (u.error) throw fail('type update', u.error);
  return ok({ saved: true });
}

/** Several types become one: their examples join the first, the others point at it. */
async function typeMerge({ svc, body }: StudioCtx): Promise<StudioReply> {
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(uuid).filter((x): x is string => Boolean(x));
  if (ids.length < 2) throw new Refused(400, 'merge_two', 'اختر نوعين على الأقل للدمج.', 'Pick at least two types to merge.');
  const t = await svc.from('mos_design_types').select('id, run_id, example_ids, merged_into').in('id', ids);
  if (t.error) throw fail('types read', t.error);
  const rows = (t.data ?? []) as { id: string; run_id: string; example_ids: string[]; merged_into: string | null }[];
  if (rows.length !== ids.length || new Set(rows.map((r) => r.run_id)).size !== 1 || rows.some((r) => r.merged_into)) {
    throw new Refused(409, 'merge_mismatch', 'تعذّر الدمج: الأنواع ليست من القراءة نفسها أو دُمجت من قبل.', 'Those types are not from the same reading, or one was merged already.');
  }
  const into = ids[0]!;
  const all = [...new Set(rows.flatMap((r) => r.example_ids))];
  const u = await svc.from('mos_design_types').update({ example_ids: all, examples: all.length, selected: true, updated_at: now() }).eq('id', into);
  if (u.error) throw fail('merge', u.error);
  const m = await svc.from('mos_design_types').update({ merged_into: into, selected: false, updated_at: now() }).in('id', ids.slice(1));
  if (m.error) throw fail('merge mark', m.error);
  return ok({ into });
}

/* ── profiles ────────────────────────────────────────────────────────────── */

async function requireProject(svc: SupabaseClient, id: string): Promise<void> {
  const m = await svc.from('models').select('id').eq('name', 'all_projects').maybeSingle();
  if (m.error) throw fail('projects model read', m.error);
  const model = (m.data as { id: string } | null)?.id;
  if (!model) throw new Error('the projects model is missing');
  const r = await svc.from('unified_records').select('id').eq('id', id).eq('model_id', model).maybeSingle();
  if (r.error) throw fail('project read', r.error);
  if (!r.data) throw new Refused(404, 'no_project', 'المشروع غير موجود.', 'That project was not found.');
}

async function profilesBuild({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireDesignerOn(svc);
  const runId = need(body.run_id, 'run_id'), projectId = need(body.project_id, 'project_id');
  await requireProject(svc, projectId);
  const t = await svc.from('mos_design_types').select('id, name_ar, name_en').eq('run_id', runId).eq('selected', true).is('merged_into', null);
  if (t.error) throw fail('types read', t.error);
  const types = (t.data ?? []) as { id: string; name_ar: string; name_en: string }[];
  if (!types.length) throw new Refused(409, 'none_selected', 'حدد نوعًا واحدًا على الأقل.', 'Tick at least one type.');
  let made = 0;
  for (const ty of types) {
    const p = await svc.from('mos_design_profiles').insert({ type_id: ty.id, name_ar: ty.name_ar, name_en: ty.name_en, sample_project_id: projectId, created_by_user_id: actor }).select('id').single();
    if (p.error) {
      // This type already has a live profile.
      if (pgCode(p.error) === '23505') continue;
      throw fail('profile create', p.error);
    }
    await insertJob(svc, 'design_build', { profile_id: (p.data as { id: string }).id }, actor);
    made += 1;
  }
  return ok({ made }, 202);
}

interface ProfileRow { id: string; status: string; current_version: number; approved_version: number | null; sample_project_id: string | null }

async function loadProfile(svc: SupabaseClient, id: string): Promise<ProfileRow> {
  const r = await svc.from('mos_design_profiles').select('id, status, current_version, approved_version, sample_project_id').eq('id', id).maybeSingle();
  if (r.error) throw fail('profile read', r.error);
  if (!r.data) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'That profile was not found.');
  return r.data as ProfileRow;
}

/** A person's change is a new version with its own samples; the profile's earlier versions stay as they were. */
async function profileSave({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const p = await loadProfile(svc, id);
  if (!['draft', 'approved'].includes(p.status)) throw new Refused(409, 'profile_busy', 'لا يمكن تعديل الملف الآن.', 'This profile cannot be changed right now.');
  if (body.expected_version !== p.current_version) throw new Refused(409, 'version_moved', 'تغيّر الملف منذ فتحته. أعد التحميل.', 'The profile changed since you opened it. Reload it.');
  const cur = await svc.from('mos_design_profile_versions').select('directions, summary_ar, summary_en, settings').eq('profile_id', id).eq('version', p.current_version).maybeSingle();
  if (cur.error) throw fail('version read', cur.error);
  const base = cur.data as { directions: unknown; summary_ar: string; summary_en: string; settings: unknown } | null;
  const version = p.current_version + 1;
  const ins = await svc.from('mos_design_profile_versions').insert({
    profile_id: id, version, settings: cleanDesignSettings(body.settings ?? base?.settings), directions: base?.directions ?? {},
    summary_ar: base?.summary_ar ?? '', summary_en: base?.summary_en ?? '', source: 'human', built_from: { edited_from: p.current_version },
    samples_status: 'queued', created_by_user_id: actor,
  });
  if (ins.error) {
    if (pgCode(ins.error) === '23505') throw new Refused(409, 'version_moved', 'تغيّر الملف منذ فتحته. أعد التحميل.', 'The profile changed since you opened it. Reload it.');
    throw fail('version save', ins.error);
  }
  const u = await svc.from('mos_design_profiles').update({ current_version: version, updated_at: now() }).eq('id', id).eq('current_version', p.current_version);
  if (u.error) throw fail('profile update', u.error);
  if (studioDesigner.activation.enabled && (await designerSwitch(svc)).is_enabled && await designerInPlan(svc)) {
    await insertJob(svc, 'design_samples', { profile_id: id, version, project_id: p.sample_project_id }, actor);
  } else {
    const n = await svc.from('mos_design_profile_versions').update({ samples_status: 'none' }).eq('profile_id', id).eq('version', version);
    if (n.error) throw fail('version mark', n.error);
  }
  return ok({ version });
}

async function profileSamples({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireDesignerOn(svc);
  const id = need(body.profile_id, 'profile_id');
  const p = await loadProfile(svc, id);
  const version = typeof body.version === 'number' ? body.version : p.current_version;
  const projectId = uuid(body.project_id) ?? p.sample_project_id;
  if (!projectId) throw new Refused(409, 'no_project', 'اختر مشروعًا للعينات.', 'Pick a project for the samples.');
  await requireProject(svc, projectId);
  if (projectId !== p.sample_project_id) {
    const s = await svc.from('mos_design_profiles').update({ sample_project_id: projectId, updated_at: now() }).eq('id', id);
    if (s.error) throw fail('sample project save', s.error);
  }
  const u = await svc.from('mos_design_profile_versions').update({ samples_status: 'queued', samples_error: null }).eq('profile_id', id).eq('version', version)
    .not('samples_status', 'in', '(queued,running)').select('version');
  if (u.error) throw fail('samples mark', u.error);
  if (!(u.data ?? []).length) return ok({ queued: false });
  await insertJob(svc, 'design_samples', { profile_id: id, version, project_id: projectId }, actor);
  return ok({ queued: true }, 202);
}

/** Approval needs drawn samples: nobody approves a profile they have not seen draw. */
async function profileApprove({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const p = await loadProfile(svc, id);
  const version = typeof body.version === 'number' ? body.version : p.current_version;
  if (!['draft', 'approved'].includes(p.status)) throw new Refused(409, 'profile_busy', 'لا يمكن اعتماد الملف الآن.', 'This profile cannot be approved right now.');
  const v = await svc.from('mos_design_profile_versions').select('samples_status').eq('profile_id', id).eq('version', version).maybeSingle();
  if (v.error) throw fail('version read', v.error);
  if ((v.data as { samples_status: string } | null)?.samples_status !== 'done') {
    throw new Refused(409, 'samples_needed', 'ارسم العينات واطّلع عليها قبل الاعتماد.', 'Draw the samples and look at them before approving.');
  }
  const u = await svc.from('mos_design_profiles').update({ status: 'approved', approved_version: version, approved_by_user_id: actor, approved_at: now(), updated_at: now() }).eq('id', id);
  if (u.error) throw fail('approve', u.error);
  return ok({ approved_version: version });
}

async function profileLifecycle({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.profile_id, 'profile_id');
  const p = await loadProfile(svc, id);
  const op = body.op;
  if (op === 'archive') {
    const u = await svc.from('mos_design_profiles').update({ status: 'archived', updated_at: now() }).eq('id', id).in('status', ['draft', 'approved', 'failed']);
    if (u.error) throw fail('archive', u.error);
    return ok({ status: 'archived' });
  }
  if (op === 'restore') {
    const u = await svc.from('mos_design_profiles').update({ status: p.approved_version ? 'approved' : p.current_version ? 'draft' : 'failed', updated_at: now() }).eq('id', id).eq('status', 'archived');
    if (u.error) {
      if (pgCode(u.error) === '23505') throw new Refused(409, 'type_taken', 'لهذا النوع ملف آخر قائم.', 'This type already has another live profile.');
      throw fail('restore', u.error);
    }
    return ok({ restored: true });
  }
  if (op === 'retry') {
    await requireDesignerOn(svc);
    if (p.status !== 'failed' || p.current_version) throw new Refused(409, 'not_failed', 'لا يحتاج الملف إلى إعادة.', 'This profile does not need a retry.');
    const u = await svc.from('mos_design_profiles').update({ status: 'building', error: null, updated_at: now() }).eq('id', id).eq('status', 'failed');
    if (u.error) throw fail('retry', u.error);
    await insertJob(svc, 'design_build', { profile_id: id }, actor);
    return ok({ status: 'building' }, 202);
  }
  throw new Refused(400, 'bad_request', 'عملية غير معروفة.', 'Unknown operation.');
}

/* ── designs ─────────────────────────────────────────────────────────────── */

interface DesignRow { id: string; step: string; renders: { format: FormatKey; path: string; width: number; height: number }[]; project_id: string; content_id: string | null }

async function loadDesign(svc: SupabaseClient, id: string): Promise<DesignRow> {
  const r = await svc.from('mos_designs').select('id, step, renders, project_id, content_id').eq('id', id).is('archived_at', null).maybeSingle();
  if (r.error) throw fail('design read', r.error);
  if (!r.data) throw new Refused(404, 'not_found', 'التصميم غير موجود.', 'That design was not found.');
  return r.data as DesignRow;
}

async function moveDesign(svc: SupabaseClient, id: string, from: string[], patch: Record<string, unknown>): Promise<void> {
  const u = await svc.from('mos_designs').update({ ...patch, updated_at: now() }).eq('id', id).in('step', from).select('id');
  if (u.error) throw fail('design update', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'design_moved', 'تغيّر التصميم منذ فتحته.', 'The design changed since you opened it.');
}

/** A design starts from words a person approved and a profile a person approved. */
async function designCreate({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const cardId = need(body.card_id, 'card_id'), profileId = need(body.profile_id, 'profile_id');
  const c = await svc.from('mos_writing_cards').select('project_id, purpose, step').eq('id', cardId).is('archived_at', null).maybeSingle();
  if (c.error) throw fail('card read', c.error);
  const card = c.data as { project_id: string; purpose: 'paid' | 'organic'; step: string } | null;
  if (!card || card.step !== 'approved') throw new Refused(409, 'words_not_approved', 'اختر كلمات معتمدة من الكاتب.', 'Pick words approved in the writer.');
  const p = await loadProfile(svc, profileId);
  if (p.status !== 'approved' || !p.approved_version) throw new Refused(409, 'profile_not_approved', 'اختر ملف تصميم معتمدًا.', 'Pick an approved design profile.');
  const asked = Array.isArray(body.formats) ? body.formats.filter((f): f is FormatKey => (FORMAT_KEYS as unknown[]).includes(f)) : [];
  const formats = asked.length ? [...new Set(asked)] : ['4x5', '9x16'];
  const r = await svc.from('mos_designs').insert({
    card_id: cardId, project_id: card.project_id, profile_id: profileId, profile_version: p.approved_version, purpose: body.purpose === 'organic' ? 'organic' : card.purpose,
    formats, created_by_user_id: actor,
  }).select('id').single();
  if (r.error) throw fail('design create', r.error);
  return ok({ id: (r.data as { id: string }).id });
}

async function designDraw({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireDesignerOn(svc);
  const id = need(body.design_id, 'design_id');
  await moveDesign(svc, id, ['brief', 'review'], { step: 'drawing', attention: null });
  await insertJob(svc, 'design_make', {}, actor, id);
  return ok({ step: 'drawing' }, 202);
}

async function designApprove({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.design_id, 'design_id');
  const d = await loadDesign(svc, id);
  if (!d.renders.length) throw new Refused(409, 'not_drawn', 'ارسم التصميم أولًا.', 'Draw the design first.');
  await moveDesign(svc, id, ['review'], { step: 'approved', approved_by_user_id: actor, approved_at: now() });
  return ok({ step: 'approved' });
}

async function designReopen({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.design_id, 'design_id');
  await moveDesign(svc, id, ['approved'], { step: 'review', approved_by_user_id: null, approved_at: null });
  return ok({ step: 'review' });
}

async function designArchive({ svc, body }: StudioCtx): Promise<StudioReply> {
  const id = need(body.design_id, 'design_id');
  const u = await svc.from('mos_designs').update({ archived_at: now(), updated_at: now() }).eq('id', id).neq('step', 'drawing').select('id');
  if (u.error) throw fail('design archive', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'design_moved', 'التصميم يُرسم الآن.', 'The design is being drawn right now.');
  return ok({ archived: true });
}

/**
 * An approved design's sizes go to a content item as its final files, through
 * app_marketing under the caller's own session, so the database applies its own
 * rules (the item must be at its design step).
 */
async function designSend({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  const id = need(body.design_id, 'design_id'), contentId = need(body.content_id, 'content_id');
  if (!actor) throw new Refused(403, 'no_user', 'حسابك غير مرتبط بمستخدم في التطبيق.', 'Your account has no app user.');
  const d = await loadDesign(svc, id);
  if (d.step !== 'approved' || !d.renders.length) throw new Refused(409, 'not_approved', 'اعتمد التصميم أولًا.', 'Approve the design first.');
  const c = await user.from('mos_content').select('id').eq('id', contentId).maybeSingle();
  if (c.error) throw fail('content read', c.error);
  if (!c.data) throw new Refused(404, 'not_found', 'المحتوى غير متاح.', 'That content is not available.');
  const attached: string[] = [];
  for (const r of d.renders) {
    const got = await svc.storage.from(DESIGNER_BUCKET).download(r.path);
    if (got.error || !got.data) throw new Error(`design picture ${r.path} read failed: ${got.error?.message ?? 'no data'}`);
    const bytes = Buffer.from(await got.data.arrayBuffer());
    const fileId = randomUUID();
    const path = `studio-designer/${id}/${fileId}-${r.format}.jpg`;
    const up = await svc.storage.from(FILES_BUCKET).upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw fail('final file store', up.error);
    const f = await svc.from('files').insert({
      id: fileId, uploaded_by_user_id: actor, original_name: `design-${r.format}.jpg`, mime_type: 'image/jpeg', size_bytes: bytes.length,
      storage_bucket: FILES_BUCKET, storage_path: path, kind: 'image', width_px: r.width, height_px: r.height,
    });
    if (f.error) {
      // The stored bytes would belong to nothing.
      const rm = await svc.storage.from(FILES_BUCKET).remove([path]);
      if (rm.error) console.error(`[marketing-studio] orphan ${path} not removed: ${rm.error.message}`);
      throw fail('final file row', f.error);
    }
    const a = await user.rpc('app_marketing', { p_action: 'asset_attach', p_payload: { id: contentId, file_id: fileId, role: 'final' } });
    if (a.error) throw new Refused(409, 'content_refused', a.error.message, a.error.message, { attached });
    attached.push(fileId);
  }
  const u = await svc.from('mos_designs').update({ content_id: contentId, updated_at: now() }).eq('id', id);
  if (u.error) throw fail('design link', u.error);
  return ok({ content_id: contentId, files: attached });
}

/** Short signed links to the designer's own pictures and to the example designs. */
async function designUrls({ svc, body }: StudioCtx): Promise<StudioReply> {
  const paths = (Array.isArray(body.paths) ? body.paths : []).filter((p): p is string => typeof p === 'string' && /^[a-z]+\/[A-Za-z0-9/_.-]+\.(jpg|png)$/.test(p) && !p.includes('..')).slice(0, 60);
  const exampleIds = (Array.isArray(body.example_file_ids) ? body.example_file_ids : []).map(uuid).filter((x): x is string => Boolean(x)).slice(0, 200);
  const urls: Record<string, string> = {};
  if (paths.length) {
    const s = await svc.storage.from(DESIGNER_BUCKET).createSignedUrls(paths, 600);
    if (s.error) throw fail('sign pictures', s.error);
    for (const x of s.data ?? []) if (x.path && x.signedUrl) urls[x.path] = x.signedUrl;
  }
  if (exampleIds.length) {
    // Only files that are examples: this never signs any other file.
    const e = await svc.from('mos_design_learn_examples').select('file_id, files(storage_bucket, storage_path)').in('file_id', exampleIds).is('archived_at', null);
    if (e.error) throw fail('examples read', e.error);
    const byBucket = new Map<string, { fileId: string; path: string }[]>();
    for (const r of (e.data ?? []) as unknown as { file_id: string; files: { storage_bucket: string; storage_path: string } | null }[]) {
      if (!r.files) continue;
      byBucket.set(r.files.storage_bucket, [...(byBucket.get(r.files.storage_bucket) ?? []), { fileId: r.file_id, path: r.files.storage_path }]);
    }
    for (const [bucket, items] of byBucket) {
      const s = await svc.storage.from(bucket).createSignedUrls(items.map((i) => i.path), 600);
      if (s.error) throw fail('sign examples', s.error);
      (s.data ?? []).forEach((x, i) => { if (x.signedUrl) urls[`file:${items[i]!.fileId}`] = x.signedUrl; });
    }
  }
  return ok({ urls });
}

/** The gear's plan read: whether the plan offers image design at all. */
async function designerPlan({ svc }: StudioCtx): Promise<StudioReply> {
  return ok({ in_plan: await designerInPlan(svc) });
}

async function designerSwitchSave({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  // Switching off is always allowed; switching on only while the plan offers the designer.
  if ((body.is_enabled === true || body.picture_edits_enabled === true) && !(await designerInPlan(svc))) throw notInPlan();
  const patch: Record<string, unknown> = { updated_by: actor, updated_at: now() };
  if (typeof body.is_enabled === 'boolean') patch.is_enabled = body.is_enabled;
  if (typeof body.picture_edits_enabled === 'boolean') patch.picture_edits_enabled = body.picture_edits_enabled;
  const u = await svc.from('mos_design_settings').update(patch).eq('id', true);
  if (u.error) throw fail('designer settings save', u.error);
  return ok({ saved: true });
}

export const DESIGN_ACTIONS: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }> = {
  design_examples_add: { need: ['marketing', 'designer.make'], run: examplesAdd },
  design_examples_import: { need: ['marketing', 'designer.make'], run: examplesImport },
  design_example_delete: { need: ['marketing', 'designer.make'], run: exampleDelete },
  design_run_start: { need: ['marketing', 'designer.make'], run: runStart },
  design_run_cancel: { need: ['marketing', 'designer.make'], run: runCancel },
  design_type_update: { need: ['marketing', 'designer.make'], run: typeUpdate },
  design_type_merge: { need: ['marketing', 'designer.make'], run: typeMerge },
  design_profiles_build: { need: ['marketing', 'designer.make'], run: profilesBuild },
  design_profile_save: { need: ['marketing', 'designer.make'], run: profileSave },
  design_profile_samples: { need: ['marketing', 'designer.make'], run: profileSamples },
  design_profile_lifecycle: { need: ['marketing', 'designer.make'], run: profileLifecycle },
  design_profile_approve: { need: ['marketing', 'designer.approve'], run: profileApprove },
  design_create: { need: ['marketing', 'designer.make'], run: designCreate },
  design_draw: { need: ['marketing', 'designer.make'], run: designDraw },
  design_archive: { need: ['marketing', 'designer.make'], run: designArchive },
  design_send: { need: ['marketing', 'designer.make'], run: designSend },
  design_approve: { need: ['marketing', 'designer.approve'], run: designApprove },
  design_reopen: { need: ['marketing', 'designer.approve'], run: designReopen },
  design_urls: { need: ['marketing', 'designer.view'], run: designUrls },
  designer_plan: { need: ['marketing', 'designer.view'], run: designerPlan },
  designer_switch: { need: ['technical', 'ai.manage'], run: designerSwitchSave },
};
