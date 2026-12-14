/**
 * A cancelled deal's money (docs/sales/deal-money.md): what was paid, refunded, kept, moved or still waits.
 * The database adds it up (app_deal_money, migrations 20261213210000 and 20261213211000); this module only
 * carries its answer and its words, so no screen works out an amount.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';

type Words = [string, string];
export type MoneyState = 'decision' | 'deposit_check' | 'deposit_retype' | 'reversal_check' | 'reversal_record' | 'choose_target' | 'to_approve' | 'to_pay' | 'open' | 'settled';
export interface PersonNames { name_ar: string | null; name_en: string | null }
export interface DealLabel { id: string; number?: string; status?: string; unit_id?: string; unit_number?: string; project_id?: string; project_name?: string }
export interface MoneyTarget extends DealLabel { need: number; same_project: boolean }
export interface MovePreview { to_deposit: number; lines: Array<{ label_ar: string; label_en: string; due_date: string; amount: number }>; unplaced: number }
export type StepKind = 'refund' | 'deduction' | 'move';
export type DeductionType = 'no_refund' | 'penalty' | 'admin_fee' | 'actual_cost' | 'other';
export interface MoneyStep {
  id: string; kind: StepKind; amount: number; reason?: string; status: 'requested' | 'approved' | 'paid' | 'rejected' | 'reversed';
  deduction_type?: DeductionType; evidence?: string; before_rules?: boolean; mine?: boolean; blocked?: 'own_request' | 'own_approval';
  payee?: string; payee_reason?: string; target?: DealLabel; transfer_reference?: string; to_deposit?: number; preview?: MovePreview;
  paid_on?: string; method?: string; reference?: string; receipt_file_id?: string; paid_from?: string; close_reason?: string;
  requested_at: string; approved_at?: string; paid_at?: string; closed_at?: string;
  requested_by?: PersonNames; approved_by?: PersonNames; paid_by?: PersonNames; closed_by?: PersonNames;
}
export interface DepositCheck {
  id: string; amount: number; before?: number; reservation_amount?: number; note: string; status: 'requested' | 'approved' | 'rejected' | 'replaced';
  requested_at: string; requested_by?: PersonNames; mine?: boolean; blocked?: 'own_request'; closed_at?: string; closed_by?: PersonNames; close_reason?: string;
}
export interface ReversedPayment {
  id: string; amount: number; paid_on: string; method: string; reference?: string; receipt_file_id?: string; instalment_id: string; recorded_by?: PersonNames;
  reversed_at: string; reversed_by?: PersonNames; reason?: string; status: 'replaced' | 'agreed' | 'waiting' | 'refused'; blocked?: 'own_reversal' | 'own_decision';
  answer?: { agreed: boolean; reason?: string; at: string; by?: PersonNames };
}
export interface DealMoneyFull {
  visible: true; state: MoneyState | null; two_people: boolean;
  totals: { deposit: number; deposit_known: boolean; payments: number; paid: number; refunded: number; kept: number; moved: number; moved_in: number; waiting: number; available: number;
    reservation_amount: number | null; own_deposit: number };
  evidence_file_id: string | null;
  /** Nobody confirmed the payment: what stands behind it. Null once it is confirmed, or when nothing says money arrived. */
  unconfirmed?: Unconfirmed | null;
  moved_in: Array<{ id: string; amount: number; from: DealLabel; to_deposit: number; unplaced: number; approved_at: string }>;
  targets: MoneyTarget[]; deposit_checks: DepositCheck[]; reversed_payments: ReversedPayment[];
  settlement: { decision: 'refund' | 'keep' | 'move' | null; reason: string | null; at: string; by: PersonNames | null; deposit_source: 'confirmed' | 'typed' | 'before_rules'; deposit_note: string | null; deposit_agreed: boolean } | null;
  can: { request: boolean; approve: boolean; pay: boolean };
  steps: MoneyStep[];
  /** How a refund may be paid: the company's own payment methods. */
  payment_methods: Array<{ value: string; label_ar: string; label_en: string }>;
}
export type DealMoney = DealMoneyFull | { visible: false; state: MoneyState | null };
export type MoneyAction = 'decide' | 'request' | 'correct_deposit' | 'approve_deposit' | 'reject_deposit' | 'agree_reversal' | 'refuse_reversal' | 'choose_target'
  | 'approve' | 'reject' | 'withdraw' | 'pay' | 'reverse';

export interface DealMoneyApi {
  load: (tx: string) => Promise<DealMoney>;
  action: (action: MoneyAction, tx: string, payload: Record<string, unknown>) => Promise<void>;
  /** The payer's own upload, on no record: people who see a deal do not all see its amounts. */
  uploadReceipt: (file: File) => Promise<string>;
  openFile: (id: string) => Promise<void>;
  /** The company's switch (refunds.settings): whether the client's money needs two people. */
  rules: () => Promise<MoneyRules>;
  saveRules: (rules: MoneyRules) => Promise<MoneyRules>;
}
export interface MoneyRules { two_people: boolean }
async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const supabaseDealMoneyApi: DealMoneyApi = {
  load: (tx) => call('app_deal_money', { p_tx: tx }),
  action: async (action, tx, payload) => { await call('app_deal_money_action', { p_action: action, p_tx: tx, p_payload: payload }); },
  uploadReceipt: async (file) => (await (await import('@/lib/files/client')).uploadFile(file, {})).id,
  openFile: async (id) => { window.open((await (await import('@/lib/files/client')).signDownloadUrl(id)).url, '_blank', 'noopener'); },
  rules: () => call('app_refund_settings', {}),
  saveRules: (rules) => call('app_refund_settings_save', { p_settings: rules }),
};
export const DealMoneyApiContext = createContext<DealMoneyApi>(supabaseDealMoneyApi);

export type Unconfirmed = 'cheque' | 'receipt' | 'none';
export const UNCONFIRMED: Record<Unconfirmed, Words> = {
  cheque: ['تم استلام الشيك ولم يتم تأكيده بعد', 'Cheque received, not confirmed yet'],
  receipt: ['أُرفق إيصال ولم يتم تأكيد الدفعة بعد', 'Receipt attached, payment not confirmed yet'],
  none: ['لم يتم تأكيد الدفعة بعد، ولا إيصال لها', 'Payment not confirmed yet, and no receipt'],
};
/** Before anybody decides, the line says how the deal ended and whether its money is sure. */
export const undecidedLine = (status: string | null | undefined, unconfirmed: Unconfirmed | null | undefined): Words => {
  const [ar, en] = status === 'expired' ? ['انتهت مدة الحجز', 'Expired'] : ['أُلغيت الصفقة', 'Cancelled'];
  return unconfirmed === 'cheque' ? [`${ar} والشيك غير مؤكد`, `${en}, the cheque isn’t confirmed`]
    : unconfirmed ? [`${ar} والدفعة غير مؤكدة`, `${en}, the payment isn’t confirmed`] : [`${ar} وفيها مبلغ`, `${en}, with money in it`];
};

/** Where the deal's money is now, and what it waits for: the card's chip and the two lines of a deal card. */
export const MONEY_STATE: Record<MoneyState, { now: Words; waiting: Words | null }> = {
  decision: { now: ['أُلغيت الصفقة وفيها مبلغ', 'Cancelled, with money in it'], waiting: ['قرار: استرداد أو نقل أو عدم استرداد', 'A decision: refund, move or no refund'] },
  deposit_check: { now: ['المبلغ الذي وصل مكتوب يدوياً', 'The amount that arrived was typed'], waiting: ['موافقة زميل على المبلغ', 'A colleague to agree to the amount'] },
  deposit_retype: { now: ['لم يُوافق على المبلغ المكتوب', 'The typed amount was not agreed to'], waiting: ['كتابة المبلغ الذي وصل من جديد', 'Typing the amount that arrived again'] },
  reversal_check: { now: ['في الصفقة دفعة معكوسة', 'A payment was reversed on this deal'], waiting: ['موافقة زميل على عكسها', 'A colleague to agree to the reversal'] },
  reversal_record: { now: ['لم يُوافق على عكس دفعة', 'A reversal was not agreed to'], waiting: ['تسجيل الدفعة من جديد', 'Recording the payment again'] },
  choose_target: { now: ['طُلب نقل المبلغ', 'A move was requested'], waiting: ['اختيار الصفقة التي ينتقل إليها', 'Choosing the deal it goes to'] },
  to_approve: { now: ['طلب بانتظار الاعتماد', 'A request was made'], waiting: ['اعتماد الطلب', 'Approving the request'] },
  to_pay: { now: ['اعتُمد الاسترداد', 'The refund was approved'], waiting: ['صرف المبلغ للعميل', 'Paying the client'] },
  open: { now: ['بقي للعميل مبلغ', 'Some of the client’s money is left'], waiting: ['قرار المبلغ المتبقي', 'A decision on the rest'] },
  settled: { now: ['تمت تسوية المبلغ', 'The money is settled'], waiting: null },
};
export const DEDUCTION_LABEL: Record<DeductionType, Words> = {
  no_refund: ['عدم استرداد', 'No refund'],
  penalty: ['غرامة إلغاء', 'Cancellation penalty'],
  admin_fee: ['رسوم إدارية', 'Admin fee'],
  actual_cost: ['تكلفة فعلية', 'Actual cost'],
  other: ['سبب آخر', 'Other'],
};
export const STEP_STATUS: Record<MoneyStep['status'], Words> = {
  requested: ['بانتظار الاعتماد', 'Waiting for approval'],
  approved: ['معتمد', 'Approved'],
  paid: ['صُرف للعميل', 'Paid to the client'],
  rejected: ['مرفوض', 'Rejected'],
  reversed: ['معكوس', 'Reversed'],
};
export const stepStatus = (s: Pick<MoneyStep, 'kind' | 'status'>): Words => (s.kind === 'refund' && s.status === 'approved' ? ['بانتظار الصرف', 'Waiting to be paid'] : STEP_STATUS[s.status]);
export const stepTitle = (s: Pick<MoneyStep, 'kind' | 'deduction_type'>): Words => (s.kind === 'refund' ? ['استرداد', 'Refund'] : s.kind === 'move' ? ['نقل إلى وحدة أخرى', 'Move to another unit']
  : s.deduction_type === 'no_refund' ? DEDUCTION_LABEL.no_refund : [`خصم · ${DEDUCTION_LABEL[s.deduction_type ?? 'other'][0]}`, `Deduction · ${DEDUCTION_LABEL[s.deduction_type ?? 'other'][1]}`]);
/** Why this person does not take the next action, when the two-person rule is the reason. */
export const BLOCKED_REASON: Record<'own_request' | 'own_approval' | 'own_reversal' | 'own_decision', Words> = {
  own_request: ['أنت من طلب هذا؛ يعتمده زميل آخر.', 'You asked for this; a colleague approves it.'],
  own_approval: ['أنت من اعتمد هذا الاسترداد؛ يسجّل صرفه زميل آخر.', 'You approved this refund; a colleague records the payout.'],
  own_reversal: ['أنت من عكس هذه الدفعة؛ يوافق زميل آخر.', 'You reversed this payment; a colleague agrees to it.'],
  own_decision: ['أنت من ألغى الصفقة أو قرّر مبلغها؛ يوافق زميل آخر.', 'You cancelled this deal or decided on its money; a colleague agrees to it.'],
};
/** `unit`: the unit's one name on every screen (useUnitRefTitle). */
export const unitLabel = (d: Pick<DealLabel, 'unit_id' | 'unit_number' | 'project_name' | 'number'> | undefined, isAr: boolean, unit: (unit: { id?: string; number?: string }) => string | null): string =>
  [(d && unit({ id: d.unit_id, number: d.unit_number })) ?? d?.number, d?.project_name].filter(Boolean).join(' · ') || (isAr ? 'صفقة أخرى' : 'Another deal');

/** Does a typed deposit wait for a colleague? The same rule as the database, to say so before the press. */
export const typedNeedsColleague = (typed: number, ownDeposit: number, unconfirmed: Unconfirmed | null | undefined, agreed?: number): boolean =>
  typed !== agreed && !(ownDeposit > 0 && typed === ownDeposit && typed >= (agreed ?? 0) && (unconfirmed ?? 'receipt') === 'receipt');
/** The reversed payments that still take money away from the client. */
export const openReversals = (m: DealMoneyFull): ReversedPayment[] => m.reversed_payments.filter((p) => p.status === 'waiting' || p.status === 'refused');
