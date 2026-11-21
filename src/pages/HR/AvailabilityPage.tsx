/** Availability never shows why someone is away. Assignment and cover payloads retain the existing HR contract. */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { HrApiContext, requestKey, type Row } from '@/lib/hr/api';
import { COVER_STATUS, word } from '@/lib/hr/labels';
import { addDays, riyadhToday } from '@/lib/hr/format';
import { useAccessStore } from '@/lib/access/useAccess';
import { dateParts } from '@/components/ui/standard/dates';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DataList } from '@/components/ui/standard/DataList';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { number } from '@/components/ui/standard/format';
import { Heading, personName, text, useT } from './parts';
import { hrDay, hrRange } from './standard';
import { HrCalendarField, HrChoiceField, hrMay, hrRetry, useHrPageCommand, useHrPageRead } from './availabilityDesign';
import './availabilityStandard.css';
const rows = (value: unknown): Row[] => Array.isArray(value) ? value as Row[] : [];
function ReadFailure({ read }: { read: ReturnType<typeof useHrPageRead<unknown>> }) { return read.error ? <FailureBanner message={read.error} attempt={read.attempt} onRetry={read.retry} onClose={read.closeError} /> : null; }
export default function AvailabilityPage() { const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`); return <TaskPageBoundary><AvailabilityForActor key={actor} /></TaskPageBoundary>; }
function AvailabilityForActor() {
  useAccessStore((state) => state.me); // Re-render on a grant change; every dispatch also checks fresh state.
  const t = useT(), language = useStandardLanguage(), view = useListState('hr-availability', { extras: ['from'] });
  let from = view.extras.from || riyadhToday();
  try { dateParts(from); if (from < '0100-01-01' || from > '9998-12-04') from = riyadhToday(); } catch { from = riyadhToday(); }
  const to = addDays(from, 27);
  const sees = hrMay('hr.availability.view'), manages = hrMay('hr.assignments.manage');
  const read = useHrPageRead(async (api) => { const result = await api.availability(from, to); if (!Array.isArray(result.people) || !Array.isArray(result.cover)) throw new Error('availability_read_incomplete'); return result; }, `${from}:${to}`, sees);
  return <section className="hr-availability-standard" aria-label={t('التوفر', 'Availability')}>
    <Heading title={t('التوفر', 'Availability')} text={t('من المتاح ومتى، دون ذكر سبب الغياب.', 'Who is free when, never why someone is away.')} onReload={() => { void read.reload(); }} loading={read.loading}>
      <DatePicker label={t('من', 'From')} value={from} onChange={(value) => view.setExtra('from', value || riyadhToday())} allowPast past={false} disabled={!sees} />
    </Heading>
    {!sees && <NoAccessState message={t('لا تملك صلاحية عرض التوفر.', 'You do not have access to availability.')} />}
    {sees && <><ReadFailure read={read} />{read.loading && !read.data && <LoadingShapes variant="list" />}{read.data && <Calendar data={read.data} from={from} to={to} />}
      {read.data && rows(read.data.cover).length > 0 && <CoverSection cover={rows(read.data.cover)} can={!!(read.data.can as Row | undefined)?.cover} people={rows(read.data.people).filter((person) => person.can_cover === true).map((person) => person.employee as Row)} onChanged={read.reload} />}</>}
    {manages && <AssignmentsSection onChanged={read.reload} />}
    <p className="hr-availability-metadata">{hrDay(from, language)} — {hrDay(to, language)}</p>
  </section>;
}
function Calendar({ data, from, to }: { data: Row; from: string; to: string }) {
  const t = useT(), language = useStandardLanguage(), ar = language === 'ar', phone = useNarrowScreen();
  const days = useMemo(() => { const values: string[] = []; for (let day = from; day <= to; day = addDays(day, 1)) values.push(day); return values; }, [from, to]);
  const [selectedDay, setSelectedDay] = useState(from), [inspecting, setInspecting] = useState<string | null>(null);
  const returnAction = useRef('');
  const back = () => { setInspecting(null); requestAnimationFrame(() => { const group = [...document.querySelectorAll<HTMLElement>('.hr-availability-section [role=group]')].find((node) => node.getAttribute('aria-label') === returnAction.current); const action = group?.querySelector<HTMLButtonElement>('button'); if (action) action.focus(); else document.querySelector<HTMLElement>('.hr-availability-section h2')?.focus(); }); };
  useEffect(() => { if (selectedDay < from || selectedDay > to) setSelectedDay(from); }, [from, to, selectedDay]);
  const people = rows(data.people), holidays = new Set((data.holidays as string[] | undefined) ?? []), weekend = new Set(((data.weekend as number[] | undefined) ?? []).map(Number));
  const state = (person: Row, day: string) => {
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay(), isoDow = dow === 0 ? 7 : dow;
    if (rows(person.away).some((away) => String(away.from) <= day && day <= String(away.to))) return { key: 'away', text: t('غائب', 'Away'), letter: t('غ', 'A') };
    if (weekend.has(isoDow) || holidays.has(day)) return { key: 'rest', text: t('راحة أو عطلة', 'Rest day or holiday'), letter: t('ر', 'R') };
    if (rows(person.assignments).some((assignment) => String(assignment.from_date) <= day && (!assignment.to_date || day <= String(assignment.to_date)))) return { key: 'project', text: t('على مشروع', 'On a project'), letter: t('م', 'P') };
    return { key: 'free', text: t('متاح', 'Free'), letter: '' };
  };
  const inspected = people.find((person) => String((person.employee as Row).id) === inspecting);
  if (inspected) return <TaskPage title={personName(inspected.employee as Row, ar)} onClose={back} secondary={{ label: t('العودة للتوفر', 'Back to availability'), onClick: back }}>
    <p>{t('التوفر لكل يوم، دون سبب الغياب.', 'Availability for each day, without absence reasons.')}</p><dl className="hr-availability-days">{days.map((day) => <div key={day}><dt>{hrDay(day, language)}</dt><dd>{state(inspected, day).text}</dd></div>)}</dl>
  </TaskPage>;
  if (!people.length) return <EmptyState message={t('لا يوجد موظفون في هذا العرض.', 'No one in this view.')} />;
  return <section className="hr-availability-section" aria-label={t('جدول التوفر', 'Availability schedule')}>
    <h2 tabIndex={-1}>{hrRange(from, to, language)}</h2>
    {phone ? <><DatePicker label={t('اليوم المعروض', 'Day to inspect')} value={selectedDay} onChange={setSelectedDay} min={from} max={to} allowPast past={false} />
      <DataList rows={people.map((person) => ({ id: String((person.employee as Row).id), person }))} columns={[
        { key: 'employee', label: t('الموظف', 'Employee'), kind: 'text', primary: true, phone: 'title', value: ({ person }) => personName(person.employee as Row, ar) },
        { key: 'day', label: t('التاريخ', 'Date'), kind: 'text', phone: 'fact', value: () => hrDay(selectedDay, language) },
        { key: 'state', label: t('التوفر', 'Availability'), kind: 'status', phone: 'chip', value: ({ person }) => ({ label: state(person, selectedDay).text, tone: state(person, selectedDay).key === 'rest' ? 'quiet' as const : 'sand' as const }) },
      ]} rowActions={({ id }) => [{ key: 'schedule', label: t('عرض جدول 28 يوماً', 'View 28-day schedule'), onClick: () => { returnAction.current = document.activeElement?.closest('[role=group]')?.getAttribute('aria-label') || ''; setInspecting(id); } }]} />
    </> : <div className="hr-availability-matrix" tabIndex={0} role="region" aria-label={t('جدول 28 يوماً؛ مرّر لعرض بقية الأيام', '28-day schedule; scroll to see the remaining days')}><table><thead><tr><th>{t('الموظف', 'Employee')}</th>{days.map((day) => <th key={day} title={hrDay(day, language)}><bdi dir="ltr">{number(Number(day.slice(8)))}</bdi></th>)}</tr></thead><tbody>{people.map((person) => <tr key={String((person.employee as Row).id)}><th>{personName(person.employee as Row, ar)}</th>{days.map((day) => { const current = state(person, day); return <td key={day} className={`hr-availability-cell--${current.key}`} title={`${hrDay(day, language)} · ${current.text}`} aria-label={`${hrDay(day, language)} · ${current.text}`}>{current.letter || '—'}</td>; })}</tr>)}</tbody></table></div>}
    <p className="hr-availability-metadata">{t('متاح: — · غائب: غ · على مشروع: م · راحة أو عطلة: ر', 'Free: — · Away: A · On a project: P · Rest day or holiday: R')}</p>
  </section>;
}
function CoverSection({ cover, can, people, onChanged }: { cover: Row[]; can: boolean; people: Row[]; onChanged: () => Promise<boolean> }) {
  const t = useT(); return <section className="hr-availability-section"><h2>{t('التغطية', 'Cover')}</h2><ul className="hr-availability-cards">{cover.map((record) => <CoverRow key={String(record.id)} record={record} can={can} people={people} onChanged={onChanged} />)}</ul><p className="hr-availability-metadata">{t('يقرر التغطية المدير المباشر لمن يديرهم، والموارد البشرية للجميع، ولا يقرّر أحد تغطية غيابه هو.', 'Line managers decide cover for the people they manage, and HR for everyone, never for their own absence.')}</p></section>;
}
function CoverRow({ record, can, people, onChanged }: { record: Row; can: boolean; people: Row[]; onChanged: () => Promise<boolean> }) {
  const api = useContext(HrApiContext), t = useT(), language = useStandardLanguage(), ar = language === 'ar', form = useStandardForm();
  const [choice, setChoice] = useState<'accepted' | 'replacement_needed' | null>(null), [cover, setCover] = useState('');
  const allowed = () => can && record.can_decide === true && hrMay('hr.cover.plan'), command = useHrPageCommand(allowed);
  useEffect(() => { if (!allowed()) { setChoice(null); setCover(''); } }, [can, record.can_decide, hrMay('hr.cover.plan')]); // eslint-disable-line react-hooks/exhaustive-deps
  const eligible = people.filter((person) => person.id !== (record.employee as Row).id), assignment = record.assignment as Row;
  const submit = async () => {
    if (!choice || !form.check()) return false;
    if (cover && !eligible.some((person) => person.id === cover)) return false;
    return command.run(() => api.coverDecide(String(record.id), Number(record.version), choice, cover || null, null), async () => { setChoice(null); await onChanged(); });
  };
  return <li className="hr-availability-card" data-cover-row={String(record.id)}><h3>{personName(record.employee as Row, ar)}</h3><p>{t('غائب', 'Away')} · {hrRange(record.from, record.to, language)}</p><p>{text((assignment.project as Row | null)?.name ?? (assignment.building as Row | null)?.name)} · {text(assignment.role)}</p><StatusChip tone={record.status === 'accepted' ? 'success' : 'sand'}>{word(COVER_STATUS, String(record.status), ar)}</StatusChip>{!!record.cover_employee && <p>{t('يغطيه', 'Covered by')} {personName(record.cover_employee as Row, ar)}</p>}
    {allowed() && <div className="hr-availability-actions"><Button tone="secondary" onClick={() => setChoice('accepted')}>{t('التغطية مؤكدة', 'Cover in place')}</Button><Button tone="secondary" onClick={() => setChoice('replacement_needed')}>{t('يحتاج بديلاً', 'Replacement needed')}</Button></div>}
    {can && record.can_decide !== true && <p className="hr-availability-metadata">{t('يقرّر التغطية لهذا الغياب شخص آخر.', 'Someone else decides cover for this absence.')}</p>}
    <Overlay open={!!choice} title={choice === 'accepted' ? t('التغطية مؤكدة', 'Cover in place') : t('يحتاج بديلاً', 'Replacement needed')} closeBlocked={command.busy} onClose={() => { if (!command.busy) setChoice(null); }} primary={{ label: t('حفظ قرار التغطية', 'Save cover decision'), busy: command.busy, disabledReason: allowed() ? undefined : t('يقرّر التغطية لهذا الغياب شخص آخر.', 'Someone else decides cover for this absence.'), onClick: async () => { await submit(); } }} secondary={{ label: t('إغلاق', 'Close'), onClick: () => { if (!command.busy) setChoice(null); } }}>
      <StandardForm form={form} className="hr-availability-form" onSubmit={() => { void submit(); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(submit)} />}
        {choice === 'accepted' && <HrChoiceField form={form} label={t('من يغطي (اختياري)', 'Who covers (optional)')} value={cover} onChange={setCover} disabled={command.busy || !allowed()} options={[{ value: '', label: '—' }, ...eligible.map((person) => ({ value: String(person.id), label: personName(person, ar) }))]} />}
      </StandardForm>
    </Overlay>
  </li>;
}
function AssignmentsSection({ onChanged }: { onChanged: () => Promise<boolean> }) {
  const api = useContext(HrApiContext), t = useT(), language = useStandardLanguage(), ar = language === 'ar', phone = useNarrowScreen(), form = useStandardForm();
  const [added, setAdded] = useState(false), [ended, setEnded] = useState(false), [adding, setAdding] = useState(false), [closing, setClosing] = useState<{ id: string; action: 'end' | 'cancel' } | null>(null), [reason, setReason] = useState('');
  const read = useHrPageRead((client) => client.assignments({ include_ended: ended }), `assignments:${ended}`, hrMay('hr.assignments.manage'));
  const target = read.data?.assignments.find((record) => record.id === closing?.id), allowed = () => hrMay('hr.assignments.manage') && target?.status === 'active', command = useHrPageCommand(allowed);
  useEffect(() => { if (!added) return; const timer = setTimeout(() => setAdded(false), 2000); return () => clearTimeout(timer); }, [added]);
  const after = async () => { await read.reload(); await onChanged(); };
  const closeAssignment = async () => { if (!closing || !target || !form.check()) return false; return command.run(() => api.assignmentAction(closing.action, { id: target.id, version: target.version, reason: reason.trim(), to_date: riyadhToday() }), async () => { setClosing(null); setReason(''); await after(); }); };
  const add = <Button fullWidth={phone} result={added ? 'saved' : undefined} onClick={() => setAdding(true)}>{t('تعيين', 'Assignment')}</Button>;
  return <section className="hr-availability-section"><div className="hr-availability-heading"><h2>{t('التعيينات على المشاريع', 'Project assignments')}</h2>{!phone && add}</div><Tick label={t('مع المنتهية', 'Include ended')} checked={ended} onChange={setEnded} /><ReadFailure read={read} />{read.loading && !read.data && <LoadingShapes variant="cards" />}
    {read.data?.assignments.length === 0 && <EmptyState message={t('لا تعيينات.', 'No assignments.')} />}
    {!!read.data?.assignments.length && <DataList rows={read.data.assignments.map((record): Row & { id: string } => ({ ...record, id: String(record.id) }))} columns={[
      { key: 'employee', label: t('الموظف', 'Employee'), kind: 'text', primary: true, phone: 'title', value: (record) => personName(record.employee as Row, ar) },
      { key: 'place', label: t('المشروع أو المبنى', 'Project or building'), kind: 'text', phone: 'fact', value: (record) => text((record.project as Row | null)?.name ?? (record.building as Row | null)?.name) },
      { key: 'role', label: t('الدور', 'Role'), kind: 'text', phone: 'fact', value: (record) => text(record.role) },
      { key: 'dates', label: t('المدة', 'Dates'), kind: 'text', phone: 'fact', value: (record) => hrRange(record.from_date, record.to_date, language, t('مفتوح', 'open')) },
      { key: 'status', label: t('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (record) => ({ label: record.status === 'active' ? t('ساري', 'Active') : record.status === 'ended' ? t('انتهى', 'Ended') : t('ملغى', 'Cancelled'), tone: 'quiet' }) },
    ]} rowActions={(record) => record.status === 'active' && hrMay('hr.assignments.manage') ? [{ key: 'end', label: t('إنهاء', 'End'), onClick: () => { setReason(''); setClosing({ id: record.id, action: 'end' }); } }, { key: 'cancel', label: t('إلغاء (خطأ)', 'Cancel (a mistake)'), onClick: () => { setReason(''); setClosing({ id: record.id, action: 'cancel' }); } }] : []} />}
    <p className="hr-availability-metadata">{t('يبقى تاريخ كل تعيين محفوظاً، ولا يمنح التعيين أي صلاحية على المشروع.', 'Every assignment\'s dates stay on record, and an assignment grants no access to the project.')} {hrDay(riyadhToday(), language)}</p>
    {phone && <><div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} /><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{add}</div></div></>}
    <AssignmentEditor open={adding} onClose={() => setAdding(false)} onAcknowledged={() => setAdded(true)} onChanged={after} />
    <Overlay open={!!closing && !!target} title={closing?.action === 'end' ? t('إنهاء التعيين', 'End assignment') : t('إلغاء التعيين', 'Cancel assignment')} closeBlocked={command.busy} onClose={() => { if (!command.busy) setClosing(null); }} primary={{ label: closing?.action === 'end' ? t('إنهاء التعيين', 'End assignment') : t('إلغاء التعيين', 'Cancel assignment'), tone: 'danger', busy: command.busy, disabledReason: allowed() ? undefined : t('هذا الإجراء غير متاح الآن.', 'This action is not available now.'), onClick: async () => { await closeAssignment(); } }} secondary={{ label: t('تراجع', 'Back'), initialFocus: true, onClick: () => { if (!command.busy) setClosing(null); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void closeAssignment(); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(closeAssignment)} />}<p>{closing?.action === 'end' ? t('ينتهي التعيين اليوم، وتبقى تواريخه في السجل.', 'The assignment ends today; its dates remain on record.') : t('يُلغى التعيين مع تسجيل السبب، وتبقى تواريخه في السجل.', 'The assignment is cancelled with its reason; its dates remain on record.')}</p><TextField label={closing?.action === 'end' ? t('سبب الإنهاء (ينتهي اليوم)', 'Why does it end (today)?') : t('سبب الإلغاء', 'Why is it cancelled?')} required maxLength={500} value={reason} onChange={setReason} disabled={command.busy || !allowed()} /></StandardForm></Overlay>
  </section>;
}
function AssignmentEditor({ open, onClose, onAcknowledged, onChanged }: { open: boolean; onClose: () => void; onAcknowledged: () => void; onChanged: () => Promise<void> }) {
  const api = useContext(HrApiContext), t = useT(), ar = useStandardLanguage() === 'ar', form = useStandardForm(), allowed = () => hrMay('hr.assignments.manage'), command = useHrPageCommand(allowed);
  const places = useHrPageRead((client) => client.places(), 'assignment-places', open && allowed()), people = useHrPageRead((client) => client.people({}), 'assignment-people', open && allowed());
  const initial = () => ({ employee_id: '', project_id: '', building_id: '', role: '', from_date: riyadhToday(), to_date: '', note: '' });
  const [value, setValue] = useState(initial), [key, setKey] = useState(requestKey);
  const set = (field: keyof typeof value, next: string) => setValue((old) => ({ ...old, [field]: next }));
  const eligible = (people.data?.people ?? []).filter((person) => person.status !== 'left');
  const save = async () => {
    if (!form.check() || !eligible.some((person) => person.id === value.employee_id) || value.project_id && !places.data?.projects.some((project) => project.id === value.project_id) || value.building_id && !places.data?.buildings.some((building) => building.id === value.building_id)) return false;
    return command.run(() => api.assignmentAction('save', { ...value, project_id: value.project_id || null, building_id: value.building_id || null, to_date: value.to_date || null, note: value.note || null, request_key: key }), async () => { setValue(initial()); setKey(requestKey()); onAcknowledged(); onClose(); await onChanged(); });
  };
  return <Overlay open={open} title={t('تعيين', 'Assignment')} closeBlocked={command.busy} onClose={() => { if (!command.busy) onClose(); }} primary={{ label: t('حفظ', 'Save assignment'), busy: command.busy, disabledReason: !allowed() ? t('تحتاج صلاحية إدارة التعيينات.', 'Assignment management permission is required.') : !people.data || !places.data ? t('انتظر تحميل الموظفين والأماكن، أو أعد محاولة القراءة.', 'Wait for employees and places to load, or retry the read.') : undefined, onClick: async () => { await save(); } }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!command.busy) onClose(); } }}><StandardForm form={form} className="hr-availability-form" onSubmit={() => { void save(); }}>{command.error && <RevealedFailureBanner message={command.error} attempt={command.attempt} onClose={command.closeError} onRetry={() => hrRetry(save)} />}<ReadFailure read={people} /><ReadFailure read={places} />
    <HrChoiceField form={form} label={t('الموظف', 'Employee')} required disabled={command.busy || !allowed() || !people.data} value={value.employee_id} onChange={(next) => set('employee_id', next)} options={[{ value: '', label: '—' }, ...eligible.map((person) => ({ value: person.id, label: `${personName(person, ar)} · ⁦${person.employee_number}⁩` }))]} />
    <HrChoiceField form={form} label={t('المشروع', 'Project')} disabled={command.busy || !allowed() || !places.data} value={value.project_id} onChange={(next) => set('project_id', next)} options={[{ value: '', label: '—' }, ...(places.data?.projects ?? []).map((project) => ({ value: project.id, label: project.name || t('مشروع بلا اسم', 'Unnamed project') }))]} />
    <HrChoiceField form={form} label={t('المبنى', 'Building')} disabled={command.busy || !allowed() || !places.data} value={value.building_id} onChange={(next) => set('building_id', next)} options={[{ value: '', label: '—' }, ...(places.data?.buildings ?? []).map((building) => ({ value: building.id, label: (ar ? building.name : building.name_en ?? building.name) || t('مبنى بلا اسم', 'Unnamed building') }))]} />
    <TextField label={t('الدور', 'Role')} value={value.role} onChange={(next) => set('role', next)} required disabled={command.busy || !allowed()} />
    <HrCalendarField form={form} label={t('من', 'From')} value={value.from_date} onChange={(next) => set('from_date', next)} required disabled={command.busy || !allowed()} />
    <HrCalendarField form={form} label={t('إلى (اختياري)', 'To (optional)')} value={value.to_date} onChange={(next) => set('to_date', next)} min={value.from_date} disabled={command.busy || !allowed()} />
  </StandardForm></Overlay>;
}
