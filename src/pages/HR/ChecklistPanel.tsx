/** The checklist remains governed by its server flags, exact terms versions, required evidence and existing HR actions. */
import { useContext, useEffect, useRef, useState } from 'react';
import { HrApiContext, type CaseTask, type HrCase } from '@/lib/hr/api';
import { CASE_REASON, REVIEW_OUTCOME, TASK_LINK, WORKSPACE_NAMES, word } from '@/lib/hr/labels';
import { EVIDENCE_HINT_WORDS, HANDOFF_STATUS_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { riyadhToday } from '@/lib/hr/format';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { number } from '@/components/ui/standard/format';
import { confirmedHrRefusal, HrCalendarField, HrChoiceField, hrMay, hrRetry, useHrIntent as useChecklistIntent, useHrPageRead } from './availabilityDesign';
import { HrFileAttach, HrFileLink, HrHistory, OwnersLine, Quoted, hrDay } from './standard';
import { personName, text, useT } from './parts';
type StaffPick = { id: string; name: string | null; name_en?: string | null; sees_items?: boolean };
function ReadFailure<T>({ read }: { read: ReturnType<typeof useHrPageRead<T>> }) { return read.error ? <FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry} /> : null; }
export default function ChecklistPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return <ChecklistForActor key={`${actor}:${id}`} id={id} onChanged={onChanged} />;
}
function ChecklistForActor({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT(), phone = useNarrowScreen(), ar = useStandardLanguage() === 'ar', api = useContext(HrApiContext), form = useStandardForm();
  useAccessStore((state) => state.me);
  const read = useHrPageRead((client) => client.caseGet(id), `case:${id}`, hrMay('hr.cases.manage'));
  const c = read.data, manage = !!c?.can?.manage && hrMay('hr.cases.manage'), open = c?.status === 'open';
  const staff = useHrPageRead((client) => client.staff(), `case-staff:${id}`, manage && open);
  const workspaces = useAccessStore((state) => state.me?.workspaces) ?? [];
  const [mode, setMode] = useState<'access' | 'item' | 'cancel' | 'complete' | null>(null), [workspace, setWorkspace] = useState(''), [note, setNote] = useState('');
  const command = useChecklistIntent(), uncertainTerms = useRef(new Set<string>());
  const done = async () => { await read.reload(); onChanged(); };
  const accessTask = c?.tasks.find((task) => task.link === 'access');
  const canAskAccess = !accessTask || !accessTask.done && (!accessTask.handoff || ['refused', 'withdrawn', 'superseded'].includes(accessTask.handoff.status));
  const allowed = () => manage && open && !read.error && hrMay('hr.cases.manage');
  useEffect(() => { if (!allowed()) { setMode(null); setWorkspace(''); setNote(''); } }, [manage, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    if (!c || !mode || !form.check()) return false;
    if (mode === 'access' && (!canAskAccess || c.kind !== 'leaving' && !workspaces.some((item) => item.kind === workspace))) return false;
    if (mode === 'complete' && !c.ready) return false;
    const action = mode === 'access' ? 'request_access' : mode;
    const payload = mode === 'access' ? { case_id: c.id, workspace_kind: c.kind === 'leaving' ? null : workspace } : mode === 'complete' ? { case_id: c.id, version: c.version } : { case_id: c.id, note: note.trim() };
    return command.run({ key: `${c.id}:${c.version}:${action}`, allowed, work: () => api.caseAction(action, payload), after: async () => { setMode(null); setNote(''); await done(); } });
  };
  const choose = (next: typeof mode) => { setNote(''); setWorkspace(''); command.closeError(); setMode(next); };
  const completeLabel = c?.kind === 'joining' ? t('بدء العمل', 'Start work') : c?.kind === 'leaving' ? t('إتمام المغادرة', 'Complete leaving') : t('إتمام', 'Complete');
  const title = mode === 'access' ? c?.kind === 'leaving' ? t('طلب إيقاف حساب الدخول', 'Ask to remove the sign-in') : t('طلب حساب دخول', 'Ask for a sign-in') : mode === 'complete' ? completeLabel : t('إلغاء القائمة', 'Cancel the checklist');
  if (!c) return <div className="hr-availability-section"><ReadFailure read={read} />{read.loading && <LoadingShapes variant="list" />}</div>;
  const completion = <Button fullWidth={phone} busy={command.busy} disabledReason={!allowed() ? t('حدّث القراءة قبل إتمام القائمة.', 'Refresh the read before completing the checklist.') : !c.ready ? t('تكتمل القائمة حين تُنجز كل البنود المطلوبة.', 'The checklist completes once every required item is done.') : command.acknowledged(`${c.id}:${c.version}:complete`) ? t('تم الإجراء؛ حدّث القراءة لعرض النتيجة.', 'This action is done; refresh the read to see the result.') : undefined} onClick={() => choose('complete')}>{completeLabel}</Button>;
  return <div className="hr-availability-section"><ReadFailure read={read} />
    <p>{[c.reason ? word(CASE_REASON, c.reason, ar) : '', c.job ? `${text(c.job.number)} ${text(c.job.title)}` : '', c.note ?? ''].filter(Boolean).join(' · ')}</p>
    <ul className="hr-availability-cards">{c.tasks.map((task) => <ChecklistTask key={task.id} task={task} c={c} manage={manage && open && !read.error} staff={staff} onChanged={done} />)}</ul>
    {open && manage && <div className="hr-availability-actions">
      {canAskAccess && <Button tone="secondary" disabled={command.busy} onClick={() => choose('access')}>{c.kind === 'leaving' ? t('طلب إيقاف حساب الدخول', 'Ask to remove the sign-in') : t('طلب حساب دخول', 'Ask for a sign-in')}</Button>}
      <HrFileAttach label={t('إضافة شروط التوظيف', 'Add employment terms')} type="terms" disabledReason={!allowed() || command.busy ? t('انتظر اكتمال الإجراء الحالي.', 'Wait for the current action to finish.') : undefined} onUploaded={async (file) => {
        if (!allowed() || c.can?.terms !== true) throw new UserFacingError(t('هذا الإجراء غير متاح الآن.', 'This action is not available now.'));
        if (uncertainTerms.current.has(file)) {
          const current = await api.caseGet(c.id);
          if (!current.terms.some((term) => term.file_id === file)) throw new UserFacingError(t('لم يتأكد ربط الشروط؛ راجع السجل قبل أي نسخة أخرى. إعادة المحاولة تقرأ فقط.', 'The terms link is not confirmed; check the history before another version. Retry only reads.'));
          await done(); command.closeError(); return;
        }
        const saved = await command.run({ key: `${c.id}:add_terms:${file}`, allowed: () => allowed() && c.can?.terms === true, work: async () => { try { return await api.caseAction('add_terms', { case_id: c.id, file_id: file }); } catch (error) { if (!confirmedHrRefusal(error)) uncertainTerms.current.add(file); throw error; } }, after: done });
        if (!saved) throw new UserFacingError(t('لم يتأكد تسجيل الشروط. أعد المحاولة؛ إذا غاب التأكيد تُقرأ الشروط دون تكرار النسخة.', 'Recording the terms was not confirmed. Retry checks the terms without repeating a version when confirmation is missing.'));
      }} />
      <Button tone="secondary" disabled={command.busy} onClick={() => choose('item')}>{t('بند', 'Item')}</Button>
      {!phone && completion}
      <Button tone="secondary" disabled={command.busy} onClick={() => choose('cancel')}>{t('إلغاء القائمة', 'Cancel the checklist')}</Button>
    </div>}
    {open && !c.ready && <p className="hr-availability-metadata">{t('تكتمل القائمة حين تُنجز كل البنود المطلوبة.', 'The checklist completes once every required item is done.')}</p>}
    <Overlay open={!!mode && mode !== 'item'} title={title} onClose={() => { if (!command.busy) { setMode(null); command.closeError(); } }} closeBlocked={command.busy} primary={{ label: mode === 'access' ? t('إرسال إلى الفريق والصلاحيات', 'Send to Team & Access') : title, tone: mode === 'access' ? 'main' : 'danger', busy: command.busy, disabledReason: !allowed() ? t('هذا الإجراء غير متاح الآن.', 'This action is not available now.') : undefined, onClick: async () => { await submit(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) { setMode(null); command.closeError(); } } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void submit(); }}>
      {command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(submit)} />}
      {mode === 'access' && <>{c.kind !== 'leaving' && <HrChoiceField form={form} label={t('مساحة العمل المطلوبة', 'Workspace asked for')} required value={workspace} onChange={setWorkspace} disabled={command.busy} options={[{ value: '', label: '—' }, ...workspaces.map((item) => ({ value: item.kind, label: (ar ? item.name_ar || item.name_en : item.name_en || item.name_ar) || word(WORKSPACE_NAMES, item.kind, ar) }))]} />}<p>{t('يُرسل رقم الموظف والتاريخ ومساحة العمل فقط، دون الراتب أو الشروط.', 'Only the employee number, the date and the workspace are sent, never salary or terms.')}</p></>}
      {mode === 'cancel' && <><p>{t('تتوقف هذه القائمة؛ يبقى سجلها محفوظاً.', 'This checklist stops; its history stays on record.')}</p><TextField label={t('لماذا تتوقف القائمة؟', 'Why does the checklist stop?')} value={note} onChange={setNote} required maxLength={500} disabled={command.busy} /></>}
      {mode === 'complete' && <p>{c.kind === 'joining' ? t('يبدأ عمل هذا الموظف بعد اكتمال البنود المطلوبة. يبقى القرار في السجل.', 'This person starts work after all required items are complete. This decision remains on record.') : c.kind === 'leaving' ? t('تُتم مغادرة هذا الموظف بعد اكتمال المتطلبات واستلام حزمة آخر راتب. يبقى القرار في السجل.', 'This person’s leaving is completed after the requirements and receipt of their last pay pack. This decision remains on record.') : t('تُتم هذه القائمة بعد اكتمال متطلباتها، ويبقى القرار في السجل.', 'This checklist is completed after its requirements; the decision remains on record.')}</p>}
    </StandardForm></Overlay>
    <AddChecklistItem open={mode === 'item'} caseId={c.id} allowed={allowed} onClose={() => setMode(null)} onChanged={done} onReread={read.retry} />
    <Terms c={c} onChanged={done} />
    <OwnersLine />{hrMay('hr.history.view') && <section className="hr-availability-section"><h2>{t('سجل التغييرات', 'Change history')}</h2><HrHistory entity="case" id={c.id} /></section>}
    {phone && open && manage && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{completion}</div></div></>}
  </div>;
}
function ChecklistTask({ task, c, manage, staff, onChanged }: { task: CaseTask; c: HrCase; manage: boolean; staff: ReturnType<typeof useHrPageRead<StaffPick[]>>; onChanged: () => Promise<void> }) {
  const t = useT(), language = useStandardLanguage(), ar = language === 'ar', api = useContext(HrApiContext), form = useStandardForm();
  const [mode, setMode] = useState<'assign' | 'skip' | 'reopen' | 'withdraw' | 'evidence' | null>(null), [owner, setOwner] = useState(task.owner?.id ?? ''), [due, setDue] = useState(task.due_on ?? ''), [note, setNote] = useState(''), [date, setDate] = useState(riyadhToday()), [file, setFile] = useState<{ id: string; name: string } | null>(null);
  const command = useChecklistIntent(), h = task.handoff;
  const managers = () => manage && c.status === 'open' && hrMay('hr.cases.manage');
  const canTick = () => c.status === 'open' && task.link === 'none' && task.status === 'open' && (managers() || task.mine && !!useAppStore.getState().authUid);
  const allowed = () => managers() && (mode === 'assign' ? task.link === 'none' && task.status === 'open' : mode === 'skip' ? task.link === 'none' && task.status === 'open' && !task.required : mode === 'reopen' ? task.link === 'none' && task.status !== 'open' : mode === 'withdraw' ? !!h?.can_withdraw : mode === 'evidence' ? !!h?.can_record_evidence && !task.done : false);
  useEffect(() => { if (mode && !allowed()) setMode(null); }, [task, manage, c.status, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = async (fileId?: string) => command.run({ key: `${task.id}:done:${task.version ?? task.status}`, allowed: canTick, work: () => api.caseAction('task_done', { task_id: task.id, ...(fileId ? { file_id: fileId } : {}) }), after: onChanged });
  const submit = async () => {
    if (!mode || !form.check()) return false;
    if (mode === 'assign' && owner && !staff.data?.some((person) => person.id === owner && (person.sees_items !== false || owner === task.owner?.id))) return false;
    const action = mode === 'assign' ? 'task_assign' : mode === 'skip' ? 'task_not_needed' : mode === 'reopen' ? 'task_reopen' : mode === 'withdraw' ? 'withdraw_request' : 'record_evidence';
    return command.run({ key: `${task.id}:${task.version ?? task.status}:${h?.status ?? ''}:${action}`, allowed, work: () => mode === 'evidence' && h ? api.recordEvidence(h.id, date, note, file?.id ?? null) : api.caseAction(action, mode === 'assign' ? { task_id: task.id, owner_user_id: owner || null, due_on: due || null } : mode === 'withdraw' && h ? { case_id: c.id, handoff_id: h.id, note: note.trim() } : { task_id: task.id, note: note.trim() }), after: async () => { setMode(null); await onChanged(); } });
  };
  const choose = (next: typeof mode) => { command.closeError(); setOwner(task.owner?.id ?? ''); setDue(task.due_on ?? ''); setNote(''); setDate(riyadhToday()); setFile(null); setMode(next); };
  const title = mode === 'assign' ? t('إسناد البند', 'Assign item') : mode === 'skip' ? t('غير مطلوب', 'Not needed') : mode === 'reopen' ? t('إعادة فتح', 'Reopen') : mode === 'withdraw' ? t('سحب الطلب', 'Withdraw the request') : t('تسجيل ما تم خارج التطبيق', 'Record what happened outside the app');
  const reason = mode === 'skip' ? t('لماذا لا يلزم؟', 'Why is it not needed?') : mode === 'reopen' ? t('لماذا يُعاد فتحه؟', 'Why is it reopened?') : t('لماذا يُسحب؟', 'Why is it withdrawn?');
  return <li className="hr-availability-card"><h3>{ar ? task.title_ar : task.title_en}</h3><div className="hr-availability-actions"><StatusChip tone="quiet">{task.required ? t('مطلوب', 'Required') : t('اختياري', 'Optional')}</StatusChip>{task.link !== 'none' && !task.done && <StatusChip tone="sand">{word(TASK_LINK, task.link, ar)}</StatusChip>}{task.done && <StatusChip tone="success">{task.status === 'not_needed' ? t('غير مطلوب', 'Not needed') : t('تم', 'Done')}</StatusChip>}</div>
    {task.owner && <p>{t('المسؤول', 'Owner')}: {personName(task.owner, ar)}</p>}{task.due_on && <p>{t('قبل', 'By')} {hrDay(task.due_on, language)}{!task.done && task.due_on < riyadhToday() ? ` · ${t('متأخر', 'Late')}` : ''}</p>}
    {!!task.files.length && <div className="hr-availability-actions">{task.files.map((item) => <HrFileLink key={item.id} fileId={item.file_id} name={item.name} />)}</div>}{task.note && <Quoted>{task.note}</Quoted>}
    {h && <><p>{word(HANDOFF_STATUS_WORDS, h.status, ar)}{h.outcome ? ` · ${word(REVIEW_OUTCOME, h.outcome, ar)}` : ''}{h.closed_by ? ` · ${personName(h.closed_by, ar)}` : ''}{h.answered_mode === 'manual' ? ` · ${t('بإثبات خارج التطبيق', 'by outside evidence')}` : ''}</p>{h.reason && <Quoted>{h.reason}</Quoted>}{h.answered_mode === 'manual' && <div><p>{t('إثبات بتاريخ', 'Evidence dated')} {hrDay(h.evidence_date, language)}</p>{h.evidence_note && <Quoted>{h.evidence_note}</Quoted>}{h.evidence_file_id && <HrFileLink fileId={h.evidence_file_id} name={t('المستند', 'The paper')} />}</div>}{!h.receiver_on && !task.done && <p>{RECEIVER_OFF_WORDS[ar ? 0 : 1]}</p>}</>}
    <div className="hr-availability-actions">{canTick() && (task.needs_evidence ? <HrFileAttach label={t('إرفاق الإثبات وإنجاز البند', 'Attach evidence and mark done')} type="document" disabledReason={command.busy ? t('انتظر اكتمال الإجراء.', 'Wait for the action to finish.') : undefined} onUploaded={async (id) => { if (!await done(id)) throw new UserFacingError(t('لم يسجل الإثبات بعد؛ أعد المحاولة دون رفعه مرة أخرى.', 'Evidence was not recorded yet; retry without uploading it again.')); }} /> : <Button tone="secondary" busy={command.busy} result={command.saved ? 'saved' : undefined} disabledReason={command.acknowledged(`${task.id}:done:${task.version ?? task.status}`) ? t('تم الإجراء؛ حدّث القراءة لعرض النتيجة.', 'This action is done; refresh the read to see the result.') : undefined} onClick={() => { void done(); }}>{t('تم', 'Done')}</Button>)}
      {managers() && task.link === 'none' && task.status === 'open' && <Button tone="secondary" disabled={command.busy} onClick={() => choose('assign')}>{t('إسناد', 'Assign')}</Button>}{managers() && task.link === 'none' && task.status === 'open' && !task.required && <Button tone="secondary" disabled={command.busy} onClick={() => choose('skip')}>{t('غير مطلوب', 'Not needed')}</Button>}{managers() && task.link === 'none' && task.status !== 'open' && <Button tone="secondary" disabled={command.busy} onClick={() => choose('reopen')}>{t('إعادة فتح', 'Reopen')}</Button>}{managers() && h?.can_withdraw && <Button tone="secondary" disabled={command.busy} onClick={() => choose('withdraw')}>{t('سحب الطلب', 'Withdraw the request')}</Button>}{managers() && h?.can_record_evidence && !task.done && <Button tone="secondary" disabled={command.busy} onClick={() => choose('evidence')}>{t('تسجيل ما تم خارج التطبيق', 'Record what happened outside the app')}</Button>}
    </div>
    {!mode && command.error && <FailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(() => done())} />}
    <Overlay open={!!mode} title={title} closeBlocked={command.busy} onClose={() => { if (!command.busy) { setMode(null); command.closeError(); } }} primary={{ label: mode === 'assign' ? t('حفظ', 'Save assignment') : mode === 'evidence' ? t('تسجيل', 'Record') : title, tone: mode === 'withdraw' ? 'danger' : 'main', busy: command.busy, disabledReason: !allowed() ? t('هذا الإجراء غير متاح الآن.', 'This action is not available now.') : mode === 'assign' && !staff.data ? t('انتظر تحميل المسؤولين، أو أعد محاولة القراءة.', 'Wait for owners to load, or retry the read.') : undefined, onClick: async () => { await submit(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: mode === 'withdraw', onClick: () => { if (!command.busy) { setMode(null); command.closeError(); } } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void submit(); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(submit)} />}
      {mode === 'assign' && <><ReadFailure read={staff} /><HrChoiceField form={form} label={t('المسؤول', 'Owner')} value={owner} onChange={setOwner} disabled={command.busy || !staff.data} options={[{ value: '', label: '—' }, ...(staff.data ?? []).map((person) => ({ value: person.id, label: `${personName(person, ar)}${person.sees_items === false ? ` (${t('لا يرى بنود الموارد البشرية', 'cannot see HR items')})` : ''}`, disabled: person.sees_items === false && person.id !== task.owner?.id }))]} /><HrCalendarField form={form} label={t('قبل تاريخ', 'Due by')} value={due} onChange={setDue} disabled={command.busy} /><p>{t('يُسند البند لمن يرى «شؤوني» في الموارد البشرية أو يدير القوائم؛ أعطِ غيرهم دوراً في الموارد البشرية أولاً.', 'An item goes to someone who opens My HR or runs checklists; give anyone else a role in HR first.')}</p></>}
      {(mode === 'skip' || mode === 'reopen' || mode === 'withdraw') && <TextField label={reason} required maxLength={500} value={note} onChange={setNote} disabled={command.busy} />}
      {mode === 'evidence' && <><HrCalendarField form={form} label={t('تاريخ ما تم', 'Date it happened')} value={date} onChange={setDate} required max={riyadhToday()} disabled={command.busy} /><TextField label={t('ما الذي اطلعتَ عليه؟', 'What did you see?')} value={note} onChange={setNote} required validate={(value) => value.length < 3 ? t('اكتب ثلاثة أحرف على الأقل.', 'Write at least three characters.') : undefined} disabled={command.busy} /><HrFileAttach label={file?.name ?? t('إرفاق مستند (اختياري)', 'Attach a paper (optional)')} type="document" onUploaded={(id, name) => setFile({ id, name })} disabledReason={command.busy ? t('انتظر اكتمال الإجراء.', 'Wait for the action to finish.') : undefined} /><p>{EVIDENCE_HINT_WORDS[ar ? 0 : 1]} {t('يسجّله زميل غير من أرسل الطلب، ولا يكمل القائمة من سجّله.', 'A colleague other than its sender records it, and whoever records it does not complete the checklist.')}</p></>}
    </StandardForm></Overlay>
  </li>;
}
function AddChecklistItem({ open, caseId, allowed, onClose, onChanged, onReread }: { open: boolean; caseId: string; allowed: () => boolean; onClose: () => void; onChanged: () => Promise<void>; onReread: () => Promise<void> }) {
  const api = useContext(HrApiContext), t = useT(), form = useStandardForm(), command = useChecklistIntent();
  const [ar, setAr] = useState(''), [en, setEn] = useState(''), [required, setRequired] = useState(true), [evidence, setEvidence] = useState(false), [sequence, setSequence] = useState(0), [uncertain, setUncertain] = useState(false);
  const save = async () => { if (uncertain || !form.check()) return false; return command.run({ key: `${caseId}:add:${sequence}`, allowed, work: async () => { try { return await api.caseAction('task_add', { case_id: caseId, title_ar: ar, title_en: en, required, evidence }); } catch (error) { if (!confirmedHrRefusal(error)) setUncertain(true); throw error; } }, after: async () => { setAr(''); setEn(''); setRequired(true); setEvidence(false); setSequence((old) => old + 1); onClose(); await onChanged(); } }); };
  return <Overlay open={open} title={t('إضافة بند', 'Add item')} closeBlocked={command.busy} onClose={() => { if (!command.busy) onClose(); }} primary={{ label: t('إضافة', 'Add'), busy: command.busy, disabledReason: uncertain ? t('لم يتأكد الحفظ؛ راجع القائمة قبل إضافة بند آخر.', 'Saving was not confirmed; check the checklist before adding another item.') : allowed() ? undefined : t('لا يمكنك إضافة بند الآن.', 'You cannot add an item now.'), onClick: async () => { await save(); } }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!command.busy) onClose(); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void save(); }}>{command.error && <RevealedFailureBanner message={uncertain ? t('لم يتأكد حفظ البند. إعادة المحاولة تقرأ القائمة فقط دون تكرار الإضافة.', 'Saving the item was not confirmed. Retry only reads the checklist without repeating the addition.') : command.error} attempt={command.attempt} onClose={command.closeError} onRetry={uncertain ? onReread : () => hrRetry(save)} />}<TextField label={t('البند بالعربية', 'Item in Arabic')} value={ar} onChange={setAr} required disabled={command.busy || uncertain} /><TextField label={t('البند بالإنجليزية', 'Item in English')} value={en} onChange={setEn} required disabled={command.busy || uncertain} /><Tick label={t('مطلوب', 'Required')} checked={required} onChange={setRequired} disabled={command.busy || uncertain} /><Tick label={t('يحتاج إثباتاً', 'Needs evidence')} checked={evidence} onChange={setEvidence} disabled={command.busy || uncertain} /></StandardForm></Overlay>;
}
function Terms({ c, onChanged }: { c: HrCase; onChanged: () => Promise<void> }) {
  const t = useT(), ar = useStandardLanguage() === 'ar', api = useContext(HrApiContext), command = useChecklistIntent();
  if (!c.terms.length) return null;
  const newest = c.terms[0]!, review = newest.review, allowed = () => c.status === 'open' && c.can?.terms === true && hrMay('hr.cases.manage') && !review;
  const askNewVersion = c.can?.manage === true && c.can?.terms === true && !!(review && (['refused', 'withdrawn', 'superseded'].includes(review.status) || review.status === 'answered' && review.outcome === 'changes_required'));
  const send = () => command.run({ key: `${c.id}:${newest.id}:send_terms_review`, allowed, work: () => api.caseAction('send_terms_review', { case_id: c.id, terms_id: newest.id }), after: onChanged });
  return <section className="hr-availability-section"><h2>{t('شروط التوظيف والمراجعة القانونية', 'Employment terms and Legal review')}</h2><ul className="hr-availability-cards">{c.terms.map((term) => <li key={term.id} className="hr-availability-card"><h3>{t('النسخة', 'Version')} {number(term.version)}</h3>{term.file_id && <HrFileLink fileId={term.file_id} name={t('فتح', 'Open')} />}{term.review ? <StatusChip tone={term.review.outcome === 'cleared' || term.review.outcome === 'cleared_with_conditions' || term.review.answered_mode === 'manual' ? 'success' : 'sand'}>{term.review.outcome ? word(REVIEW_OUTCOME, term.review.outcome, ar) : word(HANDOFF_STATUS_WORDS, term.review.status, ar)}</StatusChip> : <p>{t('لم تُرسل', 'Not sent')}</p>}{!!term.review?.answer?.notes && <Quoted>{text(term.review.answer.notes)}</Quoted>}{!!term.review?.answer?.conditions && <Quoted>{text(term.review.answer.conditions)}</Quoted>}</li>)}</ul>
    {allowed() && <Button tone="secondary" busy={command.busy} disabledReason={command.acknowledged(`${c.id}:${newest.id}:send_terms_review`) ? t('أُرسلت هذه النسخة؛ حدّث القراءة لعرض المراجعة.', 'This version was sent; refresh the read to see its review.') : undefined} onClick={() => { void send(); }}>{t(`إرسال النسخة ${number(newest.version)} إلى الشؤون القانونية`, `Send version ${newest.version} to Legal`)}</Button>}
    {command.error && <FailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(send)} />}
    {c.status === 'open' && askNewVersion && <p>{review?.outcome === 'changes_required' ? t('طلبت الشؤون القانونية تعديلات: أضف الشروط بعد تعديلها بزر «إضافة شروط التوظيف»، ثم أرسل النسخة الجديدة.', 'Legal asked for changes: add the changed terms with "Add employment terms", then send the new version.') : t('لا تُراجَع النسخة نفسها مرتين: أضف نسخة جديدة بزر «إضافة شروط التوظيف»، ثم أرسلها.', 'The same version is not reviewed twice: add a new version with "Add employment terms", then send it.')}</p>}
    <p className="hr-availability-metadata">{t('يُرسل رقم القائمة ورقم الشروط ونسختها فقط؛ تقرأ الشؤون القانونية الشروط لهذه القائمة وحدها.', 'Only the checklist, the terms and their version are sent; Legal reads the terms for this checklist only.')}</p>
  </section>;
}
