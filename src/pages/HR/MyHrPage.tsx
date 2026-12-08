/**
 * HR → «شؤوني» (My HR), the employee's own home (SPEC L6, "what do I do now"): what an employee with a sign-in
 * sees of themself — their record (never salary, bank or ID here), their annual balance, their leave and time,
 * their schedule, and checklist items someone gave them. They ask for leave and time corrections; someone else
 * decides. From the top: the title with their name and number, the actions, the items given to them (late first,
 * each with its one action), three counters that open their list (L6.2), the chosen list, and their record.
 * The list chosen lives in the URL, so back brings it back (F5). PARITY.md (review job ds-p2-wave2/hr) lists
 * what is kept.
 */
import { useContext, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { LeaveRequestForm as LeaveForm } from './LeaveRequestForm';
export { LeaveRequestForm as LeaveForm } from './LeaveRequestForm';
import { useNavigate } from 'react-router-dom';
import { HrApiContext, type CaseTask, type LeaveRequest, type Row } from '@/lib/hr/api';
import { CASE_KIND, CORRECTION_STATUS, EMPLOYEE_STATUS, LEAVE_STATUS, TIME_KIND, TIME_STATUS, word } from '@/lib/hr/labels';
import { balanceText, daysText, minutesText, parseHours, paySplitText, riyadhToday } from '@/lib/hr/format';
import { hrError } from '@/lib/hr/errors';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { lateWords } from '@/components/ui/standard/dates';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, standardText } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import {
  Code, Facts, HrChoice, HrFileAttach, HrFileLink, HrSection, OwnersLine, Quiet, Quoted, ReasonConfirm,
  failedLine, hrDay, hrRange, isNoAccess, latin, personName, text, useHrData, useWords,
} from './standard';

type Lane = 'leave' | 'time' | 'schedule';
const LANES: Lane[] = ['leave', 'time', 'schedule'];
/** app_hr_my sends the newest 40 leave requests (C5). */
const LEAVE_LIMIT = 40;
type Task = CaseTask & { case: Row };

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

export const LEAVE_TONE: Record<string, StatusTone> = { validated: 'success', approved: 'success', requested: 'sand', rejected: 'quiet', cancelled: 'quiet' };
const TIME_TONE: Record<string, StatusTone> = { approved: 'success', rejected: 'danger', recorded: 'sand' };

export default function MyHrPage() { const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`); return <MyHrForActor key={actor} />; }
function MyHrForActor() {
  const { lang, isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const api = useContext(HrApiContext);
  // The section's own key (HRWorkspace's guard): read only to draw the no-access state (S4); it grants nothing.
  const canOpen = useCanAccessPage('hr_my');
  // UI-SI-14: whoever links sign-ins to employee records (hr.people.manage) gets the way there from the empty state.
  const canLink = useHas('hr', 'hr.people.manage');
  const navigate = useNavigate();
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const { data, failure, reload } = useHrData((a) => a.my(), []);
  const list = useListState('my-hr', { view: 'leave' });
  const lane: Lane = (LANES as string[]).includes(list.view) ? list.view as Lane : 'leave';
  const [sheet, setSheet] = useState<'leave' | 'time' | null>(null), [leaveBusy, setLeaveBusy] = useState(false);
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null);
  const [correcting, setCorrecting] = useState<Row | null>(null);
  const [finishing, setFinishing] = useState<Task | null>(null);
  const [closedFailure, setClosedFailure] = useState(0);

  const me = data?.employee as Row | null | undefined;
  const can = (data?.can ?? {}) as Record<string, boolean>;
  const today = riyadhToday();
  const tasks = [...((data?.tasks as Task[] | undefined) ?? [])]
    .sort((a, b) => Number(Boolean(b.due_on && b.due_on < today)) - Number(Boolean(a.due_on && a.due_on < today)));
  const leave = (data?.leave as LeaveRequest[] | undefined) ?? [];
  const time = (data?.time as Row[] | undefined) ?? [];
  const assignments = (data?.assignments as Row[] | undefined) ?? [];
  const after = () => reload().catch(() => undefined);

  const status: ScreenStatus = isNoAccess(failure) || (accessReady && !canOpen) ? 'no-access'
    : !data ? (failure ? 'failed' : 'loading')
      : !me && tasks.length === 0 ? 'empty'
        : 'ready';

  // P1.2: one main button — the first item's action; «طلب إجازة» when there is none; «تسجيل وقت» after that.
  const main: 'task' | 'leave' | 'time' | null = tasks.length ? 'task' : can.leave ? 'leave' : can.time ? 'time' : null;
  const waitingLeave = leave.filter((r) => r.status === 'requested').length;
  const waitingTime = time.filter((x) => x.status === 'recorded').length;
  const counters: Array<{ key: Lane; count: number; capped?: boolean; label: string; extra?: string }> = [
    { key: 'leave', count: leave.length, capped: leave.length >= LEAVE_LIMIT, label: t('طلبات الإجازة', 'Leave requests'), extra: waitingLeave ? t(`${waitingLeave} بانتظار الاعتماد`, `${waitingLeave} waiting`) : undefined },
    { key: 'time', count: time.length, label: t('أيام الوقت المسجل', 'Days of time recorded'), extra: waitingTime ? t(`${waitingTime} بانتظار الاعتماد`, `${waitingTime} waiting`) : undefined },
    { key: 'schedule', count: assignments.length, label: t('تعييناتي الحالية', 'My current assignments') },
  ];

  const actions = (
    <div className="hr-toolbar">
      {can.leave && <Button tone={main === 'leave' ? 'main' : 'secondary'} icon={<icons.plus />} onClick={() => setSheet('leave')}>{t('طلب إجازة', 'Ask for leave')}</Button>}
      {can.time && <Button tone={main === 'time' ? 'main' : 'secondary'} icon={<icons.time />} onClick={() => setSheet('time')}>{t('تسجيل وقت', 'Record time')}</Button>}
      <Button tone="quiet" icon={<icons.retry />} onClick={() => reload().catch(() => undefined)}>{t('تحديث', 'Refresh')}</Button>
    </div>
  );

  return (
    <div className="hr-screen" dir={standardDirection(lang)}>
      <PageTop
        title={t('شؤوني', 'My HR')}
        phone={narrow}
      />
      <ScreenState
        status={status}
        loading={{ variant: 'cards', label: t('جارٍ تحميل شؤونك…', 'Loading your HR…') }}
        empty={{
          message: t('حسابك غير مربوط بسجل موظف بعد. تربطه الموارد البشرية من «الموظفون».', 'Your sign-in is not linked to an employee record yet. HR links it in People.'),
          icon: icons.lock,
          action: canLink ? { label: t('افتح «الموظفون» لربطه', 'Open People to link it'), onClick: () => navigate('/hr/people') } : undefined,
        }}
        failed={{ message: failedLine(failure?.message ?? '', lang), onRetry: reload, attempt: failure?.attempt }}
        noAccess={{ message: t('لا تفتح «شؤوني» لهذا الحساب.', 'My HR does not open for this account.') }}
      >
        <div className="hr-screen">
          {actions}
          {failure && data && failure.attempt !== closedFailure && (
            <FailureBanner message={failedLine(failure.message, lang)} attempt={failure.attempt} onRetry={reload} onClose={() => setClosedFailure(failure.attempt)} />
          )}
          {!me && <p className="hr-note hr-note--box">{t('حسابك غير مربوط بسجل موظف بعد. تربطه الموارد البشرية من «الموظفون».', 'Your sign-in is not linked to an employee record yet. HR links it in People.')}</p>}

          {tasks.length > 0 && (
            <HrSection id="my-hr-items" title={t('بنود أُسندت إليّ', 'Items given to me')} count={tasks.length}>
              <ul className="hr-list">
                {tasks.map((task, index) => {
                  const late = task.due_on && task.due_on < today ? dayMs(today) - dayMs(task.due_on) : 0;
                  return (
                    <li key={task.id} className={`hr-card${late ? ' hr-card--late' : ''}`}>
                      <div className="hr-card__text">
                        <h3 className="hr-card__title">{isAr ? task.title_ar : task.title_en}</h3>
                        <p className="hr-card__meta">{word(CASE_KIND, String(task.case.kind), isAr)} · {personName(task.case.employee as Row, isAr)}</p>
                        {task.due_on && <p className="hr-card__meta"><Num>{t('قبل', 'by')} {hrDay(task.due_on, lang)}</Num></p>}
                        {late > 0 && <span><StatusChip tone="danger"><Num>{lateWords(late, lang)}</Num></StatusChip></span>}
                      </div>
                      <div className="hr-card__actions">
                        {task.needs_evidence
                          ? <Button tone={index === 0 ? 'main' : 'secondary'} icon={<icons.upload />} fullWidth={narrow} onClick={() => setFinishing(task)}>{t('إرفاق الإثبات وإنجاز البند', 'Attach evidence and mark done')}</Button>
                          : <Button tone={index === 0 ? 'main' : 'secondary'} icon={<icons.check />} fullWidth={narrow} onClick={() => setFinishing(task)}>{t('تم', 'Done')}</Button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </HrSection>
          )}

          {me && (
            <>
              <section className="hr-counters" aria-label={t('أرقامي', 'My numbers')}>
                {counters.map((c) => (
                  <button key={c.key} type="button" className="hr-counter" aria-pressed={lane === c.key} aria-controls="my-hr-lane" onClick={() => list.setView(c.key)}>
                    <Num className="hr-counter__number">{c.capped ? `${c.count}+` : c.count}</Num>
                    <span className="hr-counter__label">{c.label}</span>
                    {c.extra && <span className="hr-counter__extra"><Num>{c.extra}</Num></span>}
                  </button>
                ))}
              </section>
              <div id="my-hr-lane" className="hr-lane">
                {lane === 'leave' && <MyLeave requests={leave} balance={data?.balance} onCancel={setCancelling} />}
                {lane === 'time' && <MyTime entries={time} onCorrect={setCorrecting} />}
                {lane === 'schedule' && <MySchedule assignments={assignments} />}
              </div>
              <HrSection id="my-hr-record" title={t('سجلي', 'My record')}>
                <div className="hr-panel">
                  {/* The name and employee number were the header's second line; they sit with the record (P13.S1, S8.1). */}
                  <Facts items={[
                    { label: t('الاسم', 'Name'), value: personName(me, isAr) },
                    { label: t('الرقم الوظيفي', 'Employee number'), value: <Code>{text(me.employee_number)}</Code> },
                    { label: t('الحالة', 'Status'), value: word(EMPLOYEE_STATUS, String(me.status), isAr) },
                    { label: t('المسمى', 'Title'), value: text(me.job_title) || '—' },
                    { label: t('المدير المباشر', 'Line manager'), value: personName(me.manager as Row | null, isAr) },
                    { label: t('بداية الخدمة', 'Service from'), value: <Num>{hrDay(me.service_start, lang)}</Num> },
                    { label: t('الإجازة السنوية', 'Annual leave'), value: <Num>{latin(balanceText(data?.balance as never, isAr))}</Num>, wide: true },
                  ]} />
                </div>
              </HrSection>
            </>
          )}
        </div>
      </ScreenState>

      <Overlay open={sheet === 'leave'} closeBlocked={leaveBusy} onClose={() => { if (!leaveBusy) setSheet(null); }} title={t('طلب إجازة', 'Ask for leave')}>
        {/* BW-2: after sending, the list switches to leave, so the new request is seen. */}
        {sheet === 'leave' && <LeaveForm onBusyChange={setLeaveBusy} onSent={() => list.setView('leave')} onDone={() => { setSheet(null); void after(); }} />}
      </Overlay>
      <Overlay open={sheet === 'time'} onClose={() => setSheet(null)} title={t('تسجيل وقت', 'Record time')}>
        {sheet === 'time' && <TimeForm onSent={() => list.setView('time')} onDone={() => { setSheet(null); void after(); }} />}
      </Overlay>
      <CorrectionSheet entry={correcting} onClose={() => setCorrecting(null)} onDone={() => { setCorrecting(null); void after(); }} />
      <ReasonConfirm
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        title={t('إلغاء الإجازة', 'Cancel the leave')}
        consequence={cancelling ? t(
          `يُلغى طلب ${text(cancelling.type_name_ar)} (${hrRange(cancelling.starts_on, cancelling.ends_on, lang)}) نهائياً ويُحفظ السبب معه. لأخذ الإجازة بعد ذلك ترسل طلباً جديداً.`,
          `The ${text(cancelling.type_name_en)} request (${hrRange(cancelling.starts_on, cancelling.ends_on, lang)}) ends for good and the reason is kept with it. To take the leave later, send a new request.`,
        ) : ''}
        reasonLabel={t('لماذا تُلغى؟', 'Why cancel it?')}
        actionLabel={t('إلغاء الإجازة', 'Cancel the leave')}
        onConfirm={async (reason) => {
          if (!cancelling) return;
          await api.leaveAction('cancel', { id: cancelling.id, version: cancelling.version, reason });
          void after();
        }}
      />
      <ConfirmAction
        open={Boolean(finishing && !finishing.needs_evidence)}
        onClose={() => setFinishing(null)}
        title={t('إنجاز البند', 'Mark the item done')}
        consequence={t(
          `يُسجَّل «${finishing?.title_ar ?? ''}» منجزاً باسمك. لا تستطيع إعادة فتحه بنفسك؛ تعيد فتحه الموارد البشرية من القائمة.`,
          `“${finishing?.title_en ?? ''}” is recorded as done by you. You cannot reopen it yourself; HR reopens it from the checklist.`,
        )}
        actionLabel={t('إنجاز البند', 'Mark it done')}
        onConfirm={async () => {
          if (!finishing) return;
          try { await api.caseAction('task_done', { task_id: finishing.id }); }
          catch (e) { throw new UserFacingError(`${hrError(e, isAr)} ${t('لم يتغير شيء.', 'Nothing changed.')}`); }
          void after();
        }}
      />
      <Overlay open={Boolean(finishing?.needs_evidence)} onClose={() => setFinishing(null)} title={t('إرفاق الإثبات وإنجاز البند', 'Attach evidence and mark done')}>
        {finishing?.needs_evidence && (
          <div className="hr-sheet">
            <p className="hr-sheet__consequence">{t(
              `بعد رفع المستند يُسجَّل «${finishing.title_ar}» منجزاً باسمك. لا تستطيع إعادة فتحه بنفسك؛ تعيد فتحه الموارد البشرية.`,
              `Once the paper is uploaded, “${finishing.title_en}” is recorded as done by you. You cannot reopen it yourself; HR does.`,
            )}</p>
            <HrFileAttach
              label={t('مستند الإثبات', 'The evidence')}
              type="document"
              onUploaded={async (fileId) => {
                await api.caseAction('task_done', { task_id: finishing.id, file_id: fileId });
                setFinishing(null);
                void after();
              }}
            />
          </div>
        )}
      </Overlay>
    </div>
  );
}

function MyLeave({ requests, balance, onCancel }: { requests: LeaveRequest[]; balance: unknown; onCancel: (r: LeaveRequest) => void }) {
  const { lang, isAr, t } = useWords();
  return (
    <HrSection id="my-hr-leave" title={t('إجازاتي', 'My leave')} count={requests.length} note={<OwnersLine />}>
      {requests.length >= LEAVE_LIMIT && <p className="hr-note"><Num>{t(`تظهر أحدث ${LEAVE_LIMIT} طلباً فقط؛ تجد الأقدم لدى الموارد البشرية.`, `Only the newest ${LEAVE_LIMIT} requests show here; HR has the older ones.`)}</Num></p>}
      {Boolean(balance) && <p className="hr-lead"><Num>{t('الإجازة السنوية', 'Annual leave')}: {latin(balanceText(balance as never, isAr))}</Num></p>}
      {requests.length === 0 ? <Quiet>{t('لا طلبات.', 'No requests.')}</Quiet> : (
        <ul className="hr-list">
          {requests.map((r) => (
            <li key={r.id} className="hr-card">
              <div className="hr-card__text">
                <h3 className="hr-card__title">{isAr ? r.type_name_ar : r.type_name_en}</h3>
                <p className="hr-card__meta"><Num>{hrRange(r.starts_on, r.ends_on, lang)} · {latin(daysText(r.days, isAr))}</Num></p>
                <span><StatusChip tone={LEAVE_TONE[r.status] ?? 'quiet'}>{word(LEAVE_STATUS, r.status, isAr)}</StatusChip></span>
                {r.pay_split && <p className="hr-card__meta"><Num>{latin(paySplitText(r.pay_split, isAr))}</Num></p>}
                {r.close_reason && <p className="hr-card__meta"><Quoted>{r.close_reason}</Quoted></p>}
                {(r.files ?? []).length > 0 && <div className="hr-files">{(r.files ?? []).map((f) => <HrFileLink key={f.id} fileId={f.file_id} name={f.name} />)}</div>}
              </div>
              {r.can.cancel && <div className="hr-card__actions"><Button tone="quiet" onClick={() => onCancel(r)}>{t('إلغاء', 'Cancel')}</Button></div>}
            </li>
          ))}
        </ul>
      )}
    </HrSection>
  );
}

function MyTime({ entries, onCorrect }: { entries: Row[]; onCorrect: (entry: Row) => void }) {
  const { lang, isAr, t } = useWords();
  return (
    <HrSection id="my-hr-time" title={t('وقتي (آخر 45 يوماً)', 'My time (last 45 days)')} count={entries.length}
      note={t('يبقى الوقت المسجل أولاً محفوظاً بجانب التصحيح.', 'What was first recorded is kept beside the correction.')}>
      {entries.length === 0 ? <Quiet>{t('لا وقت مسجل.', 'No time recorded.')}</Quiet> : (
        <ul className="hr-list">
          {entries.map((x) => {
            const open = ((x.corrections as Row[]) ?? []).find((c) => c.status === 'requested');
            return (
              <li key={String(x.id)} className="hr-card">
                <div className="hr-card__text">
                  <h3 className="hr-card__title"><Num>{hrDay(x.work_date, lang)}</Num></h3>
                  <p className="hr-card__meta"><Num>{word(TIME_KIND, String(x.kind), isAr)} · {latin(minutesText(Number(x.minutes), isAr))}</Num></p>
                  {x.original_minutes !== x.minutes && <p className="hr-card__meta"><Num>({t('المسجل أولاً', 'first recorded')} {latin(minutesText(Number(x.original_minutes), isAr))})</Num></p>}
                  <span className="hr-chips">
                    <StatusChip tone={TIME_TONE[String(x.status)] ?? 'quiet'}>{word(TIME_STATUS, String(x.status), isAr)}</StatusChip>
                    {open && <StatusChip tone="sand"><Num>{`${t('تصحيح إلى', 'Correction to')} ${latin(minutesText(Number(open.to_minutes), isAr))}: ${word(CORRECTION_STATUS, 'requested', isAr)}`}</Num></StatusChip>}
                  </span>
                </div>
                {!open && <div className="hr-card__actions"><Button tone="secondary" onClick={() => onCorrect(x)}>{t('طلب تصحيح', 'Ask for a correction')}</Button></div>}
              </li>
            );
          })}
        </ul>
      )}
    </HrSection>
  );
}

function MySchedule({ assignments }: { assignments: Row[] }) {
  const { lang, t } = useWords();
  return (
    <HrSection id="my-hr-schedule" title={t('جدولي على المشاريع', 'My project schedule')} count={assignments.length}
      note={t('التعيين على مشروع لا يمنح أي صلاحية عليه.', 'An assignment grants no access to the project.')}>
      {assignments.length === 0 ? <Quiet>{t('لا تعيينات حالية.', 'No current assignments.')}</Quiet> : (
        <ul className="hr-list">
          {assignments.map((a) => (
            <li key={String(a.id)} className="hr-card">
              <div className="hr-card__text">
                <h3 className="hr-card__title">{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)}</h3>
                <p className="hr-card__meta">{text(a.role)}</p>
                <p className="hr-card__meta"><Num>{hrRange(a.from_date, a.to_date, lang, t('مفتوح', 'open'))}</Num></p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </HrSection>
  );
}

/** «طلب تصحيح»: the right hours and why; what was first recorded stays beside it. */
function CorrectionSheet({ entry, onClose, onDone }: { entry: Row | null; onClose: () => void; onDone: () => void }) {
  const { lang, isAr, t } = useWords();
  const api = useContext(HrApiContext);
  const form = useStandardForm();
  const [hours, setHours] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [shown, setShown] = useState<unknown>(null);
  if (entry && shown !== entry.id) { setShown(entry.id); setHours(''); setReason(''); setFailure(null); }
  const minutes = parseHours(hours);
  const send = async () => {
    if (!form.check() || !entry || minutes === null || busy) return;
    setBusy(true);
    try {
      await api.timeAction('correct', { id: entry.id, to_minutes: minutes, reason });
      onDone();
    } catch (e) {
      setFailure((c) => ({ message: `${hrError(e, isAr)} ${t('لم يُرسل الطلب. ما كتبته باقٍ هنا.', 'The request was not sent. What you typed is still here.')}`, attempt: (c?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  };
  return (
    <Overlay
      open={Boolean(entry)}
      onClose={() => { if (!busy) onClose(); }}
      title={t('طلب تصحيح', 'Ask for a correction')}
      closeBlocked={busy}
      primary={{ label: t('إرسال', 'Send'), onClick: send, busy }}
      secondary={{ label: standardText[lang].close, onClick: onClose }}
    >
      {entry && (
        <StandardForm form={form} className="hr-sheet" onSubmit={() => { void send(); }}>
          <p className="hr-sheet__consequence"><Num>{hrDay(entry.work_date, lang)} · {latin(minutesText(Number(entry.minutes), isAr))}</Num></p>
          {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
          <TextField label={t('الساعات الصحيحة', 'Correct hours')} value={hours} onChange={setHours} dir="ltr" required
            validate={(v) => (parseHours(v) === null ? t('اكتب الساعات مثل 8:00 أو 7.5.', 'Write the hours like 8:00 or 7.5.') : undefined)} />
          <TextField label={t('السبب', 'Reason')} value={reason} onChange={setReason} required
            validate={(v) => (v.trim().length < 3 ? t('اكتب السبب في ثلاثة أحرف على الأقل.', 'Write the reason in at least three letters.') : undefined)} />
        </StandardForm>
      )}
    </Overlay>
  );
}

function TimeForm({ onDone, onSent }: { onDone: () => void; onSent?: () => void }) {
  const { isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const api = useContext(HrApiContext);
  const places = useHrData((a) => a.places().catch(() => ({ projects: [], buildings: [] })), []);
  const today = riyadhToday();
  const [day, setDay] = useState(today);
  const [hours, setHours] = useState('8:00');
  const [kind, setKind] = useState('work');
  const [project, setProject] = useState('');
  const [note, setNote] = useState('');
  const form = useStandardForm();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const minutes = parseHours(hours);
  const send = async () => {
    if (!form.check() || minutes === null || busy) return;
    setBusy(true);
    try {
      await api.timeAction('record', { work_date: day, minutes, kind, project_id: project || null, note: note || null });
      onSent?.();
      onDone();
    } catch (e) {
      setFailure((c) => ({ message: `${hrError(e, isAr)} ${t('لم يُسجَّل. ما كتبته باقٍ هنا.', 'Not recorded. What you typed is still here.')}`, attempt: (c?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  };
  return (
    <StandardForm form={form} className="hr-form" onSubmit={() => { void send(); }}>
      <FormRow keepTogether>
        <DatePicker label={t('اليوم', 'Day')} value={day} allowPast max={today} onChange={(v) => setDay(v || today)} />
        <TextField label={t('الساعات', 'Hours')} value={hours} onChange={setHours} dir="ltr" required
          validate={(v) => (parseHours(v) === null ? t('اكتب الساعات مثل 8:00 أو 7.5.', 'Write the hours like 8:00 or 7.5.') : undefined)} />
      </FormRow>
      <HrChoice label={t('النوع', 'Kind')} options={Object.keys(TIME_KIND).map((k) => ({ value: k, label: word(TIME_KIND, k, isAr) }))} value={kind} onChange={setKind} />
      <HrChoice
        label={t('المشروع', 'Project')}
        options={[{ value: '', label: t('بدون مشروع', 'No project') }, ...(places.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))]}
        value={project} onChange={setProject}
      />
      <TextField label={t('ملاحظة', 'Note')} value={note} onChange={setNote} />
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <div className="hr-form__actions">
        <Button fullWidth={narrow} busy={busy} onClick={() => { void send(); }}>{t('تسجيل', 'Record')}</Button>
        <Button tone="quiet" fullWidth={narrow} onClick={onDone}>{t('إلغاء', 'Cancel')}</Button>
      </div>
    </StandardForm>
  );
}
