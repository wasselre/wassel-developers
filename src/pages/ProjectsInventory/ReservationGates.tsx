/**
 * Level Zero phase 4 — the reservation journey on a unit's reservation card:
 * requested → form sent → signed form + payment evidence attached → confirmed
 * by someone with "Confirm reservations" (reservations.confirm). Sending or
 * paying alone confirms nothing; the database enforces every gate
 * (alkhoyool_inventory_action) and this card explains what is missing.
 * Cancelled or expired reservations with payment evidence get the refund
 * path: requested → approved → paid.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Banknote, CheckCircle2, CircleDashed, Paperclip, Send, ShieldCheck } from 'lucide-react';
import type { AppRecord } from '@/types';
import { listRecordFiles } from '@/lib/files/recordFiles';

export interface ReservationFile { id: string; name: string }
export interface ReservationGateActions {
  run: (action: string, reservationId: string, payload?: Record<string, unknown>) => Promise<void>;
  listFiles: (reservation: AppRecord) => Promise<ReservationFile[]>;
}
/** Disposable local QA injects actions here; production uses the panel's own. */
export const ReservationGateActionsContext = createContext<ReservationGateActions | null>(null);

const defaultListFiles = async (r: AppRecord): Promise<ReservationFile[]> =>
  (await listRecordFiles(r.model_id, r.id)).map((e) => ({ id: e.file.id, name: e.file.title || e.file.original_name }));

/** What still blocks confirmation (the same order the database reports). */
export function confirmationGaps(d: Record<string, unknown>, canConfirm: boolean): Array<{ key: string; en: string; ar: string }> {
  const gaps: Array<{ key: string; en: string; ar: string }> = [];
  if (!d.sent_at) gaps.push({ key: 'sent', en: 'Mark the reservation form as sent', ar: 'سجّل إرسال نموذج الحجز' });
  if (!d.signed_document_file_id) gaps.push({ key: 'signed', en: 'Attach the signed reservation form', ar: 'أرفق نموذج الحجز الموقّع' });
  if (!d.payment_evidence_file_id) gaps.push({ key: 'payment', en: 'Attach the payment evidence', ar: 'أرفق إثبات الدفع' });
  if (!canConfirm) gaps.push({ key: 'permission', en: 'Only someone with “Confirm reservations” can confirm', ar: 'التأكيد لمن لديه صلاحية «تأكيد الحجوزات» فقط' });
  return gaps;
}

export default function ReservationGates({ reservation, isAr, canAct, canConfirm, busy, run }: {
  reservation: AppRecord; isAr: boolean; canAct: boolean; canConfirm: boolean; busy: boolean;
  run: (action: string, reservationId: string, payload?: Record<string, unknown>) => Promise<void>;
}) {
  const injected = useContext(ReservationGateActionsContext);
  const act = injected?.run ?? run;
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const d = reservation.data as Record<string, unknown>;
  const status = String(d.reservation_status ?? '');
  const [files, setFiles] = useState<ReservationFile[]>([]);
  const [pick, setPick] = useState<{ signed_document: string; payment_evidence: string }>({ signed_document: '', payment_evidence: '' });
  const [method, setMethod] = useState(String(d.payment_method ?? ''));
  const [refund, setRefund] = useState(String(d.reservation_amount ?? ''));
  useEffect(() => {
    let alive = true;
    void (injected?.listFiles ?? defaultListFiles)(reservation).then((f) => { if (alive) setFiles(f); }).catch(() => { if (alive) setFiles([]); });
    return () => { alive = false; };
  }, [reservation.id, reservation.version, injected]);
  const when = (v: unknown) => (v ? new Date(String(v)).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const fileName = (id: unknown) => files.find((f) => f.id === id)?.name ?? t('ملف مرفق', 'Attached file');
  const disabled = busy || !canAct;

  if (status === 'draft') {
    const gaps = confirmationGaps(d, canConfirm);
    const step = (done: boolean, title: string, body: ReactNode) => (
      <li className="flex items-start gap-2">
        {done ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#10B981]" /> : <CircleDashed size={15} className="mt-0.5 shrink-0 text-charcoal/40" />}
        <div className="min-w-0 flex-1"><div className="font-semibold">{title}</div>{body}</div>
      </li>
    );
    const attach = (kind: 'signed_document' | 'payment_evidence') => {
      const field = kind === 'signed_document' ? 'signed_document_file_id' : 'payment_evidence_file_id';
      if (d[field]) return <span className="text-charcoal/60">{fileName(d[field])} · {when(d[`${kind}_at`])}</span>;
      return (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <select aria-label={kind === 'signed_document' ? t('النموذج الموقّع', 'Signed form') : t('إثبات الدفع', 'Payment evidence')}
            className="form-input min-w-0 flex-1 text-xs" disabled={disabled || files.length === 0} value={pick[kind]} onChange={(e) => setPick((p) => ({ ...p, [kind]: e.target.value }))}>
            <option value="">{files.length ? t('اختر ملفاً من ملفات الحجز', 'Choose one of the reservation’s files') : t('ارفع الملف في «الملفات» أدناه أولاً', 'Upload the file under “Files” below first')}</option>
            {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <button type="button" disabled={disabled || !pick[kind]} onClick={() => void act('attach_reservation_file', reservation.id, { kind, file_id: pick[kind] })}
            className="inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40"><Paperclip size={12} />{t('إرفاق', 'Attach')}</button>
        </div>
      );
    };
    return (
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-gates">
        <p className="font-semibold text-chocolate">{t('خطوات التأكيد', 'Steps to confirm')}</p>
        <ol className="space-y-2">
          {step(!!d.sent_at, t('إرسال نموذج الحجز للعميل', 'Reservation form sent to the client'), d.sent_at
            ? <span className="text-charcoal/60">{when(d.sent_at)}</span>
            : <button type="button" disabled={disabled} onClick={() => void act('mark_reservation_sent', reservation.id, { channel: 'whatsapp' })}
                className="mt-1 inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40"><Send size={12} />{t('تسجيل الإرسال', 'Mark as sent')}</button>)}
          {step(!!d.signed_document_file_id, t('النموذج الموقّع', 'Signed reservation form'), attach('signed_document'))}
          {step(!!d.payment_evidence_file_id, t('إثبات الدفع', 'Payment evidence'), attach('payment_evidence'))}
          {step(!!d.payment_method, t('طريقة الدفع', 'Payment method'), (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <select aria-label={t('طريقة الدفع', 'Payment method')} className="form-input text-xs" disabled={disabled} value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">{t('— غير محددة —', '— not set —')}</option>
                <option value="cash">{t('نقداً (بدون تمويل)', 'Cash (no financing)')}</option>
                <option value="financing">{t('تمويل بنكي', 'Bank financing')}</option>
              </select>
              <button type="button" disabled={disabled || !method || method === d.payment_method} onClick={() => void act('set_payment_method', reservation.id, { payment_method: method })}
                className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('حفظ', 'Save')}</button>
              {!d.payment_method && <span className="text-[11px] text-charcoal/50">{t('بعد التأكيد: النقدي ينتقل للإفراغ مباشرة، والتمويل يبدأ متابعة التمويل.', 'After confirmation: cash goes straight to the ownership transfer; financing starts the financing checkpoints.')}</span>}
            </div>
          ))}
        </ol>
        {d.list_price_at_request ? (
          <p className="text-[11px] text-charcoal/60">{t(`سعر أقل من سعر القائمة (${String(d.list_price_at_request)}) معتمد.`, `Below the list price (${String(d.list_price_at_request)}), approved.`)}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 border-t border-sand/50 pt-2">
          <button type="button" disabled={busy || !canAct || gaps.length > 0} onClick={() => void act('confirm_reservation', reservation.id)}
            className="inline-flex items-center gap-1 rounded-lg bg-copper px-3 py-1.5 font-semibold text-white disabled:opacity-40" data-testid="confirm-reservation">
            <ShieldCheck size={13} />{t('تأكيد الحجز', 'Confirm reservation')}
          </button>
          {gaps.length > 0 && (
            <ul className="text-[11px] text-charcoal/60" aria-label={t('ما ينقص للتأكيد', 'What is missing')}>
              {gaps.map((g) => <li key={g.key}>• {isAr ? g.ar : g.en}</li>)}
            </ul>
          )}
        </div>
      </div>
    );
  }

  if ((status === 'cancelled' || status === 'expired') && d.payment_evidence_file_id) {
    const rs = String(d.refund_status ?? '');
    return (
      <div className="rounded-lg border border-sand/70 bg-cream/40 p-2.5 space-y-2" data-testid="reservation-refund">
        <p className="flex items-center gap-1 font-semibold text-chocolate"><Banknote size={14} />{t('استرداد المبلغ', 'Refund')}</p>
        {!rs && (
          <div className="flex flex-wrap items-center gap-1">
            <input type="number" min={0} step="0.01" aria-label={t('مبلغ الاسترداد', 'Refund amount')} className="form-input w-32 text-xs" disabled={disabled} value={refund} onChange={(e) => setRefund(e.target.value)} />
            <button type="button" disabled={disabled || !(Number(refund) > 0)} onClick={() => void act('request_refund', reservation.id, { refund_amount: Number(refund) })}
              className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('طلب استرداد', 'Request refund')}</button>
          </div>
        )}
        {rs && <p>{t('الحالة: ', 'Status: ')}<strong>{({ requested: t('مطلوب', 'requested'), approved: t('معتمد', 'approved'), paid: t('مدفوع', 'paid') } as Record<string, string>)[rs] ?? rs}</strong> · {String(d.refund_amount ?? '')} SAR</p>}
        {rs === 'requested' && <button type="button" disabled={busy || !canConfirm} onClick={() => void act('approve_refund', reservation.id)} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('اعتماد الاسترداد', 'Approve refund')}</button>}
        {rs === 'approved' && <button type="button" disabled={busy || !canConfirm} onClick={() => void act('mark_refund_paid', reservation.id)} className="rounded-lg border border-sand px-2 py-1 text-copper disabled:opacity-40">{t('تسجيل الدفع', 'Mark as paid')}</button>}
        {(rs === 'requested' || rs === 'approved') && !canConfirm && <p className="text-[11px] text-charcoal/60">{t('الاعتماد والدفع لمن لديه صلاحية «تأكيد الحجوزات».', 'Approval and payment need “Confirm reservations”.')}</p>}
      </div>
    );
  }
  return null;
}
