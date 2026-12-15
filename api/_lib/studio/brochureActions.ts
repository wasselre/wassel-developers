/**
 * What the Studio's endpoint can do for the brochure designer (plan AI-24, ported from the source system's
 * api/_lib/marketing/brochures.ts through scripts/product/neutralize.mjs). These actions only read rows, sign
 * links and queue jobs; the AI worker's brochures lane does the work (worker/src/brochures/).
 *
 * Each action names the one permission it needs; the endpoint checks it with the caller's own session before
 * anything here runs:
 * - studio.brochure_make: the library, readings, profiles, making and cancelling brochures;
 * - studio.brochure_release: approving a profile, releasing a made brochure to be sent and stopping it.
 * Nothing is queued while config/studio-brochures.json activation.enabled is false, while the company's switch
 * (mos_brochure_settings.is_enabled) is off, or while the plan does not offer brochure_design: the person is
 * told now, not after a wait. Only brochure_overview and brochure_status answer while it is off, to say so.
 * A brochure (or a profile's sample) is refused at request time while the company profile has no contact
 * line, because its back cover would have none and it could never be sent.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Need } from '../workspaceAccess.js';
import { studioBrochures } from '../../../config/runtimeBindings.js';
import { FILES_BUCKET } from '../filesBucket.js';
import { Refused, contentTarget, type StudioCtx, type StudioReply } from './actions.js';
import { notInPlan } from './designActions.js';

const ok = (body: unknown, status = 200): StudioReply => ({ status, body });
const fail = (what: string, e: { message: string }): Error => new Error(`${what}: ${e.message}`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
const need = (v: unknown, name: string): string => {
  const id = uuid(v);
  if (!id) throw new Refused(400, 'bad_request', `${name} مطلوب.`, `${name} is required.`);
  return id;
};
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const pgCode = (e: unknown) => (e as { code?: string }).code;
const now = () => new Date().toISOString();

export const LIBRARY_BUCKET = 'brochure-library';
/** The oldest designer whose brochures may be sent (worker/src/brochures/make.ts MAKER_VERSION). */
export const MIN_SENDABLE_MAKER = 1;

type JobKind = 'brochure_ingest' | 'brochure_read' | 'brochure_profile' | 'brochure_make';

const MAKE: Need = ['marketing', 'studio.brochure_make'];
const RELEASE: Need = ['marketing', 'studio.brochure_release'];

// The worker's own words (`error`) stay in the database for support; the page gets the reason kind only.
const SOURCE_COLS = 'id, file_id, company_label, project_name, status, error_kind, pages, orientation, digested_at, created_at';
const RUN_COLS = 'id, label, source_ids, budget_usd, max_pages_per_brochure, status, stage, progress, cost_usd, error_kind, created_at, updated_at, finished_at';
const PROFILE_COLS = 'id, profile_no, run_id, writing_type_id, name_ar, name_en, summary_ar, summary_en, status, error_kind, current_version, approved_version, sample_project_id, approved_at, created_at, updated_at';
const BROCHURE_COLS = 'id, brochure_no, project_id, profile_id, profile_version, orientation, language, is_sample, note, status, stage, progress, pages, issues, pdf_file_id, error_kind, released_at, released_by_user_id, plan, created_at, updated_at, finished_at';

/** The company's switch. */
async function brochureSwitch(svc: SupabaseClient): Promise<boolean> {
  const r = await svc.from('mos_brochure_settings').select('is_enabled').eq('id', true).maybeSingle();
  if (r.error) throw fail('brochure settings read', r.error);
  return (r.data as { is_enabled?: boolean } | null)?.is_enabled === true;
}

/** Whether the plan offers brochure design (ai_worker_features_in_plan, 20261112500006). */
export async function brochuresInPlan(svc: SupabaseClient): Promise<boolean> {
  const r = await svc.rpc('ai_worker_features_in_plan', { p_features: ['brochure_design'] });
  if (r.error) {
    if (pgCode(r.error) === 'PGRST202' || pgCode(r.error) === '42883') return true;
    throw fail('plan read', r.error);
  }
  return (r.data as Record<string, unknown> | null)?.brochure_design === true;
}

/** The company profile's contact lines the back cover prints (worker/src/brochures/make.ts backCover). */
export async function hasContactLines(svc: SupabaseClient): Promise<boolean> {
  const r = await svc.rpc('app_company_profile_public');
  if (r.error) {
    if (pgCode(r.error) === 'PGRST202' || pgCode(r.error) === '42883') return false;
    throw fail('company profile read', r.error);
  }
  const p = (r.data ?? {}) as Record<string, unknown>;
  return ['support_phone', 'support_email', 'address_ar'].some((k) => typeof p[k] === 'string' && (p[k] as string).trim() !== '');
}

export const noContact = () => new Refused(409, 'no_contact',
  'أضف هاتف الشركة أو بريدها أو عنوانها في «ملف الشركة» (الإعدادات) أولًا؛ فالغلاف الأخير للبروشور يطبعها، ولا يُرسل بروشور بدونها.',
  'Add the company\'s phone, email or address in the Company profile (Settings) first: a brochure\'s back cover prints them, and none is sent without them.');

/** The reading's budget arrives in riyals, what the company pays; the worker's guard counts the provider's dollars. */
export async function budgetUsdOf(svc: SupabaseClient, sar: number): Promise<{ usd: number; maxSar: number }> {
  const r = await svc.from('app_ai_billing_settings').select('usd_to_sar, margin_pct').eq('id', true).maybeSingle();
  if (r.error && !['42P01', 'PGRST205'].includes(pgCode(r.error) ?? '')) throw fail('AI billing read', r.error);
  const row = (r.data ?? null) as { usd_to_sar?: number | string; margin_pct?: number | string } | null;
  const rate = Number(row?.usd_to_sar ?? 3.75) > 0 ? Number(row?.usd_to_sar ?? 3.75) : 3.75;
  const margin = Number(row?.margin_pct ?? 0) >= 0 ? Number(row?.margin_pct ?? 0) : 0;
  const perUsd = rate * (1 + margin / 100);
  return { usd: Math.round((sar / perUsd) * 100) / 100, maxSar: Math.floor(200 * perUsd) };
}

export const brochuresOff = () => new Refused(409, 'brochures_off', 'مصمم البروشورات غير مفعّل لهذه الشركة بعد.', 'The brochure designer is not switched on for this company yet.');

/** The capability first: while it is off, no action but the overview does anything. */
function requireCapability(): void {
  if (!studioBrochures.activation.enabled) throw brochuresOff();
}

/** Before anything is queued: the capability, the plan and the company's switch. */
async function requireQueueing(svc: SupabaseClient): Promise<void> {
  requireCapability();
  if (!(await brochuresInPlan(svc))) throw notInPlan();
  if (!(await brochureSwitch(svc))) throw brochuresOff();
}

async function insertJob(svc: SupabaseClient, kind: JobKind, input: Record<string, unknown>, actor: string | null): Promise<void> {
  const j = await svc.from('mos_brochure_jobs').insert({ kind, input, requested_by_user_id: actor });
  if (!j.error) return;
  // The same work is already queued or running: that job will do it.
  if (pgCode(j.error) === '23505') return;
  if (/brochure_not_in_plan/.test(j.error.message)) throw notInPlan();
  throw fail('job enqueue', j.error);
}

async function signPaths(svc: SupabaseClient, bucket: string, paths: string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 100) {
    const r = await svc.storage.from(bucket).createSignedUrls(list.slice(i, i + 100), 900);
    if (r.error) throw fail('signing', r.error);
    for (const x of r.data ?? []) if (x.signedUrl && x.path) out[x.path] = x.signedUrl;
  }
  return out;
}

type BrochureRow = { id: string; status: string; pages: { path?: string }[] | null; plan: { maker?: number } | null; issues: { kind?: string }[] | null; pdf_file_id: string | null; released_at: string | null };
/** Why a made brochure may not be sent: an old designer, or a back cover without the company's contact lines. */
export function blockedOf(b: Pick<BrochureRow, 'plan' | 'issues'>): 'old_maker' | 'no_contact' | null {
  if (!(Number(b.plan?.maker) >= MIN_SENDABLE_MAKER)) return 'old_maker';
  return (b.issues ?? []).some((i) => i?.kind === 'no_contact') ? 'no_contact' : null;
}
const view = <T extends BrochureRow>(b: T) => ({ ...b, blocked: b.status === 'ready' ? blockedOf(b) : null });

/* ── overview ─────────────────────────────────────────────────────────── */

/** Whether the designer can work now: shown to everyone who opens the page, release-only people included. */
async function status({ svc }: StudioCtx): Promise<StudioReply> {
  if (!studioBrochures.activation.enabled) return ok({ enabled: false, in_plan: null, switched_on: false });
  const [inPlan, on] = await Promise.all([brochuresInPlan(svc), brochureSwitch(svc)]);
  return ok({ enabled: true, in_plan: inPlan, switched_on: on });
}

async function overview({ svc, user, body }: StudioCtx): Promise<StudioReply> {
  if (!studioBrochures.activation.enabled) return ok({ enabled: false, in_plan: null, switched_on: false, has_contact: false, budget_max_sar: null, sources: [], runs: [], profiles: [], brochures: [], covers: {} });
  // Styles and brochures belong to marketing clients: only those the caller sees, or the one chosen among them
  // (docs/marketing/clients.md). The learning library is the company's own and stays whole.
  const clients = await shownClients(user, body.client_id);
  const [inPlan, on, contact, budget, sources, runs, profiles, brochures] = await Promise.all([
    brochuresInPlan(svc), brochureSwitch(svc), hasContactLines(svc), budgetUsdOf(svc, 0),
    svc.from('mos_brochure_sources').select(SOURCE_COLS).neq('status', 'archived').order('created_at', { ascending: false }).limit(200),
    svc.from('mos_brochure_learn_runs').select(RUN_COLS).order('created_at', { ascending: false }).limit(10),
    svc.from('mos_brochure_profiles').select(PROFILE_COLS).neq('status', 'archived').in('mkt_client_id', clients).order('profile_no'),
    svc.from('mos_brochures').select(BROCHURE_COLS).in('mkt_client_id', clients).order('created_at', { ascending: false }).limit(60),
  ]);
  for (const [what, r] of [['library', sources], ['runs', runs], ['profiles', profiles], ['brochures', brochures]] as const) if (r.error) throw fail(`brochure ${what} read`, r.error);
  const rows = (brochures.data ?? []) as unknown as BrochureRow[];
  const covers = await signPaths(svc, FILES_BUCKET, rows.map((b) => (Array.isArray(b.pages) && b.pages[0]?.path) || ''));
  return ok({ enabled: true, in_plan: inPlan, switched_on: on, has_contact: contact, budget_max_sar: budget.maxSar, sources: sources.data, runs: runs.data, profiles: profiles.data, brochures: rows.map(view), covers });
}

/** The marketing clients whose rows the caller may be shown: those they see, narrowed to the chosen one. */
export async function shownClients(user: SupabaseClient, chosen: unknown): Promise<string[]> {
  const r = await user.rpc('app_mkt_my_clients');
  if (r.error) throw fail('clients read', r.error);
  const seen = (r.data ?? []) as string[];
  if (typeof chosen !== 'string' || !chosen) return seen;
  if (!seen.includes(chosen)) throw new Refused(403, 'mkt_client_denied', 'لست مكلّفًا بهذا العميل.', 'You are not assigned to this client.');
  return [chosen];
}

/* ── the library ──────────────────────────────────────────────────────── */

async function libraryAdd({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireQueueing(svc);
  const ids = (Array.isArray(body.file_ids) ? body.file_ids : []).map(uuid).filter((x): x is string => Boolean(x)).slice(0, 40);
  if (!ids.length) throw new Refused(400, 'no_files', 'أضف ملف بروشور واحدًا على الأقل.', 'Add at least one brochure file.');
  // Read under the caller's own session: only files the person may see join the library.
  const f = await user.from('files').select('id, mime_type').in('id', ids);
  if (f.error) throw fail('files read', f.error);
  const pdfs = ((f.data ?? []) as { id: string; mime_type: string }[]).filter((x) => x.mime_type === 'application/pdf').map((x) => x.id);
  if (!pdfs.length) throw new Refused(422, 'not_pdf', 'الملفات ليست ملفات PDF.', 'Those files are not PDFs.');
  const label = text(body.company_label, 120);
  const project = text(body.project_name, 160);
  let added = 0;
  for (const id of pdfs) {
    const r = await svc.from('mos_brochure_sources').insert({ file_id: id, company_label: label, project_name: project, created_by_user_id: actor }).select('id').single();
    if (r.error) {
      if (pgCode(r.error) === '23505') continue;
      throw fail('library add', r.error);
    }
    await insertJob(svc, 'brochure_ingest', { source_id: (r.data as { id: string }).id }, actor);
    added += 1;
  }
  return ok({ added, skipped: ids.length - added }, 202);
}

async function libraryArchive({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.id, 'id');
  const u = await svc.from('mos_brochure_sources').update({ status: 'archived', updated_at: now() }).eq('id', id);
  if (u.error) throw fail('library archive', u.error);
  return ok({ archived: true });
}

/* ── readings ─────────────────────────────────────────────────────────── */

async function runStart({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireQueueing(svc);
  const ids = [...new Set((Array.isArray(body.source_ids) ? body.source_ids : []).map(uuid).filter((x): x is string => Boolean(x)))].slice(0, 40);
  if (ids.length < 2) throw new Refused(400, 'too_few', 'اختر بروشورين على الأقل لقراءتهما.', 'Choose at least two brochures to read.');
  const ready = await svc.from('mos_brochure_sources').select('id').in('id', ids).eq('status', 'ready');
  if (ready.error) throw fail('library read', ready.error);
  if ((ready.data ?? []).length !== ids.length) throw new Refused(409, 'not_ready', 'بعض البروشورات لم تُجهَّز صفحاتها بعد.', 'Some brochures have not had their pages prepared yet.');
  const sar = Number(body.budget_sar);
  const { usd: budget, maxSar } = await budgetUsdOf(svc, Number.isFinite(sar) ? sar : 0);
  if (!Number.isFinite(sar) || sar <= 0 || budget <= 0 || budget > 200) {
    throw new Refused(400, 'budget', `حدد ميزانية القراءة بالريال (حتى ${maxSar.toLocaleString('en-US')} ريال).`, `Set the reading's budget in riyals (up to ${maxSar.toLocaleString('en-US')} SAR).`);
  }
  const ins = await svc.from('mos_brochure_learn_runs').insert({ label: text(body.label, 120), source_ids: ids, budget_usd: budget, requested_by_user_id: actor }).select('id').single();
  if (ins.error) throw fail('reading create', ins.error);
  const id = (ins.data as { id: string }).id;
  await insertJob(svc, 'brochure_read', { run_id: id }, actor);
  return ok({ run_id: id }, 202);
}

async function runGet({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.run_id, 'run_id');
  const [r, t] = await Promise.all([
    svc.from('mos_brochure_learn_runs').select(RUN_COLS).eq('id', id).maybeSingle(),
    svc.from('mos_brochure_types').select('id, kind, key, name_ar, name_en, definition_ar, definition_en, member_count, sort').eq('run_id', id).order('kind').order('sort'),
  ]);
  if (r.error) throw fail('reading read', r.error);
  if (t.error) throw fail('types read', t.error);
  if (!r.data) throw new Refused(404, 'not_found', 'القراءة غير موجودة.', 'Reading not found.');
  return ok({ run: r.data, types: t.data });
}

async function runCancel({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.run_id, 'run_id');
  const u = await svc.from('mos_brochure_learn_runs').update({ status: 'cancelled', updated_at: now() }).eq('id', id).in('status', ['queued', 'reading']);
  if (u.error) throw fail('reading cancel', u.error);
  const j = await svc.from('mos_brochure_jobs').update({ status: 'cancelled', finished_at: now(), updated_at: now() }).eq('kind', 'brochure_read').eq('input->>run_id', id).in('status', ['queued', 'running']);
  if (j.error) throw fail('job cancel', j.error);
  return ok({ cancelled: true });
}

/* ── profiles ─────────────────────────────────────────────────────────── */

async function profileBuild({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireQueueing(svc);
  const runId = need(body.run_id, 'run_id');
  const typeId = need(body.writing_type_id, 'writing_type_id');
  const projectId = uuid(body.project_id);
  // The profile's sample is a brochure: it needs the company's contact lines too.
  if (projectId && !(await hasContactLines(svc))) throw noContact();
  const t = await svc.from('mos_brochure_types').select('id, kind, name_ar, name_en').eq('id', typeId).eq('run_id', runId).maybeSingle();
  if (t.error) throw fail('type read', t.error);
  const type = t.data as { kind: string; name_ar: string; name_en: string } | null;
  if (!type || type.kind !== 'writing') throw new Refused(404, 'not_found', 'نوع الكتابة غير موجود.', 'Writing type not found.');
  const live = await svc.from('mos_brochure_profiles').select('id').eq('writing_type_id', typeId).in('status', ['building', 'draft', 'approved']).limit(1);
  if (live.error) throw fail('profiles read', live.error);
  if ((live.data ?? []).length) throw new Refused(409, 'exists', 'يوجد ملف لهذا النوع بالفعل.', 'A profile for this type already exists.');
  const ins = await svc.from('mos_brochure_profiles').insert({ run_id: runId, writing_type_id: typeId, name_ar: type.name_ar, name_en: type.name_en, sample_project_id: projectId, created_by_user_id: actor }).select('id').single();
  if (ins.error) throw fail('profile create', ins.error);
  const id = (ins.data as { id: string }).id;
  await insertJob(svc, 'brochure_profile', { profile_id: id }, actor);
  return ok({ profile_id: id }, 202);
}

async function profileGet({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.profile_id, 'profile_id');
  const [p, v, b] = await Promise.all([
    svc.from('mos_brochure_profiles').select(PROFILE_COLS).eq('id', id).maybeSingle(),
    svc.from('mos_brochure_profile_versions').select('version, spec, source, note, created_at').eq('profile_id', id).order('version', { ascending: false }).limit(20),
    svc.from('mos_brochures').select(BROCHURE_COLS).eq('profile_id', id).order('created_at', { ascending: false }).limit(12),
  ]);
  for (const r of [p, v, b]) if (r.error) throw fail('profile read', r.error);
  if (!p.data) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'Profile not found.');
  return ok({ profile: p.data, versions: v.data, brochures: ((b.data ?? []) as unknown as BrochureRow[]).map(view) });
}

async function profileSave({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.profile_id, 'profile_id');
  const spec = body.spec;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || JSON.stringify(spec).length > 200_000) throw new Refused(400, 'bad_spec', 'إعدادات الملف غير صالحة.', 'The profile\'s settings are not valid.');
  const p = await svc.from('mos_brochure_profiles').select('id, status, current_version').eq('id', id).maybeSingle();
  if (p.error) throw fail('profile read', p.error);
  const prof = p.data as { status: string; current_version: number | null } | null;
  if (!prof) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'Profile not found.');
  if (prof.status === 'building') throw new Refused(409, 'building', 'الملف ما زال يُبنى.', 'The profile is still being built.');
  if ((prof.current_version ?? 0) !== Number(body.expected_version ?? -1)) throw new Refused(409, 'version_mismatch', 'حُفظت نسخة أخرى للتو؛ أعد التحميل.', 'Another version was just saved; reload.');
  const version = (prof.current_version ?? 0) + 1;
  const ins = await svc.from('mos_brochure_profile_versions').insert({ profile_id: id, version, spec, source: 'human', note: text(body.note, 300), created_by_user_id: actor });
  if (ins.error) {
    if (pgCode(ins.error) === '23505') throw new Refused(409, 'version_mismatch', 'حُفظت نسخة أخرى للتو؛ أعد التحميل.', 'Another version was just saved; reload.');
    throw fail('profile version write', ins.error);
  }
  const u = await svc.from('mos_brochure_profiles').update({ current_version: version, status: prof.status === 'approved' ? 'draft' : prof.status, updated_at: now() }).eq('id', id);
  if (u.error) throw fail('profile update', u.error);
  return ok({ version });
}

/** Archive or restore (studio.brochure_make). */
async function profileArchive({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.profile_id, 'profile_id');
  const restore = body.restore === true;
  const u = await svc.from('mos_brochure_profiles').update({ status: restore ? 'draft' : 'archived', updated_at: now() }).eq('id', id).in('status', restore ? ['archived'] : ['draft', 'approved', 'failed']);
  if (u.error) throw fail('profile archive', u.error);
  return ok({ archived: !restore });
}

/** Approving a profile is a release decision (studio.brochure_release): only once a brochure of that version is made. */
async function profileApprove({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.profile_id, 'profile_id');
  const p = await svc.from('mos_brochure_profiles').select('status, current_version').eq('id', id).maybeSingle();
  if (p.error) throw fail('profile read', p.error);
  const prof = p.data as { status: string; current_version: number | null } | null;
  if (!prof) throw new Refused(404, 'not_found', 'الملف غير موجود.', 'Profile not found.');
  if (!prof.current_version || prof.status === 'building') throw new Refused(409, 'not_ready', 'الملف لم يكتمل بعد.', 'The profile is not ready yet.');
  const made = await svc.from('mos_brochures').select('id').eq('profile_id', id).eq('profile_version', prof.current_version).eq('status', 'ready').limit(1);
  if (made.error) throw fail('brochures read', made.error);
  if (!(made.data ?? []).length) throw new Refused(409, 'no_sample', 'اعتمد بعد أن يُصنع بروشور من هذه النسخة.', 'Approve once a brochure of this version is made.');
  const u = await svc.from('mos_brochure_profiles').update({ status: 'approved', approved_version: prof.current_version, approved_by_user_id: actor, approved_at: now(), error: null, error_kind: null, updated_at: now() })
    .eq('id', id).eq('current_version', prof.current_version).select('id');
  if (u.error) throw fail('profile approve', u.error);
  if (!(u.data ?? []).length) throw new Refused(409, 'version_mismatch', 'حُفظت نسخة أخرى للتو؛ أعد التحميل.', 'Another version was just saved; reload.');
  return ok({ approved: true });
}

/* ── brochures ────────────────────────────────────────────────────────── */

async function brochureGet({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.brochure_id, 'brochure_id');
  const r = await svc.from('mos_brochures').select(BROCHURE_COLS).eq('id', id).maybeSingle();
  if (r.error) throw fail('brochure read', r.error);
  if (!r.data) throw new Refused(404, 'not_found', 'البروشور غير موجود.', 'Brochure not found.');
  const b = r.data as unknown as BrochureRow;
  const previews = await signPaths(svc, FILES_BUCKET, (b.pages ?? []).map((p) => p.path ?? ''));
  let pdf: string | null = null;
  if (b.pdf_file_id) {
    const f = await svc.from('files').select('storage_path, archived_at').eq('id', b.pdf_file_id).maybeSingle();
    if (f.error) throw fail('pdf read', f.error);
    const file = f.data as { storage_path: string; archived_at: string | null } | null;
    if (file && !file.archived_at) pdf = (await signPaths(svc, FILES_BUCKET, [file.storage_path]))[file.storage_path] ?? null;
  }
  return ok({ brochure: view(b), previews, pdf_url: pdf });
}

async function brochureMake({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  await requireQueueing(svc);
  if (!actor) throw new Refused(403, 'no_user', 'حسابك غير مرتبط بمستخدم في التطبيق.', 'Your account has no app user.');
  const project = need(body.project_id, 'project_id');
  // With none chosen, the project's client's own default style (app_private.mkt_client_style), never another client's.
  const profileId = uuid(body.profile_id) ?? (await contentTarget(user, project))?.brochure ?? null;
  if (profileId) {
    const p = await svc.from('mos_brochure_profiles').select('status, current_version').eq('id', profileId).maybeSingle();
    if (p.error) throw fail('profile read', p.error);
    const prof = p.data as { status: string; current_version: number | null } | null;
    if (!prof || !prof.current_version || !['draft', 'approved'].includes(prof.status)) throw new Refused(409, 'profile_not_ready', 'هذا الملف غير جاهز.', 'This profile is not ready.');
  }
  if (!(await hasContactLines(svc))) throw noContact();
  const busy = () => new Refused(409, 'busy', 'يُصنع بروشور لهذا المشروع الآن؛ انتظر حتى يكتمل.', 'A brochure for this project is being made; wait for it to finish.');
  const ins = await svc.from('mos_brochures').insert({
    project_id: project, profile_id: profileId, orientation: body.orientation === 'landscape' ? 'landscape' : 'portrait',
    language: body.language === 'ar_en' ? 'ar_en' : 'ar', note: text(body.note, 600), requested_by_user_id: actor,
  }).select('id').single();
  if (ins.error) {
    if (pgCode(ins.error) === '23505') throw busy();
    throw fail('brochure create', ins.error);
  }
  const id = (ins.data as { id: string }).id;
  try {
    await insertJob(svc, 'brochure_make', { brochure_id: id }, actor);
  } catch (e) {
    // Nothing would make it: the row says why instead of waiting forever.
    const kind = e instanceof Refused && e.code === 'not_in_plan' ? 'not_in_plan' : 'other';
    const u = await svc.from('mos_brochures').update({ status: 'failed', error: e instanceof Error ? e.message.slice(0, 500) : 'not queued', error_kind: kind, updated_at: now() }).eq('id', id);
    if (u.error) console.error(`[brochures] could not mark brochure ${id} failed: ${u.error.message}`);
    throw e;
  }
  return ok({ brochure_id: id }, 202);
}

async function brochureCancel({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.brochure_id, 'brochure_id');
  const u = await svc.from('mos_brochures').update({ status: 'cancelled', updated_at: now() }).eq('id', id).in('status', ['queued', 'running']).select('id');
  if (u.error) throw fail('brochure cancel', u.error);
  const j = await svc.from('mos_brochure_jobs').update({ status: 'cancelled', finished_at: now(), updated_at: now() }).eq('kind', 'brochure_make').eq('input->>brochure_id', id).in('status', ['queued', 'running']);
  if (j.error) throw fail('job cancel', j.error);
  return ok({ cancelled: (u.data ?? []).length > 0 });
}

/** The ones that wait for a person holding studio.brochure_release. */
async function brochureWaiting({ svc }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const r = await svc.from('mos_brochures').select(BROCHURE_COLS).eq('status', 'ready').eq('is_sample', false).is('released_at', null).not('pdf_file_id', 'is', null)
    .order('finished_at', { ascending: false }).limit(100);
  if (r.error) throw fail('brochures read', r.error);
  const rows = (r.data ?? []) as unknown as BrochureRow[];
  const covers = await signPaths(svc, FILES_BUCKET, rows.map((b) => (Array.isArray(b.pages) && b.pages[0]?.path) || ''));
  return ok({ brochures: rows.map(view), covers });
}

const RELEASE_REFUSALS: Record<string, Refused> = {
  not_found: new Refused(404, 'not_found', 'البروشور غير موجود.', 'Brochure not found.'),
  not_ready: new Refused(409, 'not_ready', 'البروشور لم يكتمل بعد.', 'The brochure is not ready yet.'),
  blocked: new Refused(409, 'no_contact', 'غلاف هذا البروشور الأخير بلا أسطر تواصل، فلا يُرسل. أضف بيانات التواصل في ملف الشركة ثم اصنعه من جديد.', 'This brochure\'s back cover has no contact lines, so it is not sent. Add the contact details in the company profile, then make it again.'),
  archived: new Refused(409, 'archived', 'ملف هذا البروشور مؤرشف.', 'This brochure\'s PDF is archived.'),
};

/** Only a released brochure can be sent or put into project material (migration 20261112500009). */
async function brochureRelease({ svc, body, actor }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.brochure_id, 'brochure_id');
  const b = await svc.from('mos_brochures').select('plan, issues').eq('id', id).maybeSingle();
  if (b.error) throw fail('brochure read', b.error);
  if (!b.data) throw RELEASE_REFUSALS.not_found!;
  if (blockedOf(b.data as Pick<BrochureRow, 'plan' | 'issues'>) === 'old_maker') {
    throw new Refused(409, 'old_maker', 'صُنع بنسخة قديمة من المصمم، اصنعه من جديد', 'Made by an older designer; make it again');
  }
  const r = await svc.rpc('mos_brochure_release', { p_id: id, p_actor: actor });
  if (r.error) throw fail('brochure release', r.error);
  const outcome = String(r.data);
  if (outcome === 'released' || outcome === 'already') return ok({ released: true });
  throw RELEASE_REFUSALS[outcome] ?? new Error(`brochure release: ${outcome}`);
}

async function brochureUnrelease({ svc, body }: StudioCtx): Promise<StudioReply> {
  requireCapability();
  const id = need(body.brochure_id, 'brochure_id');
  const r = await svc.rpc('mos_brochure_unrelease', { p_id: id });
  if (r.error) throw fail('brochure unrelease', r.error);
  return ok({ unreleased: r.data === true });
}

export const BROCHURE_ACTIONS: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }> = {
  brochure_overview: { need: MAKE, run: overview },
  brochure_status: { need: RELEASE, run: status },
  brochure_library_add: { need: MAKE, run: libraryAdd },
  brochure_library_archive: { need: MAKE, run: libraryArchive },
  brochure_run_start: { need: MAKE, run: runStart },
  brochure_run_get: { need: MAKE, run: runGet },
  brochure_run_cancel: { need: MAKE, run: runCancel },
  brochure_profile_build: { need: MAKE, run: profileBuild },
  brochure_profile_get: { need: MAKE, run: profileGet },
  brochure_profile_save: { need: MAKE, run: profileSave },
  brochure_profile_archive: { need: MAKE, run: profileArchive },
  brochure_profile_approve: { need: RELEASE, run: profileApprove },
  brochure_get: { need: MAKE, run: brochureGet },
  brochure_make: { need: MAKE, run: brochureMake },
  brochure_cancel: { need: MAKE, run: brochureCancel },
  brochure_waiting: { need: RELEASE, run: brochureWaiting },
  brochure_review_get: { need: RELEASE, run: brochureGet },
  brochure_release: { need: RELEASE, run: brochureRelease },
  brochure_unrelease: { need: RELEASE, run: brochureUnrelease },
};
