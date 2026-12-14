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
import { formatRiyadhDateTime } from '@/lib/dateFormat';
import { phone as phoneText } from '@/components/ui/standard/format';
import {
  REQUEST_SOURCE_LABEL, REQUEST_STATUS_LABEL, ReservationRequestsApiContext, requestOpen, unitOpen,
  type ReservationRequestRow, type ReservationRequestsList,
} from '@/lib/reservations/requests';
import { useUnitRefTitle } from '@/lib/projects/useUnitTitle';

// B3.2 and B1.4: a real button shape, 44 px on a phone and 40 px on a computer, earth text (copper is never text).
const small = 'inline-flex min-h-[44px] md:min-h-[40px] items-center gap-1 rounded-lg border border-sand px-3 text-sm font-bold text-[#6b4226] disabled:opacity-40';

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
  if (error) return <p role="alert" className="rounded-lg bg-[#f6ded8] p-3 text-sm font-bold text-[#8e2f22]">{error}</p>;
  if (!list) return <p className="flex items-center gap-2 text-sm text-charcoal/70"><Loader2 size={14} className="animate-spin" />{t('جارٍ تحميل طلبات الحجز…', 'Loading reservation requests…')}</p>;
  const waiting = list.requests.filter(requestOpen).length;
  if (!list.requests.length && !all) return null;
  return <section className="space-y-2 rounded-xl border border-[#e8d9c0aa] bg-white p-3" aria-label={t('طلبات الحجز', 'Reservation requests')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-base font-bold text-[#6b4226]"><Globe2 size={20} aria-hidden="true" />{t('طلبات الحجز', 'Reservation requests')}
        <b className="rounded-md bg-[#f0e7d7] px-1.5 text-[#6b4226]">{waiting}</b></h3>
      <label className="app-check min-h-[44px] md:min-h-[40px] text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('كل الطلبات', 'All requests')}</label>
    </div>
    {list.requests.length === 0 && <p className="text-sm text-charcoal/70">{t('لا طلبات.', 'No requests.')}</p>}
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
  const { title: unitName } = useUnitRefTitle(isAr);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // B6.3: «الاثنين 16 نوفمبر · 4:30 م» in Riyadh time, Latin digits, no current year.
  const when = formatRiyadhDateTime(r.requested_at, isAr);
  const owner = (isAr ? r.owner.name_ar : r.owner.name_en) ?? r.owner.name_ar;
  const decline = async () => {
    setBusy(true); setError('');
    try { await api.decline(r.id, reason.trim()); setDeclining(false); onDeclined(); }
    catch (e) { setError(dealError(e, isAr)); }
    finally { setBusy(false); }
  };
  return <li className="space-y-2 rounded-lg border border-[#e8d9c066] p-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="min-w-[160px] flex-1">
        <strong className="block text-sm text-[#6b4226]">{r.client.name ?? r.submitted.name ?? t('عميل', 'Client')}</strong>
        <small className="block text-sm text-charcoal/70" dir="ltr">{phoneText(r.client.phone ?? r.submitted.phone ?? '')}</small>
        {owner && <small className="block text-sm text-charcoal/70">{owner}</small>}
      </span>
      <span>{[r.project.name, unitName(r.unit)].filter(Boolean).join(' · ') || t('بلا وحدة', 'No unit')}
        <small className="block text-sm text-charcoal/70">{when}</small></span>
      <span className="inline-flex min-h-[28px] items-center rounded-full bg-[#f0e7d7] px-3 text-sm font-bold text-[#6b4226]">{REQUEST_STATUS_LABEL[r.status]?.[isAr ? 0 : 1] ?? r.status}</span>
      <span className="inline-flex min-h-[28px] items-center rounded-full border border-sand px-3 text-sm text-[#6b4226]">{REQUEST_SOURCE_LABEL[r.source]?.[isAr ? 0 : 1] ?? r.source}</span>
      {canManage && requestOpen(r) && <button type="button" className={small} onClick={onStart}><PlayCircle size={16} aria-hidden="true" />{t('بدء الحجز', 'Start the reservation')}</button>}
      {canManage && requestOpen(r) && !declining && <button type="button" className={small} onClick={() => setDeclining(true)}><XCircle size={16} aria-hidden="true" />{t('رفض', 'Decline')}</button>}
      {r.reservation && <button type="button" className={small} onClick={() => onOpenDeal(r.reservation!.id)}><ExternalLink size={16} aria-hidden="true" />{t('فتح الصفقة', 'Open the deal')}</button>}
    </div>
    {r.submitted.message && <p className="whitespace-pre-wrap rounded bg-cream/40 p-2 text-charcoal/80">{r.submitted.message}</p>}
    {requestOpen(r) && !unitOpen(r) && <p className="font-bold text-[#8e2f22]">{t('الوحدة المطلوبة لم تعد متاحة: تواصل مع العميل واعرض وحدة أخرى.', 'The unit asked for is no longer open: contact the client and offer another unit.')}</p>}
    {r.task_error && <p className="flex items-center gap-1 font-bold text-[#8e2f22]"><AlertTriangle size={16} aria-hidden="true" />{t('لم تُنشأ مهمة لهذا الطلب؛ أسنده يدوياً.', 'No task was made for this request; assign it by hand.')}</p>}
    {r.status === 'declined' && r.decline_reason && <p className="text-charcoal/60">{t('سبب الرفض', 'Declined because')}: {r.decline_reason}</p>}
    {declining && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void decline(); }}>
      <label className="grid flex-1 gap-1">{t('سبب الرفض', 'Reason')}<input className="form-input w-full text-base" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required autoFocus /></label>
      <button type="submit" className={small} disabled={busy || !reason.trim()}>{t('تأكيد الرفض', 'Decline')}</button>
      <button type="button" className={small} onClick={() => setDeclining(false)}>{t('تراجع', 'Back')}</button>
    </form>}
    {error && <p role="alert" className="font-bold text-[#8e2f22]">{error}</p>}
  </li>;
}
