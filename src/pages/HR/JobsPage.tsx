/**
 * HR → «الوظائف والانضمام»: new jobs and their budget, approved by HR (ruling 11) and by someone
 * other than who proposed them; and the joining, leaving and change checklists. A checklist is
 * ready only when every required item is done; the sign-in item waits for Team & Access's answer,
 * the Legal item for Legal's clearance of the newest terms version, and a leaver's last item for
 * the receipt of their last month's pay pack.
 */
import { useContext, useEffect, useState } from 'react';
import { HrApiContext, requestKey, type Employee, type Row } from '@/lib/hr/api';
import { CASE_KIND, JOB_STATUS, word } from '@/lib/hr/labels';
import { riyadhToday } from '@/lib/hr/format';
import { Empty, Loading, Quote, Section, personName, text, useIsAr, useT } from './parts';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { DataList } from '@/components/ui/standard/DataList';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { money, number } from '@/components/ui/standard/format';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { HrChoice, hrDay } from './standard';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { Overlay } from '@/components/ui/standard/Overlay';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { NoAccessState } from '@/components/ui/standard/States';
import { useAppStore } from '@/stores/appStore';
import { JobRequestEditor } from './JobRequestEditor';
import { HrCalendarField, HrChoiceField, hrMay, hrRetry, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import { useAccessStore } from '@/lib/access/useAccess';

import CasePanel from './ChecklistPanel';

export default function JobsPage() { const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`); return <TaskPageBoundary><JobsForActor key={actor} /></TaskPageBoundary>; }
function JobsForActor() {
  useAccessStore((state) => state.me);
  const t = useT(), phone = useNarrowScreen();
  const [adding, setAdding] = useState(false), [joining, setJoining] = useState(false);
  const canRead = hrMay('hr.jobs.request') || hrMay('hr.jobs.approve') || hrMay('hr.cases.manage');
  const jobs = useHrPageRead((api) => api.jobs({}), 'jobs', canRead);
  const canCases = hrMay('hr.cases.manage');
  const action = jobs.data && (jobs.data.can.request && (hrMay('hr.jobs.request') || hrMay('hr.jobs.approve')) ? <Button fullWidth={phone} onClick={() => setAdding(true)}>{t('اقتراح وظيفة', 'Propose a job')}</Button> : canCases ? <Button fullWidth={phone} onClick={() => setJoining(true)}>{t('قائمة انضمام', 'Joining checklist')}</Button> : null);
  return <section className="hr-availability-standard hr-jobs-standard" aria-label={t('الوظائف والانضمام', 'Jobs & joining')}>
    <PageTop title={t('الوظائف والانضمام', 'Jobs & joining')} help={{topic:t('الوظائف والانضمام', 'Jobs & joining'),content:<p>{t('تعتمد الموارد البشرية كل وظيفة جديدة وميزانيتها قبل أن ينضم إليها أحد.', 'HR approves every new job and its budget before anyone joins it.')}</p>}} phone={phone} action={action} />
    {canRead && <div><Button tone="quiet" busy={jobs.loading} onClick={() => { void jobs.reload(); }}>{t('تحديث', 'Refresh')}</Button></div>}
    {!canRead && <NoAccessState message={t('لا تملك صلاحية عرض الوظائف.', 'You do not have access to jobs.')} />}
    {canRead && <JobsSection adding={adding} setAdding={setAdding} data={jobs.data} error={jobs.error} attempt={jobs.attempt} retry={jobs.retry} closeError={jobs.closeError} reload={jobs.reload} />}
    {canCases && <CasesSection jobs={(jobs.data?.jobs ?? []).filter((j) => j.status === 'approved')} adding={joining} setAdding={setJoining} onChanged={() => void jobs.reload()} />}
    {phone && action && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{action}</div></div></>}
  </section>;
}

function JobsSection({ adding, setAdding, data, error, attempt, retry, closeError, reload }: { adding: boolean; setAdding: (value: boolean) => void; data: { jobs: Row[]; can: Record<string, boolean> } | null; error: string; attempt: number; retry: () => Promise<void>; closeError: () => void; reload: () => Promise<boolean> }) {
  const t = useT(), isAr = useIsAr(), language = useStandardLanguage(), list = useListState('hr-jobs');
  const [editing, setEditing] = useState<string | null>(null), [inspecting, setInspecting] = useState<string | null>(null);
  const canRequest = () => !!data?.can.request && (hrMay('hr.jobs.request') || hrMay('hr.jobs.approve'));
  const job = data?.jobs.find((row) => row.id === (editing ?? inspecting));
  useEffect(() => { if (!canRequest()) setAdding(false); if (editing && (!canRequest() || !(job?.can as Record<string, boolean> | undefined)?.edit)) setEditing(null); }, [data, editing, canRequest()]); // eslint-disable-line react-hooks/exhaustive-deps
  const failure = error && <FailureBanner message={error} attempt={attempt} onRetry={retry} onClose={closeError} />;
  const back = () => { const id = inspecting; setInspecting(null); requestAnimationFrame(() => { document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(id ?? '')}"]`)?.focus(); }); };
  const title = (row: Row) => `${text(row.number)} · ${text(isAr ? row.title_ar || row.title_en : row.title_en || row.title_ar)}`;
  if (adding || editing && job) return <JobRequestEditor key={job?.id ?? 'new-job'} job={editing ? job : undefined} canSave={editing ? () => canRequest() && (job?.can as Record<string, boolean>)?.edit === true : canRequest} onClose={() => { if (editing) setInspecting(editing); setAdding(false); setEditing(null); }} onAcknowledged={async () => { if (editing) setInspecting(editing); setAdding(false); setEditing(null); await reload(); }} />;
  if (inspecting && job) return <TaskPage title={title(job)} onClose={back} secondary={{ label: t('العودة للوظائف', 'Back to jobs'), onClick: back }}>
    <div className="hr-availability-section">{failure}<dl className="hr-availability-days">{[
      [t('الحالة', 'Status'), word(JOB_STATUS, String(job.status), isAr)],
      [t('الميزانية السنوية', 'Yearly budget'), money(Number(job.budget), language)],
      [t('العدد', 'Places'), `${number(Number(job.headcount))} · ${t('مشغول', 'filled')} ${number(Number(job.filled))} · ${t('قيد الانضمام', 'joining')} ${number(Number(job.joining))}`],
      [t('البداية', 'Start'), hrDay(job.start_date, language)],
      [t('المشروع', 'Project'), text((job.project as Row | null)?.name) || '—'], [t('القسم', 'Department'), text(job.department) || '—'],
      [t('اقترحها', 'Proposed by'), personName(job.requested_by as Row, isAr)],
      [t('قرار', 'Decided by'), job.decided_by ? personName(job.decided_by as Row, isAr) : '—'],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>{!!job.decision_note && <Quote>{text(job.decision_note)}</Quote>}
      <JobActions job={job} onEdit={() => { setEditing(String(job.id)); setInspecting(null); }} onChanged={reload} />
    </div>
  </TaskPage>;
  return <Section title={t('الوظائف', 'Jobs')}>
    {failure}{!data && !error && <Loading />}{data?.jobs.length === 0 && <Empty text={t('لا وظائف بعد.', 'No jobs yet.')} />}
    {!!data?.jobs.length && <DataList rows={data.jobs.map((row): Row & { id: string } => ({ ...row, id: String(row.id) }))} columns={[
      { key: 'title', label: t('الوظيفة', 'Job'), kind: 'text', primary: true, phone: 'title', value: title },
      { key: 'budget', label: t('الميزانية السنوية', 'Yearly budget'), kind: 'money', phone: 'number', value: (row) => Number(row.budget) },
      { key: 'places', label: t('العدد', 'Places'), kind: 'text', phone: 'fact', value: (row) => `${number(Number(row.headcount))} · ${t('مشغول', 'filled')} ${number(Number(row.filled))} · ${t('قيد الانضمام', 'joining')} ${number(Number(row.joining))}` },
      { key: 'date', label: t('البداية', 'Start'), kind: 'date', phone: 'fact', value: (row) => text(row.start_date) },
      { key: 'project', label: t('المشروع والقسم', 'Project and department'), kind: 'text', phone: 'fact', value: (row) => [text((row.project as Row | null)?.name), text(row.department)].filter(Boolean).join(' · ') || '—' },
      { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => ({ label: word(JOB_STATUS, String(row.status), isAr), tone: row.status === 'approved' ? 'success' : row.status === 'submitted' ? 'sand' : 'quiet' }) },
    ]} sort={list.sort} onSortChange={list.setSort} limit={list.limit} onLimitChange={list.setLimit} onOpen={(row) => setInspecting(row.id)} />}
  </Section>;
}

function JobActions({ job, onEdit, onChanged }: { job: Row; onEdit: () => void; onChanged: () => Promise<unknown> }) {
  const t = useT(), phone = useNarrowScreen(), api = useContext(HrApiContext), form = useStandardForm();
  const can = job.can as Record<string, boolean>;
  const [mode, setMode] = useState<'approve' | 'reject' | 'close' | null>(null), [note, setNote] = useState(''), [acknowledged, setAcknowledged] = useState<string[]>([]);
  const allowed = (action: string) => !acknowledged.includes(`${job.id}:${job.version}:${action}`) && (hrMay('hr.jobs.request') || hrMay('hr.jobs.approve')) && (action === 'submit' ? can.submit : action === 'close' ? can.close : can.decide) === true;
  const command = useHrPageCommand(() => allowed(mode ?? 'submit'));
  useEffect(() => { if (mode && !allowed(mode)) setMode(null); }, [job, mode, hrMay('hr.jobs.request'), hrMay('hr.jobs.approve')]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (action: string) => { if (!allowed(action) || action !== 'submit' && !form.check()) return false; return command.run(() => api.jobAction(action, { id: job.id, version: job.version, note: action === 'submit' ? null : note.trim() || null }), async () => { setAcknowledged((old) => [...old, `${job.id}:${job.version}:${action}`]); setMode(null); setNote(''); await onChanged(); }); };
  const choose = (next: 'approve' | 'reject' | 'close') => { setNote(''); setMode(next); };
  const title = mode === 'approve' ? t('اعتماد الوظيفة وميزانيتها', 'Approve the job and budget') : mode === 'reject' ? t('إعادة الوظيفة', 'Send the job back') : t('إغلاق الوظيفة', 'Close the job');
  const primaryKind = can.edit ? 'edit' : can.decide ? 'approve' : can.submit ? 'submit' : null;
  const edit = can.edit && <Button tone={primaryKind === 'edit' ? 'main' : 'secondary'} fullWidth={phone && primaryKind === 'edit'} disabled={command.busy} onClick={onEdit}>{t('تعديل', 'Edit')}</Button>;
  const submit = can.submit && <Button tone={primaryKind === 'submit' ? 'main' : 'secondary'} fullWidth={phone && primaryKind === 'submit'} busy={command.busy} disabledReason={allowed('submit') ? undefined : t('لا يمكنك إرسال هذه الوظيفة الآن.', 'You cannot submit this job now.')} onClick={() => { void run('submit'); }}>{t('إرسال للاعتماد', 'Send for approval')}</Button>;
  const approve = can.decide && <Button tone={primaryKind === 'approve' ? 'main' : 'secondary'} fullWidth={phone && primaryKind === 'approve'} disabled={command.busy} onClick={() => choose('approve')}>{t('اعتماد الوظيفة وميزانيتها', 'Approve the job and budget')}</Button>;
  const primary = primaryKind === 'edit' ? edit : primaryKind === 'approve' ? approve : primaryKind === 'submit' ? submit : null;
  return <div className="hr-availability-section"><div className="hr-availability-actions">
    {(!phone || primaryKind !== 'edit') && edit}{(!phone || primaryKind !== 'submit') && submit}{(!phone || primaryKind !== 'approve') && approve}
    {can.decide && <Button tone="secondary" disabled={command.busy} onClick={() => choose('reject')}>{t('إعادة', 'Send back')}</Button>}
    {can.close && <Button tone="secondary" disabled={command.busy} onClick={() => choose('close')}>{t('إغلاق', 'Close')}</Button>}
  </div>{job.status === 'submitted' && !can.decide && <p className="hr-availability-metadata">{t('يعتمدها زميل في الموارد البشرية غير من اقترحها.', 'A colleague in HR other than its proposer decides it.')}</p>}
    {!mode && command.error && <FailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(() => run('submit'))} />}
    <Overlay open={!!mode} title={title} closeBlocked={command.busy} onClose={() => { if (!command.busy) { setMode(null); command.closeError(); } }} primary={{ label: title, tone: mode === 'approve' ? 'main' : 'danger', busy: command.busy, disabledReason: mode && allowed(mode) ? undefined : t('هذا القرار غير متاح الآن.', 'This decision is not available now.'), onClick: async () => { if (mode) await run(mode); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) { setMode(null); command.closeError(); } } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { if (mode) void run(mode); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(() => mode ? run(mode) : Promise.resolve(false))} />}<TextField label={mode === 'approve' ? t('ملاحظة (اختيارية)', 'Note (optional)') : mode === 'reject' ? t('لماذا تُعاد؟', 'Why is it sent back?') : t('لماذا تُغلق؟', 'Why does it close?')} value={note} onChange={setNote} maxLength={500} required={mode !== 'approve'} disabled={command.busy} /></StandardForm></Overlay>
    {phone && primary && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{primary}</div></div></>}
  </div>;
}

// ---------------------------------------------------------------- checklists
function CasesSection({ jobs, adding, setAdding, onChanged }: { jobs: Row[]; adding: boolean; setAdding: (value: boolean) => void; onChanged: () => void }) {
  const t = useT(), isAr = useIsAr(), language = useStandardLanguage();
  const view = useListState('hr-checklists', { extras: ['status'] });
  const status = ['open', 'done', 'cancelled'].includes(view.extras.status ?? '') ? view.extras.status! : 'open', setStatus = (value: string) => view.setExtra('status', value);
  const [open, setOpen] = useState<string | null>(null);
  const read = useHrPageRead((api) => api.cases({ status }), `cases:${status}`, hrMay('hr.cases.manage'));
  const current = read.data?.cases.find((item) => item.id === open), changed = async () => { await read.reload(); onChanged(); };
  const failure = read.error && <FailureBanner message={read.error} attempt={read.attempt} onRetry={read.retry} onClose={read.closeError} />;
  const back = () => { const id = open; setOpen(null); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(id ?? '')}"]`)?.focus()); };
  if (open) return <TaskPage title={current ? `${word(CASE_KIND, current.kind, isAr)} · ${personName(current.employee, isAr)}` : t('قائمة الموارد البشرية', 'HR checklist')} onClose={back} secondary={{ label: t('العودة للقوائم', 'Back to checklists'), onClick: back }}><div className="hr-availability-section">{failure}<CasePanel key={open} id={open} onChanged={() => { void changed(); }} /></div></TaskPage>;
  return <Section title={t('قوائم الانضمام والمغادرة', 'Joining and leaving checklists')} actions={<Button tone="secondary" onClick={() => setAdding(true)}>{t('قائمة انضمام', 'Joining checklist')}</Button>}>
    <HrChoice label={t('الحالة', 'Status')} value={status} onChange={setStatus} options={[{ value: 'open', label: t('المفتوحة', 'Open') }, { value: 'done', label: t('المكتملة', 'Done') }, { value: 'cancelled', label: t('الملغاة', 'Cancelled') }]} />
    {failure}{read.loading && !read.data && <Loading />}
    {read.data?.cases.length === 0 && <Empty text={t('لا قوائم في هذا العرض. المغادرة وتغيير الشروط تُفتح من صفحة الموظف.', 'No checklists in this view. Leaving and changes are opened from the employee\'s page.')} />}
    {!!read.data?.cases.length && <DataList rows={read.data.cases} columns={[
      { key: 'person', label: t('القائمة والموظف', 'Checklist and employee'), kind: 'text', primary: true, phone: 'title', value: (item) => `${word(CASE_KIND, item.kind, isAr)} · ${personName(item.employee, isAr)} · ${item.employee.employee_number}` },
      { key: 'date', label: t('التاريخ', 'Date'), kind: 'date', phone: 'fact', value: (item) => item.target_date },
      { key: 'left', label: t('البنود المطلوبة المتبقية', 'Required items left'), kind: 'number', phone: 'fact', value: (item) => item.open_required },
      { key: 'contested', label: t('محل خلاف', 'Contested'), kind: 'text', phone: 'fact', value: (item) => item.contested ? t('محل خلاف', 'Contested') : '—' },
      { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (item) => ({ label: item.status === 'open' ? item.ready ? t('جاهزة', 'Ready') : t('مفتوحة', 'Open') : item.status === 'done' ? t('مكتملة', 'Done') : t('ملغاة', 'Cancelled'), tone: item.status === 'done' || item.ready ? 'success' : 'sand' }) },
    ]} onOpen={(item) => setOpen(item.id)} />}
    <OpenJoining open={adding} jobs={jobs} onClose={() => setAdding(false)} onDone={async (id) => { setAdding(false); await changed(); if (id) setOpen(id); }} />
    <p className="hr-availability-metadata">{hrDay(riyadhToday(), language)}</p>
  </Section>;
}
function OpenJoining({ open, jobs, onClose, onDone }: { open: boolean; jobs: Row[]; onClose: () => void; onDone: (id?: string) => Promise<void> }) {
  const t = useT(), isAr = useIsAr(), api = useContext(HrApiContext), form = useStandardForm();
  const allowed = () => hrMay('hr.cases.manage'), command = useHrPageCommand(allowed);
  const people = useHrPageRead((client) => client.people({ status: 'joining' }), 'joiners', open && allowed());
  const [key, setKey] = useState(requestKey), [emp, setEmp] = useState(''), [job, setJob] = useState(''), [date, setDate] = useState(riyadhToday());
  useEffect(() => { if (!allowed()) { onClose(); setEmp(''); setJob(''); } }, [allowed()]); // eslint-disable-line react-hooks/exhaustive-deps
  const joiners: Employee[] = people.data?.people ?? [];
  const save = async () => { if (!form.check() || !joiners.some((person) => person.id === emp) || !jobs.some((item) => item.id === job && item.status === 'approved')) return false; return command.run(() => api.caseAction('open', { kind: 'joining', employee_id: emp, job_id: job, target_date: date, request_key: key }), async (result) => { setKey(requestKey()); setEmp(''); setJob(''); setDate(riyadhToday()); await onDone(result.id); }); };
  return <Overlay open={open} title={t('قائمة انضمام', 'Joining checklist')} onClose={() => { if (!command.busy) onClose(); }} closeBlocked={command.busy} primary={{ label: t('فتح القائمة', 'Open the checklist'), busy: command.busy, disabledReason: !allowed() ? t('تحتاج صلاحية إدارة القوائم.', 'Checklist management permission is required.') : !people.data ? t('انتظر تحميل المنضمين، أو أعد محاولة القراءة.', 'Wait for joiners to load, or retry the read.') : !joiners.length ? t('أضف الموظف أولاً من «الموظفون» بحالة «سينضم».', 'Add the person first in People as joining.') : !jobs.length ? t('يلزم اعتماد وظيفة أولاً.', 'A job must be approved first.') : undefined, onClick: async () => { await save(); } }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!command.busy) onClose(); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void save(); }}>
    {command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onRetry={() => hrRetry(save)} onClose={command.closeError} />}
    {people.error && <FailureBanner message={people.error} attempt={people.attempt} onRetry={people.retry} onClose={people.closeError} />}
    <HrChoiceField form={form} label={t('الموظف المنضم', 'Joiner')} value={emp} onChange={setEmp} required disabled={command.busy || !allowed() || !people.data} options={[{ value: '', label: '—' }, ...joiners.map((person) => ({ value: person.id, label: `${personName(person, isAr)} · ${person.employee_number}` }))]} />
    <HrChoiceField form={form} label={t('الوظيفة المعتمدة', 'Approved job')} value={job} onChange={setJob} required disabled={command.busy || !allowed()} options={[{ value: '', label: '—' }, ...jobs.map((item) => ({ value: String(item.id), label: `${text(item.number)} · ${text(isAr ? item.title_ar || item.title_en : item.title_en || item.title_ar)}` }))]} />
    <HrCalendarField form={form} label={t('أول يوم', 'First day')} value={date} onChange={setDate} required disabled={command.busy || !allowed()} />
  </StandardForm></Overlay>;
}

export { default as CasePanel } from './ChecklistPanel';
