/**
 * HR → «التوفر»: who is free when, for the people the reader sees (hr.availability.view, by
 * scope), never why someone is away; project assignments with dates (hr.assignments.manage), which
 * grant no access to the project; and cover: an approved absence on an assignment asks whether
 * cover is in place or a replacement is needed, decided with hr.cover.plan (line managers for the
 * people they manage, HR for everyone; each row's can_decide).
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { HrApiContext, requestKey, type Row } from '@/lib/hr/api';
import { COVER_STATUS, word } from '@/lib/hr/labels';
import { addDays, dayText, numberText, rangeText, riyadhToday } from '@/lib/hr/format';
import { useHas } from '@/lib/access/useAccess';
import { Empty, Field, Heading, Loading, Pill, ReasonForm, Refusal, Section, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

export default function AvailabilityPage() {
  const t = useT();
  const seesAvailability = useHas('hr', 'hr.availability.view');
  const manages = useHas('hr', 'hr.assignments.manage');
  const [from, setFrom] = useState(riyadhToday());
  const to = addDays(from, 27);
  const { data, error, loading, reload } = useHrLoad((a) => (seesAvailability ? a.availability(from, to) : Promise.resolve(null)), [from, seesAvailability]);
  return <section className="space-y-4" aria-label={t('التوفر', 'Availability')}>
    <Heading title={t('التوفر', 'Availability')} text={t('من المتاح ومتى، دون ذكر سبب الغياب.', 'Who is free when, never why someone is away.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs">{t('من', 'From')}<input type="date" className="form-input text-xs" value={from} onChange={(e) => setFrom(e.target.value || riyadhToday())} /></label>
    </Heading>
    <Refusal text={error} />
    {seesAvailability && !data && !error && <Loading />}
    {data && <Calendar data={data} from={from} to={to} />}
    {data && (data.cover as Row[]).length > 0 && <CoverSection cover={data.cover as Row[]} can={Boolean((data.can as Row).cover)}
      people={(data.people as Row[]).filter((p) => p.can_cover === true).map((p) => p.employee as Row)} onChanged={() => void reload()} />}
    {manages && <AssignmentsSection onChanged={() => void reload()} />}

  </section>;
}

function Calendar({ data, from, to }: { data: Row; from: string; to: string }) {
  const t = useT();
  const isAr = useIsAr();
  const days = useMemo(() => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }, [from, to]);
  const holidays = new Set((data.holidays as string[]) ?? []);
  const weekend = new Set(((data.weekend as number[]) ?? []).map(Number));
  const people = data.people as Row[];
  if (people.length === 0) return <Empty text={t('لا يوجد موظفون في هذا العرض.', 'No one in this view.')} />;
  const isoDow = (d: string) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
  return <Section title={rangeText(from, to, isAr)}>
    <div className="overflow-x-auto">
      <table className="min-w-full border-separate border-spacing-0 text-[11px]">
        <thead><tr><th className="sticky start-0 bg-white p-1 text-start">{t('الموظف', 'Employee')}</th>
          {days.map((d) => <th key={d} title={dayText(d, isAr)} className={`p-0.5 text-center font-normal ${weekend.has(isoDow(d)) || holidays.has(d) ? 'text-charcoal/40' : ''}`}>{numberText(Number(d.slice(8)), isAr)}</th>)}</tr></thead>
        <tbody>{people.map((p) => {
          const away = (p.away as Row[]) ?? [];
          const assigned = (p.assignments as Row[]) ?? [];
          return <tr key={String((p.employee as Row).id)}>
            <th className="sticky start-0 max-w-[140px] truncate bg-white p-1 text-start font-semibold">{personName(p.employee as Row, isAr)}</th>
            {days.map((d) => {
              const off = away.some((a) => String(a.from) <= d && d <= String(a.to));
              const on = assigned.some((a) => String(a.from_date) <= d && (!a.to_date || d <= String(a.to_date)));
              const rest = weekend.has(isoDow(d)) || holidays.has(d);
              // A letter beside the colour, so the grid reads on a phone and without colour: غ/A away, م/P on a project, ر/R rest.
              const state = off ? t('غائب', 'Away') : rest ? t('راحة أو عطلة', 'Rest day or holiday') : on ? t('على مشروع', 'On a project') : t('متاح', 'Free');
              return <td key={d} title={`${dayText(d, isAr)} · ${state}`} aria-label={`${dayText(d, isAr)} · ${state}`}
                className={`h-5 min-w-[18px] border border-white text-center text-[9px] leading-5 text-charcoal/80 ${off ? 'bg-amber-300' : rest ? 'bg-slate-100' : on ? 'bg-[#e9dccf]' : 'bg-emerald-100'}`}>
                {off ? t('غ', 'A') : rest ? t('ر', 'R') : on ? t('م', 'P') : ''}</td>;
            })}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="flex flex-wrap gap-3 text-[11px] text-charcoal/70">
      <span><span className="me-1 inline-block h-3 w-3 bg-emerald-100 align-middle" />{t('متاح (فارغ)', 'Free (blank)')}</span>
      <span><span className="me-1 inline-block h-3 w-3 bg-[#e9dccf] align-middle text-center text-[8px] leading-3">{t('م', 'P')}</span>{t('على مشروع', 'On a project')}</span>
      <span><span className="me-1 inline-block h-3 w-3 bg-amber-300 align-middle text-center text-[8px] leading-3">{t('غ', 'A')}</span>{t('غائب', 'Away')}</span>
      <span><span className="me-1 inline-block h-3 w-3 bg-slate-100 align-middle text-center text-[8px] leading-3">{t('ر', 'R')}</span>{t('راحة أو عطلة', 'Rest day or holiday')}</span>
    </p>
  </Section>;
}

function CoverSection({ cover, can, people, onChanged }: { cover: Row[]; can: boolean; people: Row[]; onChanged: () => void }) {
  const t = useT();
  return <Section title={t('التغطية', 'Cover')}>
    <ul className="space-y-2">{cover.map((c) => <CoverRow key={String(c.id)} c={c} can={can} people={people} onChanged={onChanged} />)}</ul>
    <p className="text-[11px] text-charcoal/60">{t('يقرر التغطية المدير المباشر لمن يديرهم، والموارد البشرية للجميع، ولا يقرّر أحد تغطية غيابه هو.', 'Line managers decide cover for the people they manage, and HR for everyone, never for their own absence.')}</p>

  </Section>;
}

function CoverRow({ c, can, people, onChanged }: { c: Row; can: boolean; people: Row[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [choose, setChoose] = useState<'accepted' | 'replacement_needed' | null>(null);
  const [cover, setCover] = useState('');
  const { busy, error, act } = useAct();
  const a = c.assignment as Row;
  return <li className="min-w-0 space-y-1 rounded-lg border border-[#e3ccb844] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{personName(c.employee as Row, isAr)}</strong>
      <span>{t('غائب', 'Away')} {rangeText(String(c.from), String(c.to), isAr)}</span>
      <span className="text-charcoal/70">{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)} · {text(a.role)}</span>
      <Pill tone={c.status === 'accepted' ? 'good' : 'warn'} text={word(COVER_STATUS, String(c.status), isAr)} />
      {c.cover_employee ? <span>{t('يغطيه', 'Covered by')} {personName(c.cover_employee as Row, isAr)}</span> : null}
    </div>
    {can && c.can_decide === true && <div className="flex flex-wrap gap-2">
      <button type="button" className="app-secondary" onClick={() => setChoose('accepted')}>{t('التغطية مؤكدة', 'Cover in place')}</button>
      <button type="button" className="app-secondary" onClick={() => setChoose('replacement_needed')}>{t('يحتاج بديلاً', 'Replacement needed')}</button>
    </div>}
    {/* A planner who may not decide this row (their own absence, or someone outside their cover reach) is told why no buttons show (R26-U-1). */}
    {can && c.can_decide !== true && <p className="text-[11px] text-charcoal/60">{t('يقرّر التغطية لهذا الغياب شخص آخر.', 'Someone else decides cover for this absence.')}</p>}
    {choose && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
      e.preventDefault(); void act(() => api.coverDecide(String(c.id), Number(c.version), choose, cover || null, null), () => { setChoose(null); onChanged(); });
    }}>
      {choose === 'accepted' && <Field label={t('من يغطي (اختياري)', 'Who covers (optional)')}><select className="form-input text-xs" value={cover} onChange={(e) => setCover(e.target.value)}>
        <option value="">—</option>{people.filter((p) => p.id !== (c.employee as Row).id).map((p) => <option key={String(p.id)} value={String(p.id)}>{personName(p, isAr)}</option>)}</select></Field>}
      <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <button type="button" className="app-secondary" onClick={() => setChoose(null)}>{t('إغلاق', 'Close')}</button>
    </form>}
    <Refusal text={error} />
  </li>;
}

function AssignmentsSection({ onChanged }: { onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [ended, setEnded] = useState(false);
  const { data, error, reload } = useHrLoad((a) => a.assignments({ include_ended: ended }), [ended]);
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState<{ id: string; action: 'end' | 'cancel' } | null>(null);
  const after = async () => { await reload(); onChanged(); };
  return <Section title={t('التعيينات على المشاريع', 'Project assignments')} actions={<span className="flex flex-wrap items-center gap-2">
    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={ended} onChange={(e) => setEnded(e.target.checked)} />{t('مع المنتهية', 'Include ended')}</label>
    <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={13} />{t('تعيين', 'Assignment')}</button></span>}>
    {adding && <AssignmentForm onDone={() => { setAdding(false); void after(); }} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.assignments.length === 0 && <Empty text={t('لا تعيينات.', 'No assignments.')} />}
    <ul className="space-y-1">{data?.assignments.map((a) => <li key={String(a.id)} className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{personName(a.employee as Row, isAr)}</strong>
        <span>{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)} · {text(a.role)}</span>
        <span className="text-charcoal/70">{rangeText(String(a.from_date), text(a.to_date) || t('مفتوح', 'open'), isAr)}</span>
        {a.status !== 'active' && <Pill text={a.status === 'ended' ? t('انتهى', 'Ended') : t('ملغى', 'Cancelled')} />}
        {a.status === 'active' && <><button type="button" className="underline" onClick={() => setClosing({ id: String(a.id), action: 'end' })}>{t('إنهاء', 'End')}</button>
          <button type="button" className="underline" onClick={() => setClosing({ id: String(a.id), action: 'cancel' })}>{t('إلغاء (خطأ)', 'Cancel (a mistake)')}</button></>}
      </div>
      {closing && closing.id === a.id && <ReasonForm label={closing.action === 'end' ? t('سبب الإنهاء (ينتهي اليوم)', 'Why does it end (today)?') : t('سبب الإلغاء', 'Why is it cancelled?')}
        action={closing.action === 'end' ? t('إنهاء', 'End') : t('إلغاء', 'Cancel')} onClose={() => setClosing(null)}
        onSubmit={async (reason) => { await api.assignmentAction(closing.action, { id: a.id, version: a.version, reason, to_date: riyadhToday() }); setClosing(null); await after(); }} />}
    </li>)}</ul>
    <p className="text-[11px] text-charcoal/50">{t('يبقى تاريخ كل تعيين محفوظاً، ولا يمنح التعيين أي صلاحية على المشروع.', 'Every assignment\'s dates stay on record, and an assignment grants no access to the project.')} {dayText(riyadhToday(), isAr)}</p>
  </Section>;
}

function AssignmentForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const places = useHrLoad((a) => a.places(), []);
  const people = useHrLoad((a) => a.people({}).catch(() => ({ people: [], can: {} })), []);
  const [key] = useState(requestKey);
  const [f, setF] = useState({ employee_id: '', project_id: '', building_id: '', role: '', from_date: riyadhToday(), to_date: '', note: '' });
  const { busy, error, act } = useAct();
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.assignmentAction('save', { ...f, project_id: f.project_id || null, building_id: f.building_id || null, to_date: f.to_date || null, note: f.note || null, request_key: key }), onDone);
  }}>
    <Field label={t('الموظف', 'Employee')}><select className="form-input text-xs" value={f.employee_id} onChange={(e) => set('employee_id', e.target.value)} required>
      <option value="">—</option>{(people.data?.people ?? []).filter((p) => p.status !== 'left').map((p) => <option key={p.id} value={p.id}>{personName(p, isAr)} · {p.employee_number}</option>)}</select></Field>
    <Field label={t('المشروع', 'Project')}><select className="form-input text-xs" value={f.project_id} onChange={(e) => set('project_id', e.target.value)}>
      <option value="">—</option>{(places.data?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label={t('المبنى', 'Building')}><select className="form-input text-xs" value={f.building_id} onChange={(e) => set('building_id', e.target.value)}>
      <option value="">—</option>{(places.data?.buildings ?? []).map((b) => <option key={b.id} value={b.id}>{isAr ? b.name : b.name_en ?? b.name}</option>)}</select></Field>
    <Field label={t('الدور', 'Role')}><input className="form-input text-xs" value={f.role} onChange={(e) => set('role', e.target.value)} required /></Field>
    <Field label={t('من', 'From')}><input type="date" className="form-input text-xs" value={f.from_date} onChange={(e) => set('from_date', e.target.value)} required /></Field>
    <Field label={t('إلى (اختياري)', 'To (optional)')}><input type="date" className="form-input text-xs" value={f.to_date} min={f.from_date} onChange={(e) => set('to_date', e.target.value)} /></Field>
    <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
      <button type="button" className="app-secondary" onClick={onDone}>{t('إلغاء', 'Cancel')}</button></div>
    <div className="sm:col-span-2 lg:col-span-3"><Refusal text={error || places.error} /></div>
  </form>;
}
