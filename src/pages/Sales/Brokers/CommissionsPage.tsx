/**
 * Sales → «العمولات» (docs/sales/brokers-and-collections.md): commissions created by
 * confirmed reservations, in the caller's scope, with totals from SQL. Who approves and
 * who marks paid are separate permissions; the database refuses the rest
 * (app_commission_list, app_commission_action).
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { BadgeCheck, Banknote, Loader2, Percent, RefreshCw, XCircle } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import {
  BrokersApiContext, cancelReasonText, COMMISSION_STATUSES, COMMISSION_STATUS_LABEL,
  type Commission, type CommissionFilters, type CommissionList, type CommissionStatus,
} from '@/lib/commerce/brokers';
import { commerceError } from '@/lib/commerce/errors';
import { dayText, percent, sar } from '@/lib/commerce/format';
import { riyadhDay } from '@/lib/deals/deals';
import { ReasonForm } from './BrokersPage';

const TONE: Record<CommissionStatus, string> = {
  pending: 'bg-amber-100 text-amber-800', approved: 'bg-[#f2eef9] text-[#4c3c70]', paid: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-slate-100 text-slate-700',
};

export default function CommissionsPage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const [filters, setFilters] = useState<CommissionFilters>({ status: '', project: '', broker: '' });
  const [list, setList] = useState<CommissionList | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await api.commissions(filters)); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, filters, isAr]);
  useEffect(() => { void load(); }, [load]);
  const set = (patch: Partial<CommissionFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return <section className="space-y-4" aria-label={t('العمولات', 'Commissions')}>
    <div className="app-work-heading">
      <div>
        <p className="app-eyebrow">{t('عمولات الوسطاء', 'BROKER COMMISSIONS')}</p>
        <h2>{t('العمولات', 'Commissions')}</h2>
        <p>{t('تُنشأ عند تأكيد حجز عميل مسجّل، من قيمة الصفقة.', 'Created from the deal value when a reservation is confirmed for a registered client.')}</p>
      </div>
      <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
    </div>

    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="tablist" aria-label={t('حالات العمولة', 'Commission statuses')}>
      {COMMISSION_STATUSES.map((s) => <button key={s} type="button" role="tab" aria-selected={filters.status === s} onClick={() => set({ status: filters.status === s ? '' : s })}
        className={`rounded-xl border p-3 text-start ${filters.status === s ? 'border-[#4c3c70] bg-[#4c3c70] text-white' : 'border-[#e3ccb8aa] bg-white text-charcoal'}`}>
        <small className="block text-[11px] opacity-80">{COMMISSION_STATUS_LABEL[s][isAr ? 0 : 1]} · {list?.totals[s]?.count ?? 0}</small>
        <strong className="block text-sm">{sar(list?.totals[s]?.amount ?? 0, isAr)}</strong>
      </button>)}
    </div>

    <div className="app-toolbar flex-wrap">
      <select value={filters.project} onChange={(e) => set({ project: e.target.value })} aria-label={t('المشروع', 'Project')}>
        <option value="">{t('كل المشاريع', 'All projects')}</option>
        {list?.projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
      </select>
      <select value={filters.broker} onChange={(e) => set({ broker: e.target.value })} aria-label={t('الوسيط', 'Broker')}>
        <option value="">{t('كل الوسطاء', 'All brokers')}</option>
        {list?.brokers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </div>

    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {list && list.commissions.length === 0 && <div className="app-empty"><Percent size={28} /><p>{t('لا توجد عمولات في هذا العرض.', 'No commissions in this view.')}</p></div>}
    <ul className="grid gap-2" aria-label={t('قائمة العمولات', 'Commissions list')}>
      {list?.commissions.map((c) => <Row key={c.id} c={c} isAr={isAr} onChanged={() => void load()} />)}
    </ul>
  </section>;
}

function Row({ c, isAr, onChanged }: { c: Commission; isAr: boolean; onChanged: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const canApprove = useHas('sales', 'commissions.approve');
  const canPay = useHas('sales', 'commissions.pay');
  const canCancel = useHas('sales', 'commissions.cancel');
  const [open, setOpen] = useState<'pay' | 'cancel' | null>(null);
  const [paidOn, setPaidOn] = useState(riyadhDay(new Date()));
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); setOpen(null); onChanged(); } catch (e) { setError(commerceError(e, isAr)); } finally { setBusy(false); }
  };
  const closedAfterPaying = c.status === 'paid' && (c.reservation_status === 'cancelled' || c.reservation_status === 'expired');
  return <li className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="min-w-[180px] flex-1">
        <strong className="block text-sm text-[#4c3c70]">{c.broker.name}</strong>
        <small className="block text-xs text-charcoal/60">{[c.client.name, c.project.name, c.unit.number && t(`وحدة ${c.unit.number}`, `Unit ${c.unit.number}`)].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="text-xs text-charcoal/70">{sar(c.amount, isAr)}
        <small className="block text-[11px] text-charcoal/50">{percent(c.percent, isAr)} {t('من', 'of')} {sar(c.deal_value, isAr)}</small></span>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[c.status]}`}>{COMMISSION_STATUS_LABEL[c.status][isAr ? 0 : 1]}</span>
      {c.status === 'pending' && canApprove && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.commissionAction('approve', c.id))}><BadgeCheck size={13} />{t('اعتماد', 'Approve')}</button>}
      {c.status === 'approved' && canPay && <button type="button" className="app-secondary" disabled={busy} onClick={() => setOpen(open === 'pay' ? null : 'pay')}><Banknote size={13} />{t('تسجيل الصرف', 'Mark paid')}</button>}
      {(c.status === 'pending' || c.status === 'approved') && canCancel && <button type="button" className="app-secondary" disabled={busy} onClick={() => setOpen(open === 'cancel' ? null : 'cancel')}><XCircle size={13} />{t('إلغاء', 'Cancel')}</button>}
    </div>
    {c.status === 'paid' && <p className="text-xs text-charcoal/60">{t('صُرفت في', 'Paid on')} {dayText(c.paid_on, isAr)}{c.payment_reference ? ` · ${c.payment_reference}` : ''}</p>}
    {c.status === 'cancelled' && c.cancel_reason && <p className="text-xs text-charcoal/60">{t('سبب الإلغاء', 'Cancelled because')}: {cancelReasonText(c.cancel_reason, isAr)}</p>}
    {closedAfterPaying && <p role="status" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{t('أُلغي الحجز أو انتهى بعد صرف هذه العمولة. راجعها مع الوسيط.', 'The reservation was cancelled or expired after this commission was paid. Review it with the broker.')}</p>}
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    {open === 'pay' && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.commissionAction('pay', c.id, { paid_on: paidOn, reference })); }}>
      <label className="grid gap-1 text-xs">{t('تاريخ الصرف', 'Paid on')}<input type="date" className="form-input text-xs" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required /></label>
      <label className="grid min-w-[160px] flex-1 gap-1 text-xs">{t('المرجع', 'Reference')}<input className="form-input w-full text-xs" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} /></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('تأكيد الصرف', 'Confirm payment')}</button>
    </form>}
    {open === 'cancel' && <ReasonForm isAr={isAr} label={t('سبب إلغاء العمولة', 'Why is this commission cancelled?')} action={t('إلغاء العمولة', 'Cancel the commission')}
      onSubmit={async (reason) => { await api.commissionAction('cancel', c.id, { reason }); setOpen(null); onChanged(); }} onClose={() => setOpen(null)} />}
  </li>;
}
