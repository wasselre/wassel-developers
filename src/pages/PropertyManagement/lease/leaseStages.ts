/**
 * Change 3: the lease's five fixed stages and, for each, the original commands it holds. Pure: it only lays out what
 * `leaseActionAvailable` (LeaseDecision.tsx) already decides, and says in words why a command waits (W7/P1.5).
 * Statuses, permissions and commands are unchanged.
 */
import type { Row } from '@/lib/propertyManagement/api';
import { formatDate } from '@/components/ui/standard/dates';
import { leaseActionAvailable, type LeaseAction } from '../LeaseDecision';

export type Words = readonly [ar: string, en: string];
export type LeaseStageKey = 'draft' | 'approved' | 'active' | 'moveout' | 'settlement';

export interface LeaseStageAction {
  kind: LeaseAction;
  available: boolean;
  /** Why it cannot be used now; set exactly when `available` is false. */
  waiting?: Words;
}

export interface LeaseStage {
  key: LeaseStageKey;
  name: Words;
  actions: LeaseStageAction[];
}

export const LEASE_STAGE_NAMES: Record<LeaseStageKey, Words> = {
  draft: ['مسودة', 'Draft'],
  approved: ['معتمد (رقم إيجار)', 'Approved (Ejar number)'],
  active: ['ساري', 'Active'],
  moveout: ['الخروج', 'Move-out'],
  settlement: ['التسوية', 'Settlement'],
};

const ORDER: LeaseStageKey[] = ['draft', 'approved', 'active', 'moveout', 'settlement'];
const AFTER_APPROVAL = ['approved', 'active', 'ended', 'terminated'];
const ENDED = ['ended', 'terminated'];

/** The current stage's index, or null for a cancelled lease (shown as a chip, P12.2). */
export function leaseStageIndex(row: Row): number | null {
  const status = String(row.status ?? '');
  if (status === 'cancelled') return null;
  if (status === 'approved') return 1;
  if (status === 'active') return 2;
  if (ENDED.includes(status)) return row.moved_out_at ? 4 : 3;
  return 0;
}

const versions = (row: Row) => (row.versions ?? []) as Row[];
const inspections = (row: Row) => (row.inspections ?? []) as Row[];
const openInspection = (row: Row, kind: string) => inspections(row).find((i) => i.kind === kind && i.status !== 'cancelled');

const PERMISSION = {
  manage: ['يحتاج صلاحية إدارة التأجير.', 'Needs the leasing management permission.'],
  approve: ['يحتاج صلاحية اعتماد العقود.', 'Needs the lease approval permission.'],
  ejar: ['يحتاج صلاحية تسجيل رقم إيجار.', 'Needs the Ejar number permission.'],
  inspect: ['يحتاج صلاحية الفحوصات.', 'Needs the inspections permission.'],
} as const satisfies Record<string, Words>;

/** Why a command waits, in the order a person would fix it: the stage first, then the facts, then the permission. */
function waitingFor(row: Row, kind: LeaseAction): Words {
  const status = String(row.status ?? '');
  const started = status === 'active' || ENDED.includes(status);
  switch (kind) {
    case 'version_submit':
      if (versions(row).some((v) => v.status === 'submitted')) return ['أُرسلت النسخة وتنتظر الاعتماد من شخص يملك صلاحية «اعتماد نسخ العقود وبدء العقود وإنهاؤها».', 'The version is sent and waits for approval by someone who holds the “Approve lease versions, start and end leases” permission.'];
      if (!versions(row).some((v) => v.status === 'draft')) return ['لا توجد نسخة مسودة للإرسال.', 'There is no draft version to send.'];
      return PERMISSION.manage;
    case 'version_approve':
    case 'version_reject':
      if (!versions(row).some((v) => v.status === 'submitted')) return ['ينتظر إرسال المسودة للاعتماد.', 'Waits for the draft to be sent for approval.'];
      return PERMISSION.approve;
    case 'ejar_record':
      if (!AFTER_APPROVAL.slice(0, 2).includes(status)) return ['ينتظر اعتماد العقد.', 'Waits for the lease to be approved.'];
      return PERMISSION.ejar;
    case 'activate':
      if (status === 'draft') return ['ينتظر اعتماد العقد.', 'Waits for the lease to be approved.'];
      if (!row.ejar) return ['ينتظر رقم إيجار.', 'Waits for the Ejar number.'];
      return PERMISSION.approve;
    case 'inspection_in':
      if (!started) return ['ينتظر بدء العقد.', 'Waits for the lease to start.'];
      if (openInspection(row, 'move_in')) return ['فحص الاستلام مسجل في الفحوصات.', 'The move-in inspection is in Inspections.'];
      return PERMISSION.inspect;
    case 'move_in':
      if (!started) return ['ينتظر بدء العقد.', 'Waits for the lease to start.'];
      return PERMISSION.manage;
    case 'end':
      if (!started) return ['ينتظر بدء العقد.', 'Waits for the lease to start.'];
      return PERMISSION.approve;
    case 'move_out':
      if (!ENDED.includes(status)) return ['ينتظر انتهاء العقد أو فسخه.', 'Waits for the lease to end or be terminated.'];
      return PERMISSION.manage;
    case 'inspection_out':
      if (!row.moved_out_at) return ['ينتظر تسجيل الخروج واستلام المفاتيح.', 'Waits for the move-out with keys back.'];
      if (openInspection(row, 'move_out')) return ['فحص التسليم مسجل في الفحوصات.', 'The move-out inspection is in Inspections.'];
      return PERMISSION.inspect;
    case 'terminate':
      if (!started || ENDED.includes(status)) return ['يُفسخ العقد الساري فقط.', 'Only an active lease can be terminated.'];
      return PERMISSION.approve;
    case 'cancel':
      if (!['draft', 'approved'].includes(status) || row.moved_in_at) return ['يُلغى العقد الذي لم يبدأ فقط.', 'Only a lease that has not started can be cancelled.'];
      return PERMISSION.approve;
  }
  return ['غير متاح الآن.', 'Not available now.'];
}

export function leaseStageAction(row: Row, kind: LeaseAction): LeaseStageAction {
  if ((kind === 'inspection_in' || kind === 'move_in') && row.renewal_of && String(row.status ?? '') === 'approved') {
    // M5 (owner UI rule 3): an approved renewal keeps these steps in view, greyed with why. Starting it marks it moved in (RN-3).
    return { kind, available: false, waiting: ['التجديد يكمل سكن المستأجر: بدؤه يسجل الاستلام، فلا فحص استلام ولا استلام.', 'A renewal continues the tenant’s stay: starting it records the move-in, so there is no move-in inspection or move-in.'] };
  }
  const available = leaseActionAvailable(row, kind);
  if (!available) return { kind, available, waiting: waitingFor(row, kind) };
  if (kind === 'activate' && !row.ejar) {
    // LeaseDecision refuses this too ("Record the Ejar number first").
    return { kind, available: false, waiting: ['ينتظر رقم إيجار.', 'Waits for the Ejar number.'] };
  }
  if (kind === 'activate' && renewalStartsLater(row, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date()))) {
    // A renewal starts on its first day, when it is also marked moved in (app_pm_leases_renewal_start_guard).
    const day = String(row.starts_on ?? '').slice(0, 10);
    let ar = day, en = day;
    try { ar = formatDate(day, new Date(), 'ar'); en = formatDate(day, new Date(), 'en'); } catch { /* the day as stored */ }
    return { kind, available: false, waiting: [`يبدأ التجديد في يومه الأول، ${ar}.`, `A renewal starts on its first day, ${en}.`] };
  }
  if (kind === 'move_in' && !inspections(row).some((i) => i.kind === 'move_in' && i.status === 'completed')) {
    // LeaseDecision refuses this too ("Complete the move-in inspection first"); say it on the stage instead of in a dialog.
    return { kind, available: false, waiting: ['ينتظر إكمال فحص الاستلام.', 'Waits for the move-in inspection to be completed.'] };
  }
  return { kind, available };
}

/** The commands each stage holds now. A command already done for this lease leaves its stage (its result is the stage's status). */
export function leaseStages(row: Row): LeaseStage[] {
  const status = String(row.status ?? '');
  const act = (kind: LeaseAction) => leaseStageAction(row, kind);
  const draftVersion = versions(row).some((v) => v.status === 'draft' || v.status === 'submitted');
  const draft: LeaseAction[] = status === 'draft' || draftVersion ? ['version_submit', 'version_approve', 'version_reject'] : [];
  // With the number typed, starting the lease is next; typing it again stays beside it as a correction.
  const approved: LeaseAction[] = status === 'approved' && row.ejar ? ['activate', 'ejar_record'] : status === 'draft' || status === 'approved' ? ['ejar_record', 'activate'] : [];
  // A running lease may still have its Ejar number typed or corrected (LeaseDecision allows it while active).
  const correction: LeaseAction[] = status === 'active' ? ['ejar_record'] : [];
  // An approved renewal is not received (RN-3): starting it marks it moved in; its move-in steps stay greyed with why (M5).
  const active: LeaseAction[] = row.moved_in_at ? (status === 'active' ? ['end', ...correction] : []) : ['inspection_in', 'move_in', 'end', ...correction];
  // A lease the tenant never moved into has no move-out to record (RV-MO-6): the database refuses it.
  // The tenant stays under a renewal (BW-RN-1): no move-out and no move-out inspection here; the last lease of the stay has them.
  const renewed = !!row.continued_by || !!row.renewal;
  const moveout: LeaseAction[] = renewed || row.moved_out_at || !row.moved_in_at ? [] : ['move_out'];
  const settlement: LeaseAction[] = renewed || (row.moved_out_at && openInspection(row, 'move_out')) ? [] : ['inspection_out'];
  const lists: Record<LeaseStageKey, LeaseAction[]> = { draft, approved, active: status === 'draft' || status === 'approved' || status === 'active' ? active : [], moveout, settlement };
  return ORDER.map((key) => ({ key, name: LEASE_STAGE_NAMES[key], actions: lists[key].map(act) }));
}

/**
 * The one main command: the first usable command of the current stage (P1.2). Ending a running lease is never the main
 * command: once the tenant has moved in, the everyday job is collecting rent, so the schedule's "Record payment" is
 * the page's main button instead (`leaseRunning`). Correcting the Ejar number of a running lease is never main either.
 */
export function leaseMainAction(row: Row): LeaseAction | null {
  const index = leaseStageIndex(row);
  if (index === null) return null;
  return leaseStages(row)[index]?.actions.find((a) => a.available && a.kind !== 'end' && !(a.kind === 'ejar_record' && String(row.status) === 'active'))?.kind ?? null;
}

/** The single-step commands «استلام الوحدة» (move-in in one task) replaces on the stages; the lease page lists them under «إجراءات أخرى». */
/** A renewal is started on or after its first day, never before (app_pm_leases_renewal_start_guard). */
export function renewalStartsLater(lease: Row, today: string): boolean {
  return !!lease.renewal_of && String(lease.status ?? '') === 'approved' && String(lease.starts_on ?? '').slice(0, 10) > today;
}

export const MOVE_IN_SINGLE_STEPS: LeaseAction[] = ['activate', 'inspection_in', 'move_in'];

/** The one-task commands that can be a stage's main command: «استلام الوحدة» and «تسليم الوحدة». */
export type LeaseTaskCommand = 'move_in_task' | 'move_out_task';

/**
 * The stages' one main command with the one-task commands the page offers. «استلام الوحدة», when offered (an approved or
 * running lease nobody has moved into), is main on its stage unless it waits; «تسليم الوحدة» is main once the lease has ended (on a
 * running lease the everyday job is collecting rent, so it stays secondary there); otherwise `leaseMainAction`.
 */
export function leaseStageMain(row: Row, offered: { moveIn?: boolean; moveOut?: boolean; moveInWaits?: boolean }): LeaseAction | LeaseTaskCommand | null {
  const index = leaseStageIndex(row);
  if (index === null) return null;
  // A greyed «استلام الوحدة» is not main: the stage's first usable command is (typing the Ejar number, UI-MI-1).
  if (offered.moveIn && !offered.moveInWaits) return 'move_in_task';
  if (offered.moveIn) return leaseStages(row)[index]?.actions.find((a) => a.available && !MOVE_IN_SINGLE_STEPS.includes(a.kind) && a.kind !== 'end' && !(a.kind === 'ejar_record' && (String(row.status) === 'active' || !!row.ejar)))?.kind ?? null;
  if (offered.moveOut && index >= 3) return 'move_out_task';
  return leaseMainAction(row);
}

/** A running lease the tenant lives in: its main button is the schedule's "Record payment". */
export const leaseRunning = (row: Row) => String(row.status ?? '') === 'active' && !!row.moved_in_at;

/** The fixed header's ending command: cancel before the lease starts, terminate once it runs. */
export function leaseEndingAction(row: Row): LeaseStageAction {
  const status = String(row.status ?? '');
  return leaseStageAction(row, status === 'draft' || status === 'approved' ? 'cancel' : 'terminate');
}
