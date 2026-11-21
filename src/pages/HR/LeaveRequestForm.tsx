/** One leave request contract for My HR and HR entering leave for another person. No private device drafts. */
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { HrApiContext, requestKey, type LeaveCheck, type Row } from '@/lib/hr/api';
import { LEAVE_WARNINGS, word } from '@/lib/hr/labels';
import { addDays, balanceText, daysText, paySplitText, riyadhToday } from '@/lib/hr/format';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { Button } from '@/components/ui/standard/Button';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { UndoBar } from '@/components/ui/standard/UndoBar';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { HrCalendarField, HrChoiceField, hrMay, hrPageError, hrRetry, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import { HrFileAttach, Quoted, hrDay, hrRange, latin, personName, text } from './standard';
interface Props { employee?: string; forOther?: boolean; onDone: () => void; onSent?: () => void; presentation?: 'inline' | 'page'; title?: string; leading?: ReactNode; canSubmit?: () => boolean; onBusyChange?: (busy: boolean) => void }
export function LeaveRequestForm(props: Props) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return <LeaveRequestForActor key={`${actor}:${props.employee ?? 'self'}`} {...props} />;
}
function LeaveRequestForActor({ employee, forOther = Boolean(employee), onDone, onSent, presentation = 'inline', title, leading, canSubmit, onBusyChange }: Props) {
  const language = useStandardLanguage(), ar = language === 'ar', t = (arabic: string, english: string) => ar ? arabic : english, phone = useNarrowScreen(), api = useContext(HrApiContext), form = useStandardForm();
  useAccessStore((state) => state.me);
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  const [key] = useState(requestKey), [type, setType] = useState('annual'), [from, setFrom] = useState(() => addDays(riyadhToday(), 1)), [to, setTo] = useState(''), [event, setEvent] = useState(''), [reason, setReason] = useState('');
  const [file, setFile] = useState<{ id: string; name: string } | null>(null), [removed, setRemoved] = useState<{ id: string; name: string } | null>(null), [check, setCheck] = useState<LeaveCheck | null>(null), [checking, setChecking] = useState(false), [previewFailure, setPreviewFailure] = useState<{ message: string; attempt: number } | null>(null), [acknowledged, setAcknowledged] = useState(false), [recovered, setRecovered] = useState<Row | null>(null);
  const permission = () => forOther ? hrMay('hr.leave.validate') : hrMay('hr.leave.request');
  const allowed = () => !acknowledged && permission() && (!forOther || !!employee) && (canSubmit?.() ?? true);
  const command = useHrPageCommand(allowed), types = useHrPageRead((client) => client.leaveTypes(), 'leave-types', permission());
  const active = (types.data ?? []).filter((entry) => entry.active), chosen = types.data?.find((entry) => entry.key === type), needsEvent = !!(chosen?.rules as Row | undefined)?.event_required;
  const medical = chosen?.pay === 'tiered' || ['sick', 'maternity'].includes(String(chosen?.key ?? ''));
  const mounted = useRef(true), ticket = useRef(0), latest = useRef({ actor, type, from, to, event, allowed }); latest.current = { actor, type, from, to, event, allowed };
  const busyCallback = useRef(onBusyChange); busyCallback.current = onBusyChange;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ticket.current++; }; }, []);
  useLayoutEffect(() => { busyCallback.current?.(command.busy); return () => busyCallback.current?.(false); }, [command.busy]);
  const invalidate = () => { ticket.current++; setCheck(null); setChecking(false); setPreviewFailure(null); };
  const preview = async () => {
    if (command.busy || !allowed() || !form.check()) return false;
    const start = latest.current, request = ++ticket.current; setChecking(true);
    const current = () => mounted.current && request === ticket.current && latest.current.actor === start.actor && latest.current.allowed() && (['type', 'from', 'to', 'event'] as const).every((field) => latest.current[field] === start[field]);
    try { const result = await api.leavePreview(employee ?? null, type, from || null, to || null, event || null); if (!current()) return false; setCheck(result); setPreviewFailure(null); if (!start.to) setTo(result.ends_on); return true; }
    catch (error) { if (current()) { setCheck(null); setPreviewFailure((old) => ({ message: hrPageError(error, ar), attempt: (old?.attempt ?? 0) + 1 })); } return false; }
    finally { if (mounted.current && request === ticket.current && latest.current.actor === start.actor) setChecking(false); }
  };
  const send = async () => {
    if (!allowed() || !types.data || !active.some((entry) => entry.key === type) || !form.check()) return false;
    return command.run(() => api.leaveAction('request', { employee_id: employee ?? null, type, starts_on: from || null, ends_on: to || null, event_date: event || null, reason: reason || null, file_id: file?.id ?? null, request_key: key }), (result) => { setAcknowledged(true); setRemoved(null); onSent?.(); if (result.repeated === true) setRecovered(result); else onDone(); });
  };
  const disabled = command.busy || !allowed();
  const disabledReason = !permission() ? t('تحتاج صلاحية طلب هذه الإجازة.', 'Permission to request this leave is required.') : forOther && !employee ? t('اختر الموظف أولاً.', 'Choose the employee first.') : canSubmit && !canSubmit() ? t('اختر موظفاً متاحاً لهذا الطلب.', 'Choose an employee available for this request.') : !types.data ? t('انتظر تحميل أنواع الإجازة، أو أعد محاولة القراءة.', 'Wait for leave types to load, or retry the read.') : !active.some((entry) => entry.key === type) ? t('اختر نوع إجازة متاحاً.', 'Choose an available leave type.') : acknowledged ? t('أُرسل الطلب بالفعل.', 'This request was already sent.') : undefined;
  const close = () => { if (!command.busy) onDone(); };
  if (recovered) {
    const saved = <div className="hr-form hr-availability-section"><p role="status">{t('استُلمت محاولة سابقة من هذا الطلب؛ لم يُرسل مرة أخرى. هذا هو الطلب المحفوظ.', 'An earlier attempt was received; it was not sent again. This is the saved request.')}</p><p>{personName(recovered.employee && typeof recovered.employee === 'object' ? recovered.employee : undefined, ar)} · {hrRange(recovered.starts_on, recovered.ends_on, language)}</p>{recovered.full === true && !!recovered.reason && <Quoted>{text(recovered.reason)}</Quoted>}<p>{t('راجع الطلب المحفوظ قبل أي طلب آخر؛ لم تُستبدل بياناته بما عدّلته بعد المحاولة السابقة.', 'Review the saved request before another request; its details were not replaced with edits made after the earlier attempt.')}</p>{presentation === 'inline' && <Button tone="quiet" fullWidth={phone} onClick={close}>{t('إغلاق', 'Close')}</Button>}</div>;
    return presentation === 'page' ? <TaskPage title={t('الطلب المحفوظ', 'Saved request')} onClose={close} secondary={{ label: t('إغلاق', 'Close'), onClick: close }}>{saved}</TaskPage> : saved;
  }
  const content = <StandardForm form={form} className="hr-form hr-availability-form" onSubmit={() => { void send(); }}>
    {leading}
    {command.error && <RevealedFailureBanner message={`${command.error} ${t('ما كتبته باقٍ هنا.', 'What you typed is still here.')}`} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(send)} />}
    {previewFailure && <RevealedFailureBanner message={previewFailure.message} attempt={previewFailure.attempt} onClose={() => setPreviewFailure(null)} onRetry={() => hrRetry(preview)} />}
    {types.error && <FailureBanner message={types.error} attempt={types.attempt} onClose={types.closeError} onRetry={types.retry} />}
    <HrChoiceField form={form} label={t('نوع الإجازة', 'Leave type')} options={active.map((entry) => ({ value: String(entry.key), label: text(ar ? entry.name_ar || entry.name_en : entry.name_en || entry.name_ar) || t('نوع إجازة بلا اسم', 'Unnamed leave type') }))} value={types.data ? type : ''} onChange={(next) => { invalidate(); setType(next); setTo(''); setFile(null); setRemoved(null); }} disabled={disabled || !types.data} required />
    {chosen && <p className="hr-note"><Num>{text(ar ? chosen.conditions_ar : chosen.conditions_en)} · {t('المادة', 'Article')} {text(chosen.article)}</Num></p>}
    {needsEvent && <HrCalendarField form={form} label={t('تاريخ المناسبة', 'Date of the event')} value={event} required disabled={disabled} onChange={(value) => { invalidate(); setEvent(value); if (!from || from < value) setFrom(value); setTo(''); }} />}
    <FormRow keepTogether><HrCalendarField form={form} label={t('أول يوم', 'First day')} value={from} required disabled={disabled} onChange={(value) => { invalidate(); setFrom(value); setTo(''); }} /><HrCalendarField form={form} label={t('آخر يوم', 'Last day')} value={to} min={from || undefined} disabled={disabled} onChange={(value) => { invalidate(); setTo(value); }} /></FormRow>
    <TextField label={forOther ? t('السبب (يراه الموظف والموارد البشرية فقط)', 'Reason (only the employee and HR see it)') : t('السبب (يراه أنت والموارد البشرية فقط)', 'Reason (only you and HR see it)')} value={reason} onChange={setReason} maxLength={500} disabled={disabled} />
    <div className="hr-form__row"><Button tone="secondary" disabled={command.busy} busy={checking} disabledReason={disabledReason} onClick={() => { void preview(); }}>{t('احسب الأيام', 'Work out the days')}</Button></div>
    {check && <div className="hr-check" role="status"><p><strong><Num>{hrRange(check.starts_on, check.ends_on, language)}</Num></strong> · <Num>{latin(daysText(check.days, ar))} · {latin(paySplitText(check.pay_split as Record<string, unknown>, ar))}</Num></p>{check.default_ends_on !== check.ends_on && <p><Num>{t('مدة السياسة تنتهي في', 'The policy\'s length ends on')} {hrDay(check.default_ends_on, language)}</Num></p>}{check.balance && <p><Num>{latin(balanceText(check.balance, ar))}</Num></p>}{check.warnings.map((warning) => <p key={warning} className="hr-check__warning">{word(LEAVE_WARNINGS, warning, ar)}</p>)}</div>}
    {file ? <div className="hr-attach__row"><bdi className="hr-attach__name">{file.name}</bdi><Button tone="quiet" disabled={command.busy} onClick={() => { setRemoved(file); setFile(null); }}>{t('إزالة المرفق', 'Remove the attachment')}</Button></div> : <HrFileAttach key={medical ? 'health' : 'document'} label={medical ? t('أرفق التقرير الطبي', 'Attach a medical note') : t('إرفاق مستند', 'Attach a paper')} type={medical ? 'health' : 'document'} disabledReason={disabledReason || (command.busy ? t('انتظر اكتمال الإجراء.', 'Wait for the action to finish.') : undefined)} onUploaded={(id, name) => { if (!mounted.current || !latest.current.allowed()) throw new UserFacingError(t('لا يمكن إرفاق الملف بهذا الطلب الآن.', 'The file cannot be attached to this request now.')); setFile({ id, name }); setRemoved(null); }} />}
    {removed && <UndoBar key={removed.id} message={t('أُزيل المرفق من هذا الطلب.', 'The attachment was removed from this request.')} onUndo={() => { if (!latest.current.allowed() || file) throw new UserFacingError(t('لم يعد التراجع متاحاً لهذا الطلب.', 'Undo is no longer available for this request.')); setFile(removed); setRemoved(null); }} onExpire={() => setRemoved(null)} />}
    {presentation === 'inline' && <div className="hr-form__actions"><Button fullWidth={phone} busy={command.busy} disabledReason={disabledReason} onClick={() => { void send(); }}>{t('إرسال الطلب', 'Send the request')}</Button><Button tone="quiet" fullWidth={phone} disabled={command.busy} onClick={close}>{t('إلغاء', 'Cancel')}</Button></div>}
    <p className="hr-note">{forOther ? t('يعتمد المدير المباشر للموظف التواريخ دون أن يرى السبب أو النوع، ثم تراجعها الموارد البشرية.', 'The employee\'s line manager approves the dates without seeing the reason or type, then HR checks it.') : t('يعتمد مديرك المباشر التواريخ دون أن يرى السبب أو النوع، ثم تراجعها الموارد البشرية.', 'Your line manager approves the dates without seeing the reason or type, then HR checks it.')}</p>
  </StandardForm>;
  return presentation === 'page' ? <TaskPage title={title ?? t('إدخال إجازة لموظف', 'Enter leave for someone')} onClose={close} closeBlocked={command.busy} primary={{ label: t('إرسال الطلب', 'Send the request'), busy: command.busy, disabledReason, onClick: async () => { await send(); } }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: close }}>{content}</TaskPage> : content;
}
