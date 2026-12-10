/**
 * Reservation requests from the company website and the WhatsApp assistant, at the top of Deals (reservation_requests.view;
 * docs/sales/lead-to-keys.md). A person starts the reservation with the reservation tool, opened on
 * the request's client and unit, or declines it with a reason (reservation_requests.manage). Once
 * started, the request opens its deal and the usual chain follows: the customer link, the signature,
 * the receipt and the confirmation.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Globe2, Loader2, PlayCircle, XCircle } from 'lucide-react';
import ReservationTool from '@/components/ReservationTool';
import { dealError } from '@/lib/deals/errors';
import {
  REQUEST_SOURCE_LABEL, REQUEST_STATUS_LABEL, ReservationRequestsApiContext, requestOpen, unitOpen,
  type ReservationRequestRow, type ReservationRequestsList,
} from '@/lib/reservations/requests';

const small = 'inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40';

export default function ReservationRequests({ isAr, version, onOpenDeal, onChanged }: {
  isAr: boolean; version: number; onOpenDeal: (id: string) => void; onChanged: () => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReservationRequestsApiContext);
  const [list, setList] = useState<ReservationRequestsList | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [starting, setStarting] = useState<ReservationRequestRow | null>(null);
  const load = useCallback(async () => {
    try { setList(await api.list(all ? 'all' : 'open')); setError(''); }
    catch (e) { setError(dealError(e, isAr)); }
  }, [api, all, isAr]);
  useEffect(() => { void load(); }, [load, version]);
  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!list) return <p className="flex items-center gap-2 text-xs text-charcoal/60"><Loader2 size={14} className="animate-spin" />{t('جارٍ تحميل طلبات الحجز…', 'Loading reservation requests…')}</p>;
  const waiting = list.requests.filter(requestOpen).length;
  if (!list.requests.length && !all) return null;
  return <section className="space-y-2 rounded-xl border border-[#e8d9c0aa] bg-white p-3" aria-label={t('طلبات الحجز', 'Reservation requests')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-bold text-[#6b4226]"><Globe2 size={15} />{t('طلبات الحجز', 'Reservation requests')}
        <b className="rounded-md bg-[#f0e7d7] px-1.5 text-[#6b4226]">{waiting}</b></h3>
      <label className="app-check text-xs"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('كل الطلبات', 'All requests')}</label>
    </div>
    {list.requests.length === 0 && <p className="text-xs text-charcoal/60">{t('لا طلبات.', 'No requests.')}</p>}
    <ul className="grid gap-2">
      {list.requests.map((r) => <RequestRow key={r.id} r={r} isAr={isAr} canManage={list.can_manage} onStart={() => setStarting(r)} onOpenDeal={onOpenDeal}
        onDeclined={() => { void load(); onChanged(); }} />)}
    </ul>
    {starting && <ReservationTool clientId={starting.client.id ?? undefined} unitId={unitOpen(starting) ? starting.unit.id ?? undefined : undefined} requestId={starting.id}
      onClose={() => { setStarting(null); void load(); onChanged(); }} />}
  </section>;
}

function RequestRow({ r, isAr, canManage, onStart, onOpenDeal, onDeclined }: {
  r: ReservationRequestRow; isAr: boolean; canManage: boolean; onStart: () => void; onOpenDeal: (id: string) => void; onDeclined: () => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReservationRequestsApiContext);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const when = new Date(r.requested_at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' });
  const owner = (isAr ? r.owner.name_ar : r.owner.name_en) ?? r.owner.name_ar;
  const decline = async () => {
    setBusy(true); setError('');
    try { await api.decline(r.id, reason.trim()); setDeclining(false); onDeclined(); }
    catch (e) { setError(dealError(e, isAr)); }
    finally { setBusy(false); }
  };
  return <li className="space-y-2 rounded-lg border border-[#e8d9c066] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="min-w-[160px] flex-1">
        <strong className="block text-sm text-[#6b4226]">{r.client.name ?? r.submitted.name ?? t('عميل', 'Client')}</strong>
        <small className="block text-charcoal/60" dir="ltr">{r.client.phone ?? r.submitted.phone}</small>
        {owner && <small className="block text-charcoal/50">{owner}</small>}
      </span>
      <span>{[r.project.name, r.unit.number && t(`وحدة ${r.unit.number}`, `Unit ${r.unit.number}`)].filter(Boolean).join(' · ') || t('بلا وحدة', 'No unit')}
        <small className="block text-charcoal/50">{when}</small></span>
      <span className="rounded-full bg-[#f0e7d7] px-2 py-0.5 font-semibold text-[#6b4226]">{REQUEST_STATUS_LABEL[r.status]?.[isAr ? 0 : 1] ?? r.status}</span>
      <span className="rounded-full border border-sand px-2 py-0.5 text-[#6b4226]">{REQUEST_SOURCE_LABEL[r.source]?.[isAr ? 0 : 1] ?? r.source}</span>
      {canManage && requestOpen(r) && <button type="button" className={small} onClick={onStart}><PlayCircle size={12} />{t('بدء الحجز', 'Start the reservation')}</button>}
      {canManage && requestOpen(r) && !declining && <button type="button" className={small} onClick={() => setDeclining(true)}><XCircle size={12} />{t('رفض', 'Decline')}</button>}
      {r.reservation && <button type="button" className={small} onClick={() => onOpenDeal(r.reservation!.id)}><ExternalLink size={12} />{t('فتح الصفقة', 'Open the deal')}</button>}
    </div>
    {r.submitted.message && <p className="whitespace-pre-wrap rounded bg-cream/40 p-2 text-charcoal/80">{r.submitted.message}</p>}
    {requestOpen(r) && !unitOpen(r) && <p className="text-amber-800">{t('الوحدة المطلوبة لم تعد متاحة: تواصل مع العميل واعرض وحدة أخرى.', 'The unit asked for is no longer open: contact the client and offer another unit.')}</p>}
    {r.task_error && <p className="flex items-center gap-1 text-red-700"><AlertTriangle size={12} />{t('لم تُنشأ مهمة لهذا الطلب؛ أسنده يدوياً.', 'No task was made for this request; assign it by hand.')}</p>}
    {r.status === 'declined' && r.decline_reason && <p className="text-charcoal/60">{t('سبب الرفض', 'Declined because')}: {r.decline_reason}</p>}
    {declining && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void decline(); }}>
      <label className="grid flex-1 gap-1">{t('سبب الرفض', 'Reason')}<input className="form-input w-full text-xs" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required autoFocus /></label>
      <button type="submit" className={small} disabled={busy || !reason.trim()}>{t('تأكيد الرفض', 'Decline')}</button>
      <button type="button" className={small} onClick={() => setDeclining(false)}>{t('تراجع', 'Back')}</button>
    </form>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </li>;
}
