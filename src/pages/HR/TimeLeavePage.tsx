/**
 * HR → «الوقت والإجازات»: line managers approve leave and time for the people they manage
 * (hr.leave.approve, hr.time.approve, by scope) and see dates only, never a leave's reason or
 * type; HR's checkers (hr.leave.validate) check leave against the policy, see its reasons and
 * papers, enter leave for others and adjust a balance with a reason. Nobody decides their own.
 */
import { useContext, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { HrApiContext, type Employee, type LeaveRequest, type Row } from '@/lib/hr/api';
import { LEAVE_CATEGORY, LEAVE_STATUS, LEAVE_WARNINGS, TIME_KIND, TIME_STATUS, word } from '@/lib/hr/labels';
import { addDays, dayText, daysText, minutesText, paySplitText, rangeText, riyadhToday } from '@/lib/hr/format';
import { useHas } from '@/lib/access/useAccess';
import { LeaveForm } from './MyHrPage';
import { Code, Empty, Field, FileLink, Heading, Loading, Note, OwnersNote, Quote, Pill, ReasonForm, Refusal, Section, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

export default function TimeLeavePage() {
  const t = useT();
  const approve = useHas('hr', 'hr.leave.approve');
  const validate = useHas('hr', 'hr.leave.validate');
  const leaveKeys = approve || validate;
  const timeKey = useHas('hr', 'hr.time.approve');
  return <section className="space-y-4" aria-label={t('الوقت والإجازات', 'Time & leave')}>
    <Heading title={t('الوقت والإجازات', 'Time & leave')} text={t('يعتمد المدير المباشر التواريخ والساعات، وتراجع الموارد البشرية الإجازة مقابل السياسة.', 'Line managers approve dates and hours; HR checks leave against the policy.')} />
    {leaveKeys && <LeaveSection />}
    {timeKey && <TimeSection />}
  </section>;
}

function LeaveSection() {
  const t = useT();
  const isAr = useIsAr();
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useHrLoad((a) => a.leave({ status: status || null }), [status]);
  const [mode, setMode] = useState<'enter' | 'adjust' | null>(null);
  const can = data?.can ?? {};
  return <Section title={t('الإجازات', 'Leave')} actions={<span className="flex flex-wrap gap-2">
    <select className="form-input text-xs" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('الحالة', 'Status')}>
      <option value="">{t('المفتوحة والقريبة', 'Open and recent')}</option>
      {Object.keys(LEAVE_STATUS).map((s) => <option key={s} value={s}>{word(LEAVE_STATUS, s, isAr)}</option>)}</select>
    {can.enter_for_others && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'enter' ? null : 'enter')}><Plus size={13} />{t('إدخال إجازة لموظف', 'Enter leave for someone')}</button>}
    {can.validate && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'adjust' ? null : 'adjust')}>{t('تعديل رصيد', 'Adjust a balance')}</button>}
    <button type="button" className="app-secondary" onClick={() => void reload()} disabled={loading}>{t('تحديث', 'Refresh')}</button>
  </span>}>
    {mode === 'enter' && <EnterFor onDone={() => { setMode(null); void reload(); }} />}
    {mode === 'adjust' && <Adjust onDone={() => setMode(null)} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.requests.length === 0 && <Empty text={t('لا طلبات في هذا العرض.', 'No requests in this view.')} />}
    <ul className="space-y-2">{data?.requests.map((r) => <LeaveRow key={r.id} r={r} onChanged={() => void reload()} />)}</ul>
    {data && !can.validate && <p className="text-[11px] text-charcoal/50">{t('ترى التواريخ والأيام فقط؛ سبب الإجازة ونوعها للموظف والموارد البشرية.', 'You see the dates and days only; the reason and type are for the employee and HR.')}</p>}
    {can.validate && <OwnersNote />}
  </Section>;
}

function LeaveRow({ r, onChanged }: { r: LeaveRequest; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [mode, setMode] = useState<'reject' | 'cancel' | 'validate' | null>(null);
  const { busy, error, act } = useAct();
  return <li className="min-w-0 space-y-1 rounded-lg border border-[#e3ccb844] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong className="text-sm text-[#6B4226]">{personName(r.employee, isAr)} · <Code>{r.employee.employee_number}</Code></strong>
      <span>{r.full ? (isAr ? r.type_name_ar : r.type_name_en) : word(LEAVE_CATEGORY, r.category, isAr)}</span>
      <span>{rangeText(r.starts_on, r.ends_on, isAr)} · {daysText(r.days, isAr)}</span>
      <Pill tone={r.status === 'requested' ? 'warn' : r.status === 'approved' ? 'info' : r.status === 'validated' ? 'good' : 'quiet'} text={word(LEAVE_STATUS, r.status, isAr)} />
    </div>
    {r.full && <>
      {r.pay_split && <p>{paySplitText(r.pay_split, isAr)}{r.event_date ? ` · ${t('تاريخ المناسبة', 'event')} ${dayText(r.event_date, isAr)}` : ''}</p>}
      {r.reason && <p className="text-charcoal/80">{t('السبب', 'Reason')}: <Quote>{r.reason}</Quote></p>}
      {(r.warnings ?? []).map((w) => <p key={w} className="text-amber-800">• {word(LEAVE_WARNINGS, w, isAr)}</p>)}
      {(r.files ?? []).length > 0 && <div className="flex flex-wrap gap-2">{r.files!.map((f) => <FileLink key={f.id} fileId={f.file_id} name={f.name} />)}</div>}
    </>}
    {r.approved_by && <p className="text-charcoal/60">{t('اعتمدها', 'Approved by')} {personName(r.approved_by as never, isAr)}{r.validated_by ? ` · ${t('راجعها', 'checked by')} ${personName(r.validated_by as never, isAr)}` : ''}</p>}
    <div className="flex flex-wrap gap-2">
      {r.can.approve && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leaveAction('approve', { id: r.id, version: r.version }), onChanged)}><Check size={13} />{t('اعتماد', 'Approve')}</button>}
      {r.can.validate && <button type="button" className="app-secondary" onClick={() => setMode('validate')}>{t('مراجعة مقابل السياسة', 'Check against the policy')}</button>}
      {r.can.reject && <button type="button" className="app-secondary" onClick={() => setMode('reject')}>{t('رفض', 'Refuse')}</button>}
      {r.can.cancel && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء', 'Cancel')}</button>}
    </div>
    {mode === 'validate' && <ReasonForm optional label={t('ملاحظة (اختيارية)', 'Note (optional)')} action={t('تمت المراجعة', 'Checked')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.leaveAction('validate', { id: r.id, version: r.version, reason: n || null }); setMode(null); onChanged(); }} />}
    {mode === 'reject' && <ReasonForm label={t('سبب الرفض', 'Why is it refused?')} action={t('رفض', 'Refuse')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.leaveAction('reject', { id: r.id, version: r.version, reason: n }); setMode(null); onChanged(); }} />}
    {mode === 'cancel' && <ReasonForm label={t('سبب الإلغاء', 'Why is it cancelled?')} action={t('إلغاء', 'Cancel')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.leaveAction('cancel', { id: r.id, version: r.version, reason: n }); setMode(null); onChanged(); }} />}
    <Refusal text={error} />
  </li>;
}

function useEmployees(): Employee[] {
  const people = useHrLoad((a) => a.people({}), []);
  return (people.data?.people ?? []).filter((p) => p.status === 'active' || p.status === 'leaving');
}

function EnterFor({ onDone }: { onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const people = useEmployees();
  const [emp, setEmp] = useState('');
  return <div className="space-y-2 rounded-lg bg-cream/40 p-2">
    <Field label={t('الموظف', 'Employee')}><select className="form-input text-xs" value={emp} onChange={(e) => setEmp(e.target.value)}>
      <option value="">—</option>{people.filter((p) => !p.is_me).map((p) => <option key={p.id} value={p.id}>{personName(p, isAr)} · {p.employee_number}</option>)}</select></Field>
    {emp && <LeaveForm key={emp} employee={emp} onDone={onDone} />}
  </div>;
}

function Adjust({ onDone }: { onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const people = useEmployees();
  const [emp, setEmp] = useState('');
  const [days, setDays] = useState('');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<Row | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => {
    e.preventDefault(); void act(async () => setResult(await api.leaveAction('adjust', { employee_id: emp, days, reason })));
  }}>
    <Field label={t('الموظف', 'Employee')}><select className="form-input text-xs" value={emp} onChange={(e) => setEmp(e.target.value)} required>
      <option value="">—</option>{people.filter((p) => !p.is_me).map((p) => <option key={p.id} value={p.id}>{personName(p, isAr)} · {p.employee_number}</option>)}</select></Field>
    <Field label={t('الأيام (+ أو −)', 'Days (+ or −)')}><input className="form-input text-xs" dir="ltr" inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} required /></Field>
    <Field label={t('السبب', 'Reason')}><input className="form-input text-xs" value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('تعديل الرصيد', 'Adjust the balance')}</button>
      <button type="button" className="app-secondary" onClick={onDone}>{t('إغلاق', 'Close')}</button></div>
    {result && <p className="text-xs sm:col-span-3">{t('الرصيد الآن', 'Balance now')}: {daysText(Number(result.balance), isAr)}</p>}
    <Note>{t('مثل ترحيل أيام بموافقة صاحب العمل. يبقى كل تعديل وسببه في السجل.', 'Such as days carried over with the employer\'s consent. Every change and its reason stay in the history.')}</Note>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}

function TimeSection() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [from, setFrom] = useState(addDays(riyadhToday(), -31));
  const { data, error, loading, reload } = useHrLoad((a) => a.time({ from, status: 'recorded' }), [from]);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  return <Section title={t('الوقت', 'Time')} actions={<span className="flex flex-wrap items-center gap-2">
    <label className="flex items-center gap-1 text-xs">{t('منذ', 'Since')}<input type="date" className="form-input text-xs" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
    <button type="button" className="app-secondary" onClick={() => void reload()} disabled={loading}>{t('تحديث', 'Refresh')}</button></span>}>
    <Refusal text={error || actError} />
    {!data && !error && <Loading />}
    {data && data.corrections.length > 0 && <div className="space-y-1">
      <p className="text-xs font-semibold">{t('تصحيحات تنتظرك', 'Corrections waiting for you')}</p>
      <ul className="space-y-1">{data.corrections.map((c) => { const x = c.entry as Row; return <li key={String(c.id)} className="flex flex-wrap items-center gap-2 text-xs">
        <strong>{personName(x.employee as Row, isAr)}</strong><span>{dayText(String(x.work_date), isAr)} · {minutesText(Number(c.from_minutes), isAr)} → {minutesText(Number(c.to_minutes), isAr)}</span>
        <span className="text-charcoal/70"><Quote>{text(c.reason)}</Quote></span>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.timeAction('correction_approve', { id: c.id }), () => reload())}><Check size={13} />{t('اعتماد', 'Approve')}</button>
        <button type="button" className="app-secondary" onClick={() => setRejecting(`c:${c.id}`)}>{t('رفض', 'Refuse')}</button>
        {rejecting === `c:${c.id}` && <ReasonForm label={t('سبب الرفض', 'Why is it refused?')} action={t('رفض', 'Refuse')} onClose={() => setRejecting(null)}
          onSubmit={async (n) => { await api.timeAction('correction_reject', { id: c.id, reason: n }); setRejecting(null); await reload(); }} />}
      </li>; })}</ul>
    </div>}
    {data && data.entries.length === 0 && data.corrections.length === 0 && <Empty text={t('لا أوقات تنتظر الاعتماد.', 'No time waiting for approval.')} />}
    <ul className="space-y-1">{data?.entries.map((x) => <li key={String(x.id)} className="flex flex-wrap items-center gap-2 text-xs">
      <strong>{personName(x.employee as Row, isAr)}</strong>
      <span>{dayText(String(x.work_date), isAr)} · {word(TIME_KIND, String(x.kind), isAr)} · {minutesText(Number(x.minutes), isAr)}</span>
      {x.project ? <span className="text-charcoal/60">{text((x.project as Row).name)}</span> : null}
      <Pill tone="warn" text={word(TIME_STATUS, String(x.status), isAr)} />
      {(x.can as Row).decide ? <>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.timeAction('approve', { id: x.id, version: x.version }), () => reload())}><Check size={13} />{t('اعتماد', 'Approve')}</button>
        <button type="button" className="app-secondary" onClick={() => setRejecting(String(x.id))}>{t('رفض', 'Refuse')}</button>
      </> : null}
      {rejecting === x.id && <ReasonForm label={t('سبب الرفض', 'Why is it refused?')} action={t('رفض', 'Refuse')} onClose={() => setRejecting(null)}
        onSubmit={async (n) => { await api.timeAction('reject', { id: x.id, version: x.version, reason: n }); setRejecting(null); await reload(); }} />}
    </li>)}</ul>
  </Section>;
}
