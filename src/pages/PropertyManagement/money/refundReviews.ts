/**
 * «بانتظار مراجعة الاسترداد» / "Refund review" (UI-CD-1, BW-CD-1): paid dues of cancelled leases waiting for the office's
 * decision (app_pm_rent's refund_reviews, migration 20261208670000). The decision is the database's
 * app_pm_due_refund_decide, Finance's own pm.finance.manage (can.refund_decide); nothing here moves money.
 */
import type { Row } from '@/lib/propertyManagement/api';

type Words = readonly [ar: string, en: string];
export type RefundDecision = 'refunded' | 'kept';

export interface RefundReview extends Row {
  id: string;
  lease_id: string;
  number: string;
  unit: string;
  tenant: string;
  paid: number;
  left: number;
  flagged_at: string;
}

export const REFUND_DECISIONS: RefundDecision[] = ['refunded', 'kept'];
export const REFUND_DECISION_WORDS: Record<RefundDecision, Words> = {
  refunded: ['تم الرد للمستأجر', 'Refunded to the tenant'],
  kept: ['يبقى للمالك', 'Kept for the owner'],
};

/** The rows the rent read sent, typed; an absent list (an older read) is none. */
export function refundReviews(data: Row | null | undefined): RefundReview[] {
  return ((data?.refund_reviews ?? []) as Row[]).filter((r) => r && r.id).map((r) => ({
    ...r,
    id: String(r.id),
    lease_id: String(r.lease_id ?? ''),
    number: String(r.number ?? ''),
    unit: String(r.unit ?? ''),
    tenant: String(r.tenant ?? ''),
    paid: Number(r.paid ?? 0) || 0,
    left: Number(r.left ?? 0) || 0,
    flagged_at: String(r.flagged_at ?? ''),
  }));
}

/** Why the decision cannot be saved yet, or undefined. */
export function refundDecisionWaits(decision: string, note: string): Words | undefined {
  if (!REFUND_DECISIONS.includes(decision as RefundDecision)) return ['اختر القرار.', 'Choose the decision.'];
  if (!note.trim()) return ['اكتب ملاحظة القرار.', 'Write a note for the decision.'];
  return undefined;
}

/** Who decides, for a person without pm.finance.manage (W7, said once). */
export const REFUND_WHO: Words = ['يقرّر الاسترداد صاحب صلاحية «إدارة المالية».', 'Someone with the “Manage finance” permission decides refunds.'];

/** The database's refusals of a decision, in plain words; undefined for one the shared words already cover. */
export function refundRefusal(reason: unknown): Words | undefined {
  const raw = reason instanceof Error ? reason.message : String(reason ?? ''), code = raw.split(':')[0]?.trim() ?? '';
  switch (code) {
    case 'refund_decided': return ['قُرّر هذا الاسترداد من قبل بقرار آخر. حدّث القائمة.', 'This refund was already decided another way. Refresh the list.'];
    case 'refund_not_flagged': return ['لم يعد هذا الاستحقاق بانتظار مراجعة الاسترداد. حدّث القائمة.', 'This due is no longer waiting for a refund review. Refresh the list.'];
    case 'reason_required': return ['اكتب ملاحظة القرار.', 'Write a note for the decision.'];
    case 'refund_decision': return ['اختر: تم الرد للمستأجر، أو يبقى للمالك.', 'Choose: refunded to the tenant, or kept for the owner.'];
    case 'due_not_found': return ['لم يعد هذا الاستحقاق متاحاً لك. حدّث القائمة.', 'This due is no longer available to you. Refresh the list.'];
    default: return undefined;
  }
}

/** A due's refund state on the lease schedule (UI-CD-4): waiting, decided, or nothing to say. */
export function dueRefundState(due: Row): 'waiting' | RefundDecision | null {
  if (!due.refund_review_at) return null;
  if (due.refund_decision === 'refunded' || due.refund_decision === 'kept') return due.refund_decision;
  return due.refund_decided_at ? null : 'waiting';
}

/** The paid dues a cancel would keep for refund review (UI-CD-2), from the schedule when it is read. */
export function paidOnSchedule(dues: Row[] | null | undefined): { count: number; amount: number } | null {
  if (!dues) return null;
  const paid = dues.filter((d) => !d.cancelled && Number(d.allocated ?? 0) > 0);
  return { count: paid.length, amount: paid.reduce((sum, d) => sum + (Number(d.allocated) || 0), 0) };
}

/** The lease history's detail for lease_cancelled_dues ({cancelled, kept, refund_review}). */
export function cancelledDuesDetail(details: unknown): { cancelled: number; kept: number; paid: number } | null {
  const d = details as Row | null;
  if (!d || typeof d !== 'object' || !('cancelled' in d)) return null;
  return { cancelled: Number(d.cancelled) || 0, kept: Number(d.kept) || 0, paid: Number(d.refund_review) || 0 };
}
