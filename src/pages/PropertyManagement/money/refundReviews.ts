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

/** A typed refund amount ("1,234.50", Arabic digits) as a number with at most two decimals, or null. */
export function refundAmount(raw: string): number | null {
  const text = String(raw ?? '').replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\u066b/g, '.').replace(/[,\u066c\s]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

const cents = (v: number) => Math.round(v * 100) / 100;

/** app_pm_due_fee_back's answer for the whole paid amount (20261208910000). */
export interface RefundFeeBack {
  paid: number;
  fee: number;
  vat: number;
  total: number;
  rent_vat: number;
  /** Paid for days after an early end (20261216190100), or null when the due was not flagged by one. */
  after_end: number | null;
  /** The first day the refund can be dated, as the database decides it (20261216210000): the cancellation or early end,
   * and never before the money came in. Null when the read does not give it. */
  refund_floor: string | null;
  owners: Array<{ party_id: string; name: string; rent: number; fee: number }>;
}

/** The fee read typed; null for an answer without the paid amount. */
export function refundFeeBack(data: Row | null | undefined): RefundFeeBack | null {
  if (!data || typeof data !== 'object') return null;
  const n = (v: unknown) => Number(v ?? 0) || 0;
  return {
    paid: n(data.paid), fee: n(data.fee), vat: n(data.vat), total: n(data.total), rent_vat: n(data.rent_vat),
    after_end: data.after_end == null || !Number.isFinite(Number(data.after_end)) ? null : Number(data.after_end),
    refund_floor: /^\d{4}-\d{2}-\d{2}/.test(String(data.refund_floor ?? '')) ? String(data.refund_floor).slice(0, 10) : null,
    owners: ((Array.isArray(data.owners) ? data.owners : []) as Row[]).filter((o) => o && typeof o === 'object')
      .map((o) => ({ party_id: String(o.party_id ?? ''), name: String(o.name ?? ''), rent: n(o.rent), fee: n(o.fee) })),
  };
}

/** What «refunded» does for `amount` of the `paid` money: the read is for all of it, a part refund takes its share
 * (amount / paid), as the database does. */
export function refundPreview(back: RefundFeeBack, amount: number, paid: number) {
  const share = paid > 0 ? Math.min(Math.max(amount, 0), paid) / paid : 0;
  const owners = back.owners.map((o) => ({ ...o, rent: cents(o.rent * share), fee: cents(o.fee * share) }))
    .filter((o) => o.rent > 0 || o.fee > 0);
  const feeVat = cents(back.vat * share), rentVat = cents(back.rent_vat * share);
  return { owners, fee: cents(back.total * share), vat: cents(feeVat + rentVat), kept: cents(paid - amount), creditNote: feeVat > 0 || rentVat > 0 };
}

/** The decision's answer for «refunded»: what was refunded and the fee returned to each owner, with its VAT. */
export function refundRecorded(data: unknown): { refunded: number; vat: number; owners: Array<{ name: string; amount: number }> } | null {
  const d = data as Row | null;
  if (!d || typeof d !== 'object' || d.decision !== 'refunded') return null;
  const back = (d.fee_returned ?? {}) as Row;
  return {
    refunded: Number(d.refunded ?? 0) || 0,
    vat: Number(back.vat ?? 0) || 0,
    owners: ((Array.isArray(back.owners) ? back.owners : []) as Row[]).map((o) => ({ name: String(o.name ?? ''), amount: Number(o.amount ?? 0) || 0 })).filter((o) => o.amount > 0),
  };
}

/** Why «refunded» cannot be saved yet, or undefined: an amount over 0 and at most what was paid, the day (not after today),
 * the transfer reference, and the credit note when VAT goes back. */
export function refundedWaits(f: { amount: string; paid: number; paidOn: string; today: string; from?: string; reference: string; creditNeeded: boolean; creditNote: string }): Words | undefined {
  const amount = refundAmount(f.amount);
  if (amount === null || amount <= 0 || amount > f.paid) return ['اكتب مبلغ الرد: أكبر من صفر ولا يزيد على المدفوع.', 'Write the refund: more than 0 and no more than what was paid.'];
  if (!f.paidOn || f.paidOn > f.today) return ['اختر يوم الرد للمستأجر، ولا يكون بعد اليوم.', 'Choose the day the tenant was paid back, not after today.'];
  if (f.from && f.paidOn < f.from) return ['اختر يوماً لا يسبق إلغاء العقد أو إنهاءه؛ يُرد المال بعد استلامه.', 'Choose a day on or after the lease was cancelled or ended; money is paid back after it came in.'];
  if (!f.reference.trim()) return ['اكتب مرجع تحويل الرد.', 'Write the refund transfer’s reference.'];
  if (f.creditNeeded && !f.creditNote.trim()) return ['اكتب رقم الإشعار الدائن.', 'Write the credit note number.'];
  return undefined;
}

/** The first day a refund can be dated (RV-T20-1): the Riyadh day the due was flagged, when its lease was cancelled. The
 * database also refuses a day before the money came in (refund_paid_on). */
export function refundFloor(flaggedAt: unknown): string {
  const at = new Date(String(flaggedAt ?? ''));
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The refund picker's earliest day: the database's floor when the decision's read gives it (an early end's own day, a
 * receipt that came in later: M1 and the TEST check of 14 Dec), else the day the due was flagged. */
export function refundMin(back: RefundFeeBack | null, flaggedAt: unknown): string {
  return back?.refund_floor || refundFloor(flaggedAt);
}

/** The database's refusal code ("credit_note_required: …" → "credit_note_required"). */
export function refundCode(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason ?? '');
  return raw.split(':')[0]?.trim() ?? '';
}

/** Who decides, for a person without pm.finance.manage (W7, said once). */
export const REFUND_WHO: Words = ['يقرّر الاسترداد صاحب صلاحية «إدارة المالية».', 'Someone with the “Manage finance” permission decides refunds.'];

/** The database's refusals of a decision, in plain words; undefined for one the shared words already cover. */
export function refundRefusal(reason: unknown): Words | undefined {
  switch (refundCode(reason)) {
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
