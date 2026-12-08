/**
 * Move-in as one task (migration 20261208680000_pm_move_in_one_task.sql): the pure rules behind «استلام الوحدة».
 * Which steps are still to do, which of them this person may save (each step keeps its own permission, and offices that
 * split the work each save their own part, as move-out's BW-MO-3), what stops a step (no Ejar number, a start more than
 * 30 days away, another tenant still in the unit, no move-in checklist), what is still unpaid (read only), the one payload
 * app_pm_move_in takes, and its refusals in plain words. No React here; MoveInTask.tsx draws it.
 */
import type { Row } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';
import { addDays, formatDate, toDateValue } from '@/components/ui/standard/dates';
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
  /** Recorded by the inspector with the move-in inspection (BW-MI-5), sent as `inspection.keys_count`. */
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
  // An approved renewal is not received: starting it on its first day marks it moved in (20261208920000), so its page offers
  // the single «بدء العقد» instead. Should it start without the tenant still in, the move-in opens then.
  if (row.renewal_of && String(row.status ?? '') === 'approved') return false;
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
const day = (value: unknown) => String(value ?? '').slice(0, 10);
const both = (value: string): Words => {
  try { return [formatDate(value, new Date(), 'ar'), formatDate(value, new Date(), 'en')]; } catch { return [value, value]; }
};

/** The first day the unit can be received: 30 days before the lease starts (as app_pm_move_in_options' receivable_from). */
export function moveInReceivableFrom(startsOn: unknown): string | null {
  const value = day(startsOn);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try { return addDays(value, -30); } catch { return null; }
}

/** «يمكن الاستلام ابتداءً من …», the same words on the lease page and in the task. */
export function moveInFromWords(from: string): Words {
  const [ar, en] = both(from);
  return [`يمكن استلام الوحدة ابتداءً من ${ar}، قبل بدء العقد بـ30 يوماً.`, `Can be received from ${en}, 30 days before the lease starts.`];
}

/** The lease whose tenant is still in the unit (BW-MI-3), or null. */
export function moveInOccupiedBy(o: Row): { id: string | null; number: string; tenant: string } | null {
  const by = lease(o).occupied_by as Row | null | undefined;
  if (!lease(o).unit_occupied || !by) return null;
  return { id: by.id ? String(by.id) : null, number: String(by.number ?? ''), tenant: String(by.tenant ?? '') };
}

/** «عقد … (…) ما زال ساكناً؛ سجّل خروجه أولاً», or the general words when the lease is not named. */
function occupiedWords(o: Row): Words {
  const by = moveInOccupiedBy(o);
  if (!by?.number) return ['مستأجر آخر ما زال ساكناً في هذه الوحدة؛ لا يُسجّل فحص الاستلام ولا تُسلّم المفاتيح قبل تسجيل خروجه.', 'Another tenant is still living in this unit; the move-in inspection and the keys wait until their move-out is recorded.'];
  const who: Words = by.tenant ? [` (${by.tenant})`, ` (${by.tenant})`] : ['', ''];
  return [`عقد ${by.number}${who[0]} ما زال ساكناً في الوحدة؛ سجّل خروجه أولاً. يُحفظ بدء العقد وحده حتى ذلك الحين.`, `Lease ${by.number}${who[1]} is still living in the unit; record its move-out first. Until then only the start can be saved.`];
}

/** The same tenant's earlier lease this one continues (a renewal), or null. */
export function moveInContinues(o: Row): string | null {
  const c = lease(o).continues as Row | null | undefined;
  return c ? String(c.number ?? '') : null;
}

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
    if (lease(o).too_early) {
      const from = day(lease(o).receivable_from) || moveInReceivableFrom(lease(o).starts_on);
      return from ? moveInFromWords(from) : ['يبدأ العقد بعد أكثر من 30 يوماً من اليوم، فلا يُستلم قبل ذلك.', 'The lease starts more than 30 days from now, so the unit cannot be received yet.'];
    }
  }
  if (step === 'inspection') {
    if (!can(o).inspect) return ['فحص الاستلام يحتاج شخصاً يملك صلاحية «إدارة الفحوصات». اطلب منه إكمال هذه الخطوة.', 'The move-in inspection needs someone with the “Manage inspections” permission. Ask them to do this step.'];
    // While another tenant is in, the new tenant's starting condition is not recorded (BW-MI-4): only the start is saved.
    if (lease(o).unit_occupied) return occupiedWords(o);
    if (o.template_missing) return ['لا توجد قائمة فحص للاستلام بعد. يضيفها مسؤول الإعدادات في «قوائم الفحص».', 'There is no move-in checklist yet. A settings administrator adds it in Inspection checklists.'];
  }
  if (step === 'keys') {
    if (!can(o).keys) return ['تسليم المفاتيح يحتاج شخصاً يملك صلاحية «إدارة التأجير». اطلب منه إكمال هذه الخطوة.', 'Handing over the keys needs someone with the “Manage leasing” permission. Ask them to do this step.'];
    if (lease(o).unit_occupied) return occupiedWords(o);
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

/** Each step left, with the permission that does it (UI-MI-3). */
const DUTY: Record<MoveInRunStep | 'ejar', Words> = {
  ejar: ['إدخال رقم إيجار («تسجيل رقم إيجار»)', 'typing the Ejar number (Record the Ejar number)'],
  start: ['بدء العقد («اعتماد العقود»)', 'starting the lease (Approve leases)'],
  inspection: ['فحص الاستلام («إدارة الفحوصات»)', 'the move-in inspection (Manage inspections)'],
  keys: ['تسليم المفاتيح («إدارة التأجير»)', 'the keys (Manage leasing)'],
};
const RUN: MoveInRunStep[] = ['start', 'inspection', 'keys'];

function stillToDo(steps: (MoveInRunStep | 'ejar')[], tail: Words = ['', '']): Words {
  return [
    'الباقي: ' + steps.map((s) => DUTY[s][0]).join('، ثم ') + tail[0] + '.',
    'Still to do: ' + steps.map((s) => DUTY[s][1]).join(', then ') + tail[1] + '.',
  ];
}

/**
 * «الباقي: …»: every step left from the one this person cannot do, each with its own permission, and what it waits for
 * (one line beside the save and in the outcome).
 */
export function moveInRemainingWords(o: Row | null, step: MoveInRunStep): Words {
  const left = (o ? moveInRemaining(o) : RUN).filter((s) => RUN.indexOf(s) >= RUN.indexOf(step));
  const steps: (MoveInRunStep | 'ejar')[] = left.length ? left : [step];
  if (!o) return stillToDo(steps);
  const l = lease(o);
  if (steps[0] === 'start' && !hasEjar(o)) return stillToDo(['ejar', ...steps]);
  if (steps[0] === 'start' && l.too_early) {
    const from = day(l.receivable_from) || moveInReceivableFrom(l.starts_on);
    if (from) { const [ar, en] = both(from); return stillToDo(steps, [`، ابتداءً من ${ar}`, `, from ${en}`]); }
  }
  if (steps[0] !== 'start' && l.unit_occupied) {
    const by = moveInOccupiedBy(o);
    return stillToDo(steps, by?.number
      ? [`، بعد تسجيل خروج مستأجر العقد ${by.number}`, `, once the tenant of lease ${by.number} has moved out`]
      : ['، بعد تسجيل خروج المستأجر الساكن في الوحدة', ', once the tenant still in the unit has moved out']);
  }
  if (steps[0] === 'inspection' && o.template_missing && can(o).inspect)
    return stillToDo(steps, ['، بعد أن يضيف مسؤول الإعدادات قائمة فحص الاستلام', ', once a settings administrator adds the move-in checklist']);
  return stillToDo(steps);
}

/** Today in Riyadh, as the database's pm_today(). */
export const moveInToday = () => toDateValue(new Date());

/**
 * Why the lease page's «استلام الوحدة» is greyed (UI-MI-1), read from the lease row and the person's keys: an approved
 * lease with no Ejar number, one that cannot be received before 30 days ahead of its start, or a first remaining step this
 * person may not do. Another tenant still in the unit is said inside the task: the lease row does not know it.
 */
export function moveInWaitsFor(row: Row, holds: { start: boolean; inspect: boolean; keys: boolean }, today = moveInToday()): Words | undefined {
  const done = ((row.inspections ?? []) as Row[]).some((i) => i.kind === 'move_in' && i.status === 'completed');
  const left: MoveInRunStep[] = [...(String(row.status ?? '') === 'approved' ? ['start' as const] : []), ...(done ? [] : ['inspection' as const]), 'keys'];
  if (left[0] === 'start') {
    if (!row.ejar) return ['ينتظر إدخال رقم إيجار.', 'Waits for the Ejar number to be typed.'];
    const from = moveInReceivableFrom(row.starts_on);
    if (from && from > today) return moveInFromWords(from);
  }
  const first = left[0]!;
  return holds[first === 'start' ? 'start' : first === 'inspection' ? 'inspect' : 'keys'] ? undefined : stillToDo(left);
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
    if (d.keysCount.trim() && !/^\d{1,2}$/.test(d.keysCount.trim())) return w(['عدد المفاتيح رقم صحيح من 0 إلى 99.', 'The number of keys is a whole number from 0 to 99.']);
  }
  if (step === 'keys') {
    if (!d.keys) return w(['أكّد تسليم المفاتيح للمستأجر.', 'Confirm the keys are handed to the tenant.']);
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
    // The inspector records the key count with the inspection (BW-MI-5).
    const count = d.keysCount.trim() ? Number(d.keysCount.trim()) : undefined;
    body.inspection = { results, photos, ...(d.notes.trim() ? { notes: d.notes.trim() } : {}), ...(count !== undefined ? { keys_count: count } : {}) };
  }
  // The keys step only confirms the handover.
  if (steps.includes('keys')) body.keys = { handed: d.keys };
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
    // Refused for the inspection or the keys while another tenant is in (BW-MI-4); the inspection comes first.
    case 'unit_occupied': return { step: 'inspection', message: shared(reason) };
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
