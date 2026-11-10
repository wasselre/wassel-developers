/**
 * HR → «شؤوني»: what an employee with a sign-in sees of themself: their record (never salary,
 * bank or ID here), their annual balance, their leave and time, their schedule, and checklist
 * items someone gave them. They ask for leave and time corrections; someone else decides.
 */
import { useContext, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { HrApiContext, requestKey, type CaseTask, type LeaveCheck, type LeaveRequest, type Row } from '@/lib/hr/api';
import { CASE_KIND, CORRECTION_STATUS, EMPLOYEE_STATUS, LEAVE_STATUS, LEAVE_WARNINGS, TIME_KIND, TIME_STATUS, word } from '@/lib/hr/labels';
import { addDays, balanceText, dayText, daysText, minutesText, parseHours, paySplitText, rangeText, riyadhToday } from '@/lib/hr/format';
import { hrError } from '@/lib/hr/errors';
import { Empty, Field, FileLink, Heading, Loading, Note, OwnersNote, Quote, Pill, ReasonForm, Refusal, Section, UploadButton, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

export default function MyHrPage() {
  const t = useT();
  const isAr = useIsAr();
  const { data, error, loading, reload } = useHrLoad((a) => a.my(), []);
  const [asking, setAsking] = useState(false);
  const [recording, setRecording] = useState(false);
  const me = data?.employee as Row | null | undefined;
  const can = (data?.can ?? {}) as Record<string, boolean>;
  return <section className="space-y-4" aria-label={t('شؤوني', 'My HR')}>
    <Heading title={t('شؤوني', 'My HR')} text={me ? `${personName(me, isAr)} · ${text(me.employee_number)}` : undefined} onReload={() => void reload()} loading={loading}>
      {can.leave && <button type="button" className="app-secondary" onClick={() => setAsking(!asking)}><Plus size={14} />{t('طلب إجازة', 'Ask for leave')}</button>}
      {can.time && <button type="button" className="app-secondary" onClick={() => setRecording(!recording)}><Plus size={14} />{t('تسجيل وقت', 'Record time')}</button>}
    </Heading>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && !me && <Note>{t('حسابك غير مربوط بسجل موظف بعد. تربطه الموارد البشرية من «الموظفون».', 'Your sign-in is not linked to an employee record yet. HR links it in People.')}</Note>}
    {me && <Section title={t('سجلي', 'My record')}>
      <div className="grid gap-1 text-xs sm:grid-cols-3">
        <p>{t('الحالة', 'Status')}: <strong>{word(EMPLOYEE_STATUS, String(me.status), isAr)}</strong></p>
        <p>{t('المسمى', 'Title')}: <strong>{text(me.job_title) || '—'}</strong></p>
        <p>{t('المدير المباشر', 'Line manager')}: <strong>{personName(me.manager as Row | null, isAr)}</strong></p>
        <p>{t('بداية الخدمة', 'Service from')}: <strong>{dayText(me.service_start as string, isAr)}</strong></p>
        <p className="sm:col-span-2">{t('الإجازة السنوية', 'Annual leave')}: <strong>{balanceText(data?.balance as never, isAr)}</strong></p>
      </div>
    </Section>}
    {asking && <LeaveForm onDone={() => { setAsking(false); void reload(); }} />}
    {recording && <TimeForm onDone={() => { setRecording(false); void reload(); }} />}
    {(data?.tasks as CaseTask[] | undefined)?.length ? <MyTasks tasks={data!.tasks as Array<CaseTask & { case: Row }>} onChanged={() => void reload()} /> : null}
    {me && <MyLeave requests={(data?.leave as LeaveRequest[]) ?? []} onChanged={() => void reload()} />}
    {me && <MyTime entries={(data?.time as Row[]) ?? []} onChanged={() => void reload()} />}
    {me && <Section title={t('جدولي على المشاريع', 'My project schedule')}>
      {(data?.assignments as Row[]).length === 0 ? <p className="text-xs text-charcoal/60">{t('لا تعيينات حالية.', 'No current assignments.')}</p>
        : <ul className="text-xs">{(data?.assignments as Row[]).map((a) => <li key={String(a.id)}>{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)} · {text(a.role)} · {rangeText(String(a.from_date), text(a.to_date) || t('مفتوح', 'open'), isAr)}</li>)}</ul>}
      <p className="text-[11px] text-charcoal/50">{t('التعيين على مشروع لا يمنح أي صلاحية عليه.', 'An assignment grants no access to the project.')}</p>
    </Section>}
  </section>;
}

/** The leave form: the database works out the default end, the days and the pay before anything is sent. */
export function LeaveForm({ employee, onDone }: { employee?: string; onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const types = useHrLoad((a) => a.leaveTypes(), []);
  const [key] = useState(requestKey);
  const [type, setType] = useState('annual');
  const [from, setFrom] = useState(addDays(riyadhToday(), 1));
  const [to, setTo] = useState('');
  const [event, setEvent] = useState('');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const [check, setCheck] = useState<LeaveCheck | null>(null);
  const [checkError, setCheckError] = useState('');
  const { busy, error, act } = useAct();
  const chosen = (types.data ?? []).find((x) => x.key === type);
  const needsEvent = Boolean((chosen?.rules as Row | undefined)?.event_required);
  // HR entering leave for someone else: the words speak about that person, not to them.
  const forOther = Boolean(employee);
  // The upload type only labels the paper (a health document or an HR document). A leave paper opens by the
  // leave's own rule, kind 'leave': the employee and HR's leave checkers (hr.leave.validate), docs/hr.md.
  const medical = chosen?.pay === 'tiered' || ['sick', 'maternity'].includes(String(chosen?.key ?? ''));
  const preview = async () => {
    setCheckError('');
    try { const c = await api.leavePreview(employee ?? null, type, from || null, to || null, event || null); setCheck(c); if (!to) setTo(c.ends_on); }
    catch (e) { setCheck(null); setCheckError(hrError(e, isAr)); }
  };
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.leaveAction('request', { employee_id: employee ?? null, type, starts_on: from || null, ends_on: to || null, event_date: event || null,
      reason: reason || null, file_id: file?.id ?? null, request_key: key }), onDone);
  }}>
    <Field label={t('نوع الإجازة', 'Leave type')}><select className="form-input text-xs" value={type} onChange={(e) => { setType(e.target.value); setTo(''); setCheck(null); setFile(null); }}>
      {(types.data ?? []).filter((x) => x.active).map((x) => <option key={String(x.key)} value={String(x.key)}>{text(isAr ? x.name_ar : x.name_en)}</option>)}</select></Field>
    {needsEvent && <Field label={t('تاريخ المناسبة', 'Date of the event')}><input type="date" className="form-input text-xs" value={event} onChange={(e) => { setEvent(e.target.value); if (!from || from < e.target.value) setFrom(e.target.value); setTo(''); setCheck(null); }} required /></Field>}
    <Field label={t('أول يوم', 'First day')}><input type="date" className="form-input text-xs" value={from} onChange={(e) => { setFrom(e.target.value); setTo(''); setCheck(null); }} required /></Field>
    <Field label={t('آخر يوم', 'Last day')}><input type="date" className="form-input text-xs" value={to} min={from} onChange={(e) => { setTo(e.target.value); setCheck(null); }} /></Field>
    <Field label={forOther ? t('السبب (يراه الموظف والموارد البشرية فقط)', 'Reason (only the employee and HR see it)') : t('السبب (يراه أنت والموارد البشرية فقط)', 'Reason (only you and HR see it)')} wide><input className="form-input text-xs" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></Field>
    {chosen && <p className="text-[11px] text-charcoal/70 sm:col-span-2 lg:col-span-3">{text(isAr ? chosen.conditions_ar : chosen.conditions_en)} · {t('المادة', 'Article')} {text(chosen.article)}</p>}
    <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
      <button type="button" className="app-secondary" onClick={() => void preview()}>{t('احسب الأيام', 'Work out the days')}</button>
      <UploadButton key={medical ? 'health' : 'document'} label={file ? file.name : medical ? t('إرفاق تقرير طبي', 'Attach a medical note') : t('إرفاق مستند', 'Attach a paper')}
        type={medical ? 'health' : 'document'} onUploaded={(id, name) => setFile({ id, name })} />
    </div>
    {check && <div className="space-y-1 rounded-lg bg-cream/40 p-2 text-xs sm:col-span-2 lg:col-span-3">
      <p><strong>{rangeText(check.starts_on, check.ends_on, isAr)}</strong> · {daysText(check.days, isAr)} · {paySplitText(check.pay_split as Record<string, unknown>, isAr)}</p>
      {check.default_ends_on !== check.ends_on && <p>{t('مدة السياسة تنتهي في', 'The policy\'s length ends on')} {dayText(check.default_ends_on, isAr)}</p>}
      {check.balance && <p>{balanceText(check.balance, isAr)}</p>}
      {check.warnings.map((w) => <p key={w} className="text-amber-800">• {word(LEAVE_WARNINGS, w, isAr)}</p>)}
    </div>}
    <div className="space-y-2 sm:col-span-2 lg:col-span-3">
      <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('إرسال الطلب', 'Send the request')}</button>
        <button type="button" className="app-secondary" onClick={onDone}>{t('إلغاء', 'Cancel')}</button></div>
      <Refusal text={checkError || error} />
      <p className="text-[11px] text-charcoal/50">{forOther
        ? t('يعتمد المدير المباشر للموظف التواريخ دون أن يرى السبب أو النوع، ثم تراجعها الموارد البشرية.', 'The employee\'s line manager approves the dates without seeing the reason or type, then HR checks it.')
        : t('يعتمد مديرك المباشر التواريخ دون أن يرى السبب أو النوع، ثم تراجعها الموارد البشرية.', 'Your line manager approves the dates without seeing the reason or type, then HR checks it.')}</p>
    </div>
  </form>;
}

function MyLeave({ requests, onChanged }: { requests: LeaveRequest[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [cancel, setCancel] = useState<string | null>(null);
  return <Section title={t('إجازاتي', 'My leave')}>
    {requests.length === 0 ? <p className="text-xs text-charcoal/60">{t('لا طلبات.', 'No requests.')}</p>
      : <ul className="space-y-2">{requests.map((r) => <li key={r.id} className="space-y-1 text-xs">
        <div className="flex flex-wrap items-center gap-2"><strong>{isAr ? r.type_name_ar : r.type_name_en}</strong>
          <span>{rangeText(r.starts_on, r.ends_on, isAr)} · {daysText(r.days, isAr)}</span>
          <Pill tone={r.status === 'validated' || r.status === 'approved' ? 'good' : r.status === 'requested' ? 'warn' : 'quiet'} text={word(LEAVE_STATUS, r.status, isAr)} />
          <span className="text-charcoal/60">{paySplitText(r.pay_split ?? null, isAr)}</span>
          {r.can.cancel && <button type="button" className="text-red-700 underline" onClick={() => setCancel(r.id)}>{t('إلغاء', 'Cancel')}</button>}
        </div>
        {(r.files ?? []).map((f) => <FileLink key={f.id} fileId={f.file_id} name={f.name} />)}
        {r.close_reason && <p className="text-charcoal/60"><Quote>{r.close_reason}</Quote></p>}
        {cancel === r.id && <ReasonForm label={t('لماذا تُلغى؟', 'Why cancel it?')} action={t('إلغاء الإجازة', 'Cancel the leave')} onClose={() => setCancel(null)}
          onSubmit={async (reason) => { await api.leaveAction('cancel', { id: r.id, version: r.version, reason }); setCancel(null); onChanged(); }} />}
      </li>)}</ul>}
    <OwnersNote />
  </Section>;
}

function TimeForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const places = useHrLoad((a) => a.places().catch(() => ({ projects: [], buildings: [] })), []);
  const [day, setDay] = useState(riyadhToday());
  const [hours, setHours] = useState('8:00');
  const [kind, setKind] = useState('work');
  const [project, setProject] = useState('');
  const [note, setNote] = useState('');
  const [local, setLocal] = useState('');
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    const m = parseHours(hours);
    if (m === null) { setLocal(t('اكتب الساعات مثل 8:00 أو 7.5.', 'Write the hours like 8:00 or 7.5.')); return; }
    setLocal('');
    void act(() => api.timeAction('record', { work_date: day, minutes: m, kind, project_id: project || null, note: note || null }), onDone);
  }}>
    <Field label={t('اليوم', 'Day')}><input type="date" className="form-input text-xs" value={day} max={riyadhToday()} onChange={(e) => setDay(e.target.value)} required /></Field>
    <Field label={t('الساعات', 'Hours')}><input className="form-input text-xs" dir="ltr" value={hours} onChange={(e) => setHours(e.target.value)} required /></Field>
    <Field label={t('النوع', 'Kind')}><select className="form-input text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
      {Object.keys(TIME_KIND).map((k) => <option key={k} value={k}>{word(TIME_KIND, k, isAr)}</option>)}</select></Field>
    <Field label={t('المشروع', 'Project')}><select className="form-input text-xs" value={project} onChange={(e) => setProject(e.target.value)}>
      <option value="">—</option>{(places.data?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label={t('ملاحظة', 'Note')} wide><input className="form-input text-xs" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button>
      <button type="button" className="app-secondary" onClick={onDone}>{t('إلغاء', 'Cancel')}</button></div>
    <div className="sm:col-span-3"><Refusal text={local || error} /></div>
  </form>;
}

function MyTime({ entries, onChanged }: { entries: Row[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [fixing, setFixing] = useState<string | null>(null);
  const [hours, setHours] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  return <Section title={t('وقتي (آخر ٤٥ يوماً)', 'My time (last 45 days)')}>
    {entries.length === 0 ? <p className="text-xs text-charcoal/60">{t('لا وقت مسجل.', 'No time recorded.')}</p>
      : <ul className="space-y-2">{entries.map((x) => {
        const corrections = (x.corrections as Row[]) ?? [];
        const open = corrections.find((c) => c.status === 'requested');
        return <li key={String(x.id)} className="space-y-1 text-xs">
          <div className="flex flex-wrap items-center gap-2"><strong>{dayText(String(x.work_date), isAr)}</strong>
            <span>{word(TIME_KIND, String(x.kind), isAr)} · {minutesText(Number(x.minutes), isAr)}</span>
            {x.original_minutes !== x.minutes && <span className="text-charcoal/60">({t('المسجل أولاً', 'first recorded')} {minutesText(Number(x.original_minutes), isAr)})</span>}
            <Pill tone={x.status === 'approved' ? 'good' : x.status === 'rejected' ? 'bad' : 'warn'} text={word(TIME_STATUS, String(x.status), isAr)} />
            {open ? <Pill tone="warn" text={`${t('تصحيح إلى', 'Correction to')} ${minutesText(Number(open.to_minutes), isAr)}: ${word(CORRECTION_STATUS, 'requested', isAr)}`} />
              : <button type="button" className="underline" onClick={() => { setFixing(String(x.id)); setHours(''); setReason(''); }}>{t('طلب تصحيح', 'Ask for a correction')}</button>}
          </div>
          {fixing === x.id && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
            e.preventDefault(); const m = parseHours(hours);
            void act(async () => { if (m === null) throw new Error('invalid_field: minutes'); await api.timeAction('correct', { id: x.id, to_minutes: m, reason }); }, () => { setFixing(null); onChanged(); });
          }}>
            <Field label={t('الساعات الصحيحة', 'Correct hours')}><input className="form-input w-24 text-xs" dir="ltr" value={hours} onChange={(e) => setHours(e.target.value)} required /></Field>
            <Field label={t('السبب', 'Reason')}><input className="form-input text-xs" value={reason} minLength={3} onChange={(e) => setReason(e.target.value)} required /></Field>
            <button type="submit" className="app-secondary" disabled={busy}>{t('إرسال', 'Send')}</button>
            <button type="button" className="app-secondary" onClick={() => setFixing(null)}>{t('إغلاق', 'Close')}</button>
          </form>}
        </li>;
      })}</ul>}
    <Refusal text={error} />
    <p className="text-[11px] text-charcoal/50">{t('يبقى الوقت المسجل أولاً محفوظاً بجانب التصحيح.', 'What was first recorded is kept beside the correction.')}</p>
  </Section>;
}

function MyTasks({ tasks, onChanged }: { tasks: Array<CaseTask & { case: Row }>; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const { busy, error, act } = useAct();
  return <Section title={t('بنود أُسندت إليّ', 'Items given to me')}>
    <ul className="space-y-1 text-xs">{tasks.map((task) => <li key={task.id} className="flex flex-wrap items-center gap-2">
      <strong>{isAr ? task.title_ar : task.title_en}</strong>
      <span className="text-charcoal/60">{word(CASE_KIND, String(task.case.kind), isAr)} · {personName(task.case.employee as Row, isAr)}{task.due_on ? ` · ${t('قبل', 'by')} ${dayText(task.due_on, isAr)}` : ''}</span>
      {task.needs_evidence
        ? <UploadButton label={t('إرفاق الإثبات وإنجاز البند', 'Attach evidence and mark done')} type="document" onUploaded={(fid) => act(() => api.caseAction('task_done', { task_id: task.id, file_id: fid }), onChanged)} />
        : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.caseAction('task_done', { task_id: task.id }), onChanged)}><Check size={13} />{t('تم', 'Done')}</button>}
    </li>)}</ul>
    {tasks.length === 0 && <Empty text={t('لا بنود.', 'No items.')} />}
    <Refusal text={error} />
  </Section>;
}
