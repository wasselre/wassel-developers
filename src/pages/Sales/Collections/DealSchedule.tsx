/**
 * The schedule inside the deal panel (docs/sales/brokers-and-collections.md): dated
 * instalments, what was paid and what is left, all as SQL returned them
 * (app_deal_schedule). A person generates the schedule from the unit's payment plan or
 * enters one; each action has its own permission and the database checks it.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { Banknote, CalendarRange, FileText, Loader2, Pencil, Plus, Trash2, Undo2, Wand2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import {
  CollectionsApiContext, INSTALMENT_STATUS_LABEL, INSTALMENT_STATUS_TONE, methodLabel, MOVED,
  type DealSchedule as Schedule, type InstalmentLine, type ScheduleRow, type UnitPlan,
} from '@/lib/commerce/collections';
import { commerceError } from '@/lib/commerce/errors';
import { dayText, daysText, sar } from '@/lib/commerce/format';
import { structLabel, type PlanRow } from '@/lib/projects/paymentPlans';
import { riyadhDay } from '@/lib/deals/deals';
import { ReasonForm } from '@/pages/Sales/Brokers/BrokersPage';
import PaymentForm from './PaymentForm';

const field = 'form-input w-full text-xs';
const small = 'inline-flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40';
const primary = 'inline-flex items-center gap-1 rounded-lg bg-[#6B4226] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40';

export default function DealSchedule({ reservationId, isAr, onChanged }: { reservationId: string; isAr: boolean; onChanged: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const canSchedule = useHas('sales', 'collections.schedule');
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<'plan' | 'manual' | 'edit' | null>(null);

  const load = useCallback(async () => {
    try { setData(await api.schedule(reservationId)); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
  }, [api, reservationId, isAr]);
  useEffect(() => { setData(null); setEditing(null); void load(); }, [load]);
  const changed = async () => { setEditing(null); await load(); onChanged(); };

  const active = data?.reservation.status === 'confirmed' || data?.reservation.status === 'sold';
  const closed = data?.reservation.status === 'cancelled' || data?.reservation.status === 'expired';
  const none = data && !data.schedule;
  return <section className="space-y-2 rounded-xl border border-sand/60 bg-white p-3" aria-label={t('جدول الدفعات', 'Instalment schedule')}>
    <h3 className="flex items-center gap-2 text-sm font-bold text-[#6B4226]"><CalendarRange size={15} />{t('جدول الدفعات', 'Instalment schedule')}</h3>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-red-700">{error}</p>}
    {!data && !error && <p className="flex items-center gap-2 text-charcoal/60"><Loader2 size={14} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {data && <>
      {data.schedule && <div className="grid grid-cols-2 gap-1 sm:grid-cols-4" aria-label={t('إجماليات الصفقة', 'Deal totals')}>
        <Figure label={t('الجدول', 'Scheduled')} value={sar(data.totals.scheduled, isAr)} />
        <Figure label={t('المدفوع', 'Paid')} value={sar(data.totals.paid, isAr)} />
        <Figure label={t('المتبقي', 'Left')} value={sar(data.totals.outstanding, isAr)} />
        <Figure label={t('المتأخر', 'Overdue')} value={sar(data.totals.overdue_amount, isAr)} alert={data.totals.overdue_count > 0} />
      </div>}
      {closed && data.schedule && <p role="status" className="rounded-lg bg-amber-50 p-2 text-amber-800">{t('الحجز ملغي أو منتهٍ: أُغلق الجدول، ويعالَج ما دُفع عبر الاسترداد.', 'The reservation is cancelled or expired: the schedule is closed, and anything paid goes through the refund.')}</p>}
      {none && !canSchedule && <p className="text-charcoal/50">{t('لم يُنشأ جدول دفعات بعد.', 'No schedule yet.')}</p>}
      {none && canSchedule && active && !editing && <div className="flex flex-wrap gap-2">
        <button type="button" className={small} disabled={data.plans.length === 0} onClick={() => setEditing('plan')} title={data.plans.length === 0 ? t('لا توجد خطة دفع لهذه الوحدة', 'This unit has no payment plan') : undefined}><Wand2 size={12} />{t('إنشاء من خطة الوحدة', 'Generate from the unit’s plan')}</button>
        <button type="button" className={small} onClick={() => setEditing('manual')}><Pencil size={12} />{t('إدخال الجدول يدوياً', 'Enter the schedule by hand')}</button>
      </div>}
      {editing && <Editor isAr={isAr} data={data} mode={editing} reservationId={reservationId} onClose={() => setEditing(null)} onSaved={() => void changed()} />}
      {!editing && data.lines.length > 0 && <ol className="space-y-2">
        {data.lines.map((l) => <Line key={l.id} l={l} isAr={isAr} data={data} reservationId={reservationId} active={active} onChanged={() => void changed()} />)}
      </ol>}
      {!editing && data.schedule && canSchedule && active && <button type="button" className={small} onClick={() => setEditing('edit')}><Pencil size={12} />{t('تعديل الجدول', 'Edit the schedule')}</button>}
    </>}
  </section>;
}

function Figure({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return <div className={`rounded-lg p-1.5 ${alert ? 'bg-red-50 text-red-800' : 'bg-cream/40'}`}><small className="block text-[10px] opacity-70">{label}</small><b className="block text-xs">{value}</b></div>;
}

function Line({ l, isAr, data, reservationId, active, onChanged }: { l: InstalmentLine; isAr: boolean; data: Schedule; reservationId: string; active: boolean; onChanged: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const canRecord = useHas('sales', 'collections.record');
  const canWaive = useHas('sales', 'collections.waive');
  const canVoid = useHas('sales', 'collections.void');
  const [open, setOpen] = useState<'pay' | 'waive' | string | null>(null);
  const [error, setError] = useState('');
  const open_ = l.status === 'due' || l.status === 'partly_paid' || l.status === 'overdue';
  return <li className="space-y-1 rounded-lg border border-sand/50 p-2">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-[120px] flex-1"><b>{isAr ? l.label_ar : l.label_en}</b><small className="block text-[11px] text-charcoal/50">{dayText(l.due_date, isAr)}</small></span>
      <span>{sar(l.amount, isAr)}{Number(l.paid) > 0 && <small className="block text-[11px] text-charcoal/50">{t('سُدّد', 'Paid')} {sar(l.paid, isAr)}</small>}</span>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${INSTALMENT_STATUS_TONE[l.status]}`}>{INSTALMENT_STATUS_LABEL[l.status][isAr ? 0 : 1]}{l.status === 'overdue' ? ` · ${daysText(l.days_late, isAr)}` : ''}</span>
      {active && open_ && canRecord && <button type="button" className={small} onClick={() => setOpen(open === 'pay' ? null : 'pay')}><Banknote size={12} />{t('تسجيل دفعة', 'Record payment')}</button>}
      {active && open_ && canWaive && <button type="button" className={small} onClick={() => setOpen(open === 'waive' ? null : 'waive')}>{t('إعفاء', 'Waive')}</button>}
      {active && l.status === 'waived' && canWaive && <button type="button" className={small} onClick={() => { setError(''); api.action('unwaive', reservationId, { instalment_id: l.id }).then(onChanged).catch((e: unknown) => setError(commerceError(e, isAr))); }}><Undo2 size={12} />{t('إلغاء الإعفاء', 'Undo the waiver')}</button>}
    </div>
    {l.waive_reason && <p className="text-[11px] text-charcoal/60">{t('سبب الإعفاء', 'Waived because')}: {l.waive_reason}</p>}
    {error && <p role="alert" className="text-[11px] text-red-700">{error}</p>}
    {open === 'pay' && <PaymentForm isAr={isAr} reservation={reservationId} instalment={l.id} outstanding={l.outstanding} rules={data.rules} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onChanged(); }} />}
    {open === 'waive' && <ReasonForm isAr={isAr} label={t('سبب الإعفاء', 'Why is it waived?')} action={t('إعفاء من الدفعة', 'Waive the instalment')}
      onSubmit={async (reason) => { await api.action('waive', reservationId, { instalment_id: l.id, reason }); setOpen(null); onChanged(); }} onClose={() => setOpen(null)} />}
    {l.payments.length > 0 && <ul className="space-y-1 border-s-2 border-sand/60 ps-2">
      {l.payments.map((p) => <li key={p.id} className={`text-[11px] ${p.voided_at ? 'text-charcoal/40 line-through' : 'text-charcoal/70'}`}>
        <span className="me-2">{sar(p.amount, isAr)} · {dayText(p.paid_on, isAr)} · {methodLabel(data.rules, p.method, isAr)}{p.reference ? ` · ${p.reference}` : ''}{(isAr ? p.by_ar : p.by_en ?? p.by_ar) ? ` · ${isAr ? p.by_ar : p.by_en ?? p.by_ar}` : ''}</span>
        {p.receipt_file_id && <button type="button" className="me-2 inline-flex items-center gap-0.5 text-copper no-underline" onClick={() => void api.openReceipt(p.receipt_file_id!).catch((e: unknown) => setError(commerceError(e, isAr)))}><FileText size={11} />{t('الإيصال', 'Receipt')}</button>}
        {!p.voided_at && canVoid && p.method !== MOVED && <button type="button" className="text-red-700" onClick={() => setOpen(open === p.id ? null : p.id)}>{t('عكس الدفعة', 'Reverse')}</button>}
        {p.voided_at && p.void_reason && <span className="no-underline"> ({p.void_reason})</span>}
        {open === p.id && <ReasonForm isAr={isAr} label={t('سبب عكس الدفعة', 'Why is it reversed?')} action={t('عكس الدفعة', 'Reverse the payment')}
          onSubmit={async (reason) => { await api.action('payment_void', reservationId, { payment_id: p.id, reason }); setOpen(null); onChanged(); }} onClose={() => setOpen(null)} />}
      </li>)}
    </ul>}
  </li>;
}

const planLabel = (p: UnitPlan, isAr: boolean) => [typeof p.plan === 'string' && p.plan.trim() && !/^\d+$/.test(p.plan.trim()) ? p.plan.trim() : null, structLabel(p as PlanRow, isAr)].filter(Boolean).join(' — ');

function Editor({ isAr, data, mode, reservationId, onClose, onSaved }: { isAr: boolean; data: Schedule; mode: 'plan' | 'manual' | 'edit'; reservationId: string; onClose: () => void; onSaved: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const [rows, setRows] = useState<ScheduleRow[]>(() => (mode === 'edit'
    ? data.lines.map((l) => ({ id: l.id, kind: l.kind, label_ar: l.label_ar, label_en: l.label_en, due_date: l.due_date, amount: Number(l.amount) }))
    : mode === 'manual' ? [{ kind: 'custom', due_date: riyadhDay(new Date()), amount: '' }] : []));
  const [plan, setPlan] = useState<Record<string, unknown> | null>(null);
  const [source, setSource] = useState<'plan' | 'manual'>(mode === 'plan' ? 'plan' : data.schedule?.source ?? 'manual');
  const [form, setForm] = useState({ plan_index: '0', start_date: riyadhDay(new Date()), handover_date: data.reservation.handover_planned_date ?? '', interval_months: String(data.rules.default_interval_months), during_count: '4', after_count: '1' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const chosen = data.plans[Number(form.plan_index)];
  const needsHandover = !!chosen && (Number(chosen.on_handover) > 0 || Number(chosen.after_handover) > 0);
  const setRow = (i: number, patch: Partial<ScheduleRow>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const preview = async () => {
    setBusy(true); setError('');
    try { const p = await api.preview(reservationId, form); setRows(p.rows); setPlan(p.plan); setSource('plan'); }
    catch (e) { setError(commerceError(e, isAr)); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError('');
    try { await api.action('schedule_save', reservationId, { source, plan, rows, expected_version: data.schedule?.version }); onSaved(); }
    catch (e) { setError(commerceError(e, isAr)); setBusy(false); }
  };
  return <div className="space-y-2 rounded-lg bg-cream/40 p-2">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <p className="text-charcoal/70">{t('قيمة الصفقة', 'Deal value')}: <b>{sar(data.deal_value, isAr)}</b>{Number(data.fee_deducted) > 0 && <> · {t('تُخصم رسوم الحجز', 'Less the reservation fee')}: <b>{sar(data.fee_deducted, isAr)}</b></>} · {t('للتحصيل', 'To collect')}: <b>{sar(data.target, isAr)}</b></p>
    {mode === 'plan' && <form className="grid grid-cols-2 gap-2" aria-label={t('إنشاء من خطة الوحدة', 'Generate from the unit’s plan')} onSubmit={(e) => { e.preventDefault(); void preview(); }}>
      <label className="col-span-2 grid gap-1">{t('خطة الدفع', 'Payment plan')}
        <select className={field} value={form.plan_index} onChange={(e) => set({ plan_index: e.target.value })}>
          {data.plans.map((p, i) => <option key={i} value={i}>{planLabel(p, isAr)}</option>)}
        </select></label>
      <label className="grid gap-1">{t('تاريخ أول دفعة', 'First due date')}<input type="date" className={field} value={form.start_date} required onChange={(e) => set({ start_date: e.target.value })} /></label>
      <label className="grid gap-1">{t('الفاصل (أشهر)', 'Months between')}<input type="number" min={1} max={24} className={field} value={form.interval_months} onChange={(e) => set({ interval_months: e.target.value })} /></label>
      {Number(chosen?.before_handover) > 0 && <label className="grid gap-1">{t('عدد دفعات الإنشاء', 'Construction instalments')}<input type="number" min={1} max={120} className={field} value={form.during_count} onChange={(e) => set({ during_count: e.target.value })} /></label>}
      {needsHandover && <label className="grid gap-1">{t('تاريخ التسليم', 'Handover date')}<input type="date" className={field} value={form.handover_date} required onChange={(e) => set({ handover_date: e.target.value })} /></label>}
      {Number(chosen?.after_handover) > 0 && <label className="grid gap-1">{t('دفعات بعد التسليم', 'Instalments after handover')}<input type="number" min={1} max={120} className={field} value={form.after_count} onChange={(e) => set({ after_count: e.target.value })} /></label>}
      <div className="col-span-2"><button type="submit" disabled={busy} className={small}><Wand2 size={12} />{t('عرض الجدول', 'Show the schedule')}</button></div>
    </form>}
    {rows.length > 0 && <ul className="space-y-1" aria-label={t('دفعات الجدول', 'Schedule rows')}>
      {rows.map((r, i) => <li key={r.id ?? i} className="grid grid-cols-2 gap-1 rounded-lg bg-white/70 p-1.5">
        <div className="col-span-2 flex items-center gap-1">
          <input className={field} aria-label={t('اسم الدفعة', 'Instalment name')} placeholder={t(`دفعة ${i + 1}`, `Instalment ${i + 1}`)} maxLength={120} value={(isAr ? r.label_ar : r.label_en) ?? ''}
            onChange={(e) => setRow(i, isAr ? { label_ar: e.target.value } : { label_en: e.target.value })} />
          <button type="button" className="shrink-0 rounded border border-red-200 p-1 text-red-600" aria-label={t('حذف', 'Remove')} onClick={() => setRows((all) => all.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
        </div>
        <input type="date" className={field} aria-label={t('تاريخ الاستحقاق', 'Due date')} value={r.due_date} onChange={(e) => setRow(i, { due_date: e.target.value })} />
        <input className={field} dir="ltr" inputMode="decimal" aria-label={t('المبلغ', 'Amount')} placeholder={t('المبلغ', 'Amount')} value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value.replace(/[^\d.]/g, '') })} />
      </li>)}
    </ul>}
    {(mode !== 'plan' || rows.length > 0) && <button type="button" className={small} onClick={() => setRows((all) => [...all, { kind: 'custom', due_date: all[all.length - 1]?.due_date ?? riyadhDay(new Date()), amount: '' }])}><Plus size={12} />{t('دفعة', 'Instalment')}</button>}
    <div className="flex gap-2">
      <button type="button" className={primary} disabled={busy || rows.length === 0} onClick={() => void save()}>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ الجدول', 'Save the schedule')}</button>
      <button type="button" className={small} onClick={onClose}>{t('تراجع', 'Back')}</button>
    </div>
  </div>;
}
