/**
 * Deals (docs/sales/deals.md): every reservation from the request to the keys
 * handover. The database keeps the facts (app_deals / app_deal_action,
 * migration 20261025200000); this module works out each deal's stage, what it
 * waits for and its labels, so the list, the filters and the deal panel agree.
 */
import { money as riyals } from '@/components/ui/standard/format';
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';
import { MONEY_STATE, undecidedLine, type MoneyState, type Unconfirmed } from './money';

export type ReservationStatus = 'draft' | 'confirmed' | 'sold' | 'expired' | 'cancelled';
export type FinancingStatus = 'documents_required' | 'bank_submitted' | 'valuation' | 'approval' | 'checks' | 'contract' | 'completed' | 'rejected' | 'valuation_below_price';
export type TransferStatus = 'pending' | 'form_issued' | 'scheduled' | 'completed';

export interface DealRow {
  id: string;
  created_at: string;
  updated_at: string;
  number: string | null;
  status: ReservationStatus;
  reservation_date: string | null;
  expires_at: string | null;
  sent_at: string | null;
  client_signed_at: string | null;
  receipt_at: string | null;
  confirmed_at: string | null;
  sold_at: string | null;
  cancelled_at: string | null;
  payment_method: 'cash' | 'financing' | null;
  agreed_price: number | string | null;
  reservation_amount: number | string | null;
  refund_status: 'requested' | 'approved' | 'paid' | null;
  refund_amount: number | string | null;
  /** Where a cancelled deal's money is (docs/sales/deal-money.md); null: nothing was paid, or the deal is open. */
  money_state?: MoneyState | null;
  /** While nobody has decided: what stands behind a payment nobody confirmed. */
  unconfirmed?: Unconfirmed | null;
  hold_extended_at: string | null;
  handover: { planned_date?: string; completed_at?: string; report_file_id?: string };
  client: { id: string | null; name: string | null; phone: string | null };
  unit: { id: string | null; number: string | null; status: string | null };
  project: { id: string | null; name: string | null };
  sales_rep: { id: string | null; name_ar: string | null; name_en: string | null };
  financing: { id: string; status: FinancingStatus; bank_name: string | null; last_step_at: string | null } | null;
  transfer: { id: string; status: TransferStatus; transfer_date: string | null; last_step_at: string | null } | null;
}
export interface DealsList { can_manage: boolean; can_extend: boolean; deals: DealRow[] }

export interface DealEvent { at: string; action: string; details: Record<string, unknown> | null; by_ar: string | null; by_en: string | null }
export interface DealState {
  reservation: Record<string, unknown> & { id: string };
  financing: (Record<string, unknown> & { id: string; steps?: DealStep[] }) | null;
  transfer: (Record<string, unknown> & { id: string; steps?: DealStep[] }) | null;
  unit_status: string | null;
  can_write: boolean;
  can_extend: boolean;
  events: DealEvent[];
}
export interface DealStep { status: string; date: string; at: string; by?: string; note?: string }

export type DealAction = 'set_method' | 'financing_step' | 'transfer_step' | 'handover' | 'extend_hold' | 'note';

/** The database calls; local QA injects an in-memory stand-in. */
export interface DealsApi {
  list: () => Promise<DealsList>;
  state: (id: string) => Promise<DealState>;
  action: (action: DealAction, id: string, payload?: Record<string, unknown>) => Promise<void>;
}
export const supabaseDealsApi: DealsApi = {
  list: async () => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data, error } = await supabase.rpc('app_deals');
    if (error) throw new Error(error.message);
    return data as DealsList;
  },
  state: async (id) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data, error } = await supabase.rpc('app_deal_action', { p_action: 'state', p_tx: id, p_payload: {} });
    if (error) throw new Error(error.message);
    return data as DealState;
  },
  action: async (action, id, payload = {}) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { error } = await supabase.rpc('app_deal_action', { p_action: action, p_tx: id, p_payload: payload });
    if (error) throw new Error(error.message);
  },
};
export const DealsApiContext = createContext<DealsApi>(supabaseDealsApi);

// ---------------------------------------------------------------- stages
export type DealStage = 'requested' | 'confirmed' | 'financing' | 'transfer' | 'handover' | 'completed' | 'refund' | 'closed';
/** The open journey in order, then the cancelled deals whose money is not settled (still open work), then the closed ones. */
export const DEAL_STAGES: DealStage[] = ['requested', 'confirmed', 'financing', 'transfer', 'handover', 'completed', 'refund', 'closed'];
export const OPEN_STAGES: DealStage[] = ['requested', 'confirmed', 'financing', 'transfer', 'handover', 'refund'];
export const STAGE_LABEL: Record<DealStage, [string, string]> = {
  requested: ['طلب حجز', 'Requested'],
  confirmed: ['حجز مؤكد', 'Confirmed'],
  financing: ['تمويل', 'Financing'],
  transfer: ['الإفراغ', 'Title transfer'],
  handover: ['التسليم', 'Handover'],
  completed: ['مكتمل', 'Completed'],
  refund: ['تسوية المبلغ', 'Settling the amount'],
  closed: ['منتهي أو ملغي', 'Expired or cancelled'],
};

type StageFacts = Pick<DealRow, 'status' | 'payment_method' | 'money_state' | 'handover' | 'financing' | 'transfer'>;
/** Where a deal is, from its recorded facts only (the order the database enforces). */
export function dealStage(d: StageFacts): DealStage {
  if (d.status === 'cancelled' || d.status === 'expired') return d.money_state && d.money_state !== 'settled' ? 'refund' : 'closed';
  if (d.status === 'draft') return 'requested';
  if (d.handover?.completed_at) return 'completed';
  if (d.transfer?.status === 'completed') return 'handover';
  if (d.payment_method === 'cash' || d.financing?.status === 'completed' || d.transfer) return 'transfer';
  if (d.payment_method === 'financing') return 'financing';
  return 'confirmed';
}

export const FINANCING_STEPS: FinancingStatus[] = ['documents_required', 'bank_submitted', 'valuation', 'approval', 'checks', 'contract', 'completed'];
export const FINANCING_LABEL: Record<FinancingStatus, [string, string]> = {
  documents_required: ['المستندات', 'Documents'],
  bank_submitted: ['قُدّم للبنك', 'Submitted to the bank'],
  valuation: ['التقييم', 'Valuation'],
  approval: ['الموافقة', 'Approval'],
  checks: ['الشيكات', 'Cheques'],
  contract: ['العقد', 'Contract'],
  completed: ['اكتمل التمويل', 'Financing completed'],
  rejected: ['رفض البنك', 'Bank rejected'],
  valuation_below_price: ['التقييم أقل من السعر', 'Valuation below the price'],
};
export const TRANSFER_STEPS: Array<Exclude<TransferStatus, 'pending'>> = ['form_issued', 'scheduled', 'completed'];
export const TRANSFER_LABEL: Record<TransferStatus, [string, string]> = {
  pending: ['لم يبدأ', 'Not started'],
  form_issued: ['صدر نموذج الإفراغ', 'Transfer form issued'],
  scheduled: ['حُدد موعد الإفراغ', 'Transfer scheduled'],
  completed: ['تم الإفراغ', 'Title transferred'],
};

// ---------------------------------------------------------------- what a deal waits for
export type DealFlag = 'unit_taken' | 'unit_paused' | 'expiring' | 'hold_ended' | 'not_sent' | 'awaiting_confirmation' | 'choose_method' | 'financing_stale' | 'financing_decision'
  | 'transfer_overdue' | 'handover_unplanned' | 'handover_overdue' | 'refund_pending';
export const FLAG_LABEL: Record<DealFlag, [string, string]> = {
  unit_taken: ['الوحدة محجوزة لعميل آخر', 'The unit is reserved for another client'],
  unit_paused: ['الوحدة متوقفة عن البيع الآن', 'The unit is off sale for now'],
  expiring: ['ينتهي الحجز خلال ٣ أيام', 'Hold ends within 3 days'],
  hold_ended: ['انتهت مدة الحجز', 'The hold has ended'],
  not_sent: ['لم يُرسل النموذج للعميل', 'Form not sent to the client'],
  awaiting_confirmation: ['الإيصال وصل — بانتظار التأكيد', 'Receipt in — awaiting confirmation'],
  choose_method: ['اختر طريقة الدفع', 'Choose the payment method'],
  financing_stale: ['لا تحديث للتمويل منذ ٧ أيام', 'No financing update for 7 days'],
  financing_decision: ['قرار مطلوب بعد رد البنك', 'A decision is needed after the bank'],
  transfer_overdue: ['موعد الإفراغ مضى', 'Transfer date has passed'],
  handover_unplanned: ['حدد موعد التسليم', 'Set the handover date'],
  handover_overdue: ['موعد التسليم مضى', 'Handover date has passed'],
  refund_pending: ['مبلغ العميل لم يُسوَّ', 'The client’s money is not settled'],
};
/** A unit's sale status (app_deals reads app_private.unit_list_status) that stops a request from being confirmed for now. */
export const UNIT_OFF_SALE: ReadonlySet<string> = new Set(['leased', 'under_repair', 'not_usable', 'blocked']);
const DAY = 86_400_000;
/** Riyadh calendar day of a moment, as YYYY-MM-DD. */
export const riyadhDay = (at: Date | string) => new Date(new Date(at).getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

/** Everything a deal needs someone to do now; empty when it is on track. */
export function dealFlags(d: DealRow, now: Date = new Date()): DealFlag[] {
  const flags: DealFlag[] = [];
  const stage = dealStage(d);
  const t = now.getTime();
  const expires = d.expires_at ? new Date(d.expires_at).getTime() : null;
  const today = riyadhDay(now);
  if (stage === 'requested') {
    // A request never holds its unit as reserved or sold: another reservation won it (Nuzul audit I02).
    if (d.unit.status === 'reserved' || d.unit.status === 'sold') flags.push('unit_taken');
    // Leased, under repair, unfit or held since the request: confirming it is refused until the unit is back on sale.
    else if (UNIT_OFF_SALE.has(d.unit.status ?? '')) flags.push('unit_paused');
    if (!d.sent_at) flags.push('not_sent');
    if (d.receipt_at) flags.push('awaiting_confirmation');
    else if (expires !== null && expires - t <= 3 * DAY) flags.push('expiring');
  }
  if (d.status === 'confirmed' && expires !== null) {
    if (expires <= t) flags.push('hold_ended');
    else if (expires - t <= 3 * DAY) flags.push('expiring');
  }
  if (stage === 'confirmed') flags.push('choose_method');
  if (stage === 'financing') {
    if (d.financing?.status === 'rejected' || d.financing?.status === 'valuation_below_price') flags.push('financing_decision');
    const last = d.financing?.last_step_at ?? d.confirmed_at;
    if (last && t - new Date(last).getTime() > 7 * DAY) flags.push('financing_stale');
  }
  if (stage === 'transfer' && d.transfer?.status === 'scheduled' && d.transfer.transfer_date && d.transfer.transfer_date < today) flags.push('transfer_overdue');
  if (stage === 'handover') {
    if (!d.handover?.planned_date) flags.push('handover_unplanned');
    else if (d.handover.planned_date < today) flags.push('handover_overdue');
  }
  if (stage === 'refund') flags.push('refund_pending');
  return flags;
}

type Words = [string, string];
/** The bank's latest step, as the card says it. */
const FINANCING_NOW: Record<FinancingStatus, Words> = {
  documents_required: ['مرحلة المستندات', 'Documents stage'],
  bank_submitted: ['قُدّم الملف للبنك', 'File submitted to the bank'],
  valuation: ['مرحلة التقييم', 'Valuation stage'],
  approval: ['وافق البنك', 'The bank approved'],
  checks: ['مرحلة الشيكات', 'Cheques stage'],
  contract: ['مرحلة عقد التمويل', 'Financing contract stage'],
  completed: FINANCING_LABEL.completed,
  rejected: ['رفض البنك التمويل', 'The bank refused the financing'],
  valuation_below_price: FINANCING_LABEL.valuation_below_price,
};
/** What the bank's latest step waits for next. */
const FINANCING_NEXT: Record<FinancingStatus, Words> = {
  documents_required: ['تقديم الملف للبنك', 'Submitting the file to the bank'],
  bank_submitted: ['تقييم البنك', 'The bank’s valuation'],
  valuation: ['موافقة البنك', 'The bank’s approval'],
  approval: ['الشيكات', 'The cheques'],
  checks: ['عقد التمويل', 'The financing contract'],
  contract: ['إكمال التمويل', 'Completing the financing'],
  completed: ['بدء الإفراغ', 'Starting the title transfer'],
  rejected: ['قرار بعد رفض البنك', 'A decision after the bank’s refusal'],
  valuation_below_price: ['قرار بعد التقييم', 'A decision after the valuation'],
};
const on = (date: string | null | undefined): Words => {
  const at = date ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime())) return ['', ''];
  const day = (lang: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(at);
  return [` · ${day('ar-SA-u-nu-latn-ca-gregory')}`, ` · ${day('en-GB')}`];
};

/**
 * The two lines on every deal card: where the deal is now and what it waits for, from the facts
 * the list already has. `waiting` is null when nothing is left to do.
 */
export function dealLines(d: DealRow, now: Date = new Date()): { now: Words; waiting: Words | null } {
  const stage = dealStage(d);
  if (stage === 'requested') {
    if (d.unit.status === 'reserved' || d.unit.status === 'sold') return { now: FLAG_LABEL.unit_taken, waiting: ['إلغاء الطلب أو اختيار وحدة أخرى', 'Cancelling the request or choosing another unit'] };
    if (UNIT_OFF_SALE.has(d.unit.status ?? '')) return { now: FLAG_LABEL.unit_paused, waiting: ['عودة الوحدة للبيع أو اختيار وحدة أخرى', 'The unit back on sale, or another unit'] };
    const at: Words = d.receipt_at ? ['وصل إيصال الدفع', 'Payment receipt received']
      : d.client_signed_at ? ['وقّع العميل النموذج', 'The client signed the form']
        : d.sent_at ? ['أُرسل النموذج للعميل', 'Form sent to the client'] : ['لم يُرسل النموذج بعد', 'Form not sent yet'];
    // In the order the confirmation asks for them, whatever arrived first.
    return { now: at, waiting: !d.sent_at ? ['إرسال النموذج للعميل', 'Sending the form to the client']
      : !d.client_signed_at ? ['توقيع العميل', 'The client’s signature']
        : !d.receipt_at ? ['إيصال الدفع من العميل', 'The client’s payment receipt'] : ['تأكيد استلام الدفعة', 'Confirming the payment'] };
  }
  if (stage === 'refund' && d.money_state) return d.money_state === 'decision' ? { ...MONEY_STATE.decision, now: undecidedLine(d.status, d.unconfirmed) } : MONEY_STATE[d.money_state];
  if (stage === 'closed') {
    if (d.money_state === 'settled') return MONEY_STATE.settled;
    const closed: Words = d.status === 'expired' ? ['انتهت مدة الحجز', 'Reservation expired'] : ['أُلغي الحجز', 'Reservation cancelled'];
    return { now: closed, waiting: null };
  }
  if (stage === 'completed') return { now: ['سُلّمت المفاتيح', 'Keys handed over'], waiting: null };
  if (stage === 'handover') {
    const date = on(d.handover?.planned_date);
    return { now: ['تم الإفراغ', 'Title transferred'], waiting: d.handover?.planned_date
      ? [`تسليم المفاتيح${date[0]}`, `Handing over the keys${date[1]}`] : ['تحديد موعد التسليم', 'Setting the handover date'] };
  }
  const lines: { now: Words; waiting: Words } = stage === 'confirmed' ? { now: ['تأكد الحجز', 'Reservation confirmed'], waiting: ['اختيار طريقة الدفع', 'Choosing the payment method'] }
    : stage === 'financing' ? (d.financing ? { now: FINANCING_NOW[d.financing.status] ?? ['التمويل جارٍ', 'Financing in progress'], waiting: FINANCING_NEXT[d.financing.status] ?? ['خطوة التمويل التالية', 'The next financing step'] }
      : { now: ['لم يبدأ التمويل بعد', 'Financing not started yet'], waiting: ['مستندات التمويل', 'The financing documents'] })
      : d.transfer?.status === 'scheduled' ? { now: [`حُدد موعد الإفراغ${on(d.transfer.transfer_date)[0]}`, `Transfer scheduled${on(d.transfer.transfer_date)[1]}`], waiting: ['إتمام الإفراغ', 'Completing the title transfer'] }
        : d.transfer?.status === 'form_issued' ? { now: TRANSFER_LABEL.form_issued, waiting: ['تحديد موعد الإفراغ', 'Setting the transfer date'] }
          : { now: ['جاهزة للإفراغ', 'Ready for the title transfer'], waiting: ['إصدار نموذج الإفراغ', 'Issuing the transfer form'] };
  // No step can be recorded on an ended hold until a manager extends it.
  if (d.status === 'confirmed' && d.expires_at && new Date(d.expires_at).getTime() <= now.getTime()) return { now: lines.now, waiting: ['تمديد الحجز أو إلغاؤه من المدير', 'A manager to extend or cancel the hold'] };
  return lines;
}
/** The flags a card still shows beside its two lines: the ones about time. The rest would repeat the lines. */
export const CARD_FLAGS: ReadonlySet<DealFlag> = new Set<DealFlag>(['expiring', 'hold_ended', 'financing_stale', 'transfer_overdue', 'handover_overdue']);

/** When the deal last moved, for "days in this stage". */
export function lastMoveAt(d: DealRow): string {
  const stage = dealStage(d);
  const pick = stage === 'requested' ? d.receipt_at ?? d.client_signed_at ?? d.sent_at ?? d.created_at
    : stage === 'confirmed' ? d.confirmed_at
    : stage === 'financing' ? d.financing?.last_step_at ?? d.confirmed_at
    : stage === 'transfer' ? d.transfer?.last_step_at ?? d.financing?.last_step_at ?? d.confirmed_at
    : stage === 'handover' ? d.transfer?.last_step_at ?? d.sold_at
    : stage === 'completed' ? d.handover?.completed_at
    : d.cancelled_at ?? d.updated_at;
  return pick ?? d.updated_at;
}
/** "N days" in Arabic with the right plural form (يوم، يومان، أيام، يوماً). */
export function arabicDays(n: number): string {
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}
export const daysSince = (at: string, now: Date = new Date()) => Math.max(0, Math.floor((now.getTime() - new Date(at).getTime()) / DAY));

export const money = (v: unknown, isAr: boolean) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== '' ? riyals(n, isAr ? 'ar' : 'en') : '—';
};

export interface DealFilters { search: string; stage: DealStage | 'open' | 'all'; project: string; agent: string; method: '' | 'cash' | 'financing'; needsAction: boolean }
export const DEFAULT_FILTERS: DealFilters = { search: '', stage: 'open', project: '', agent: '', method: '', needsAction: false };

/** The deals a filter shows, newest move first; "open" = the journey before completion. */
type UnitText = (unit: DealRow['unit']) => string | null | undefined;
const numberOnly: UnitText = (unit) => unit.number;
/** `unitText`: what the search finds a deal's unit by (its number, and on the page every code of it). */
export function filterDeals(rows: DealRow[], f: DealFilters, now: Date = new Date(), unitText: UnitText = numberOnly): DealRow[] {
  const needle = f.search.trim().toLowerCase().replace(/\s+/g, ' ');
  const digits = needle.replace(/\D/g, '');
  return rows.filter((d) => {
    const stage = dealStage(d);
    if (f.stage === 'open' ? !OPEN_STAGES.includes(stage) : f.stage !== 'all' && stage !== f.stage) return false;
    if (f.project && d.project.id !== f.project) return false;
    if (f.agent && d.sales_rep.id !== f.agent) return false;
    if (f.method && d.payment_method !== f.method) return false;
    if (f.needsAction && dealFlags(d, now).length === 0) return false;
    if (needle) {
      const text = [d.client.name, d.project.name, unitText(d.unit), d.number].filter(Boolean).join(' ').toLowerCase();
      const phone = (d.client.phone ?? '').replace(/\D/g, '');
      if (!text.includes(needle) && !(digits.length >= 4 && (phone.includes(digits) || phone.includes(digits.replace(/^0/, '966'))))) return false;
    }
    return true;
  }).sort((a, b) => lastMoveAt(b).localeCompare(lastMoveAt(a)));
}

/**
 * How many deals each stage holds (and how many need action), for the stage row. Given the other
 * filters, each count is exactly what its chip shows when picked (the board's counts match their
 * rows, Nuzul audit R01); without them, it counts every deal.
 */
export function stageCounts(rows: DealRow[], now: Date = new Date(), f?: DealFilters, unitText: UnitText = numberOnly): Record<DealStage | 'open' | 'needs_action', number> {
  const counts = Object.fromEntries([...DEAL_STAGES, 'open', 'needs_action'].map((k) => [k, 0])) as Record<DealStage | 'open' | 'needs_action', number>;
  if (f) {
    for (const s of [...DEAL_STAGES, 'open'] as const) counts[s] = filterDeals(rows, { ...f, stage: s }, now, unitText).length;
    counts.needs_action = filterDeals(rows, { ...f, needsAction: true }, now, unitText).length;
    return counts;
  }
  for (const d of rows) {
    const s = dealStage(d);
    counts[s]++;
    if (OPEN_STAGES.includes(s)) counts.open++;
    if (dealFlags(d, now).length) counts.needs_action++;
  }
  return counts;
}

/** The timeline's words for each recorded action (an unknown one shows as a general update, never its code). */
export const EVENT_LABEL: Record<string, [string, string]> = {
  draft_reservation: ['طلب الحجز', 'Reservation requested'],
  generate_reservation_document: ['إنشاء نموذج الحجز', 'Reservation form created'],
  reservation_link_created: ['إنشاء رابط للعميل', 'Client link created'],
  reservation_opened_by_client: ['فتح العميل الرابط', 'The client opened the link'],
  reservation_signed_by_client: ['وقّع العميل النموذج', 'The client signed the form'],
  reservation_receipt_from_client: ['رفع العميل إيصال الدفع', 'The client uploaded the receipt'],
  reservation_signed_copy: ['حُفظت النسخة الموقعة', 'Signed copy saved'],
  reservation_signed_copy_sent: ['أُرسلت النسخة الموقعة للعميل', 'Signed copy sent to the client'],
  mark_reservation_sent: ['أُرسل النموذج للعميل', 'Form sent to the client'],
  attach_reservation_file: ['أُرفق ملف', 'File attached'],
  set_payment_method: ['طريقة الدفع', 'Payment method'],
  confirm_reservation: ['تأكيد الحجز واستلام الدفعة', 'Reservation and payment confirmed'],
  cancel_reservation: ['إلغاء الحجز', 'Reservation cancelled'],
  expired: ['انتهت مدة الحجز', 'Reservation expired'],
  unit_taken: ['حُجزت الوحدة لعميل آخر', 'The unit was reserved for another client'],
  sell: ['تسجيل البيع', 'Sale recorded'],
  draft_offer: ['مسودة عرض سعر', 'Price offer drafted'],
  issue_offer: ['إصدار عرض سعر', 'Price offer issued'],
  approve_offer: ['اعتماد عرض السعر', 'Price offer approved'],
  accept_offer: ['قبول عرض السعر', 'Price offer accepted'],
  reject_offer: ['رفض عرض السعر', 'Price offer rejected'],
  block: ['إيقاف الوحدة', 'Unit put on hold'],
  unblock: ['إعادة الوحدة للبيع', 'Unit back on sale'],
  request_refund: ['طلب استرداد', 'Refund requested'],
  approve_refund: ['اعتماد الاسترداد', 'Refund approved'],
  mark_refund_paid: ['صرف الاسترداد', 'Refund paid'],
  money_decided: ['قرار مبلغ العميل', 'Decided on the client’s money'],
  money_requested: ['طلب على مبلغ العميل', 'Request on the client’s money'],
  money_approved: ['اعتماد طلب على المبلغ', 'Request on the money approved'],
  money_rejected: ['رفض طلب على المبلغ', 'Request on the money rejected'],
  money_paid: ['صُرف استرداد للعميل', 'Refund paid to the client'],
  money_reversed: ['عُكست خطوة على المبلغ', 'A step on the money reversed'],
  money_target_chosen: ['اختيار صفقة النقل', 'Deal chosen for the move'],
  money_moved_in: ['وصل مبلغ من صفقة أخرى', 'Money came from another deal'],
  money_move_reversed: ['عُكس نقل مبلغ إلى هذه الصفقة', 'A move to this deal reversed'],
  money_deposit_asked: ['كُتب المبلغ الذي وصل، وينتظر زميلاً', 'The amount that arrived was typed and waits for a colleague'],
  money_deposit_corrected: ['صُحّح المبلغ الذي وصل', 'The amount that arrived was corrected'],
  money_deposit_approved: ['وافق زميل على المبلغ الذي وصل', 'A colleague agreed to the amount that arrived'],
  money_deposit_rejected: ['لم يوافق زميل على المبلغ الذي وصل', 'A colleague did not agree to the amount that arrived'],
  money_reversal_agreed: ['وافق زميل على عكس دفعة', 'A colleague agreed to a reversed payment'],
  money_reversal_refused: ['لم يوافق زميل على عكس دفعة', 'A colleague did not agree to a reversed payment'],
  deal_set_method: ['طريقة الدفع', 'Payment method'],
  deal_financing_step: ['خطوة تمويل', 'Financing step'],
  deal_transfer_step: ['خطوة الإفراغ', 'Transfer step'],
  deal_handover: ['التسليم', 'Handover'],
  deal_extend_hold: ['تمديد الحجز', 'Hold extended'],
  deal_note: ['ملاحظة', 'Note'],
  schedule_saved: ['حُفظ جدول الدفعات', 'Instalment schedule saved'],
  payment_recorded: ['سُجّلت دفعة', 'Payment recorded'],
  payment_voided: ['عُكست دفعة', 'Payment reversed'],
  instalment_waived: ['أُعفي من دفعة', 'Instalment waived'],
  instalment_unwaived: ['أُلغي الإعفاء من دفعة', 'Instalment waiver undone'],
};
/** Steps the customer takes on the link (recorded without a staff member). */
export const CLIENT_EVENTS = new Set(['reservation_opened_by_client', 'reservation_signed_by_client', 'reservation_receipt_from_client']);
export const eventLabel = (action: string, isAr: boolean) => EVENT_LABEL[action]?.[isAr ? 0 : 1] ?? (isAr ? 'تحديث على الحجز' : 'Reservation updated');
