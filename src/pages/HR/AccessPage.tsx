/** HR access handoffs still only record Team & Access's answer; they never create accounts or grant roles. */
import { useContext, useEffect, useState } from 'react';
import { HrApiContext, type AccessRequest, type Row } from '@/lib/hr/api';
import { HANDOFF_STATUS_WORDS } from '@/lib/handoffs/api';
import { ACCESS_ACTION, WORKSPACE_NAMES, word, type Words } from '@/lib/hr/labels';
import { workspacePageGrant } from '@/lib/access/pages';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useListState } from '@/components/ui/standard/useListState';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { confirmedHrRefusal, hrRetry, useHrIntent, useHrPageRead } from './availabilityDesign';
import { Facts, Quoted, hrDay, hrMoment, personName, text } from './standard';
import { useT } from './parts';
import './availabilityStandard.css';
function receiverMay() { const actor = useAppStore.getState(), access = useAccessStore.getState().me; return !!actor.authUid && access?.user_id === actor.currentUserId && scopeFor(access, 'technical', 'users.invite') !== 'none'; }
export default function AccessPage() {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`), access = useAccessStore((state) => state.me);
  // A Technical role change must also discard cached HR handoffs and any open answer.
  const authority = JSON.stringify([access?.user_id, access?.is_owner, access?.workspaces.map((workspace) => [workspace.id, workspace.member, workspace.permissions])]);
  return <TaskPageBoundary><AccessForActor key={`${actor}:${authority}`} /></TaskPageBoundary>;
}
function AccessForActor() {
  const t = useT(), language = useStandardLanguage(), ar = language === 'ar', phone = useNarrowScreen();
  const state = useListState('hr-access', { extras: ['closed'] }), all = state.extras.closed === '1', canRead = receiverMay() && workspacePageGrant(useAccessStore.getState().me, 'hr_access_requests');
  const read = useHrPageRead((api) => api.accessRequests(all ? null : ['open', 'accepted']), `access:${all}`, canRead);
  const [selected, setSelected] = useState<string | null>(null);
  const chosen = read.data?.find((request) => request.id === selected);
  const back = () => { const id = selected; setSelected(null); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(id ?? '')}"]`)?.focus()); };
  useEffect(() => { if (selected && read.data && !read.loading && !read.error && !chosen) { setSelected(null); requestAnimationFrame(() => { const title = document.querySelector<HTMLElement>('[data-hr-access] h1'); if (title) { title.tabIndex = -1; title.focus(); } }); } }, [selected, chosen, read.data, read.loading, read.error]);
  if (chosen) return <TaskPage title={`${personName(chosen.employee, ar)} · ${word(ACCESS_ACTION, String(chosen.payload.action), ar)}`} onClose={back} secondary={{ label: t('العودة للطلبات', 'Back to requests'), onClick: back }}><div className="hr-availability-section">{read.error && <FailureBanner message={read.error} attempt={read.attempt} onRetry={read.retry} onClose={read.closeError} />}<AccessDetail record={chosen} ready={!read.error && !read.loading} onChanged={read.reload} /></div></TaskPage>;
  return <section data-hr-access className="hr-availability-standard" aria-label={t('طلبات الدخول', 'Access requests')}><PageTop phone={phone} title={t('طلبات الدخول', 'Access requests')} help={{topic:t('طلبات الدخول', 'Access requests'),content:<p>{t('طلبات الموارد البشرية لإنشاء حساب دخول لموظف منضم أو إيقافه لموظف مغادر.', 'HR’s requests to create a sign-in for a joiner or remove one for a leaver.')}</p>}} />
    <p>{t('أنشئ الحساب أو أوقفه من الإعدادات ← الفريق، ثم سجّل هنا أنه تم. لا يمنح ربط الحساب بسجل الموظف أي صلاحية.', 'Create or remove the sign-in in Settings → Team, then record here that it is done. Linking the sign-in to the employee record grants nothing.')}</p>
    <div className="hr-availability-actions"><FilterChip pressed={all} onChange={(checked) => state.setExtra('closed', checked ? '1' : '')}>{t('مع المغلقة', 'Include closed')}</FilterChip><Button tone="quiet" busy={read.loading} onClick={() => { void read.reload(); }}>{t('تحديث', 'Refresh')}</Button></div>
    {!canRead && <NoAccessState />}{read.error && <FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry} />}{read.loading && !read.data && <LoadingShapes variant="list" />}
    {read.data && <DataList rows={read.data as Array<AccessRequest & Row>} columns={[
      { key: 'employee', label: t('الموظف', 'Employee'), kind: 'text', primary: true, phone: 'title', value: (request) => `${personName(request.employee, ar)} · ${text(request.payload.employee_number)} · ${word(ACCESS_ACTION, String(request.payload.action), ar)}`, render: (request) => `${personName(request.employee, ar)} · ${text(request.payload.employee_number)}` },
      { key: 'action', label: t('الطلب', 'Request'), kind: 'text', phone: 'fact', value: (request) => word(ACCESS_ACTION, String(request.payload.action), ar) },
      { key: 'workspace', label: t('مساحة العمل', 'Workspace'), kind: 'text', phone: 'fact', value: (request) => request.payload.workspace_kind ? word(WORKSPACE_NAMES, String(request.payload.workspace_kind), ar) : '—' },
      { key: 'date', label: t('التاريخ', 'Date'), kind: 'date', phone: 'fact', value: (request) => request.payload.date },
      { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (request) => ({ label: word(HANDOFF_STATUS_WORDS as Words, request.status, ar), tone: request.status === 'answered' ? 'success' : request.status === 'refused' ? 'quiet' : 'sand' }) },
    ]} onOpen={(request) => setSelected(request.id)} empty={{ text: t('لا طلبات تنتظر.', 'No requests waiting.') }} />}
  </section>;
}
function AccessDetail({ record: r, ready, onChanged }: { record: AccessRequest; ready: boolean; onChanged: () => Promise<boolean> }) {
  const t = useT(), language = useStandardLanguage(), ar = language === 'ar', api = useContext(HrApiContext), phone = useNarrowScreen(), form = useStandardForm(), command = useHrIntent();
  const [mode, setMode] = useState<'done' | 'refused' | null>(null), [note, setNote] = useState(''), [uncertain, setUncertain] = useState(false);
  const eligible = r.can.answer && r.status !== 'answered' && receiverMay(), allowed = () => eligible && ready && !uncertain;
  const send = async () => { if (!mode || !form.check()) return false; const outcome = mode; return command.run({ key: `${r.id}:${r.version}:${outcome}`, allowed, work: async () => { try { return await api.accessAnswer(r.id, outcome, note.trim() || null); } catch (error) { if (!confirmedHrRefusal(error)) { setUncertain(true); void onChanged(); } throw error; } }, after: async () => { setMode(null); setNote(''); await onChanged(); } }); };
  const recover = async () => { if (!await onChanged()) throw new UserFacingError(t('تعذر تحديث الطلب. حاول مرة أخرى.', 'The request could not be refreshed. Try again.')); setUncertain(false); command.closeError(); };
  const choose = (value: typeof mode) => { setNote(''); command.closeError(); setMode(value); };
  const primary = eligible && <Button fullWidth={phone} disabled={command.busy} disabledReason={allowed() ? undefined : t('أعد قراءة الطلب قبل تسجيل نتيجة أخرى.', 'Reread the request before recording another result.')} onClick={() => choose('done')}>{t('تم', 'Done')}</Button>;
  return <div className="hr-availability-section"><StatusChip tone={r.status === 'answered' ? 'success' : 'sand'}>{word(HANDOFF_STATUS_WORDS as Words, r.status, ar)}</StatusChip><Facts items={[
    { label: t('الطلب', 'Request'), value: word(ACCESS_ACTION, String(r.payload.action), ar) },
    { label: t('مساحة العمل', 'Workspace'), value: r.payload.workspace_kind ? word(WORKSPACE_NAMES, String(r.payload.workspace_kind), ar) : '—' },
    { label: t('التاريخ', 'Date'), value: r.payload.date ? hrDay(r.payload.date, language) : '—' },
    { label: t('أرسلها', 'Sent by'), value: `${personName(r.opened_by, ar)} · ${hrMoment(r.opened_at, language)}` },
    { label: t('الحساب المربوط', 'Linked sign-in'), value: personName(r.sign_in, ar) },
  ]} />{r.reason && <Quoted>{r.reason}</Quoted>}
    <div className="hr-availability-actions">{!phone && primary}{eligible && <Button tone="secondary" disabled={command.busy} disabledReason={allowed() ? undefined : t('أعد قراءة الطلب أولاً.', 'Reread the request first.')} onClick={() => choose('refused')}>{t('رفض', 'Refuse')}</Button>}</div>
    {!eligible && ['open', 'accepted'].includes(r.status) && <p>{t('يجيب عنه زميل في الفريق والصلاحيات غير من أرسله.', 'A colleague in Team & Access other than its sender answers it.')}</p>}
    {!mode && uncertain && command.error && <FailureBanner message={t('لم تتأكد النتيجة. أعد قراءة الطلب قبل تسجيل نتيجة أخرى.', 'The result was not confirmed. Reread the request before recording another result.')} attempt={command.attempt} onClose={command.closeError} onRetry={recover} />}
    <Overlay open={!!mode} title={mode === 'done' ? t('تسجيل أنه تم', 'Record it is done') : t('رفض الطلب', 'Refuse request')} closeBlocked={command.busy} onClose={() => { if (!command.busy) setMode(null); }} primary={{ label: mode === 'done' ? t('تسجيل أنه تم', 'Record it is done') : t('رفض', 'Refuse'), tone: mode === 'done' ? 'main' : 'danger', busy: command.busy, disabledReason: allowed() ? undefined : t('أعد قراءة الطلب قبل أي قرار آخر.', 'Reread the request before another decision.'), onClick: async () => { await send(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) setMode(null); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void send(); }}>{command.error && <RevealedFailureBanner message={uncertain ? t('لم تتأكد النتيجة. إعادة المحاولة تقرأ الطلب فقط.', 'The result was not confirmed. Retry only reads the request.') : command.error} attempt={command.attempt} onClose={command.closeError} onRetry={uncertain ? recover : () => hrRetry(send)} />}<TextField label={mode === 'done' ? t('ملاحظة (اختيارية)', 'Note (optional)') : t('سبب الرفض', 'Why is it refused?')} required={mode === 'refused'} value={note} onChange={setNote} disabled={command.busy} maxLength={500} /></StandardForm></Overlay>
    {phone && primary && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{primary}</div></div></>}
  </div>;
}
