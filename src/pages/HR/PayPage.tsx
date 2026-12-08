/** Frozen payroll inputs and original CSV bytes. Pay itself remains outside the app. */
import { useContext, useEffect, useRef, useState } from 'react';
import { HrApiContext, requestKey, type Pack, type Row } from '@/lib/hr/api';
import { PACK_KIND, PACK_STATUS, word } from '@/lib/hr/labels';
import { minutesText, moneyText, monthText, previousMonth, riyadhMonth } from '@/lib/hr/format';
import { packCsv, packFileName } from '@/lib/hr/packExport';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { MonthPicker } from '@/components/ui/standard/MonthPicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { confirmedHrRefusal, HrChoiceField, hrMay, hrRetry, useHrIntent, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import { Facts, HrFileLink, OwnersLine, Quoted, hrMoment, hrRange, latin, personName, text } from './standard';
import { useT } from './parts';
import './availabilityStandard.css';
const mayRead = () => hrMay('hr.paypacks.prepare') || hrMay('hr.paypacks.receive');
export default function PayPage() {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`), access = useAccessStore((state) => state.me);
  const authority = JSON.stringify([access?.user_id, access?.is_owner, access?.workspaces.filter((workspace) => workspace.kind === 'hr').map((workspace) => [workspace.id, workspace.member, workspace.permissions])]);
  return <TaskPageBoundary><PayForActor key={`${actor}:${authority}`} /></TaskPageBoundary>;
}
function PayForActor() {
  const t = useT(), ar = useStandardLanguage() === 'ar', phone = useNarrowScreen(), list = useListState('hr-pay', { pageSize: 25 });
  const read = useHrPageRead((api) => api.packs(), 'packs', mayRead()), [selected, setSelected] = useState<string | null>(null), [freezing, setFreezing] = useState(false), [freezeReceipt, setFreezeReceipt] = useState<Pack | null>(null);
  const canFreeze = read.data?.can.prepare === true && hrMay('hr.paypacks.prepare') && !read.error && !read.loading;
  const back = () => { const id = selected; setSelected(null); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(id ?? '')}"]`)?.focus()); };
  if (selected && mayRead()) return <PackDetail id={selected} freezeReceipt={freezeReceipt} onClose={back} onChanged={read.reload} />;
  const action = canFreeze && <Button fullWidth={phone} onClick={() => setFreezing(true)}>{t('تجميد وتصدير', 'Freeze and export')}</Button>;
  return <section className="hr-availability-standard" aria-label={t('مدخلات الرواتب', 'Pay inputs')}><PageTop title={t('مدخلات الرواتب', 'Pay inputs')} count={read.data?.packs.length} phone={phone} action={action} help={{topic:t('مدخلات الرواتب', 'Pay inputs'),content:<p>{t('حزمة مجمّدة لكل شهر يستلمها مراجع الرواتب؛ يُحسب الراتب نفسه خارج التطبيق.', 'A frozen pack per month that the payroll reviewer receives; pay itself is worked out outside the app.')}</p>}} />
    <div className="hr-availability-actions"><Button tone="quiet" busy={read.loading} onClick={() => { void read.reload(); }}>{t('تحديث', 'Refresh')}</Button></div>
    {!mayRead() && <NoAccessState />}{read.error && <FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry} />}{read.loading && !read.data && <LoadingShapes variant="list" />}
    {read.data && <DataList rows={read.data.packs} sort={list.sort} onSortChange={list.setSort} limit={list.limit} onLimitChange={list.setLimit} columns={[
      { key: 'period', label: t('الشهر', 'Month'), kind: 'text', primary: true, phone: 'title', value: (pack) => `${latin(monthText(pack.period, ar))} · ${t('المراجعة', 'revision')} ${pack.revision}` },
      { key: 'kind', label: t('النوع', 'Kind'), kind: 'text', phone: 'fact', value: (pack) => word(PACK_KIND, pack.kind, ar) },
      { key: 'row_count', label: t('الأسطر', 'Rows'), kind: 'number', phone: 'fact', value: (pack) => pack.row_count },
      { key: 'waiting', label: t('بنود تنتظر', 'Items waiting'), kind: 'text', phone: 'fact', value: (pack) => pack.warnings.includes('items_waiting') ? t('فيها بنود لم يُبت فيها', 'Has undecided items') : '—' },
      { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (pack) => ({ label: word(PACK_STATUS, pack.status, ar), tone: pack.status === 'accepted' ? 'success' : pack.status === 'frozen' ? 'sand' : 'quiet' }) },
    ]} onOpen={(pack) => { setFreezeReceipt(null); setSelected(pack.id); }} empty={{ text: t('لم تُجمَّد أي حزمة بعد.', 'No pack has been frozen yet.') }} />}
    <OwnersLine />
    {freezing && <FreezePack open allowed={() => canFreeze && hrMay('hr.paypacks.prepare')} onClose={() => setFreezing(false)} onDone={async (pack) => { setFreezing(false); setFreezeReceipt(pack); setSelected(pack.id); await read.reload(); }} />}
    {phone && action && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{action}</div></div></>}
  </section>;
}
/** Resume the acknowledged phase, keeping the file id through a refused/lost export-link response. */
function usePackExport() {
  const api = useContext(HrApiContext), ar = useStandardLanguage() === 'ar', actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`), mounted = useRef(true), files = useRef(new Map<string, { id: string; sha: string }>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && actor === `${useAppStore.getState().currentUserId}:${useAppStore.getState().authUid ?? ''}` && hrMay('hr.paypacks.prepare');
  return async (id: string, keepExisting = false) => {
    const full = await api.pack(id), saved = files.current.get(id);
    if (!current()) throw new UserFacingError(ar ? 'لم يعد التصدير متاحاً لهذا الحساب.' : 'Export is no longer available for this account.');
    if (keepExisting && full.export_file_id || saved && full.export_file_id === saved.id) return full;
    if (!full.can.export || full.status !== 'frozen') throw new UserFacingError(ar ? 'لا يمكن تصدير هذه الحزمة الآن؛ حدّث قراءتها.' : 'This pack cannot be exported now; refresh its read.');
    let file = saved?.sha === full.rows_sha256 ? saved.id : null;
    if (!file) { file = await api.upload(new File([packCsv(full, ar)], packFileName(full), { type: 'text/csv' }), 'pack'); if (!current()) throw new UserFacingError(ar ? 'لم يعد ربط الملف متاحاً لهذا الحساب.' : 'Linking the file is no longer available for this account.'); files.current.set(id, { id: file, sha: full.rows_sha256 }); }
    return api.packExport(id, file);
  };
}
function FreezePack({ open, allowed, onClose, onDone }: { open: boolean; allowed: () => boolean; onClose: () => void; onDone: (pack: Pack) => Promise<void> }) {
  const t = useT(), api = useContext(HrApiContext), form = useStandardForm(), command = useHrPageCommand(allowed), exportPack = usePackExport();
  const [period, setPeriod] = useState(previousMonth(riyadhMonth())), [key] = useState(requestKey), [attempted, setAttempted] = useState(false), [frozen, setFrozen] = useState<Pack | null>(null), frozenRef = useRef<Pack | null>(null), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = async () => { if (!form.check() || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(period) || period > riyadhMonth()) return false; setAttempted(true); return command.run(async () => {
    let pack = frozenRef.current;
    if (!pack) { pack = await api.packFreeze(period, key); if (!mounted.current || !hrMay('hr.paypacks.prepare')) throw new UserFacingError(t('تغيّر الوصول؛ أعد قراءة الحزمة قبل المتابعة.', 'Access changed; reread the pack before continuing.')); frozenRef.current = pack; setFrozen(pack); }
    if (pack.status === 'frozen' && !pack.export_file_id) await exportPack(pack.id, true);
    return pack;
  }, async (pack) => { await onDone(pack); }); };
  return <Overlay open={open} title={t('تجميد وتصدير', 'Freeze and export')} closeBlocked={command.busy} onClose={() => { if (!command.busy) onClose(); }} primary={{ label: frozen ? t('إكمال التصدير', 'Finish export') : t('تجميد وتصدير', 'Freeze and export'), busy: command.busy, disabledReason: allowed() ? undefined : t('تحتاج صلاحية إعداد حزم الرواتب.', 'Preparing pay packs requires permission.'), onClick: async () => { await run(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) onClose(); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void run(); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(run)} />}<MonthPicker label={t('الشهر', 'Month')} value={period} max={riyadhMonth()} onChange={setPeriod} disabled={command.busy || attempted} />{frozen && <p role="status">{frozen.nothing_changed ? t('لا شيء تغيّر منذ آخر حزمة مستلمة لهذا الشهر.', 'Nothing changed since the last received pack of this month.') : frozen.repeated ? t('لم يتغير شيء: هذه المراجعة نفسها.', 'Nothing changed: this is the same revision.') : t('جُمّدت الحزمة. يكمل التصدير دون تجميد شهر آخر.', 'The pack is frozen. Export continues without freezing another month.')}</p>}<p>{t('تحمل الحزمة الراتب والبدلات وأيام الإجازة حسب الأجر والساعات المعتمدة، دون الحساب البنكي أو الهوية.', 'The pack carries salary and allowances, leave days by pay and approved hours, never bank or ID details.')}</p><p>{t('تُحفظ نسخة مجمّدة لهذا الشهر وملفها؛ يحسب الراتب خارج التطبيق ويراجعها زميل آخر.', 'This stores a frozen revision for the month and its file; pay is calculated outside the app and another colleague reviews it.')}</p></StandardForm></Overlay>;
}
function PackDetail({ id, freezeReceipt, onClose, onChanged }: { id: string; freezeReceipt?: Pack | null; onClose: () => void; onChanged: () => Promise<boolean> }) {
  const t = useT(), language = useStandardLanguage(), ar = language === 'ar', read = useHrPageRead((api) => api.pack(id), `pack:${id}`, mayRead()), [employeeId, setEmployeeId] = useState<string | null>(null);
  const pack = read.data, rows = (pack?.rows ?? []).map((row): Row & { id: string } => ({ ...row, id: String(row.employee_id) })), employee = rows.find((row) => row.id === employeeId);
  const backToPack = () => { const selected = employeeId; setEmployeeId(null); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(selected ?? '')}"]`)?.focus()); };
  const waiting = (row: Row) => { const w = (row.waiting ?? {}) as Row; return Number(w.leave ?? 0) + Number(w.time ?? 0) + Number(w.corrections ?? 0); };
  if (employee) return <TaskPage title={personName(employee, ar)} onClose={backToPack} secondary={{ label: t('العودة للحزمة', 'Back to pack'), onClick: backToPack }}><Facts items={[
    { label: t('رقم الموظف', 'Employee number'), value: text(employee.employee_number) }, { label: t('الفترة', 'Period'), value: employee.from ? hrRange(employee.from, employee.to, language) : '—' },
    { label: t('الراتب', 'Salary'), value: latin(moneyText(text(employee.basic_salary), ar)) }, { label: t('البدلات', 'Allowances'), value: latin(moneyText(text(employee.allowances_total), ar)) },
    ...[['annual_leave_days','سنوية','Annual'],['paid_leave_days','بأجر','Paid'],['three_quarter_pay_days','¾ أجر','¾ pay'],['unpaid_days','بدون أجر','Unpaid']].map(([key, arabic, english]) => ({ label: t(arabic!, english!), value: latin(text(employee[key!] ?? 0)) })),
    { label: t('ساعات', 'Hours'), value: latin(minutesText(Number(employee.worked_minutes ?? 0), ar)) }, { label: t('إضافي', 'Overtime'), value: latin(minutesText(Number(employee.overtime_minutes ?? 0), ar)) }, { label: t('ينتظر', 'Waiting'), value: String(waiting(employee)) },
    { label: t('التغيير', 'Change'), value: employee.removed ? t('أُزيل', 'Removed') : employee.previous ? t('تغيّر', 'Changed') : '—' }, { label: t('آخر شهر', 'Final month'), value: employee.final ? t('نعم', 'Yes') : t('لا', 'No') },
  ]} /></TaskPage>;
  return <TaskPage title={pack ? `${latin(monthText(pack.period, ar))} · ${t('المراجعة', 'revision')} ${pack.revision}` : t('الحزمة', 'Pack')} onClose={onClose} secondary={{ label: t('العودة للحزم', 'Back to packs'), onClick: onClose }}><div className="hr-availability-section">{read.error && <FailureBanner message={read.error} attempt={read.attempt} onClose={read.closeError} onRetry={read.retry} />}{read.loading && !pack && <LoadingShapes variant="record-body" />}
    {pack && <>{freezeReceipt?.id === pack.id && (freezeReceipt.nothing_changed || freezeReceipt.repeated) && <p role="status">{freezeReceipt.nothing_changed ? t('لا شيء تغيّر منذ آخر حزمة مستلمة لهذا الشهر.', 'Nothing changed since the last received pack of this month.') : t('لم يتغير شيء: هذه المراجعة نفسها.', 'Nothing changed: this is the same revision.')}</p>}<StatusChip tone={pack.status === 'accepted' ? 'success' : 'sand'}>{word(PACK_STATUS, pack.status, ar)}</StatusChip><Facts items={[
      { label: t('جمّدها', 'Frozen by'), value: `${personName(pack.frozen_by, ar)} · ${hrMoment(pack.frozen_at, language)}` },
      { label: t('النوع', 'Kind'), value: word(PACK_KIND, pack.kind, ar) }, { label: t('تسوية للمراجعة', 'Adjusts revision'), value: pack.adjusts ? String(pack.adjusts.revision) : '—' },
      { label: t('الموظفون', 'People'), value: String(pack.totals.people ?? 0) }, { label: t('منضمون', 'Joined'), value: String(pack.totals.joined ?? 0) }, { label: t('مغادرون', 'Leaving'), value: String(pack.totals.leaving ?? 0) },
      { label: t('استلمها', 'Received by'), value: pack.received_by ? `${personName(pack.received_by, ar)} · ${hrMoment(pack.received_at, language)}` : '—' }, { label: t('مرجع الرواتب', 'Payroll reference'), value: pack.receipt_reference || '—' },
    ]} />{pack.receipt_note && <Quoted>{pack.receipt_note}</Quoted>}{pack.warnings.includes('items_waiting') && <p>{t('فيها بنود لم يُبت فيها', 'Has undecided items')}</p>}
    {pack.export_file_id ? <HrFileLink fileId={pack.export_file_id} name={pack.export_name ?? packFileName(pack)} /> : <p>{t('لا ملف تصدير بعد.', 'No export yet.')}</p>}
    <ExportPack key={`${pack.id}:${pack.version}:export`} pack={pack} ready={!read.error && !read.loading} onChanged={async () => { await read.reload(); await onChanged(); }} />
    <DataList rows={rows} quietRow={(row) => Boolean(row.removed)} columns={[
      { key: 'name', label: t('الموظف', 'Employee'), kind: 'text', primary: true, phone: 'title', value: (row) => `${personName(row, ar)} · ${text(row.employee_number)}` },
      { key: 'salary', label: t('الراتب', 'Salary'), kind: 'money', phone: 'fact', value: (row) => row.basic_salary, render: (row) => latin(moneyText(text(row.basic_salary), ar)) },
      { key: 'hours', label: t('ساعات', 'Hours'), kind: 'text', phone: 'fact', value: (row) => latin(minutesText(Number(row.worked_minutes ?? 0), ar)) },
      { key: 'waiting', label: t('ينتظر', 'Waiting'), kind: 'number', phone: 'fact', value: waiting },
      { key: 'change', label: t('التغيير', 'Change'), kind: 'status', phone: 'chip', value: (row) => ({ label: row.removed ? t('أُزيل', 'Removed') : row.previous ? t('تغيّر', 'Changed') : row.final ? t('آخر شهر', 'Final month') : '—', tone: row.previous ? 'sand' : 'quiet' }) },
    ]} onOpen={(row) => setEmployeeId(row.id)} />
    <ReceivePack key={`${pack.id}:${pack.version}:receipt`} pack={pack} ready={!read.error && !read.loading} onChanged={async () => { await read.reload(); await onChanged(); }} onReread={read.retry} />
    <OwnersLine /></>}
  </div></TaskPage>;
}
function ExportPack({ pack, ready, onChanged }: { pack: Pack; ready: boolean; onChanged: () => Promise<void> }) {
  const t = useT(), allowed = () => ready && pack.can.export && hrMay('hr.paypacks.prepare'), command = useHrPageCommand(allowed), exportPack = usePackExport();
  const run = () => command.run(() => exportPack(pack.id), onChanged);
  if (!pack.can.export || !hrMay('hr.paypacks.prepare')) return null;
  return <div className="hr-availability-section"><Button tone="secondary" busy={command.busy} result={command.saved ? 'saved' : undefined} disabledReason={allowed() ? undefined : t('حدّث القراءة قبل التصدير.', 'Refresh the read before exporting.')} onClick={() => { void run(); }}>{pack.export_file_id ? t('إعادة بناء التصدير', 'Build the export again') : t('بناء التصدير', 'Build the export')}</Button>{command.error && <FailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(run)} />}</div>;
}
function ReceivePack({ pack, ready, onChanged, onReread }: { pack: Pack; ready: boolean; onChanged: () => Promise<void>; onReread: () => Promise<void> }) {
  const t = useT(), phone = useNarrowScreen(), api = useContext(HrApiContext), form = useStandardForm(), command = useHrIntent(), [open, setOpen] = useState(false), [outcome, setOutcome] = useState<'accepted' | 'rejected'>('accepted'), [reference, setReference] = useState(''), [note, setNote] = useState(''), [uncertain, setUncertain] = useState(false);
  const eligible = pack.can.receive && hrMay('hr.paypacks.receive'), allowed = () => eligible && ready && !uncertain && !command.acknowledged(`${pack.id}:${pack.version}:receipt`);
  const run = async () => { if (!form.check()) return false; return command.run({ key: `${pack.id}:${pack.version}:receipt`, allowed, work: async () => { try { return await api.packReceive(pack.id, outcome, reference, note || null); } catch (error) { if (!confirmedHrRefusal(error)) setUncertain(true); throw error; } }, after: async () => { setOpen(false); await onChanged(); } }); };
  const action = eligible && <Button fullWidth={phone} disabledReason={allowed() ? undefined : t('أعد قراءة الحزمة قبل الاستلام.', 'Reread the pack before recording its receipt.')} onClick={() => setOpen(true)}>{t('تسجيل الاستلام', 'Record the receipt')}</Button>;
  return <div className="hr-availability-section">{!phone && action}{!eligible && pack.status === 'frozen' && <p>{t('يسجّل الاستلام مراجع الرواتب، وهو غير من جمّد الحزمة.', 'The payroll reviewer, someone other than who froze it, records the receipt.')}</p>}
    <Overlay open={open && eligible} title={t('تسجيل الاستلام', 'Record the receipt')} closeBlocked={command.busy} onClose={() => { if (!command.busy) setOpen(false); }} primary={{ label: t('تسجيل الاستلام', 'Record the receipt'), busy: command.busy, tone: outcome === 'rejected' ? 'danger' : 'main', disabledReason: allowed() ? undefined : t('أعد قراءة الحزمة قبل قرار آخر.', 'Reread the pack before another decision.'), onClick: async () => { await run(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) setOpen(false); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void run(); }}>{command.error && <RevealedFailureBanner message={uncertain ? t('لم يتأكد الاستلام. إعادة المحاولة تقرأ الحزمة فقط.', 'Receipt was not confirmed. Retry only reads the pack.') : command.error} attempt={command.attempt} onClose={command.closeError} onRetry={uncertain ? onReread : () => hrRetry(run)} />}<HrChoiceField form={form} label={t('الاستلام', 'Receipt')} value={outcome} onChange={(value) => { if (value === 'accepted' || value === 'rejected') setOutcome(value); }} disabled={command.busy || uncertain} options={[{ value: 'accepted', label: t('قبول', 'Accept') }, { value: 'rejected', label: t('رفض', 'Refuse') }]} /><TextField label={t('مرجع الرواتب', 'Payroll reference')} value={reference} onChange={setReference} required maxLength={120} dir="ltr" disabled={command.busy || uncertain} /><TextField label={outcome === 'rejected' ? t('ما الخطأ؟', 'What is wrong?') : t('ملاحظة', 'Note')} value={note} onChange={setNote} required={outcome === 'rejected'} maxLength={1000} disabled={command.busy || uncertain} /><p>{t('تسجل نتيجة مراجعة هذه النسخة المجمدة؛ لا تُحسب الرواتب ولا تُصرف أموال من هنا.', 'This records the review of this frozen revision; it does not calculate or pay salaries.')}</p></StandardForm></Overlay>
    {phone && action && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{action}</div></div></>}
  </div>;
}
