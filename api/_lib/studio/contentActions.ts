/**
 * The Content section's own actions (docs/marketing/content.md): one request gives a full package, and an outdated
 * material gets its update prepared in one press.
 *
 * A package keeps its parts as the Studio's own records (a writing card, a design, a brochure), so each part keeps its
 * own approval, permission and worker. These actions only start the parts and move them on: the words when the package
 * is requested, the design once the words are approved, the brochure beside them. A part whose worker is off or whose
 * style is missing waits, and the package says why in words (attention); nothing is queued that nothing would run.
 *
 * The endpoint has already checked the action's permission and that every record and project named belongs to a
 * marketing client the caller sees (http.ts guardClients).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { holdsAny, type Need } from '../workspaceAccess.js';
import { EMPTY_BRIEF, cleanBrief, postGoal } from '../../../src/lib/studioWriter/core/index.js';
import { Refused, STUDIO_ACTIONS, afterCardApproved, contentTarget, type StudioCtx, type StudioReply } from './actions.js';
import { DESIGN_ACTIONS } from './designActions.js';
import { BROCHURE_ACTIONS } from './brochureActions.js';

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
const now = () => new Date().toISOString();

export type PackagePart = 'text' | 'design' | 'brochure';
const PARTS: PackagePart[] = ['text', 'design', 'brochure'];
const FORMATS = ['4x5', '9x16', '16x19'];

/** Why a part waits for a person, in both languages. */
export interface Attention { part: PackagePart; code: string; ar: string; en: string }

export interface PackageRow {
  id: string; project_id: string; campaign_id: string | null; title: string; idea: string | null; goals: string[]; cta: string | null;
  purpose: 'paid' | 'organic'; parts: PackagePart[]; formats: string[]; brochure_orientation: string; brochure_language: string;
  writing_profile_id: string | null; design_profile_id: string | null; brochure_profile_id: string | null;
  card_id: string | null; design_id: string | null; brochure_id: string | null; replaces: { kind: string; id: string } | null;
  attention: Attention[] | null; archived_at: string | null;
}
const PACKAGE_COLS = 'id, project_id, campaign_id, title, idea, goals, cta, purpose, parts, formats, brochure_orientation, brochure_language, writing_profile_id, design_profile_id, brochure_profile_id, card_id, design_id, brochure_id, replaces, attention, archived_at';

/** The parts a person may ask for: words come with a design, since a design draws approved words. */
export function cleanParts(raw: unknown): PackagePart[] {
  const asked = new Set((Array.isArray(raw) ? raw : []).filter((p): p is PackagePart => (PARTS as unknown[]).includes(p)));
  if (asked.has('design')) asked.add('text');
  return PARTS.filter((p) => asked.has(p));
}

async function loadPackage(svc: SupabaseClient, id: string): Promise<PackageRow> {
  const r = await svc.from('app_mkt_packages').select(PACKAGE_COLS).eq('id', id).maybeSingle();
  if (r.error) throw fail('package read', r.error);
  if (!r.data || (r.data as PackageRow).archived_at) throw new Refused(404, 'not_found', 'الحزمة غير موجودة.', 'Package not found.');
  return r.data as PackageRow;
}

async function savePackage(svc: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  const u = await svc.from('app_mkt_packages').update({ ...patch, updated_at: now() }).eq('id', id);
  if (u.error) throw fail('package update', u.error);
}

const asAttention = (part: PackagePart, e: unknown): Attention => (e instanceof Refused
  ? { part, code: e.code, ar: e.ar, en: e.message }
  : { part, code: 'failed', ar: 'تعذّر بدء هذا الجزء. أعد المحاولة.', en: 'This part could not start. Try again.' });

async function profileStatus(svc: SupabaseClient, table: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const r = await svc.from(table).select('status').eq('id', id).maybeSingle();
  if (r.error) throw fail('style read', r.error);
  return (r.data as { status: string } | null)?.status ?? null;
}

/**
 * Each part is started with the permission that starts it on its own page, held by the person moving the package on: a
 * package key never opens the writer, the designer or the brochure designer to someone who does not hold their keys.
 */
const PART_KEY: Record<PackagePart, Need> = {
  text: ['marketing', 'studio.make'], design: ['marketing', 'designer.make'], brochure: ['marketing', 'studio.brochure_make'],
};
const PART_WHO: Record<PackagePart, [string, string]> = {
  text: ['كاتب', 'a writer'], design: ['مصمم', 'a designer'], brochure: ['صانع البروشورات', 'the brochure maker'],
};

/**
 * Starts or moves on every part that can go now, and records why the others wait. Safe to run again: a part that has
 * started is left to its own page.
 */
async function advance(ctx: StudioCtx, pkg: PackageRow, only?: PackagePart[]): Promise<{ attention: Attention[] }> {
  const { svc, actor } = ctx;
  // Moving on only some parts keeps what the others last said.
  const kept = pkg.attention ?? [];
  const waits: Attention[] = only ? kept.filter((a) => !only.includes(a.part)) : [];
  const patch: Record<string, unknown> = {};
  // Called right before a part starts work: a part already under way is left to its own page and needs no key here.
  const allowed = async (part: PackagePart) => {
    if (await holdsAny(ctx.user, [PART_KEY[part]])) return;
    const [ar, en] = PART_WHO[part];
    throw new Refused(403, 'needs_maker', `يبدأ هذا الجزء ${ar} لديه صلاحيته؛ اطلب منه متابعة الحزمة.`, `This part is started by ${en} who holds its permission; ask them to move the package on.`);
  };
  const run = async (part: PackagePart, step: () => Promise<void>) => {
    if (only && !only.includes(part)) return;
    try { await step(); } catch (e) {
      if (!(e instanceof Refused)) console.error(`[content] package ${pkg.id} ${part}: ${e instanceof Error ? e.message : String(e)}`);
      waits.push(asAttention(part, e));
    }
  };

  // The words: a card in the client's own writing style, written as soon as the writer can.
  if (pkg.parts.includes('text')) await run('text', async () => {
    let cardId = pkg.card_id;
    if (!cardId) {
      await allowed('text');
      const brief = cleanBrief({ goals: pkg.goals, focus: pkg.idea ?? pkg.title, cta: pkg.cta, writer_note: replacingNote(pkg) }, { ...EMPTY_BRIEF, writing_profile_id: pkg.writing_profile_id });
      const c = await svc.from('mos_writing_cards').insert({ project_id: pkg.project_id, purpose: pkg.purpose, brief, created_by_user_id: actor }).select('id').single();
      if (c.error) throw fail('card create', c.error);
      cardId = (c.data as { id: string }).id;
      patch.card_id = cardId; pkg.card_id = cardId;
    }
    const card = await svc.from('mos_writing_cards').select('step, brief').eq('id', cardId).maybeSingle();
    if (card.error) throw fail('card read', card.error);
    const row = card.data as { step: string; brief: unknown } | null;
    if (!row || row.step !== 'brief') return;
    const brief = cleanBrief(row.brief);
    if (!brief.goals.some((g) => postGoal(g))) throw new Refused(422, 'no_goal', 'اختر هدفًا واحدًا على الأقل للكلمات.', 'Choose at least one goal for the words.');
    if (!brief.writing_profile_id) throw new Refused(422, 'no_profile', 'لا يوجد نمط كتابة افتراضي لهذا العميل؛ اختر نمطًا معتمدًا.', 'This client has no default writing style; choose an approved one.');
    await allowed('text');
    await STUDIO_ACTIONS.card_write!.run({ ...ctx, body: { card_id: cardId } });
  });

  // The design: drawn on the approved words, in the client's own design style.
  if (pkg.parts.includes('design')) await run('design', async () => {
    if (!pkg.design_id) {
      if (!pkg.card_id) return;
      const card = await svc.from('mos_writing_cards').select('step').eq('id', pkg.card_id).maybeSingle();
      if (card.error) throw fail('card read', card.error);
      if ((card.data as { step: string } | null)?.step !== 'approved') {
        waits.push({ part: 'design', code: 'words_first', ar: 'يُرسم التصميم بعد اعتماد الكلمات.', en: 'The design is drawn once the words are approved.' });
        return;
      }
      if (!pkg.design_profile_id) throw new Refused(422, 'no_profile', 'لا يوجد نمط تصميم افتراضي لهذا العميل؛ اختر نمطًا معتمدًا.', 'This client has no default design style; choose an approved one.');
      await allowed('design');
      const made = await DESIGN_ACTIONS.design_create!.run({ ...ctx, body: { card_id: pkg.card_id, profile_id: pkg.design_profile_id, formats: pkg.formats, purpose: pkg.purpose } });
      const designId = (made.body as { id: string }).id;
      patch.design_id = designId; pkg.design_id = designId;
    }
    const d = await svc.from('mos_designs').select('step').eq('id', pkg.design_id).maybeSingle();
    if (d.error) throw fail('design read', d.error);
    if ((d.data as { step: string } | null)?.step !== 'brief') return;
    await allowed('design');
    await DESIGN_ACTIONS.design_draw!.run({ ...ctx, body: { design_id: pkg.design_id } });
  });

  // The brochure: made beside the words, from the project's facts, in the client's own brochure style.
  if (pkg.parts.includes('brochure')) await run('brochure', async () => {
    if (pkg.brochure_id) {
      const b = await svc.from('mos_brochures').select('status').eq('id', pkg.brochure_id).maybeSingle();
      if (b.error) throw fail('brochure read', b.error);
      if (!['failed', 'cancelled'].includes((b.data as { status: string } | null)?.status ?? 'failed')) return;
    }
    await allowed('brochure');
    const made = await BROCHURE_ACTIONS.brochure_make!.run({ ...ctx, body: {
      project_id: pkg.project_id, profile_id: pkg.brochure_profile_id, orientation: pkg.brochure_orientation, language: pkg.brochure_language,
      note: [pkg.idea, replacingNote(pkg)].filter(Boolean).join('\n'),
    } });
    const brochureId = (made.body as { brochure_id: string }).brochure_id;
    patch.brochure_id = brochureId; pkg.brochure_id = brochureId;
  });

  patch.attention = waits.length ? waits : null;
  await savePackage(svc, pkg.id, patch);
  return { attention: waits };
}

/** What an update must change, for the writer and the brochure designer, from the warning it answers. */
function replacingNote(pkg: PackageRow): string | null {
  const r = pkg.replaces as (PackageRow['replaces'] & { note?: string }) | null;
  return r?.note ? r.note.slice(0, 600) : null;
}

const money = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
  ? Number(v).toLocaleString('en-US') : null);

/** The change in words: the newest change of the warning. */
export function changeNote(flag: { reason: string; unit_type: string; changes: { before?: Record<string, unknown>; after?: Record<string, unknown> }[] }): string {
  if (flag.reason === 'type_sold_out') {
    return `نفدت وحدات «${flag.unit_type}» في المشروع. لا تعرضها في المادة، وركّز على ما بقي متاحًا.`;
  }
  const last = flag.changes[0] ?? {};
  const key = flag.reason === 'rent_price_changed' ? 'asking_rent' : 'total_price';
  const before = money(last.before?.[key]); const after = money(last.after?.[key]);
  const what = flag.reason === 'rent_price_changed' ? 'الإيجار المطلوب لوحدة' : 'سعر وحدة';
  return before && after
    ? `تغيّر ${what} في المشروع من ${before} إلى ${after} ريال. حدّث المادة على أسعار المشروع الحالية، ولا تذكر السعر القديم.`
    : `تغيّر ${what} في المشروع. حدّث المادة على أسعار المشروع الحالية، ولا تذكر السعر القديم.`;
}

/* ── packages ───────────────────────────────────────────────────────────── */

async function packageCreate(ctx: StudioCtx): Promise<StudioReply> {
  const { svc, user, body, actor } = ctx;
  const projectId = need(body.project_id, 'project_id');
  const title = text(body.title, 200);
  if (!title) throw new Refused(422, 'no_title', 'اكتب عنوانًا للطلب.', 'Give the request a title.');
  const parts = cleanParts(body.parts);
  if (!parts.length) throw new Refused(422, 'no_parts', 'اختر ما تحتاجه: الكلمات أو التصميم أو البروشور.', 'Choose what you need: words, a design or a brochure.');
  const target = await contentTarget(user, projectId);
  const goals = (Array.isArray(body.goals) ? body.goals : []).filter((g): g is string => typeof g === 'string' && Boolean(postGoal(g))).slice(0, 9);
  if (parts.includes('text') && !goals.length) throw new Refused(422, 'no_goal', 'اختر هدفًا واحدًا على الأقل.', 'Choose at least one goal.');
  const formats = (Array.isArray(body.formats) ? body.formats : []).filter((f): f is string => FORMATS.includes(f as string));
  const row = {
    project_id: projectId, campaign_id: uuid(body.campaign_id), title, idea: text(body.idea, 2000), goals, cta: text(body.cta, 120),
    purpose: body.purpose === 'organic' ? 'organic' : 'paid', parts, formats: formats.length ? [...new Set(formats)] : ['4x5', '9x16'],
    brochure_orientation: body.brochure_orientation === 'landscape' ? 'landscape' : 'portrait',
    brochure_language: body.brochure_language === 'ar_en' ? 'ar_en' : 'ar',
    writing_profile_id: uuid(body.writing_profile_id) ?? target.writing,
    design_profile_id: uuid(body.design_profile_id) ?? target.design,
    brochure_profile_id: uuid(body.brochure_profile_id) ?? target.brochure,
    mkt_client_id: target.client_id, created_by_user_id: actor,
  };
  const ins = await svc.from('app_mkt_packages').insert(row).select(PACKAGE_COLS).single();
  if (ins.error) {
    if (/mkt_client_mixed/.test(ins.error.message)) throw new Refused(409, 'mkt_client_mixed', 'هذا النمط أو الحملة لعميل آخر.', 'That style or campaign belongs to another client.');
    throw fail('package create', ins.error);
  }
  const pkg = ins.data as PackageRow;
  const { attention } = await advance(ctx, pkg);
  return ok({ id: pkg.id, attention }, 201);
}

/** Moves the package on, after a part was approved or a switch turned on; a person may also change its styles here. */
async function packageAdvance(ctx: StudioCtx): Promise<StudioReply> {
  const { svc, body } = ctx;
  const pkg = await loadPackage(svc, need(body.package_id, 'package_id'));
  const styles: Record<string, string | null> = {};
  for (const k of ['writing_profile_id', 'design_profile_id', 'brochure_profile_id'] as const) {
    if (uuid(body[k])) styles[k] = uuid(body[k]);
  }
  if (Object.keys(styles).length) {
    const tables = { writing_profile_id: 'mos_writing_profiles', design_profile_id: 'mos_design_profiles', brochure_profile_id: 'mos_brochure_profiles' } as const;
    for (const [k, v] of Object.entries(styles)) {
      const st = await profileStatus(svc, tables[k as keyof typeof tables], v);
      if (k !== 'brochure_profile_id' && st !== 'approved') throw new Refused(409, 'profile_not_approved', 'اختر نمطًا معتمدًا.', 'Choose an approved style.');
    }
    const u = await svc.from('app_mkt_packages').update({ ...styles, updated_at: now() }).eq('id', pkg.id);
    if (u.error) {
      if (/mkt_client_mixed/.test(u.error.message)) throw new Refused(409, 'mkt_client_mixed', 'هذا النمط لعميل آخر.', 'That style belongs to another client.');
      throw fail('package styles', u.error);
    }
    Object.assign(pkg, styles);
    // A card still at its brief takes the newly chosen writing style.
    if (styles.writing_profile_id && pkg.card_id) {
      const c = await svc.from('mos_writing_cards').select('step, brief').eq('id', pkg.card_id).maybeSingle();
      if (c.error) throw fail('card read', c.error);
      const card = c.data as { step: string; brief: unknown } | null;
      if (card?.step === 'brief') {
        const u2 = await svc.from('mos_writing_cards').update({ brief: { ...cleanBrief(card.brief), writing_profile_id: styles.writing_profile_id }, updated_at: now() }).eq('id', pkg.card_id).eq('step', 'brief');
        if (u2.error) throw fail('card style', u2.error);
      }
    }
    // Choosing a style starts nothing: AI work starts on the person's own «أكمل الحزمة», after its likely cost.
    return ok({ id: pkg.id, attention: pkg.attention ?? [] });
  }
  const { attention } = await advance(ctx, pkg);
  return ok({ id: pkg.id, attention });
}

async function packageArchive({ svc, body }: StudioCtx): Promise<StudioReply> {
  const pkg = await loadPackage(svc, need(body.package_id, 'package_id'));
  await savePackage(svc, pkg.id, { archived_at: now() });
  // The warnings it was answering wait for a person again.
  const f = await svc.from('app_mkt_material_flags').update({ state: 'open', update_package_id: null }).eq('update_package_id', pkg.id).in('state', ['preparing', 'ready']);
  if (f.error) throw fail('flags reopen', f.error);
  return ok({ archived: true });
}

/* ── outdated materials ─────────────────────────────────────────────────── */

interface FlagRow { id: string; project_id: string; material_kind: string; material_id: string; reason: string; unit_type: string; state: string;
  changes: { before?: Record<string, unknown>; after?: Record<string, unknown> }[] }

async function loadFlag(svc: SupabaseClient, id: string): Promise<FlagRow> {
  const r = await svc.from('app_mkt_material_flags').select('id, project_id, material_kind, material_id, reason, unit_type, state, changes').eq('id', id).maybeSingle();
  if (r.error) throw fail('flag read', r.error);
  if (!r.data) throw new Refused(404, 'not_found', 'التنبيه غير موجود.', 'Warning not found.');
  return r.data as FlagRow;
}
const flagClosed = () => new Refused(409, 'flag_closed', 'تغيّر هذا التنبيه للتو؛ أعد التحميل.', 'This warning just changed; reload.');

/** What a new package needs to remake a material: its parts, words and styles. */
async function remakeOf(svc: SupabaseClient, flag: FlagRow): Promise<{ parts: PackagePart[]; title: string; brief: ReturnType<typeof cleanBrief> | null; purpose: string;
  design_profile_id: string | null; brochure_profile_id: string | null; campaign_id: string | null; formats: string[] | null }> {
  const base = { brief: null as ReturnType<typeof cleanBrief> | null, purpose: 'paid', design_profile_id: null as string | null, brochure_profile_id: null as string | null, campaign_id: null as string | null, formats: null as string[] | null };
  const cardOf = async (id: string | null) => {
    if (!id) return null;
    const c = await svc.from('mos_writing_cards').select('brief, purpose').eq('id', id).maybeSingle();
    if (c.error) throw fail('card read', c.error);
    return c.data as { brief: unknown; purpose: string } | null;
  };
  switch (flag.material_kind) {
    case 'words': {
      const card = await cardOf(flag.material_id);
      const brief = cleanBrief(card?.brief);
      return { ...base, parts: ['text'], title: brief.focus ?? 'تحديث الكلمات', brief, purpose: card?.purpose ?? 'paid' };
    }
    case 'design': {
      const d = await svc.from('mos_designs').select('card_id, profile_id, purpose, formats').eq('id', flag.material_id).maybeSingle();
      if (d.error) throw fail('design read', d.error);
      const design = d.data as { card_id: string | null; profile_id: string; purpose: string; formats: string[] } | null;
      const card = await cardOf(design?.card_id ?? null);
      const brief = cleanBrief(card?.brief);
      return { ...base, parts: ['text', 'design'], title: brief.focus ?? 'تحديث التصميم', brief, purpose: design?.purpose ?? 'paid', design_profile_id: design?.profile_id ?? null, formats: design?.formats ?? null };
    }
    case 'brochure': {
      const b = await svc.from('mos_brochures').select('profile_id, brochure_no').eq('id', flag.material_id).maybeSingle();
      if (b.error) throw fail('brochure read', b.error);
      const row = b.data as { profile_id: string | null; brochure_no: number } | null;
      return { ...base, parts: ['brochure'], title: `تحديث البروشور #${row?.brochure_no ?? ''}`.trim(), brochure_profile_id: row?.profile_id ?? null };
    }
    case 'post': {
      const c = await svc.from('mos_content').select('title, campaign_id').eq('id', flag.material_id).maybeSingle();
      if (c.error) throw fail('post read', c.error);
      const post = c.data as { title: string; campaign_id: string | null } | null;
      const w = await svc.from('mos_writing_cards').select('id, brief, purpose').eq('content_id', flag.material_id).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (w.error) throw fail('card read', w.error);
      const d = await svc.from('mos_designs').select('profile_id, formats').eq('content_id', flag.material_id).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (d.error) throw fail('design read', d.error);
      const card = w.data as { brief: unknown; purpose: string } | null;
      const design = d.data as { profile_id: string; formats: string[] } | null;
      const brief = card ? cleanBrief(card.brief) : null;
      return { ...base, parts: design ? ['text', 'design'] : ['text'], title: post?.title ?? 'تحديث المنشور', brief, purpose: card?.purpose ?? 'paid',
        design_profile_id: design?.profile_id ?? null, formats: design?.formats ?? null, campaign_id: post?.campaign_id ?? null };
    }
    default: {
      const m = await svc.from('mos_campaigns').select('name').eq('id', flag.material_id).maybeSingle();
      if (m.error) throw fail('campaign read', m.error);
      return { ...base, parts: ['text', 'design'], title: `تحديث مواد الحملة: ${(m.data as { name: string } | null)?.name ?? ''}`.trim(), campaign_id: flag.material_id };
    }
  }
}

/**
 * One press prepares the update: a new package that remakes the material on the project's facts as they are now, in its
 * client's styles, with the change spelled out for the writer. The update waits for approval like any work; once
 * approved the warning closes by itself.
 */
async function flagPrepare(ctx: StudioCtx): Promise<StudioReply> {
  const { svc, user, body, actor } = ctx;
  const flag = await loadFlag(svc, need(body.flag_id, 'flag_id'));
  if (flag.state !== 'open') throw flagClosed();
  const target = await contentTarget(user, flag.project_id);
  const remake = await remakeOf(svc, flag);
  const note = changeNote(flag);
  const brief = remake.brief ?? cleanBrief({ goals: [], focus: remake.title });
  const asked = (Array.isArray(body.goals) ? body.goals : []).filter((g): g is string => typeof g === 'string' && Boolean(postGoal(g))).slice(0, 9);
  if (asked.length) brief.goals = asked;
  if (remake.parts.includes('text') && !brief.goals.some((g) => postGoal(g))) {
    throw new Refused(422, 'no_goal', 'لا هدف محفوظًا لهذه المادة؛ اختر هدف الكلمات الجديدة.', 'This material has no saved goal; choose the goal of the new words.');
  }
  const ins = await svc.from('app_mkt_packages').insert({
    project_id: flag.project_id, campaign_id: remake.campaign_id, title: `تحديث: ${remake.title}`.slice(0, 200), idea: brief.focus,
    goals: brief.goals, cta: brief.cta, purpose: remake.purpose === 'organic' ? 'organic' : 'paid', parts: remake.parts,
    formats: remake.formats?.length ? remake.formats : ['4x5', '9x16'],
    writing_profile_id: brief.writing_profile_id ?? target.writing, design_profile_id: remake.design_profile_id ?? target.design,
    brochure_profile_id: remake.brochure_profile_id ?? target.brochure,
    replaces: { kind: flag.material_kind, id: flag.material_id, flag_id: flag.id, note }, mkt_client_id: target.client_id, created_by_user_id: actor,
  }).select(PACKAGE_COLS).single();
  if (ins.error) throw fail('update package create', ins.error);
  const pkg = ins.data as PackageRow;
  // Every open warning of the same material is answered by this one update.
  const claim = await svc.from('app_mkt_material_flags').update({ state: 'preparing', update_package_id: pkg.id })
    .eq('material_kind', flag.material_kind).eq('material_id', flag.material_id).eq('state', 'open').select('id');
  if (claim.error) throw fail('flag claim', claim.error);
  if (!(claim.data ?? []).length) {
    await svc.from('app_mkt_packages').update({ archived_at: now() }).eq('id', pkg.id);
    throw flagClosed();
  }
  const { attention } = await advance(ctx, pkg);
  return ok({ package_id: pkg.id, attention }, 201);
}

/** A person decides a warning needs no update: the material still holds (with why), or it is no longer used. */
async function flagDecide({ svc, user, body, actor }: StudioCtx): Promise<StudioReply> {
  const flag = await loadFlag(svc, need(body.flag_id, 'flag_id'));
  const decision = body.decision === 'still_true' ? 'still_true' : body.decision === 'dismissed' ? 'dismissed' : null;
  if (!decision) throw new Refused(400, 'bad_request', 'القرار غير معروف.', 'Unknown decision.');
  const note = text(body.note, 300);
  if (decision === 'still_true' && (!note || note.length < 3)) throw new Refused(422, 'note_required', 'اكتب لماذا ما زالت المادة صحيحة.', 'Say why the material still holds.');
  if (!['open', 'ready', 'preparing'].includes(flag.state)) throw flagClosed();
  if (decision === 'still_true' && flag.material_kind === 'post') {
    const r = await user.rpc('app_mkt_flag_post_confirm', { p_flag: flag.id, p_note: note });
    if (r.error) {
      if (/flag_closed/.test(r.error.message)) throw flagClosed();
      throw fail('post confirm', r.error);
    }
    return ok({ state: 'still_true' });
  }
  const u = await svc.from('app_mkt_material_flags').update({ state: decision, note, decided_by: actor, decided_at: now() })
    .eq('id', flag.id).eq('state', flag.state).select('id');
  if (u.error) throw fail('flag decide', u.error);
  if (!(u.data ?? []).length) throw flagClosed();
  return ok({ state: decision });
}

// Approved words of a package start its design at once, with the approver's own keys (a part they may not start says
// who can, on the package).
afterCardApproved.push(async (ctx, cardId) => {
  const r = await ctx.svc.from('app_mkt_packages').select(PACKAGE_COLS).eq('card_id', cardId).is('archived_at', null).is('design_id', null);
  if (r.error) throw fail('package read', r.error);
  for (const pkg of (r.data ?? []) as PackageRow[]) if (pkg.parts.includes('design')) await advance(ctx, pkg, ['design']);
});

const MAKE: Need = ['marketing', 'content.package_make'];
const UPDATE: Need = ['marketing', 'content.outdated_update'];
export const CONTENT_ACTIONS: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }> = {
  package_create: { need: MAKE, run: packageCreate },
  package_advance: { need: MAKE, run: packageAdvance },
  package_archive: { need: MAKE, run: packageArchive },
  flag_prepare: { need: UPDATE, run: flagPrepare },
  flag_decide: { need: UPDATE, run: flagDecide },
};
