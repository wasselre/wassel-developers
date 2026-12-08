/**
 * Move-out as one task (migration 20261208660000_pm_move_out_one_task.sql): the pure rules behind «تسليم الوحدة».
 * Which steps are still to do, the kind of ending, the suggested outcome, the deposit arithmetic in halalas, the one
 * payload app_pm_move_out takes, and its refusals in plain words. No React here; MoveOutTask.tsx draws it.
 */
import type { Row } from '@/lib/propertyManagement/api';
import { pmScaled } from '../agreementDesign';

export type Words = readonly [ar: string, en: string];
export type MoveOutStep = 'end' | 'keys' | 'inspection' | 'deposit' | 'review';
export type Condition = 'good' | 'fair' | 'damaged' | 'missing' | 'not_applicable';

export interface MoveOutItem {
  key: string;
  label_ar: string;
  label_en: string;
  photo_required?: boolean;
  reading?: boolean;
}

export interface MoveOutUpload {
  id: string;
  name: string;
}

export interface MoveOutEntry {
  condition: string;
  note: string;
  reading: string;
  /** Sent to maintenance: one repair for this item in the same save. */
  repair: boolean;
  title: string;
  category: string;
  /** Kept from the deposit («خصم من التأمين»); blank for none. */
  deduct: string;
  /** A photo taken in this task (an open inspection's photos are already on file). */
  photo: MoveOutUpload | null;
}

export interface MoveOutExtra {
  id: string;
  reason: string;
  amount: string;
  file: MoveOutUpload | null;
}

export interface MoveOutDraft {
  at: MoveOutStep;
  requestKey: string;
  endedOn: string;
  reason: string;
  keys: boolean;
  keysCount: string;
  entries: Record<string, MoveOutEntry>;
  notes: string;
  /** '' follows the suggestion; a chosen value stays. */
  outcome: string;
  propose: boolean;
  extras: MoveOutExtra[];
  /** The reason is still the one the task wrote for a lease that ends on its last day (BW-MO-9); typing keeps it. */
  reasonAuto?: boolean;
  prefilled: boolean;
  /** What app_pm_move_out answered, with the steps it was sent (for the outcome lines). */
  receipt: Row | null;
}

export const CONDITION_KEYS: Condition[] = ['good', 'fair', 'damaged', 'missing', 'not_applicable'];
export const OUTCOMES = ['ready', 'cleaning', 'repair'] as const;
export const OUTCOME_WORDS: Record<string, Words> = {
  ready: ['جاهزة للتأجير', 'Ready to let'],
  cleaning: ['تحتاج تنظيفاً', 'Needs cleaning'],
  repair: ['تحتاج صيانة', 'Needs repair'],
};

const ENDED = ['ended', 'terminated'];
/** The reason written for a lease that ends on its last day; the person may change it (BW-MO-9). */
/** What an early end does to the rent (20261208940000, RV-T17-2): said where the end day is chosen. Compensation for ending
 * early is not decided by the app (Ejar contract terms vary). */
export const EARLY_END_DUES: readonly [string, string] = [
  'يُلغى الإيجار بعد يوم الإنهاء، وتُحسب الفترة التي يقع فيها بالأيام؛ ما دُفع عن بعده يذهب لمراجعة الاسترداد. أي تعويض متفق عليه للإنهاء المبكر يُضاف رسماً مستقلاً.',
  'Rent after the end day is dropped and the period it falls in is charged by days; anything paid for after it goes to refund review. Any agreed compensation for ending early is added as its own charge.',
];
export const END_REASON: Words = ['انتهت مدة العقد', 'The lease term ended'];
export type RunStep = 'end' | 'keys' | 'inspection';
const lease = (o: Row) => (o.lease ?? {}) as Row;
const can = (o: Row) => (o.can ?? {}) as Record<string, boolean>;
const deposit = (o: Row) => (o.deposit ?? {}) as Row;
export const moveOutItems = (o: Row) => ((o.items ?? []) as MoveOutItem[]).filter((it) => it && it.key);
export const itemLabel = (it: MoveOutItem | undefined, isAr: boolean, key = '') => (it ? (isAr ? it.label_ar : it.label_en) || it.label_ar : key);
const damaged = (condition: string) => condition === 'damaged' || condition === 'missing';

/**
 * Whether the lease page offers «تسليم الوحدة»: the tenant moved in, and the lease runs, or it ended and the keys or the
 * move-out inspection are still open. A lease nobody moved into is cancelled or terminated instead (BW-MO-1).
 */
export function moveOutOpen(row: Row): boolean {
  const status = String(row.status ?? '');
  if (!row.moved_in_at) return false;
  // The tenant stays under a renewal (BW-RN-1): this lease is not handed back; the last lease of the stay is.
  if (row.continued_by || row.renewal) return false;
  if (status === 'approved' || status === 'active') return true;
  if (!ENDED.includes(status)) return false;
  if (!row.moved_out_at) return true;
  return !((row.inspections ?? []) as Row[]).some((i) => i.kind === 'move_out' && i.status === 'completed');
}

/** The deposit step is offered only with money on, something held, no live proposal and the key to propose. */
export function depositOffered(o: Row): boolean {
  const d = deposit(o), held = pmScaled(String(d.held ?? ''), 2);
  return !!d.money_on && held !== null && held > 0n && !d.settlement && !!can(o).deposit;
}

/** The steps that run in order and are not done yet: end, keys, inspection. */
export function remainingSteps(o: Row): RunStep[] {
  const l = lease(o), inspection = o.inspection as Row | null, steps: RunStep[] = [];
  if (['approved', 'active'].includes(String(l.status))) steps.push('end');
  if (!l.moved_out_at) steps.push('keys');
  if (!inspection || inspection.status !== 'completed') steps.push('inspection');
  return steps;
}

/**
 * What this person does in the task (BW-MO-3): the remaining steps they hold, in order, up to the first they cannot do.
 * With such a step left, the task is a partial save (no deposit and no review: the save stops at that step and the
 * next person opens the same task); otherwise every remaining step, the deposit when offered, and the review.
 */
export function moveOutPlan(o: Row): { steps: MoveOutStep[]; blocked: RunStep | null } {
  const remaining = remainingSteps(o), blocked = remaining.find((s) => stepBlocked(o, s)) ?? null;
  if (blocked) return { steps: remaining.slice(0, remaining.indexOf(blocked)), blocked };
  return { steps: [...remaining, ...(depositOffered(o) ? (['deposit'] as MoveOutStep[]) : []), 'review'], blocked: null };
}

/** The task's steps for this person; see moveOutPlan. */
export const moveOutSteps = (o: Row): MoveOutStep[] => moveOutPlan(o).steps;

/** «الباقي: …»: who finishes the step this person cannot do (one line, P13.S7.4). */
export const REMAINING: Record<RunStep, Words> = {
  end: ['الباقي: إنهاء العقد وما بعده، لصاحب صلاحية «اعتماد العقود».', 'Still to do: ending the lease and what follows, by someone with the “Approve leases” permission.'],
  keys: ['الباقي: استلام المفاتيح وما بعده، لصاحب صلاحية «إدارة التأجير».', 'Still to do: taking the keys back and what follows, by someone with the “Manage leasing” permission.'],
  inspection: ['الباقي: فحص التسليم وما بعده، لصاحب صلاحية «إدارة الفحوصات».', 'Still to do: the move-out inspection and what follows, by someone with the “Manage inspections” permission.'],
};

/** The line for a step left to someone else: the template rule when the checklist is missing, else who holds the key. */
export function remainingWords(o: Row | null, step: RunStep): Words {
  if (step === 'inspection' && o?.template_missing && can(o).inspect)
    return ['الباقي: فحص التسليم، بعد أن يضيف مسؤول الإعدادات قائمة فحص التسليم.', 'Still to do: the move-out inspection, once a settings administrator adds the move-out checklist.'];
  return REMAINING[step];
}

/**
 * The lease page's greyed «تسليم الوحدة» (BW-MO-3): the first step still open is one this person cannot do. Read from the
 * lease row and the person's keys, as the stages box does.
 */
export function moveOutWaitsFor(row: Row, holds: { end: boolean; keys: boolean; inspect: boolean }): Words | undefined {
  const status = String(row.status ?? '');
  if (['approved', 'active'].includes(status)) return holds.end ? undefined : REMAINING.end;
  if (!row.moved_out_at) return holds.keys ? undefined : REMAINING.keys;
  return holds.inspect ? undefined : REMAINING.inspection;
}

/** The steps already done before this task opened, for the one «تم مسبقاً» line. */
export function moveOutDone(o: Row): ('end' | 'keys' | 'inspection' | 'deposit')[] {
  const l = lease(o), inspection = o.inspection as Row | null, done: ('end' | 'keys' | 'inspection' | 'deposit')[] = [];
  if (ENDED.includes(String(l.status))) done.push('end');
  if (l.moved_out_at) done.push('keys');
  if (inspection?.status === 'completed') done.push('inspection');
  if (deposit(o).settlement) done.push('deposit');
  return done;
}

/** A lease that never started can only be terminated; otherwise ending on or after its last day ends it, earlier terminates it. */
export function endKind(status: unknown, endedOn: string, endsOn: unknown): 'end' | 'terminate' {
  if (String(status) === 'approved') return 'terminate';
  const ends = String(endsOn ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(ends) && endedOn >= ends.slice(0, 10) ? 'end' : 'terminate';
}

/** 'repair' when any item goes to maintenance, else 'ready'; the person may choose otherwise. */
export function suggestedOutcome(entries: Record<string, MoveOutEntry>): 'ready' | 'repair' {
  return Object.values(entries).some((e) => e.repair && damaged(e.condition)) ? 'repair' : 'ready';
}

/** While an item goes to maintenance the unit needs repair, fixed (BW-MO-4); otherwise the choice, else the suggestion. */
export const chosenOutcome = (d: Pick<MoveOutDraft, 'outcome' | 'entries'>) =>
  suggestedOutcome(d.entries) === 'repair' ? 'repair' : d.outcome || 'ready';
export const outcomeFixed = (d: Pick<MoveOutDraft, 'entries'>) => suggestedOutcome(d.entries) === 'repair';
export const canRepair = (o: Row) => !!can(o).repair;

export function blankEntry(): MoveOutEntry {
  return { condition: '', note: '', reading: '', repair: false, title: '', category: '', deduct: '', photo: null };
}

/** An open move-out inspection's saved results become the entries, so nothing typed before is typed again. */
export function prefillEntries(o: Row): Record<string, MoveOutEntry> {
  const results = ((o.inspection as Row | null)?.results ?? {}) as Record<string, Row>, out: Record<string, MoveOutEntry> = {};
  for (const it of moveOutItems(o)) {
    const r = results[it.key] ?? {};
    out[it.key] = { ...blankEntry(), condition: String(r.condition ?? ''), note: String(r.note ?? ''), reading: String(r.reading ?? '') };
  }
  return out;
}

/** The damaged or missing items: from this task's entries, or from the completed inspection's results (RV-MO-4). */
export function damagedItems(o: Row, entries: Record<string, MoveOutEntry>): MoveOutItem[] {
  const inspection = o.inspection as Row | null, completed = inspection?.status === 'completed', results = (inspection?.results ?? {}) as Record<string, Row>;
  return moveOutItems(o).filter((it) => damaged(completed ? String(results[it.key]?.condition ?? '') : entries[it.key]?.condition ?? ''));
}

/** Photo file ids on file for each item: an open inspection's, plus the one taken in this task. */
export function itemPhotos(o: Row, entries: Record<string, MoveOutEntry>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of (((o.inspection as Row | null)?.photos ?? []) as Row[])) {
    const key = String(p.item_key ?? '');
    if (key) (out[key] ??= []).push(String(p.file_id));
  }
  for (const [key, e] of Object.entries(entries)) if (e.photo) (out[key] ??= []).push(e.photo.id);
  return out;
}

/** A positive amount in halalas, or null. */
export function halalas(raw: string): bigint | null {
  if (!raw.trim()) return null;
  const v = pmScaled(raw, 2);
  return v !== null && v > 0n && v <= 9999999999999999n ? v : null;
}

export const repairTitle = (it: MoveOutItem | undefined, condition: string, isAr: boolean, key = '') =>
  `${itemLabel(it, isAr, key)} — ${condition === 'missing' ? (isAr ? 'مفقود' : 'missing') : isAr ? 'متضرر' : 'damaged'}`;

export interface Deduction {
  reason: string;
  amount: string;
  evidence: string[];
  item_key?: string;
  /** Set for an item sent to maintenance: the database cites that repair. */
  repair?: boolean;
}

/** The deductions: one per damaged or missing item with an amount, then the rows added on the deposit step. */
export function moveOutDeductions(o: Row, d: Pick<MoveOutDraft, 'entries' | 'extras'>, isAr: boolean): Deduction[] {
  const photos = itemPhotos(o, d.entries), list: Deduction[] = [], completed = (o.inspection as Row | null)?.status === 'completed';
  for (const it of damagedItems(o, d.entries)) {
    const e = d.entries[it.key];
    if (!e || !e.deduct.trim()) continue;
    list.push({ reason: itemLabel(it, isAr), amount: e.deduct.trim().replace(/,/g, ''), evidence: photos[it.key] ?? [], item_key: it.key,
      ...(completed ? {} : { repair: e.repair && canRepair(o) }) });
  }
  for (const x of d.extras) list.push({ reason: x.reason.trim(), amount: x.amount.trim().replace(/,/g, ''), evidence: x.file ? [x.file.id] : [] });
  return list;
}

/**
 * Held, the total kept and the refund, in halalas, from the complete rows only: a row still being typed never blanks the
 * figures (UI-MO-6); `incomplete` counts the rows left out.
 */
export function depositSums(held: unknown, deductions: Deduction[]) {
  const h = pmScaled(String(held ?? ''), 2) ?? 0n;
  let total = 0n, incomplete = 0;
  for (const x of deductions) {
    const v = halalas(x.amount);
    if (v === null || !x.reason.trim()) incomplete += 1;
    else total += v;
  }
  return { held: h, total, refund: h - total, over: total > h, incomplete };
}

/** Halalas back to riyals for display. */
export const riyals = (v: bigint) => Number(v) / 100;

export type Gap = { item: string; need: 'condition' | 'reading' | 'photo' | 'title' | 'amount' | 'evidence' };

/** What the inspection still lacks, by item, as the database's own completion rule (plus this task's repair and amount). */
export function inspectionGaps(o: Row, entries: Record<string, MoveOutEntry>, depositShown: boolean): Gap[] {
  const photos = itemPhotos(o, entries), gaps: Gap[] = [];
  for (const it of moveOutItems(o)) {
    const e = entries[it.key] ?? blankEntry();
    if (!CONDITION_KEYS.includes(e.condition as Condition)) { gaps.push({ item: it.key, need: 'condition' }); continue; }
    const na = e.condition === 'not_applicable';
    if (it.reading && !na && !e.reading.trim()) gaps.push({ item: it.key, need: 'reading' });
    if (it.photo_required && !na && !(photos[it.key] ?? []).length) gaps.push({ item: it.key, need: 'photo' });
    const repair = e.repair && canRepair(o);
    if (damaged(e.condition) && repair && !e.title.trim()) gaps.push({ item: it.key, need: 'title' });
    if (depositShown && damaged(e.condition) && e.deduct.trim()) {
      if (halalas(e.deduct) === null) gaps.push({ item: it.key, need: 'amount' });
      else if (!repair && !(photos[it.key] ?? []).length) gaps.push({ item: it.key, need: 'evidence' });
    }
  }
  return gaps;
}

const GAP_WORDS: Record<Gap['need'], Words> = {
  condition: ['اختر الحالة', 'choose its condition'],
  reading: ['اكتب القراءة', 'write the reading'],
  photo: ['أضف صورة', 'add a photo'],
  title: ['اكتب عنوان طلب الصيانة', 'write the repair title'],
  amount: ['اكتب مبلغ الخصم بالريال بدقة هللة', 'write the deduction in riyals, to the halala'],
  evidence: ['أضف صورة دليلاً على الخصم أو أرسله للصيانة', 'add a photo as evidence for the deduction, or send it to maintenance'],
};

export function gapText(o: Row, gaps: Gap[], isAr: boolean): string {
  const items = moveOutItems(o);
  return gaps.map((g) => `${itemLabel(items.find((it) => it.key === g.item), isAr, g.item)}: ${GAP_WORDS[g.need][isAr ? 0 : 1]}`).join(isAr ? '، ' : '; ');
}

const BLOCKED: Record<'end' | 'keys' | 'inspection', Words> = {
  end: ['إنهاء العقد يحتاج شخصاً يملك صلاحية «اعتماد العقود». اطلب منه إكمال هذه الخطوة.', 'Ending the lease needs someone with the “Approve leases” permission. Ask them to do this step.'],
  keys: ['استلام المفاتيح يحتاج شخصاً يملك صلاحية «إدارة التأجير». اطلب منه إكمال هذه الخطوة.', 'Taking the keys back needs someone with the “Manage leasing” permission. Ask them to do this step.'],
  inspection: ['فحص التسليم يحتاج شخصاً يملك صلاحية «إدارة الفحوصات». اطلب منه إكمال هذه الخطوة.', 'The move-out inspection needs someone with the “Manage inspections” permission. Ask them to do this step.'],
};

/** Who must do a step this person may not do (W7, S4); undefined when they may. */
export function stepBlocked(o: Row, step: MoveOutStep): Words | undefined {
  if (step === 'end' && !can(o).end) return BLOCKED.end;
  if (step === 'keys' && !can(o).keys) return BLOCKED.keys;
  if (step === 'inspection' && !can(o).inspect) return BLOCKED.inspection;
  if (step === 'inspection' && o.template_missing)
    return ['لا توجد قائمة فحص للتسليم بعد. يضيفها مسؤول الإعدادات في «قوائم الفحص».', 'There is no move-out checklist yet. A settings administrator adds it in Inspection checklists.'];
  return undefined;
}

/** Why a step cannot move on yet, or undefined. `today` bounds the end day (BW-MO-5). */
export function stepWaits(o: Row, d: MoveOutDraft, step: MoveOutStep, isAr: boolean, today = ''): string | undefined {
  const w = (words: Words) => words[isAr ? 0 : 1];
  const blocked = step === 'review' || step === 'deposit' ? undefined : stepBlocked(o, step);
  if (blocked) return w(blocked);
  if (step === 'end') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.endedOn)) return w(['اختر يوم الإنهاء.', 'Choose the end day.']);
    const start = String(lease(o).starts_on ?? '').slice(0, 10);
    if ((start && d.endedOn < start) || (today && d.endedOn > today)) return w(['يوم الإنهاء من بداية العقد حتى اليوم.', 'The end day is from the lease’s start to today.']);
    if (!d.reason.trim()) return w(['اكتب سبب الإنهاء.', 'Write the reason.']);
  }
  if (step === 'keys') {
    if (!d.keys) return w(['أكّد استلام المفاتيح.', 'Confirm the keys are back.']);
    if (d.keysCount.trim() && !/^\d{1,2}$/.test(d.keysCount.trim())) return w(['عدد المفاتيح رقم صحيح من 0 إلى 99.', 'The number of keys is a whole number from 0 to 99.']);
  }
  if (step === 'inspection') {
    const gaps = inspectionGaps(o, d.entries, depositOffered(o) && d.propose);
    if (gaps.length) return gapText(o, gaps, isAr);
  }
  if (step === 'deposit' && d.propose) {
    for (const it of damagedItems(o, d.entries)) {
      const raw = d.entries[it.key]?.deduct ?? '';
      if (raw.trim() && halalas(raw) === null) return w(['اكتب مبالغ الخصم بالريال بدقة هللة.', 'Write the deductions in riyals, to the halala.']);
    }
    for (const x of d.extras) {
      if (!x.reason.trim() || halalas(x.amount) === null || !x.file)
        return w(['أكمل كل خصم مضاف: السبب والمبلغ وملف يثبته.', 'Complete each added deduction: its reason, amount and a file that proves it.']);
    }
    const sums = depositSums(deposit(o).held, moveOutDeductions(o, d, isAr));
    if (sums.over) return w(['مجموع الخصم أكبر من التأمين المحفوظ.', 'The deductions are more than the deposit held.']);
  }
  if (step === 'review') {
    for (const s of moveOutSteps(o)) if (s !== 'review') { const why = stepWaits(o, d, s, isAr, today); if (why) return why; }
  }
  return undefined;
}

/** The one save, holding only the steps still to do. */
export function moveOutPayload(o: Row, d: MoveOutDraft, isAr: boolean): Row {
  const l = lease(o), steps = moveOutSteps(o), body: Row = { lease_id: l.id, request_key: d.requestKey }, repairOk = canRepair(o);
  if (steps.includes('end')) body.end = { kind: endKind(l.status, d.endedOn, l.ends_on), ended_on: d.endedOn, reason: d.reason.trim() };
  const count = d.keysCount.trim() ? Number(d.keysCount.trim()) : undefined;
  if (steps.includes('keys')) body.keys = { returned: d.keys, ...(count !== undefined && steps.includes('inspection') ? { count } : {}) };
  if (steps.includes('inspection')) {
    const items = moveOutItems(o), results: Row = {}, photos: Row[] = [], repairs: Row[] = [];
    for (const it of items) {
      const e = d.entries[it.key] ?? blankEntry();
      results[it.key] = { condition: e.condition, ...(e.note.trim() ? { note: e.note.trim() } : {}), ...(it.reading && e.reading.trim() ? { reading: e.reading.trim() } : {}) };
      if (e.photo) photos.push({ item_key: it.key, file_id: e.photo.id });
      if (damaged(e.condition) && e.repair && repairOk)
        repairs.push({ item_key: it.key, title: e.title.trim(), ...(e.note.trim() ? { description: e.note.trim() } : {}), ...(e.category ? { category: e.category } : {}) });
    }
    body.inspection = { results, photos, ...(d.notes.trim() ? { notes: d.notes.trim() } : {}), outcome: chosenOutcome(repairOk ? d : { ...d, entries: noRepairs(d.entries) }), repairs };
  }
  if (steps.includes('deposit') && d.propose)
    body.deposit = { deductions: moveOutDeductions(o, d, isAr).map(({ repair: _repair, ...x }) => x) };
  return body;
}

const noRepairs = (entries: Record<string, MoveOutEntry>) => Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, { ...e, repair: false }]));

/** The step a refusal belongs to, so the task can take the person there. */
export interface MoveOutRefusal {
  message: Words;
  step?: MoveOutStep;
  items?: string[];
}

/** app_pm_move_out's refusals in plain words (W4/W5); undefined for one the shared words already cover. */
export function moveOutRefusal(reason: unknown, o: Row | null, isAr: boolean): MoveOutRefusal | undefined {
  const raw = reason instanceof Error ? reason.message : String(reason ?? ''), code = raw.split(':')[0]?.trim() ?? '', rest = raw.slice(code.length + 1).trim();
  switch (code) {
    case 'lease_state': return { message: ['تغيّرت حالة العقد منذ فتح المهمة. أغلقها وافتحها من جديد.', 'The lease changed since this task opened. Close it and open it again.'] };
    case 'reason_required': return { step: 'end', message: ['اكتب سبب إنهاء العقد.', 'Write why the lease ends.'] };
    case 'not_moved_in': return { message: ['لم يسكن المستأجر هذه الوحدة، فلا تسليم لها. ألغِ العقد أو افسخه من «إجراءات أخرى».', 'The tenant never moved in, so there is nothing to hand back. Cancel or terminate the lease from More actions.'] };
    case 'end_day': return { step: 'end', message: ['يوم الإنهاء من بداية العقد حتى اليوم.', 'The end day is from the lease’s start to today.'] };
    case 'file_not_found': return { step: 'inspection', message: ['لم نجد إحدى الصور المرفوعة. ارفع الصورة من جديد وأعد الحفظ.', 'One of the uploaded photos was not found. Upload it again and save again.'] };
    case 'unit_not_found': return { message: ['لم تعد وحدة هذا العقد متاحة لك. لم يُحفظ شيء.', 'This lease’s unit is no longer available to you. Nothing was saved.'] };
    case 'template_missing': return { step: 'inspection', message: ['لا توجد قائمة فحص للتسليم. يضيفها مسؤول الإعدادات في «قوائم الفحص».', 'There is no move-out checklist. A settings administrator adds it in Inspection checklists.'] };
    case 'inspection_results': return { step: 'inspection', message: ['تغيّرت قائمة الفحص منذ فتح المهمة. أغلقها وافتحها من جديد.', 'The checklist changed since this task opened. Close it and open it again.'] };
    case 'move_out_done': return { message: ['سُلّمت هذه الوحدة من قبل. أغلق المهمة لترى العقد.', 'This unit was already handed back. Close the task to see the lease.'] };
    case 'keys_required': return { step: 'keys', message: ['أكّد استلام المفاتيح قبل تسجيل الخروج.', 'Confirm the keys are back before the move-out.'] };
    case 'inspection_incomplete': {
      const kinds: Record<string, Gap['need']> = { result: 'condition', photo: 'photo', reading: 'reading' };
      const gaps = rest.split(',').map((part) => part.trim().split(':')).filter(([k, item]) => kinds[k ?? ''] && item).map(([k, item]) => ({ item: item!, need: kinds[k!]! }));
      const text = o && gaps.length ? gapText(o, gaps, isAr) : '';
      return {
        step: 'inspection',
        items: [...new Set(gaps.map((g) => g.item))],
        message: [`لم يكتمل فحص التسليم${text ? ': ' + text : ''}. لم يُحفظ شيء؛ أكمله وأعد الحفظ.`, `The move-out inspection is not complete${text ? ': ' + text : ''}. Nothing was saved; complete it and save again.`],
      };
    }
    case 'inspection_required': return { step: 'inspection', message: ['سجّل فحص التسليم أولاً.', 'Record the move-out inspection first.'] };
    case 'inspection_outcome': return { step: 'inspection', message: ['اختر ما تحتاجه الوحدة بعد الفحص.', 'Choose what the unit needs next.'] };
    case 'deduction_evidence': return { step: 'deposit', message: ['كل خصم يحتاج مبلغاً وسبباً ودليلاً: صورة أو طلب صيانة.', 'Each deduction needs an amount, a reason and evidence: a photo or a repair.'] };
    case 'deduction_over': return { step: 'deposit', message: ['مجموع الخصم أكبر من التأمين المحفوظ.', 'The deductions are more than the deposit held.'] };
    case 'deposit_open': return { message: ['للعقد تسوية تأمين قائمة في التحصيل. أطفئ «اقتراح التسوية الآن» وأعد الحفظ.', 'This lease already has a deposit settlement in Collections. Turn off “Propose the settlement now” and save again.'] };
    case 'no_deposit': return { message: ['لا يوجد تأمين محفوظ لهذا العقد. أطفئ «اقتراح التسوية الآن» وأعد الحفظ.', 'No deposit is held for this lease. Turn off “Propose the settlement now” and save again.'] };
    case 'request_fields': return { step: 'inspection', message: ['لكل بند يُرسل للصيانة عنوان واضح.', 'Each item sent to maintenance needs a clear title.'] };
    case 'permission_required': return { message: ['لم تعد تملك صلاحية إحدى الخطوات. لم يُحفظ شيء؛ اطلب من صاحب الصلاحية إكمالها.', 'You no longer hold the permission for one of the steps. Nothing was saved; ask someone who holds it to finish.'] };
    case 'rent_off': return { message: ['الإيجارات غير مفعّلة، فلا يُقترح تسوية للتأمين الآن. أطفئ «اقتراح التسوية الآن» وأعد الحفظ.', 'Rent is switched off, so no deposit settlement can be proposed now. Turn off “Propose the settlement now” and save again.'] };
    case 'request_key': return { message: ['انتهت صلاحية هذه المهمة. أغلقها وافتحها من جديد.', 'This task has expired. Close it and open it again.'] };
    default: return undefined;
  }
}
