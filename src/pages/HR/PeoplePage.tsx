/**
 * HR → «الموظفون»: one record per employee. Who sees whom follows hr.people.view (own: yourself;
 * team: the people you manage). Salary, bank and ID show only with hr.people.sensitive and health
 * papers only with hr.people.health; a line manager never sees either, nor leave reasons. An
 * employee record never creates a sign-in, and linking one grants nothing.
 */
import { useContext, useState } from 'react';
import { Plus, UserMinus } from 'lucide-react';
import { HrApiContext, requestKey, type Employee, type HrFileKind, type LeaveRequest, type Row } from '@/lib/hr/api';
import { CASE_KIND, CASE_REASON, CASE_STATUS, EMPLOYEE_STATUS, FILE_KIND, ID_TYPE, LEAVE_CATEGORY, LEAVE_STATUS, word } from '@/lib/hr/labels';
import { balanceText, dayText, daysText, moneyText, numberText, paySplitText, rangeText, riyadhToday } from '@/lib/hr/format';
import { Code, Empty, Field, FileLink, Heading, HistoryList, Loading, Note, OwnersNote, Pill, ReasonForm, Refusal, Section, UploadButton, personName, text, useAct, useHrLoad, useIsAr, useT } from './parts';

const STATUS_TONE: Record<string, 'good' | 'warn' | 'quiet' | 'info'> = { joining: 'info', active: 'good', leaving: 'warn', left: 'quiet' };

export default function PeoplePage() {
  const t = useT();
  const isAr = useIsAr();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useHrLoad((a) => a.people({ q, status: status || null, include_left: status === 'left' }), [q, status]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('الموظفون', 'People')}>
    <Heading title={t('الموظفون', 'People')} text={t('سجل واحد لكل موظف. لا ينشئ السجل حساب دخول، وربط حساب لا يمنح أي صلاحية.',
      'One record per employee. A record never creates a sign-in, and linking one grants nothing.')} onReload={() => void reload()} loading={loading}>
      {data?.can.manage && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('موظف', 'Employee')}</button>}
    </Heading>
    {adding && <PersonForm people={data?.people ?? []} onDone={(id) => { setAdding(false); void reload(); if (id) setOpen(id); }} />}
    <div className="app-toolbar flex-wrap">
      <input className="form-input min-w-0 flex-1" placeholder={t('بحث بالرقم أو الاسم أو المسمى', 'Search by number, name or title')} value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('الحالة', 'Status')}>
        <option value="">{t('الحاليون', 'Current')}</option>
        {Object.keys(EMPLOYEE_STATUS).map((s) => <option key={s} value={s}>{word(EMPLOYEE_STATUS, s, isAr)}</option>)}
      </select>
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.people.length === 0 && <Empty text={t('لا يوجد موظفون في هذا العرض.', 'No employees in this view.')} />}
    <ul className="grid gap-2">
      {data?.people.map((p) => <li key={p.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3">
        <button type="button" className="flex w-full flex-wrap items-center gap-3 text-start" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
          <span className="min-w-[160px] flex-1"><strong className="block text-sm text-[#6B4226]">{personName(p, isAr)} <span className="font-normal text-charcoal/60">· <Code>{p.employee_number}</Code></span></strong>
            <small className="text-xs text-charcoal/60">{[p.job_title, p.department, p.manager ? `${t('المدير', 'Manager')}: ${personName(p.manager, isAr)}` : ''].filter(Boolean).join(' · ')}</small></span>
          <Pill tone={STATUS_TONE[p.status]} text={word(EMPLOYEE_STATUS, p.status, isAr)} />
          {p.has_sign_in && <Pill tone="info" text={t('مربوط بحساب دخول', 'Linked to a sign-in')} />}
        </button>
        {open === p.id && <PersonPanel id={p.id} people={data.people} onChanged={() => void reload()} />}
      </li>)}
    </ul>
  </section>;
}

function PersonForm({ person, people, onDone }: { person?: Row; people: Employee[]; onDone: (id?: string) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const staff = useHrLoad((a) => a.staff(), []);
  const [key] = useState(requestKey);
  const [f, setF] = useState<Record<string, string>>({
    employee_number: text(person?.employee_number), name_ar: text(person?.name_ar), name_en: text(person?.name_en), employer: text(person?.employer),
    job_title: text(person?.job_title), department: text(person?.department), email: text(person?.email), phone: text(person?.phone),
    manager_id: text((person?.manager as Row | null)?.id), user_id: text((person?.sign_in as Row | null)?.id), service_start: text(person?.service_start),
    notes: text(person?.notes), status: 'joining', starts_on: '',
  });
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const fields: Array<[string, string, string?]> = [['employee_number', t('رقم الموظف', 'Employee number')], ['name_ar', t('الاسم بالعربية', 'Name in Arabic')],
    ['name_en', t('الاسم بالإنجليزية', 'Name in English')], ['employer', t('جهة العمل', 'Employer')], ['job_title', t('المسمى الوظيفي', 'Job title')],
    ['department', t('القسم', 'Department')], ['email', t('البريد', 'Email'), 'email'], ['phone', t('الجوال', 'Mobile'), 'tel']];
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    const payload: Row = { ...f, manager_id: f.manager_id || null, user_id: f.user_id || null, service_start: f.service_start || null };
    if (person) { delete payload.status; delete payload.starts_on; }
    void act(async () => {
      const saved = person ? await api.savePerson(String(person.id), Number(person.version), payload) : await api.savePerson(null, null, payload, key);
      onDone(String(saved.id));
    });
  }}>
    {fields.map(([k, label, type]) => <Field key={k} label={label}><input className="form-input text-xs" type={type ?? 'text'} dir={k === 'employee_number' || type ? 'ltr' : undefined}
      value={f[k]} onChange={(e) => set(k, e.target.value)} required={k === 'employee_number'} /></Field>)}
    <Field label={t('المدير المباشر', 'Line manager')}><select className="form-input text-xs" value={f.manager_id} onChange={(e) => set('manager_id', e.target.value)}>
      <option value="">—</option>{people.filter((p) => p.id !== person?.id && p.status !== 'left').map((p) => <option key={p.id} value={p.id}>{personName(p, isAr)} · {p.employee_number}</option>)}
    </select></Field>
    <Field label={t('حساب الدخول (اختياري)', 'Sign-in (optional)')}><select className="form-input text-xs" value={f.user_id} onChange={(e) => set('user_id', e.target.value)}>
      <option value="">{t('بدون حساب', 'No sign-in')}</option>
      {(staff.data ?? []).filter((u) => !u.employee_id || u.employee_id === person?.id).map((u) => <option key={u.id} value={u.id}>{personName(u, isAr)}{u.email ? ` · ${u.email}` : ''}</option>)}
    </select></Field>
    <Field label={t('بداية الخدمة المتصلة', 'Continuous service from')}><input type="date" className="form-input text-xs" value={f.service_start} onChange={(e) => set('service_start', e.target.value)} /></Field>
    {!person && <>
      <Field label={t('الحالة', 'Status')}><select className="form-input text-xs" value={f.status} onChange={(e) => set('status', e.target.value)}>
        <option value="joining">{t('سينضم (قائمة انضمام)', 'Joining (with a checklist)')}</option><option value="active">{t('يعمل لدينا مسبقاً', 'Already working here')}</option>
      </select></Field>
      {f.status === 'active' && <Field label={t('بدأ العمل في', 'Started on')}><input type="date" className="form-input text-xs" value={f.starts_on} max={riyadhToday()} onChange={(e) => set('starts_on', e.target.value)} required /></Field>}
    </>}
    <Field label={t('ملاحظات', 'Notes')} wide><textarea className="form-input text-xs" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
    <div className="sm:col-span-2 lg:col-span-3 space-y-2">
      <Note>{t('ربط حساب دخول لا يمنح أي صلاحية. يُطلب الدخول من الفريق والصلاحيات عبر قائمة الانضمام.', 'Linking a sign-in grants nothing. App access is asked of Team & Access from the joining checklist.')}</Note>
      <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
        <button type="button" className="app-secondary" onClick={() => onDone()}>{t('إلغاء', 'Cancel')}</button></div>
      <Refusal text={error} />
    </div>
  </form>;
}

function PersonPanel({ id, people, onChanged }: { id: string; people: Employee[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const { data: p, error, reload } = useHrLoad((a) => a.person(id), [id]);
  const [mode, setMode] = useState<'edit' | 'sensitive' | 'leaving' | 'change' | null>(null);
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!p) return <Loading />;
  const can = p.can as Record<string, boolean>;
  const sens = p.sensitive as Row | undefined;
  const files = (p.files as Row[]) ?? [];
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <div className="grid gap-2 sm:grid-cols-3">
      <p>{t('جهة العمل', 'Employer')}: <strong>{text(p.employer) || '—'}</strong></p>
      <p>{t('بداية الخدمة', 'Service from')}: <strong>{dayText(p.service_start as string, isAr)}</strong></p>
      <p>{t('رصيد الإجازة السنوية', 'Annual leave')}: <strong>{balanceText(p.balance as never, isAr)}</strong></p>
      {p.email ? <p>{t('البريد', 'Email')}: <span dir="ltr">{text(p.email)}</span></p> : null}
      {p.phone ? <p>{t('الجوال', 'Mobile')}: <span dir="ltr">{text(p.phone)}</span></p> : null}
      {can.edit && <p>{t('حساب الدخول', 'Sign-in')}: <strong>{p.sign_in ? personName(p.sign_in as Row, isAr) : t('غير مربوط', 'Not linked')}</strong></p>}
    </div>
    {p.notes ? <p className="text-xs text-charcoal/70">{text(p.notes)}</p> : null}
    <div className="flex flex-wrap gap-2">
      {can.edit && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'edit' ? null : 'edit')}>{t('تعديل', 'Edit')}</button>}
      {can.sensitive && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'sensitive' ? null : 'sensitive')}>{t('الراتب والبنك والهوية', 'Salary, bank and ID')}</button>}
      {can.cases && ['active'].includes(String(p.status)) && <button type="button" className="app-secondary" onClick={() => setMode('leaving')}><UserMinus size={13} />{t('تسجيل مغادرة', 'Record leaving')}</button>}
      {can.cases && ['active', 'leaving'].includes(String(p.status)) && <button type="button" className="app-secondary" onClick={() => setMode('change')}>{t('تغيير الشروط أو جهة العمل', 'Change of terms or employer')}</button>}
    </div>
    {mode === 'edit' && <PersonForm person={p} people={people} onDone={() => void done()} />}
    {mode === 'sensitive' && <SensitiveForm employee={id} sensitive={sens} onDone={() => void done()} />}
    {(mode === 'leaving' || mode === 'change') && <OpenCase employee={id} kind={mode} onDone={() => void done()} onClose={() => setMode(null)} />}

    {sens && mode !== 'sensitive' && <Section title={t('الراتب والبنك والهوية', 'Salary, bank and ID')}>
      <div className="grid gap-1 text-xs sm:grid-cols-3">
        <p>{t('الراتب الأساسي', 'Basic salary')}: <strong>{sens.basic_salary ? moneyText(String(sens.basic_salary), isAr) : '—'}</strong></p>
        <p>{t('البدلات', 'Allowances')}: <strong>{((sens.allowances as Row[]) ?? []).map((a) => `${isAr ? a.name_ar ?? a.name_en : a.name_en ?? a.name_ar} ${moneyText(String(a.amount), isAr)}`).join(isAr ? '، ' : ', ') || '—'}</strong></p>
        <p>{t('البنك', 'Bank')}: <strong>{text(sens.bank_name) || '—'}</strong> <span dir="ltr">{text(sens.iban)}</span></p>
        <p>{t('الهوية', 'ID')}: <strong>{sens.id_type ? `${word(ID_TYPE, String(sens.id_type), isAr)} ` : ''}<span dir="ltr">{text(sens.id_number) || '—'}</span></strong></p>
        <p>{t('تنتهي في', 'Expires')}: <strong>{dayText(sens.id_expiry as string, isAr)}</strong></p>
        <p>{t('الجنسية', 'Nationality')}: <strong>{text(sens.nationality) || '—'}</strong></p>
      </div>
      {((sens.terms as Row[]) ?? []).length > 0 && <ul className="text-xs">{(sens.terms as Row[]).map((tm) => <li key={String(tm.id)} className="flex flex-wrap gap-2">
        {t('شروط التوظيف، النسخة', 'Employment terms, version')} {numberText(Number(tm.version), isAr)} · {dayText(tm.effective_from as string, isAr)}
        <FileLink fileId={String(tm.file_id)} name={t('فتح', 'Open')} />
      </li>)}</ul>}
    </Section>}

    {(can.sensitive || can.health) && <Section title={t('المستندات', 'Papers')} actions={<span className="flex flex-wrap gap-2">
      {can.sensitive && (['identity', 'contract', 'document'] as HrFileKind[]).map((k) => <UploadButton key={k} label={word(FILE_KIND, k, isAr)} type="document"
        onUploaded={async (fid) => { await api.addFile(id, k, fid); await reload(); }} />)}
      {can.health && <UploadButton label={word(FILE_KIND, 'health', isAr)} type="health" onUploaded={async (fid) => { await api.addFile(id, 'health', fid); await reload(); }} />}
    </span>}>
      {files.length === 0 ? <p className="text-xs text-charcoal/60">{t('لا مستندات.', 'No papers.')}</p>
        : <FileRows files={files} onChanged={() => void reload()} />}
      <OwnersNote />
    </Section>}

    {(p.periods as Row[]).length > 0 && <Section title={t('فترات العمل', 'Employment periods')}>
      <ul className="text-xs">{(p.periods as Row[]).map((pr) => <li key={String(pr.id)}>{rangeText(String(pr.starts_on), text(pr.ends_on) || t('الآن', 'now'), isAr)}
        {pr.job ? ` · ${text((pr.job as Row).number)} ${text((pr.job as Row).title)}` : ''}</li>)}</ul>
    </Section>}

    {(p.assignments as Row[]).length > 0 && <Section title={t('التعيينات على المشاريع', 'Project assignments')}>
      <ul className="text-xs">{(p.assignments as Row[]).map((a) => <li key={String(a.id)}>{text((a.project as Row | null)?.name ?? (a.building as Row | null)?.name)} · {text(a.role)} · {rangeText(String(a.from_date), text(a.to_date) || t('مفتوح', 'open'), isAr)}</li>)}</ul>
    </Section>}

    <Section title={t('الإجازات', 'Leave')}>
      {(p.leave as LeaveRequest[]).length === 0 ? <p className="text-xs text-charcoal/60">{t('لا إجازات.', 'No leave.')}</p>
        : <ul className="space-y-1 text-xs">{(p.leave as LeaveRequest[]).map((r) => <li key={r.id} className="flex flex-wrap gap-2">
          <strong>{r.full ? (isAr ? r.type_name_ar : r.type_name_en) : word(LEAVE_CATEGORY, r.category, isAr)}</strong>
          <span>{rangeText(r.starts_on, r.ends_on, isAr)} · {daysText(r.days, isAr)}</span>
          <Pill text={word(LEAVE_STATUS, r.status, isAr)} />
          {r.full && r.pay_split ? <span className="text-charcoal/60">{paySplitText(r.pay_split, isAr)}</span> : null}
        </li>)}</ul>}
      {!(p.leave as LeaveRequest[]).every((r) => r.full) && <p className="text-[11px] text-charcoal/50">{t('سبب الإجازة ونوعها ومستنداتها للموظف والموارد البشرية فقط.', 'The reason, type and papers of a leave are for the employee and HR only.')}</p>}
    </Section>

    {Array.isArray(p.cases) && (p.cases as Row[]).length > 0 && <Section title={t('القوائم', 'Checklists')}>
      <ul className="text-xs">{(p.cases as Row[]).map((c) => <li key={String(c.id)}>{word(CASE_KIND, String(c.kind), isAr)} · {dayText(String(c.target_date), isAr)} · {word(CASE_STATUS, String(c.status), isAr)}</li>)}</ul>
      <p className="text-[11px] text-charcoal/50">{t('تُدار القوائم من «الوظائف والانضمام».', 'Checklists are run from Jobs & joining.')}</p>
    </Section>}

    {can.history && <Section title={t('سجل التغييرات', 'Change history')}><HistoryList entity="employee" id={id} /></Section>}
  </div>;
}

function FileRows({ files, onChanged }: { files: Row[]; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [removing, setRemoving] = useState<string | null>(null);
  return <ul className="space-y-1">{files.map((f) => <li key={String(f.id)} className="flex flex-wrap items-center gap-2 text-xs">
    <Pill tone={f.kind === 'health' ? 'warn' : 'info'} text={word(FILE_KIND, String(f.kind), isAr)} />
    <FileLink fileId={String(f.file_id)} name={text(f.name)} />
    <button type="button" className="text-red-700 underline" onClick={() => setRemoving(String(f.id))}>{t('إزالة', 'Remove')}</button>
    {removing === f.id && <ReasonForm label={t('سبب الإزالة', 'Why is it removed?')} action={t('إزالة', 'Remove')} onClose={() => setRemoving(null)}
      onSubmit={async (reason) => { await api.removeFile(String(f.id), reason); setRemoving(null); onChanged(); }} />}
  </li>)}</ul>;
}

function SensitiveForm({ employee, sensitive, onDone }: { employee: string; sensitive?: Row; onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const s = sensitive ?? {};
  const [f, setF] = useState<Record<string, string>>({
    basic_salary: text(s.basic_salary), bank_name: text(s.bank_name), iban: text(s.iban), id_type: text(s.id_type), id_number: text(s.id_number),
    id_expiry: text(s.id_expiry), nationality: text(s.nationality),
  });
  const [allowances, setAllowances] = useState<Row[]>(((s.allowances as Row[]) ?? []).map((a) => ({ ...a })));
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.saveSensitive(employee, Number(s.version ?? 0), { ...f, basic_salary: f.basic_salary || null, id_type: f.id_type || null,
      id_number: f.id_number || null, id_expiry: f.id_expiry || null, iban: f.iban || null, allowances: allowances.filter((a) => text(a.amount)) }), onDone);
  }}>
    <Field label={t('الراتب الأساسي (ريال)', 'Basic salary (SAR)')}><input className="form-input text-xs" inputMode="decimal" dir="ltr" value={f.basic_salary} onChange={(e) => set('basic_salary', e.target.value)} /></Field>
    <Field label={t('البنك', 'Bank')}><input className="form-input text-xs" value={f.bank_name} onChange={(e) => set('bank_name', e.target.value)} /></Field>
    <Field label={t('الآيبان', 'IBAN')}><input className="form-input text-xs" dir="ltr" value={f.iban} onChange={(e) => set('iban', e.target.value)} placeholder="SA…" /></Field>
    <Field label={t('نوع الهوية', 'ID type')}><select className="form-input text-xs" value={f.id_type} onChange={(e) => set('id_type', e.target.value)}>
      <option value="">—</option>{Object.keys(ID_TYPE).map((k) => <option key={k} value={k}>{word(ID_TYPE, k, isAr)}</option>)}</select></Field>
    <Field label={t('رقم الهوية', 'ID number')}><input className="form-input text-xs" dir="ltr" value={f.id_number} onChange={(e) => set('id_number', e.target.value)} /></Field>
    <Field label={t('تنتهي في', 'Expires on')}><input type="date" className="form-input text-xs" value={f.id_expiry} onChange={(e) => set('id_expiry', e.target.value)} /></Field>
    <Field label={t('الجنسية', 'Nationality')}><input className="form-input text-xs" value={f.nationality} onChange={(e) => set('nationality', e.target.value)} /></Field>
    <div className="space-y-1 sm:col-span-2 lg:col-span-3">
      <p className="text-xs">{t('البدلات', 'Allowances')}</p>
      {allowances.map((a, i) => <div key={i} className="flex flex-wrap gap-2">
        <input className="form-input min-w-0 flex-1 text-xs" placeholder={t('الاسم بالعربية', 'Name in Arabic')} value={text(a.name_ar)} onChange={(e) => setAllowances((x) => x.map((y, j) => (j === i ? { ...y, name_ar: e.target.value } : y)))} />
        <input className="form-input min-w-0 flex-1 text-xs" placeholder={t('الاسم بالإنجليزية', 'Name in English')} value={text(a.name_en)} onChange={(e) => setAllowances((x) => x.map((y, j) => (j === i ? { ...y, name_en: e.target.value } : y)))} />
        <input className="form-input w-28 text-xs" dir="ltr" inputMode="decimal" placeholder={t('المبلغ', 'Amount')} value={text(a.amount)} onChange={(e) => setAllowances((x) => x.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} />
        <button type="button" className="app-secondary" onClick={() => setAllowances((x) => x.filter((_, j) => j !== i))}>{t('حذف', 'Remove')}</button>
      </div>)}
      <button type="button" className="app-secondary" onClick={() => setAllowances((x) => [...x, { name_ar: '', name_en: '', amount: '' }])}><Plus size={13} />{t('بدل', 'Allowance')}</button>
    </div>
    <div className="space-y-2 sm:col-span-2 lg:col-span-3">
      <Note>{t('تظهر هذه البيانات لحاملي صلاحية البيانات الحساسة فقط، ولا تُكتب قيمها في سجل التغييرات.', 'Only holders of the sensitive-details permission see these, and their values are never written in the change history.')}</Note>
      <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
        <button type="button" className="app-secondary" onClick={onDone}>{t('إغلاق', 'Close')}</button></div>
      <Refusal text={error} />
    </div>
  </form>;
}

function OpenCase({ employee, kind, onDone, onClose }: { employee: string; kind: 'leaving' | 'change'; onDone: () => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(HrApiContext);
  const [key] = useState(requestKey);
  const [date, setDate] = useState(riyadhToday());
  const [reason, setReason] = useState(kind === 'leaving' ? 'resignation' : 'terms_change');
  const [contested, setContested] = useState(false);
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  const reasons = kind === 'leaving' ? ['resignation', 'termination', 'end_of_contract', 'retirement', 'other'] : ['terms_change', 'employer_change', 'other'];
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-cream/40 p-3 sm:grid-cols-2" onSubmit={(e) => {
    e.preventDefault();
    void act(() => api.caseAction('open', { kind, employee_id: employee, target_date: date, reason, contested, note: note || null, request_key: key }), onDone);
  }}>
    <Field label={kind === 'leaving' ? t('آخر يوم عمل', 'Last working day') : t('يسري من', 'Takes effect on')}><input type="date" className="form-input text-xs" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
    <Field label={t('السبب', 'Reason')}><select className="form-input text-xs" value={reason} onChange={(e) => setReason(e.target.value)}>
      {reasons.map((r) => <option key={r} value={r}>{word(CASE_REASON, r, isAr)}</option>)}</select></Field>
    {kind === 'leaving' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={contested} onChange={(e) => setContested(e.target.checked)} />{t('مغادرة محل خلاف (تُرسل الشروط للشؤون القانونية)', 'Contested exit (send the terms to Legal)')}</label>}
    <Field label={t('ملاحظة', 'Note')} wide><input className="form-input text-xs" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="space-y-2 sm:col-span-2">
      {kind === 'leaving' && <Note>{t('تبقى المغادرة مفتوحة حتى يُوقف الفريق والصلاحيات حساب الدخول ويُستلم حزمة رواتب آخر شهر.', 'Leaving stays open until Team & Access removes the sign-in and the last month\'s pay pack is received.')}</Note>}
      <div className="flex flex-wrap gap-2"><button type="submit" className="app-secondary" disabled={busy}>{t('فتح القائمة', 'Open the checklist')}</button>
        <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</button></div>
      <Refusal text={error} />
    </div>
  </form>;
}
