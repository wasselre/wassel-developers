/**
 * HR → «الوظائف والانضمام»: new jobs and their budget, approved by HR (ruling 11) and by someone
 * other than who proposed them; and the joining, leaving and change checklists. A checklist is
 * ready only when every required item is done; the sign-in item waits for Team & Access's answer,
 * the Legal item for Legal's clearance of the newest terms version, and a leaver's last item for
 * the receipt of their last month's pay pack.
 */
import { useContext, useState } from 'react';
import { Check, Plus, Send } from 'lucide-react';
import { EVIDENCE_HINT_WORDS, HANDOFF_STATUS_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { HrApiContext, requestKey, type CaseTask, type Employee, type HrCase, type Row } from '@/lib/hr/api';
import { CASE_KIND, CASE_REASON, JOB_STATUS, REVIEW_OUTCOME, TASK_LINK, WORKSPACE_NAMES, word } from '@/lib/hr/labels';
import { dayText, numberText, riyadhToday } from '@/lib/hr/format';
import { Code, Empty, Field, FileLink, Heading, HistoryList, Loading, OwnersNote, Quote, Pill, ReasonForm, Refusal, Section, UploadButton, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';
import { useAccessStore, useHas } from '@/lib/access/useAccess';

type StaffPick = { id: string; name: string | null; name_en?: string | null; sees_items?: boolean };

export default function JobsPage() {
  const t = useT();
  const jobs = useHrLoad((a) => a.jobs({}), []);
  const canCases = useHas('hr', 'hr.cases.manage');
  return <section className="space-y-4" aria-label={t('الوظائف والانضمام', 'Jobs & joining')}>
    <Heading title={t('الوظائف والانضمام', 'Jobs & joining')}
      text={t('تعتمد الموارد البشرية كل وظيفة جديدة وميزانيتها قبل أن ينضم إليها أحد.', 'HR approves every new job and its budget before anyone joins it.')}
      onReload={() => void jobs.reload()} loading={jobs.loading} />
    <JobsSection data={jobs.data} error={jobs.error} reload={jobs.reload} />
    {canCases && <CasesSection jobs={(jobs.data?.jobs ?? []).filter((j) => j.status === 'approved')} onChanged={() => void jobs.reload()} />}
  </section>;
}

function JobsSection({ data, error, reload }: { data: { jobs: Row[]; can: Record<string, boolean> } | null; error: string; reload: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  return <Section title={t('الوظائف', 'Jobs')} actions={data?.can.request && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('اقتراح وظيفة', 'Propose a job')}</button>}>
    {adding && <JobForm onDone={() => { setAdding(false); void reload(); }} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.jobs.length === 0 && <Empty text={t('لا وظائف بعد.', 'No jobs yet.')} />}
    <ul className="grid gap-2">{data?.jobs.map((j) => <li key={String(j.id)} className="min-w-0 rounded-lg border border-[#e3ccb844] p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-[#6B4226]"><Code>{text(j.number)}</Code> · {text(isAr ? j.title_ar || j.title_en : j.title_en || j.title_ar)}</strong>
        <Pill tone={j.status === 'approved' ? 'good' : j.status === 'submitted' ? 'warn' : 'quiet'} text={word(JOB_STATUS, String(j.status), isAr)} />
      </div>
      <p className="text-xs text-charcoal/70">{[`${t('الميزانية السنوية', 'Yearly budget')}: ${numberText(String(j.budget), isAr)} ${t('ريال', 'SAR')}`,
        `${t('العدد', 'Places')}: ${numberText(Number(j.headcount), isAr)} (${t('مشغول', 'filled')} ${numberText(Number(j.filled), isAr)}، ${t('قيد الانضمام', 'joining')} ${numberText(Number(j.joining), isAr)})`,
        `${t('البداية', 'Start')}: ${dayText(String(j.start_date), isAr)}`, (j.project as Row | null)?.name ? String((j.project as Row).name) : '', text(j.department)].filter(Boolean).join(' · ')}</p>
      <p className="text-xs text-charcoal/60">{t('اقترحها', 'Proposed by')} {personName(j.requested_by as Row, isAr)}{j.decided_by ? ` · ${t('قرار', 'Decided by')} ${personName(j.decided_by as Row, isAr)}` : ''}{j.decision_note ? <> · <Quote>{text(j.decision_note)}</Quote></> : null}</p>
      <JobActions job={j} onEdit={() => setEditing(editing === j.id ? null : String(j.id))} onChanged={() => void reload()} />
      {editing === j.id && <JobForm job={j} onDone={() => { setEditing(null); void reload(); }} />}
    </li>)}</ul>
  </Section>;
}

function JobActions({ job, onEdit, onChanged }: { job: Row; onEdit: () => void; onChanged: () => void }) {
  const t = useT();
  const api = useContext(HrApiContext);
  const can = job.can as Record<string, boolean>;
  const [mode, setMode] = useState<'approve' | 'reject' | 'close' | null>(null);
  const { busy, error, act } = useAct();
  const run = (action: string, note?: string) => api.jobAction(action, { id: job.id, version: job.version, note: note || null });
  return <div className="mt-1 space-y-1">
    <div className="flex flex-wrap gap-2">
      {can.edit && <button type="button" className="app-secondary" onClick={onEdit}>{t('تعديل', 'Edit')}</button>}
      {can.submit && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => run('submit'), onChanged)}><Send size={13} />{t('إرسال للاعتماد', 'Send for approval')}</button>}
      {can.decide && <button type="button" className="app-secondary" onClick={() => setMode('approve')}><Check size={13} />{t('اعتماد الوظيفة وميزانيتها', 'Approve the job and budget')}</button>}
      {can.decide && <button type="button" className="app-secondary" onClick={() => setMode('reject')}>{t('إعادة', 'Send back')}</button>}
      {can.close && <button type="button" className="app-secondary" onClick={() => setMode('close')}>{t('إغلاق', 'Close')}</button>}
    </div>
    {job.status === 'submitted' && !can.decide && <p className="text-[11px] text-charcoal/60">{t('يعتمدها زميل في الموارد البشرية غير من اقترحها.', 'A colleague in HR other than its proposer decides it.')}</p>}
    {mode === 'approve' && <ReasonForm optional label={t('ملاحظة (اختيارية)', 'Note (optional)')} action={t('اعتماد', 'Approve')} onClose={() => setMode(null)} onSubmit={async (n) => { await run('approve', n); setMode(null); onChanged(); }} />}
    {mode === 'reject' && <ReasonForm label={t('لماذا تُعاد؟', 'Why is it sent back?')} action={t('إعادة', 'Send back')} onClose={() => setMode(null)} onSubmit={async (n) => { await run('reject', n); setMode(null); onChanged(); }} />}
    {mode === 'close' && <ReasonForm label={t('لماذا تُغلق؟', 'Why does it close?')} action={t('إغلاق', 'Close')} onClose={() => setMode(null)} onSubmit={async (n) => { await run('close', n); setMode(null); onChanged(); }} />}
    <Refusal text={error} />
  </div>;
}

function JobForm({ job, onDone }: { job?: Row; onDone: () => void }) {
  const t = useT();
  const api = useContext(HrApiContext);
  const places = useHrLoad((a) => a.places(), []);
  const [key] = useState(requestKey);
  const [f, setF] = useState<Record<string, string>>({
    title_ar: text(job?.title_ar), title_en: text(job?.title_en), department: text(job?.department), project_id: text((job?.project as Row | null)?.id),
    start_date: text(job?.start_date) || riyadhToday(), headcount: text(job?.headcount) || '1', budget: text(job?.budget), justification: text(job?.justification),
  });
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.jobAction('save', { ...f, project_id: f.project_id || null, id: job?.id, version: job?.version ?? null, request_key: job ? null : key }), onDone);
  }}>
    <Field label={t('المسمى بالعربية', 'Title in Arabic')}><input className="form-input text-xs" value={f.title_ar} onChange={(e) => set('title_ar', e.target.value)} /></Field>
    <Field label={t('المسمى بالإنجليزية', 'Title in English')}><input className="form-input text-xs" value={f.title_en} onChange={(e) => set('title_en', e.target.value)} /></Field>
    <Field label={t('القسم', 'Department')}><input className="form-input text-xs" value={f.department} onChange={(e) => set('department', e.target.value)} /></Field>
    <Field label={t('المشروع', 'Project')}><select className="form-input text-xs" value={f.project_id} onChange={(e) => set('project_id', e.target.value)}>
      <option value="">—</option>{(places.data?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label={t('تاريخ البداية', 'Start date')}><input type="date" className="form-input text-xs" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} required /></Field>
    <Field label={t('عدد الأماكن', 'Places')}><input type="number" min={1} max={500} className="form-input text-xs" value={f.headcount} onChange={(e) => set('headcount', e.target.value)} /></Field>
    <Field label={t('الميزانية السنوية (ريال)', 'Yearly budget (SAR)')}><input className="form-input text-xs" dir="ltr" inputMode="decimal" value={f.budget} onChange={(e) => set('budget', e.target.value)} required /></Field>
    <Field label={t('المبرر', 'Why it is needed')} wide><textarea className="form-input text-xs" rows={2} value={f.justification} onChange={(e) => set('justification', e.target.value)} /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <button type="button" className="app-secondary" onClick={onDone}>{t('إلغاء', 'Cancel')}</button></div>
    <div className="sm:col-span-2 lg:col-span-3"><Refusal text={error} /></div>
  </form>;
}

// ---------------------------------------------------------------- checklists
function CasesSection({ jobs, onChanged }: { jobs: Row[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const [status, setStatus] = useState('open');
  const { data, error, reload } = useHrLoad((a) => a.cases({ status }), [status]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <Section title={t('قوائم الانضمام والمغادرة', 'Joining and leaving checklists')} actions={<span className="flex flex-wrap gap-2">
    <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('الحالة', 'Status')} className="form-input text-xs">
      <option value="open">{t('المفتوحة', 'Open')}</option><option value="done">{t('المكتملة', 'Done')}</option><option value="cancelled">{t('الملغاة', 'Cancelled')}</option>
    </select>
    <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('قائمة انضمام', 'Joining checklist')}</button>
  </span>}>
    {adding && <OpenJoining jobs={jobs} onDone={(id) => { setAdding(false); void reload(); onChanged(); if (id) setOpen(id); }} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.cases.length === 0 && <Empty text={t('لا قوائم في هذا العرض. المغادرة وتغيير الشروط تُفتح من صفحة الموظف.', 'No checklists in this view. Leaving and changes are opened from the employee\'s page.')} />}
    <ul className="grid gap-2">{data?.cases.map((c) => <li key={c.id} className="min-w-0 rounded-lg border border-[#e3ccb844] p-2">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-sm" onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>
        <strong className="text-[#6B4226]">{word(CASE_KIND, c.kind, isAr)} · {personName(c.employee, isAr)} <Code>{c.employee.employee_number}</Code></strong>
        <span className="text-xs text-charcoal/70">{dayText(c.target_date, isAr)}</span>
        {c.status === 'open' && <Pill tone={c.ready ? 'good' : 'warn'} text={c.ready ? t('جاهزة', 'Ready')
          : t(`البنود المطلوبة المتبقية: ${numberText(c.open_required, true)}`, `${numberText(c.open_required, false)} required ${c.open_required === 1 ? 'item' : 'items'} left`)} />}
        {c.contested && <Pill tone="bad" text={t('محل خلاف', 'Contested')} />}
      </button>
      {open === c.id && <CasePanel id={c.id} onChanged={() => { void reload(); onChanged(); }} />}
    </li>)}</ul>

  </Section>;
}

function OpenJoining({ jobs, onDone }: { jobs: Row[]; onDone: (id?: string) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const people = useHrLoad((a) => a.people({ status: 'joining' }), []);
  const [key] = useState(requestKey);
  const [emp, setEmp] = useState('');
  const [job, setJob] = useState('');
  const [date, setDate] = useState(riyadhToday());
  const { busy, error, act } = useAct();
  const joiners: Employee[] = people.data?.people ?? [];
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(async () => { const c = await api.caseAction('open', { kind: 'joining', employee_id: emp, job_id: job, target_date: date, request_key: key }); onDone(c.id); });
  }}>
    <Field label={t('الموظف المنضم', 'Joiner')}><select className="form-input text-xs" value={emp} onChange={(e) => setEmp(e.target.value)} required>
      <option value="">—</option>{joiners.map((p) => <option key={p.id} value={p.id}>{personName(p, isAr)} · {p.employee_number}</option>)}</select></Field>
    <Field label={t('الوظيفة المعتمدة', 'Approved job')}><select className="form-input text-xs" value={job} onChange={(e) => setJob(e.target.value)} required>
      <option value="">—</option>{jobs.map((j) => <option key={String(j.id)} value={String(j.id)}>{text(j.number)} · {text(isAr ? j.title_ar || j.title_en : j.title_en || j.title_ar)}</option>)}</select></Field>
    <Field label={t('أول يوم', 'First day')}><input type="date" className="form-input text-xs" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('فتح القائمة', 'Open the checklist')}</button>
      <button type="button" className="app-secondary" onClick={() => onDone()}>{t('إلغاء', 'Cancel')}</button></div>
    {joiners.length === 0 && people.data && <p className="text-xs text-charcoal/60 sm:col-span-3">{t('أضف الموظف أولاً من «الموظفون» بحالة «سينضم».', 'Add the person first in People as joining.')}</p>}
    <div className="sm:col-span-3"><Refusal text={error || people.error} /></div>
  </form>;
}

export function CasePanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const { data: c, error, reload } = useHrLoad((a) => a.caseGet(id), [id]);
  const staff = useHrLoad((a) => a.staff().catch(() => []), []);
  const canHistory = useHas('hr', 'hr.history.view');
  // The company's own workspaces (rule 2: companies differ only through settings), from the access store.
  const workspaces = useAccessStore((s) => s.me?.workspaces) ?? [];
  const [mode, setMode] = useState<'access' | 'item' | 'cancel' | null>(null);
  const [ws, setWs] = useState('');
  const { busy, error: actError, act } = useAct();
  const done = async () => { await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!c) return <Loading />;
  // The buttons follow what the server says this reader may do; nothing when it does not say.
  const manage = c.can?.manage === true;
  const open = c.status === 'open';
  const accessTask = c.tasks.find((x) => x.link === 'access');
  // A sign-in is asked for once; again only after Team & Access refused it or HR withdrew it.
  const canAskAccess = !accessTask || (!accessTask.done && (!accessTask.handoff || ['refused', 'withdrawn', 'superseded'].includes(accessTask.handoff.status)));
  return <div className="mt-2 space-y-3 border-t border-[#e3ccb844] pt-2 text-sm">
    <p className="text-xs text-charcoal/70">{[c.reason ? word(CASE_REASON, c.reason, isAr) : '', c.job ? `${text(c.job.number)} ${text(c.job.title)}` : '', c.note ?? ''].filter(Boolean).join(' · ')}</p>
    <ul className="space-y-2">{c.tasks.map((task) => <TaskRow key={task.id} task={task} c={c} manage={manage && open} staff={staff.data ?? []} onChanged={() => void done()} />)}</ul>
    {open && manage && <div className="flex flex-wrap gap-2">
      {canAskAccess
        ? <button type="button" className="app-secondary" onClick={() => setMode(mode === 'access' ? null : 'access')}>
          {c.kind === 'leaving' ? t('طلب إيقاف حساب الدخول', 'Ask to remove the sign-in') : t('طلب حساب دخول', 'Ask for a sign-in')}</button> : null}
      <UploadButton label={t('إضافة شروط التوظيف', 'Add employment terms')} type="terms" onUploaded={(fid) => act(() => api.caseAction('add_terms', { case_id: c.id, file_id: fid }), done)} />
      <button type="button" className="app-secondary" onClick={() => setMode(mode === 'item' ? null : 'item')}><Plus size={13} />{t('بند', 'Item')}</button>
      <button type="button" className="app-secondary" disabled={!c.ready || busy} onClick={() => void act(() => api.caseAction('complete', { case_id: c.id, version: c.version }), done)}>
        <Check size={13} />{c.kind === 'joining' ? t('بدء العمل', 'Start work') : c.kind === 'leaving' ? t('إتمام المغادرة', 'Complete leaving') : t('إتمام', 'Complete')}</button>
      <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء القائمة', 'Cancel the checklist')}</button>
    </div>}
    {open && !c.ready && <p className="text-[11px] text-charcoal/60">{t('تكتمل القائمة حين تُنجز كل البنود المطلوبة.', 'The checklist completes once every required item is done.')}</p>}
    {mode === 'access' && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
      e.preventDefault(); void act(() => api.caseAction('request_access', { case_id: c.id, workspace_kind: c.kind === 'leaving' ? null : ws }), async () => { setMode(null); await done(); });
    }}>
      {c.kind !== 'leaving' && <Field label={t('مساحة العمل المطلوبة', 'Workspace asked for')}><select className="form-input text-xs" value={ws} onChange={(e) => setWs(e.target.value)} required>
        <option value="">—</option>
        {workspaces.map((w) => <option key={w.id} value={w.kind}>{(isAr ? w.name_ar || w.name_en : w.name_en || w.name_ar) || word(WORKSPACE_NAMES, w.kind, isAr)}</option>)}</select></Field>}
      <button type="submit" className="app-secondary" disabled={busy}><Send size={13} />{t('إرسال إلى الفريق والصلاحيات', 'Send to Team & Access')}</button>
      <p className="w-full text-[11px] text-charcoal/60">{t('يُرسل رقم الموظف والتاريخ ومساحة العمل فقط، دون الراتب أو الشروط.', 'Only the employee number, the date and the workspace are sent, never salary or terms.')}</p>
    </form>}
    {mode === 'item' && <AddItem caseId={c.id} onDone={() => { setMode(null); void done(); }} />}
    {mode === 'cancel' && <ReasonForm label={t('لماذا تتوقف القائمة؟', 'Why does the checklist stop?')} action={t('إلغاء القائمة', 'Cancel the checklist')} onClose={() => setMode(null)}
      onSubmit={async (n) => { await api.caseAction('cancel', { case_id: c.id, note: n }); setMode(null); await done(); }} />}
    <Refusal text={actError} />
    <TermsBlock c={c} onChanged={() => void done()} />
    <OwnersNote />
    {canHistory && <Section title={t('سجل التغييرات', 'Change history')}><HistoryList entity="case" id={c.id} /></Section>}
  </div>;
}

function TaskRow({ task, c, manage, staff, onChanged }: { task: CaseTask; c: HrCase; manage: boolean; staff: StaffPick[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [mode, setMode] = useState<'assign' | 'skip' | 'reopen' | 'withdraw' | 'evidence' | null>(null);
  const [owner, setOwner] = useState(task.owner?.id ?? '');
  const [due, setDue] = useState(task.due_on ?? '');
  const { busy, error, act } = useAct();
  const h = task.handoff;
  const canTick = c.status === 'open' && task.link === 'none' && task.status === 'open' && (manage || task.mine);
  return <li className={`min-w-0 rounded-lg border p-2 ${task.done ? 'border-emerald-200 bg-emerald-50/40' : 'border-[#e3ccb844]'}`}>
    <div className="flex flex-wrap items-center gap-2">
      <strong className="text-xs">{isAr ? task.title_ar : task.title_en}</strong>
      {task.required ? <Pill tone="info" text={t('مطلوب', 'Required')} /> : <Pill text={t('اختياري', 'Optional')} />}
      {task.link !== 'none' && !task.done && <Pill tone="warn" text={word(TASK_LINK, task.link, isAr)} />}
      {task.done && <Pill tone="good" text={task.status === 'not_needed' ? t('غير مطلوب', 'Not needed') : t('تم', 'Done')} />}
      {task.owner && <span className="text-[11px] text-charcoal/60">{t('المسؤول', 'Owner')}: {personName(task.owner, isAr)}</span>}
      {task.due_on && <span className={`text-[11px] ${!task.done && task.due_on < riyadhToday() ? 'text-red-700' : 'text-charcoal/60'}`}>{t('قبل', 'By')} {dayText(task.due_on, isAr)}</span>}
    </div>
    {task.files.length > 0 && <div className="flex flex-wrap gap-2">{task.files.map((f) => <FileLink key={f.id} fileId={f.file_id} name={f.name} />)}</div>}
    {task.note && <p className="text-[11px] text-charcoal/60"><Quote>{task.note}</Quote></p>}
    {h && <p className="text-[11px] text-charcoal/70">{word(Object.fromEntries(Object.entries(HANDOFF_STATUS_WORDS)), h.status, isAr)}
      {h.outcome ? ` · ${word(REVIEW_OUTCOME, h.outcome, isAr)}` : ''}{h.closed_by ? ` · ${personName(h.closed_by, isAr)}` : ''}
      {h.reason ? <> · <Quote>{h.reason}</Quote></> : null}{h.answered_mode === 'manual' ? ` · ${t('بإثبات خارج التطبيق', 'by outside evidence')}` : ''}</p>}
    {h?.answered_mode === 'manual' && <p className="flex flex-wrap items-center gap-2 text-[11px] text-charcoal/70">
      {t('إثبات بتاريخ', 'Evidence dated')} {dayText(h.evidence_date ?? null, isAr)}{h.evidence_note ? <> · <Quote>{h.evidence_note}</Quote></> : null}
      {h.evidence_file_id && <FileLink fileId={h.evidence_file_id} name={t('المستند', 'The paper')} />}</p>}
    {h && !h.receiver_on && !task.done && <p className="text-[11px] text-amber-800">{RECEIVER_OFF_WORDS[isAr ? 0 : 1]}</p>}
    <div className="mt-1 flex flex-wrap gap-2">
      {canTick && (task.needs_evidence
        ? <UploadButton label={t('إرفاق الإثبات وإنجاز البند', 'Attach evidence and mark done')} type="document" onUploaded={(fid) => act(() => api.caseAction('task_done', { task_id: task.id, file_id: fid }), onChanged)} />
        : <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.caseAction('task_done', { task_id: task.id }), onChanged)}><Check size={13} />{t('تم', 'Done')}</button>)}
      {manage && task.link === 'none' && task.status === 'open' && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'assign' ? null : 'assign')}>{t('إسناد', 'Assign')}</button>}
      {manage && task.link === 'none' && task.status === 'open' && !task.required && <button type="button" className="app-secondary" onClick={() => setMode('skip')}>{t('غير مطلوب', 'Not needed')}</button>}
      {manage && task.link === 'none' && task.status !== 'open' && <button type="button" className="app-secondary" onClick={() => setMode('reopen')}>{t('إعادة فتح', 'Reopen')}</button>}
      {manage && h?.can_withdraw && <button type="button" className="app-secondary" onClick={() => setMode('withdraw')}>{t('سحب الطلب', 'Withdraw the request')}</button>}
      {manage && h?.can_record_evidence && !task.done && <button type="button" className="app-secondary" onClick={() => setMode('evidence')}>{t('تسجيل ما تم خارج التطبيق', 'Record what happened outside the app')}</button>}
    </div>
    {mode === 'assign' && <form className="mt-1 flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.caseAction('task_assign', { task_id: task.id, owner_user_id: owner || null, due_on: due || null }), () => { setMode(null); onChanged(); }); }}>
      <Field label={t('المسؤول', 'Owner')}><select className="form-input text-xs" value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="">—</option>{staff.map((u) => <option key={u.id} value={u.id} disabled={u.sees_items === false && u.id !== task.owner?.id}>
          {personName(u, isAr)}{u.sees_items === false ? ` (${t('لا يرى بنود الموارد البشرية', 'cannot see HR items')})` : ''}</option>)}</select></Field>
      <Field label={t('قبل تاريخ', 'Due by')}><input type="date" className="form-input text-xs" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <p className="w-full text-[11px] text-charcoal/60">{t('يُسند البند لمن يرى «شؤوني» في الموارد البشرية أو يدير القوائم؛ أعطِ غيرهم دوراً في الموارد البشرية أولاً.',
        'An item goes to someone who opens My HR or runs checklists; give anyone else a role in HR first.')}</p>
    </form>}
    {mode === 'skip' && <ReasonForm label={t('لماذا لا يلزم؟', 'Why is it not needed?')} action={t('غير مطلوب', 'Not needed')} onClose={() => setMode(null)} onSubmit={async (n) => { await api.caseAction('task_not_needed', { task_id: task.id, note: n }); setMode(null); onChanged(); }} />}
    {mode === 'reopen' && <ReasonForm label={t('لماذا يُعاد فتحه؟', 'Why is it reopened?')} action={t('إعادة فتح', 'Reopen')} onClose={() => setMode(null)} onSubmit={async (n) => { await api.caseAction('task_reopen', { task_id: task.id, note: n }); setMode(null); onChanged(); }} />}
    {mode === 'withdraw' && h && <ReasonForm label={t('لماذا يُسحب؟', 'Why is it withdrawn?')} action={t('سحب', 'Withdraw')} onClose={() => setMode(null)} onSubmit={async (n) => { await api.caseAction('withdraw_request', { case_id: c.id, handoff_id: h.id, note: n }); setMode(null); onChanged(); }} />}
    {mode === 'evidence' && h && <EvidenceForm handoff={h.id} onDone={() => { setMode(null); onChanged(); }} />}
    <Refusal text={error} />
  </li>;
}

function EvidenceForm({ handoff, onDone }: { handoff: string; onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [date, setDate] = useState(riyadhToday());
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const { busy, error, act } = useAct();
  return <form className="mt-1 grid gap-2 rounded-lg bg-amber-50 p-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.recordEvidence(handoff, date, note, file?.id ?? null), onDone); }}>
    <Field label={t('تاريخ ما تم', 'Date it happened')}><input type="date" className="form-input text-xs" max={riyadhToday()} value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
    <Field label={t('ما الذي اطلعتَ عليه؟', 'What did you see?')}><input className="form-input text-xs" value={note} minLength={3} onChange={(e) => setNote(e.target.value)} required /></Field>
    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
      <UploadButton label={file ? file.name : t('إرفاق مستند (اختياري)', 'Attach a paper (optional)')} type="document" onUploaded={(id, name) => setFile({ id, name })} />
      <button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button>
    </div>
    <p className="text-[11px] text-charcoal/70 sm:col-span-2">{EVIDENCE_HINT_WORDS[isAr ? 0 : 1]} {t('يسجّله زميل غير من أرسل الطلب، ولا يكمل القائمة من سجّله.', 'A colleague other than its sender records it, and whoever records it does not complete the checklist.')}</p>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

function AddItem({ caseId, onDone }: { caseId: string; onDone: () => void }) {
  const t = useT();
  const api = useContext(HrApiContext);
  const [ar, setAr] = useState('');
  const [en, setEn] = useState('');
  const [required, setRequired] = useState(true);
  const [evidence, setEvidence] = useState(false);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.caseAction('task_add', { case_id: caseId, title_ar: ar, title_en: en, required, evidence }), onDone); }}>
    <Field label={t('البند بالعربية', 'Item in Arabic')}><input className="form-input text-xs" value={ar} onChange={(e) => setAr(e.target.value)} required /></Field>
    <Field label={t('البند بالإنجليزية', 'Item in English')}><input className="form-input text-xs" value={en} onChange={(e) => setEn(e.target.value)} required /></Field>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />{t('مطلوب', 'Required')}</label>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={evidence} onChange={(e) => setEvidence(e.target.checked)} />{t('يحتاج إثباتاً', 'Needs evidence')}</label>
    <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('إضافة', 'Add')}</button><button type="button" className="app-secondary" onClick={onDone}>{t('إلغاء', 'Cancel')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

/** Employment terms by version, and their Legal review: Legal reviews one exact version. */
function TermsBlock({ c, onChanged }: { c: HrCase; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const { busy, error, act } = useAct();
  if (c.terms.length === 0) return null;
  const newest = c.terms[0]!;
  const review = newest.review;
  // Legal reviews each version once: after a refusal or a withdrawal, HR adds a new version and sends that.
  const sendable = c.status === 'open' && c.can?.terms === true && !review;
  // After a refusal, a withdrawal or Legal asking for changes, the next step is a new version (R23-U-3).
  // Only someone who can add and send terms is told to (R26-U-2): the same flags as the add button and Send.
  const askNewVersion = c.can?.manage === true && c.can?.terms === true && Boolean(review && (['refused', 'withdrawn', 'superseded'].includes(review.status)
    || (review.status === 'answered' && review.outcome === 'changes_required')));
  return <Section title={t('شروط التوظيف والمراجعة القانونية', 'Employment terms and Legal review')}>
    <ul className="space-y-1 text-xs">{c.terms.map((tm) => <li key={tm.id} className="flex flex-wrap items-center gap-2">
      <strong>{t('النسخة', 'Version')} {numberText(tm.version, isAr)}</strong>
      {tm.file_id && <FileLink fileId={tm.file_id} name={t('فتح', 'Open')} />}
      {tm.review ? <Pill tone={tm.review.outcome === 'cleared' || tm.review.outcome === 'cleared_with_conditions' || tm.review.answered_mode === 'manual' ? 'good' : 'warn'}
        text={tm.review.outcome ? word(REVIEW_OUTCOME, tm.review.outcome, isAr) : word(Object.fromEntries(Object.entries(HANDOFF_STATUS_WORDS)), tm.review.status, isAr)} />
        : <span className="text-charcoal/60">{t('لم تُرسل', 'Not sent')}</span>}
      {tm.review?.answer && (tm.review.answer as Row).notes ? <span className="text-charcoal/70"><Quote>{text((tm.review.answer as Row).notes)}</Quote></span> : null}
      {tm.review?.answer && (tm.review.answer as Row).conditions ? <span className="text-charcoal/70"><Quote>{text((tm.review.answer as Row).conditions)}</Quote></span> : null}
    </li>)}</ul>
    {sendable && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.caseAction('send_terms_review', { case_id: c.id, terms_id: newest.id }), onChanged)}>
      <Send size={13} />{t(`إرسال النسخة ${numberText(newest.version, true)} إلى الشؤون القانونية`, `Send version ${newest.version} to Legal`)}</button>}
    {c.status === 'open' && askNewVersion && <p className="text-[11px] text-amber-800">{review?.outcome === 'changes_required'
      ? t('طلبت الشؤون القانونية تعديلات: أضف الشروط بعد تعديلها بزر «إضافة شروط التوظيف»، ثم أرسل النسخة الجديدة.', 'Legal asked for changes: add the changed terms with "Add employment terms", then send the new version.')
      : t('لا تُراجَع النسخة نفسها مرتين: أضف نسخة جديدة بزر «إضافة شروط التوظيف»، ثم أرسلها.', 'The same version is not reviewed twice: add a new version with "Add employment terms", then send it.')}</p>}
    <p className="text-[11px] text-charcoal/60">{t('يُرسل رقم القائمة ورقم الشروط ونسختها فقط؛ تقرأ الشؤون القانونية الشروط لهذه القائمة وحدها.', 'Only the checklist, the terms and their version are sent; Legal reads the terms for this checklist only.')}</p>
    <Refusal text={error} />
  </Section>;
}
