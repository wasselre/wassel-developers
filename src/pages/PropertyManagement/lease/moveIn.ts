/**
 * Move-in as one task (migration 20261208680000_pm_move_in_one_task.sql): the pure rules behind «استلام الوحدة».
 * Which steps are still to do, which of them this person may save (each step keeps its own permission, and offices that
 * split the work each save their own part, as move-out's BW-MO-3), what stops a step (no Ejar number, a start more than
 * 30 days away, another tenant still in the unit, no move-in checklist), what is still unpaid (read only), the one payload
 * app_pm_move_in takes, and its refusals in plain words. No React here; MoveInTask.tsx draws it.
 */
import type { Row } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';
import { CONDITION_KEYS, itemLabel, moveOutItems, type Condition, type MoveOutItem, type MoveOutUpload, type Words } from './moveOut';

export type MoveInStep = 'start' | 'inspection' | 'keys' | 'review';
export type MoveInRunStep = 'start' | 'inspection' | 'keys';
export type MoveInItem = MoveOutItem;

export interface MoveInEntry {
  condition: string;
  note: string;
  reading: string;
  /** A photo taken in this task (an open inspection's photos are already on file). */
  photo: MoveOutUpload | null;
}

export interface MoveInDraft {
  at: MoveInStep;
  entries: Record<string, MoveInEntry>;
  notes: string;
  keys: boolean;
  keysCount: string;
  prefilled: boolean;
  /** What app_pm_move_in answered, with the steps it was sent (for the outcome lines). */
  receipt: Row | null;
}

const lease = (o: Row) => (o.lease ?? {}) as Row;
const can = (o: Row) => (o.can ?? {}) as Record<string, boolean>;
const money = (o: Row) => (o.money ?? {}) as Row;
export const moveInItems = (o: Row): MoveInItem[] => moveOutItems(o);

/** Whether the lease page offers «استلام الوحدة»: the lease is approved or running and nobody has moved in yet. */
export function moveInOpen(row: Row): boolean {
  return ['approved', 'active'].includes(String(row.status ?? '')) && !row.moved_in_at;
}

/** The steps that run in order and are not done yet: start, inspection, keys. */
export function moveInRemaining(o: Row): MoveInRunStep[] {
  const l = lease(o), inspection = o.inspection as Row | null, steps: MoveInRunStep[] = [];
  if (String(l.status) === 'approved') steps.push('start');
  if (!inspection || inspection.status !== 'completed') steps.push('inspection');
  if (!l.moved_in_at) steps.push('keys');
  return steps;
}

/** The steps already done before this task opened, for the one «تم مسبقاً» line. */
export function moveInDone(o: Row): MoveInRunStep[] {
  const l = lease(o), done: MoveInRunStep[] = [];
  if (String(l.status) === 'active') done.push('start');
  if ((o.inspection as Row | null)?.status === 'completed') done.push('inspection');
  return done;
}

const hasEjar = (o: Row) => !!String(lease(o).ejar_number ?? '').trim();

/**
 * Why this person cannot do a step now (W7, S4), or undefined. Permission first, then what the lease itself still lacks.
 * `holdsEjar` is pm.ejar.record: with it, a missing Ejar number points to typing it; without it, says who does.
 */
export function moveInBlocked(o: Row, step: MoveInStep, holdsEjar = false): Words | undefined {
  if (step === 'start') {
    if (!can(o).start) return ['بدء العقد يحتاج شخصاً يملك صلاحية «اعتماد العقود». اطلب منه إكمال هذه الخطوة.', 'Starting the lease needs someone with the “Approve leases” permission. Ask them to do this step.'];
    if (!hasEjar(o))
      return holdsEjar
        ? ['لا يبدأ العقد قبل إدخال رقم عقد إيجار. أدخله ثم افتح «استلام الوحدة» من جديد.', 'The lease cannot start before its Ejar contract number is typed. Type it, then open “Receive the unit” again.']
        : ['لا يبدأ العقد قبل إدخال رقم عقد إيجار، ويدخله صاحب صلاحية «تسجيل رقم إيجار». اطلب منه إدخاله.', 'The lease cannot start before its Ejar contract number is typed, by someone with the “Record the Ejar number” permission. Ask them to type it.'];
    if (lease(o).too_early) return ['يبدأ العقد بعد أكثر من 30 يوماً من اليوم، فلا يُستلم قبل ذلك.', 'The lease starts more than 30 days from now, so the unit cannot be received yet.'];
  }
  if (step === 'inspection') {
    if (!can(o).inspect) return ['فحص الاستلام يحتاج شخصاً يملك صلاحية «إدارة الفحوصات». اطلب منه إكمال هذه الخطوة.', 'The move-in inspection needs someone with the “Manage inspections” permission. Ask them to do this step.'];
    if (o.template_missing) return ['لا توجد قائمة فحص للاستلام بعد. يضيفها مسؤول الإعدادات في «قوائم الفحص».', 'There is no move-in checklist yet. A settings administrator adds it in Inspection checklists.'];
  }
  if (step === 'keys') {
    if (!can(o).keys) return ['تسليم المفاتيح يحتاج شخصاً يملك صلاحية «إدارة التأجير». اطلب منه إكمال هذه الخطوة.', 'Handing over the keys needs someone with the “Manage leasing” permission. Ask them to do this step.'];
    if (lease(o).unit_occupied) return ['مستأجر آخر ما زال ساكناً في هذه الوحدة؛ تُسلّم المفاتيح بعد تسجيل خروجه.', 'Another tenant is still living in this unit; the keys are handed over once their move-out is recorded.'];
  }
  return undefined;
}

/** The missing Ejar number is this person's to fix: the task points to typing it. */
export const moveInNeedsEjar = (o: Row, holdsEjar: boolean) =>
  moveInRemaining(o).includes('start') && !!can(o).start && !hasEjar(o) && holdsEjar;

/**
 * What this person does in the task: the remaining steps they may do, in order, up to the first they cannot. With such a
 * step left the task is a partial save («حفظ ما يخصّك», no review); otherwise every remaining step and the review.
 */
export function moveInPlan(o: Row, holdsEjar = false): { steps: MoveInStep[]; blocked: MoveInRunStep | null } {
  const remaining = moveInRemaining(o), blocked = remaining.find((s) => moveInBlocked(o, s, holdsEjar)) ?? null;
  if (blocked) return { steps: remaining.slice(0, remaining.indexOf(blocked)), blocked };
  return { steps: [...remaining, 'review'], blocked: null };
}

/** «الباقي: …»: who finishes the step this person cannot do (one line beside the save and in the outcome). */
export function moveInRemainingWords(o: Row | null, step: MoveInRunStep): Words {
  const l = o ? lease(o) : {};
  if (step === 'start') {
    if (o && can(o).start && !hasEjar(o)) return ['الباقي: إدخال رقم إيجار، ثم بدء العقد وما بعده.', 'Still to do: typing the Ejar number, then starting the lease and what follows.'];
    if (o && can(o).start && l.too_early) return ['الباقي: بدء العقد وما بعده، خلال 30 يوماً من بدايته.', 'Still to do: starting the lease and what follows, within 30 days of its start.'];
    return ['الباقي: بدء العقد وما بعده، لصاحب صلاحية «اعتماد العقود».', 'Still to do: starting the lease and what follows, by someone with the “Approve leases” permission.'];
  }
  if (step === 'inspection') {
    if (o?.template_missing && can(o).inspect) return ['الباقي: فحص الاستلام، بعد أن يضيف مسؤول الإعدادات قائمة فحص الاستلام.', 'Still to do: the move-in inspection, once a settings administrator adds the move-in checklist.'];
    return ['الباقي: فحص الاستلام وما بعده، لصاحب صلاحية «إدارة الفحوصات».', 'Still to do: the move-in inspection and what follows, by someone with the “Manage inspections” permission.'];
  }
  if (o && can(o).keys && l.unit_occupied) return ['الباقي: تسليم المفاتيح، بعد تسجيل خروج المستأجر الساكن في الوحدة.', 'Still to do: handing over the keys, once the tenant still in the unit has moved out.'];
  return ['الباقي: تسليم المفاتيح، لصاحب صلاحية «إدارة التأجير».', 'Still to do: handing over the keys, by someone with the “Manage leasing” permission.'];
}

/**
 * The lease page's greyed «استلام الوحدة»: the first step still open is one this person may not do. Read from the lease
 * row and the person's keys, as move-out's moveOutWaitsFor; the lease's own facts (Ejar, dates, occupancy) are said inside.
 */
export function moveInWaitsFor(row: Row, holds: { start: boolean; inspect: boolean; keys: boolean }): Words | undefined {
  if (String(row.status ?? '') === 'approved') return holds.start ? undefined : moveInRemainingWords(null, 'start');
  const done = ((row.inspections ?? []) as Row[]).some((i) => i.kind === 'move_in' && i.status === 'completed');
  if (!done) return holds.inspect ? undefined : moveInRemainingWords(null, 'inspection');
  return holds.keys ? undefined : moveInRemainingWords(null, 'keys');
}

export function blankMoveInEntry(): MoveInEntry {
  return { condition: '', note: '', reading: '', photo: null };
}

/** An open move-in inspection's saved results become the entries, so nothing typed before is typed again. */
export function prefillMoveIn(o: Row): Record<string, MoveInEntry> {
  const results = ((o.inspection as Row | null)?.results ?? {}) as Record<string, Row>, out: Record<string, MoveInEntry> = {};
  for (const it of moveInItems(o)) {
    const r = results[it.key] ?? {};
    out[it.key] = { ...blankMoveInEntry(), condition: String(r.condition ?? ''), note: String(r.note ?? ''), reading: String(r.reading ?? '') };
  }
  return out;
}

/** Photo file ids on file for each item: an open inspection's, plus the one taken in this task. */
export function moveInPhotos(o: Row, entries: Record<string, MoveInEntry>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of (((o.inspection as Row | null)?.photos ?? []) as Row[])) {
    const key = String(p.item_key ?? '');
    if (key) (out[key] ??= []).push(String(p.file_id));
  }
  for (const [key, e] of Object.entries(entries)) if (e.photo) (out[key] ??= []).push(e.photo.id);
  return out;
}

export type MoveInGap = { item: string; need: 'condition' | 'reading' | 'photo' };

/** What the inspection still lacks, by item, as the database's own completion rule. */
export function moveInGaps(o: Row, entries: Record<string, MoveInEntry>): MoveInGap[] {
  const photos = moveInPhotos(o, entries), gaps: MoveInGap[] = [];
  for (const it of moveInItems(o)) {
    const e = entries[it.key] ?? blankMoveInEntry();
    if (!CONDITION_KEYS.includes(e.condition as Condition)) { gaps.push({ item: it.key, need: 'condition' }); continue; }
    if (e.condition === 'not_applicable') continue;
    if (it.reading && !e.reading.trim()) gaps.push({ item: it.key, need: 'reading' });
    if (it.photo_required && !(photos[it.key] ?? []).length) gaps.push({ item: it.key, need: 'photo' });
  }
  return gaps;
}

const GAP_WORDS: Record<MoveInGap['need'], Words> = {
  condition: ['اختر الحالة', 'choose its condition'],
  reading: ['اكتب القراءة', 'write the reading'],
  photo: ['أضف صورة', 'add a photo'],
};

export function moveInGapText(o: Row, gaps: MoveInGap[], isAr: boolean): string {
  const items = moveInItems(o);
  return gaps.map((g) => `${itemLabel(items.find((it) => it.key === g.item), isAr, g.item)}: ${GAP_WORDS[g.need][isAr ? 0 : 1]}`).join(isAr ? '، ' : '; ');
}

/** Why a step cannot move on yet, or undefined. The review waits for every step before it. */
export function moveInWaits(o: Row, d: MoveInDraft, step: MoveInStep, isAr: boolean, holdsEjar = false): string | undefined {
  const w = (words: Words) => words[isAr ? 0 : 1];
  if (step !== 'review') {
    const blocked = moveInBlocked(o, step, holdsEjar);
    if (blocked) return w(blocked);
  }
  if (step === 'inspection') {
    const gaps = moveInGaps(o, d.entries);
    if (gaps.length) return moveInGapText(o, gaps, isAr);
  }
  if (step === 'keys') {
    if (!d.keys) return w(['أكّد تسليم المفاتيح للمستأجر.', 'Confirm the keys are handed to the tenant.']);
    if (d.keysCount.trim() && !/^\d{1,2}$/.test(d.keysCount.trim())) return w(['عدد المفاتيح رقم صحيح من 0 إلى 99.', 'The number of keys is a whole number from 0 to 99.']);
  }
  if (step === 'review') {
    for (const s of moveInPlan(o, holdsEjar).steps) if (s !== 'review') { const why = moveInWaits(o, d, s, isAr, holdsEjar); if (why) return why; }
  }
  return undefined;
}

/**
 * The one save under this opening's request key, holding only this person's steps: `start` and `inspection` and `keys` are present only when they are
 * in the plan, so the database stops, without error, at the first step left to someone else.
 */
export function moveInPayload(o: Row, d: MoveInDraft, key: string, holdsEjar = false): Row {
  const steps = moveInPlan(o, holdsEjar).steps, body: Row = { lease_id: lease(o).id, request_key: key };
  if (steps.includes('start')) body.start = {};
  if (steps.includes('inspection')) {
    const results: Row = {}, photos: Row[] = [];
    for (const it of moveInItems(o)) {
      const e = d.entries[it.key] ?? blankMoveInEntry();
      results[it.key] = { condition: e.condition, ...(e.note.trim() ? { note: e.note.trim() } : {}), ...(it.reading && e.reading.trim() ? { reading: e.reading.trim() } : {}) };
      if (e.photo) photos.push({ item_key: it.key, file_id: e.photo.id });
    }
    body.inspection = { results, photos, ...(d.notes.trim() ? { notes: d.notes.trim() } : {}) };
  }
  if (steps.includes('keys')) {
    const count = d.keysCount.trim() ? Number(d.keysCount.trim()) : undefined;
    // The count is kept on the move-in inspection, so it goes only with an inspection saved in the same transaction.
    body.keys = { handed: d.keys, ...(count !== undefined && steps.includes('inspection') ? { count } : {}) };
  }
  return body;
}

/** What is still unpaid on the lease (read only; it never blocks the move-in), or null when nothing is due or it is not seen. */
export function moveInMoney(o: Row): { dueNow: number; deposit: number } | null {
  const m = money(o);
  if (!m.money_on) return null;
  const dueNow = Number(m.due_now ?? 0), deposit = Number(m.deposit_unpaid ?? 0);
  const due = Number.isFinite(dueNow) && dueNow > 0 ? dueNow : 0, dep = Number.isFinite(deposit) && deposit > 0 ? deposit : 0;
  return due > 0 || dep > 0 ? { dueNow: due, deposit: dep } : null;
}

/** The step a refusal belongs to, so the task can take the person there. */
export interface MoveInRefusal {
  message: Words;
  step?: MoveInStep;
  items?: string[];
}

const shared = (reason: unknown): Words => [pmError(reason, true), pmError(reason, false)];

/** app_pm_move_in's refusals in plain words (W4/W5); undefined for one the shared words already cover. */
export function moveInRefusal(reason: unknown, o: Row | null, isAr: boolean): MoveInRefusal | undefined {
  const raw = reason instanceof Error ? reason.message : String(reason ?? ''), code = raw.split(':')[0]?.trim() ?? '', rest = raw.slice(code.length + 1).trim();
  switch (code) {
    case 'lease_state': return { message: ['تغيّرت حالة العقد منذ فتح المهمة. أغلقها وافتحها من جديد.', 'The lease changed since this task opened. Close it and open it again.'] };
    case 'ejar_number_required': return { step: 'start', message: ['لا يبدأ العقد قبل إدخال رقم عقد إيجار. لم يُحفظ شيء.', 'The lease cannot start before its Ejar contract number is typed. Nothing was saved.'] };
    case 'lease_too_early': return { step: 'start', message: ['يبدأ العقد بعد أكثر من 30 يوماً من اليوم، فلا يُستلم الآن. لم يُحفظ شيء.', 'The lease starts more than 30 days from now, so the unit cannot be received yet. Nothing was saved.'] };
    case 'unit_occupied': return { step: 'keys', message: shared(reason) };
    case 'move_in_fields': return { message: shared(reason) };
    case 'move_in_done': return { message: ['سُجّل استلام هذه الوحدة من قبل. أغلق المهمة لترى العقد.', 'This move-in was already recorded. Close the task to see the lease.'] };
    case 'move_in_inspection_required': return { step: 'inspection', message: ['أكمل فحص الاستلام قبل تسليم المفاتيح.', 'Complete the move-in inspection before handing over the keys.'] };
    case 'template_missing': return { step: 'inspection', message: ['لا توجد قائمة فحص للاستلام. يضيفها مسؤول الإعدادات في «قوائم الفحص».', 'There is no move-in checklist. A settings administrator adds it in Inspection checklists.'] };
    case 'inspection_results': return { step: 'inspection', message: ['تغيّرت قائمة الفحص منذ فتح المهمة. أغلقها وافتحها من جديد.', 'The checklist changed since this task opened. Close it and open it again.'] };
    case 'file_not_found': return { step: 'inspection', message: ['لم نجد إحدى الصور المرفوعة. ارفع الصورة من جديد وأعد الحفظ.', 'One of the uploaded photos was not found. Upload it again and save again.'] };
    case 'inspection_incomplete': {
      const kinds: Record<string, MoveInGap['need']> = { result: 'condition', photo: 'photo', reading: 'reading' };
      const gaps = rest.split(',').map((part) => part.trim().split(':')).filter(([k, item]) => kinds[k ?? ''] && item).map(([k, item]) => ({ item: item!, need: kinds[k!]! }));
      const text = o && gaps.length ? moveInGapText(o, gaps, isAr) : '';
      return {
        step: 'inspection',
        items: [...new Set(gaps.map((g) => g.item))],
        message: [`لم يكتمل فحص الاستلام${text ? ': ' + text : ''}. لم يُحفظ شيء؛ أكمله وأعد الحفظ.`, `The move-in inspection is not complete${text ? ': ' + text : ''}. Nothing was saved; complete it and save again.`],
      };
    }
    case 'permission_required': return { message: ['لم تعد تملك صلاحية إحدى الخطوات. لم يُحفظ شيء؛ اطلب من صاحب الصلاحية إكمالها.', 'You no longer hold the permission for one of the steps. Nothing was saved; ask someone who holds it to finish.'] };
    case 'request_key': return { message: ['انتهت صلاحية هذه المهمة. أغلقها وافتحها من جديد.', 'This task has expired. Close it and open it again.'] };
    default: return undefined;
  }
}
