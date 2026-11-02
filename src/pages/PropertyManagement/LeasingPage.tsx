/**
 * Property management → «التأجير والعقود»: enquiries, viewings, applications and leases
 * (app_pm_leasing). A lease comes from an approved application without retyping the unit
 * or the person; a change is a new version; ending a lease changes nothing else, the
 * move-out with the keys and its inspection do (scenario PM22).
 */
import { useContext, useState } from 'react';
import { CalendarPlus, ClipboardCheck, FilePlus2, KeyRound, Plus } from 'lucide-react';
import { dayText, sar } from '@/lib/commerce/format';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { CYCLES, ENQUIRY_STATUS, KEYS, LEASE_STATUS, MARKETING, OCCUPANCY, READINESS, SOURCES, STATUS, VERSION_STATUS, word } from '@/lib/propertyManagement/labels';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';
import InspectionPanel from './InspectionPanel';

type Tab = 'enquiries' | 'viewings' | 'applications' | 'leases';

export default function LeasingPage() {
  const t = useT();
  const [tab, setTab] = useState<Tab>('leases');
  const [closed, setClosed] = useState(false);
  const { data, error, loading, reload } = usePmLoad((api) => api.leasing({ closed: closed ? 'true' : '' }), [closed]);
  const tabs: Array<[Tab, string]> = [['enquiries', t('الاستفسارات', 'Enquiries')], ['viewings', t('المعاينات', 'Viewings')], ['applications', t('الطلبات', 'Applications')], ['leases', t('العقود', 'Leases')]];
  return <section className="space-y-4" aria-label={t('التأجير', 'Leasing')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('التأجير والعقود', 'Leasing and leases')}
      text={t('من الاستفسار إلى سكن المستأجر، بلا إعادة كتابة الوحدة أو الشخص.', 'From an enquiry to a tenant moving in, without typing the unit or the person twice.')} onReload={() => void reload()} loading={loading}>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />{t('عرض المغلق', 'Show closed')}</label>
    </Heading>
    <div className="tab-row flex gap-2" role="tablist">{tabs.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k}
      className={`rounded-full px-3 py-1 text-xs ${tab === k ? 'bg-[#6B4226] text-white' : 'bg-white text-charcoal'}`} onClick={() => setTab(k)}>{label}</button>)}</div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && tab === 'enquiries' && <Enquiries rows={data.enquiries} can={data.can} reload={reload} />}
    {data && tab === 'viewings' && <Viewings rows={data.viewings} can={data.can} reload={reload} />}
    {data && tab === 'applications' && <Applications rows={data.applications} can={data.can} reload={reload} />}
    {data && tab === 'leases' && <Leases rows={data.leases} can={data.can} reload={reload} />}
  </section>;
}

type Props = { rows: Row[]; can: Record<string, boolean>; reload: () => Promise<void> };

function Enquiries({ rows, can, reload }: Props) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState<Record<string, string>>({ name: '', phone: '', source: 'phone', pm_unit_id: '', budget: '', bedrooms: '', notes: '' });
  const units = usePmLoad((a) => a.portfolio({}), []);
  const [acting, setActing] = useState<{ id: string; kind: 'viewing' | 'lost' | 'apply' } | null>(null);
  const { busy, error, act } = useAct();
  return <div className="space-y-2">
    {can.manage && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={13} />{t('استفسار', 'Enquiry')}</button>}
    {adding && <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
      void act(() => api.leasingAction('enquiry_save', { ...f, pm_unit_id: f.pm_unit_id || null }), async () => { setAdding(false); await reload(); }); }}>
      <label className="grid gap-1 text-xs">{t('الاسم', 'Name')}<input className="form-input text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
      <label className="grid gap-1 text-xs">{t('الجوال', 'Mobile')}<input className="form-input text-xs" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('المصدر', 'Source')}<select className="form-input text-xs" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
        {Object.keys(SOURCES).map((s) => <option key={s} value={s}>{word(SOURCES, s, isAr)}</option>)}</select></label>
      <label className="grid gap-1 text-xs">{t('الوحدة (اختياري)', 'Unit (optional)')}<select className="form-input text-xs" value={f.pm_unit_id} onChange={(e) => setF({ ...f, pm_unit_id: e.target.value })}>
        <option value="">—</option>{units.data?.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
      <label className="grid gap-1 text-xs">{t('الميزانية السنوية', 'Yearly budget')}<input className="form-input text-xs" inputMode="decimal" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} /></label>
      <label className="grid gap-1 text-xs">{t('الغرف', 'Bedrooms')}<input className="form-input text-xs" inputMode="numeric" value={f.bedrooms} onChange={(e) => setF({ ...f, bedrooms: e.target.value })} /></label>
      <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button></div>
    </form>}
    {rows.length === 0 && <Empty text={t('لا توجد استفسارات مفتوحة.', 'No open enquiries.')} />}
    <ul className="grid gap-2">{rows.map((e) => { const open = acting?.id === e.id ? acting : null; return <li key={String(e.id)} className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <strong className="text-[#6B4226]">{text(e.name)}</strong><span className="text-xs">{text(e.phone)}</span>
        <Pill text={word(SOURCES, String(e.source), isAr)} /><Pill tone="info" text={word(ENQUIRY_STATUS, String(e.status), isAr)} />
        <span className="text-xs text-charcoal/60">{text(e.unit)}</span>
        {can.manage && !['won', 'lost'].includes(String(e.status)) && <span className="flex flex-wrap gap-2">
          <button type="button" className="app-secondary" onClick={() => setActing({ id: String(e.id), kind: 'viewing' })}><CalendarPlus size={13} />{t('معاينة', 'Viewing')}</button>
          <button type="button" className="app-secondary" onClick={() => setActing({ id: String(e.id), kind: 'apply' })}><FilePlus2 size={13} />{t('طلب استئجار', 'Application')}</button>
          {e.status === 'new' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('enquiry_status', { id: e.id, status: 'contacted' }), reload)}>{t('تم التواصل', 'Contacted')}</button>}
          <button type="button" className="app-secondary" onClick={() => setActing({ id: String(e.id), kind: 'lost' })}>{t('لم يكتمل', 'Lost')}</button>
        </span>}
      </div>
      {open?.kind === 'lost' && <ReasonForm label={t('لماذا لم يكتمل؟', 'Why was it lost?')} action={t('تأكيد', 'Confirm')} onClose={() => setActing(null)}
        onSubmit={async (reason) => { await api.leasingAction('enquiry_status', { id: e.id, status: 'lost', reason }); setActing(null); await reload(); }} />}
      {open?.kind === 'viewing' && <ViewingForm enquiry={e} units={units.data?.units ?? []} onDone={async () => { setActing(null); await reload(); }} />}
      {open?.kind === 'apply' && <ApplicationForm enquiry={e} units={units.data?.units ?? []} onDone={async () => { setActing(null); await reload(); }} />}
    </li>; })}</ul>
    <Refusal text={error} />
  </div>;
}

function ViewingForm({ enquiry, units, onDone }: { enquiry: Row; units: Array<{ id: string; label: string }>; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [unit, setUnit] = useState(text(enquiry.pm_unit_id));
  const [at, setAt] = useState('');
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.leasingAction('viewing_book', { enquiry_id: enquiry.id, pm_unit_id: unit, at: new Date(at).toISOString() }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('الوحدة', 'Unit')}<select className="form-input text-xs" value={unit} onChange={(e) => setUnit(e.target.value)} required>
      <option value="">—</option>{units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('الموعد', 'When')}<input type="datetime-local" className="form-input text-xs" value={at} onChange={(e) => setAt(e.target.value)} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{t('حجز', 'Book')}</button><Refusal text={error} />
  </form>;
}

function ApplicationForm({ enquiry, units, onDone }: { enquiry: Row; units: Array<{ id: string; label: string }>; onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [f, setF] = useState<Record<string, string>>({ pm_unit_id: text(enquiry.pm_unit_id), annual_rent: '', payment_cycle: 'quarterly', starts_on: riyadhToday(), months: '12' });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); void act(() => api.leasingAction('application_save', { ...f, enquiry_id: enquiry.id }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('الوحدة', 'Unit')}<select className="form-input text-xs" value={f.pm_unit_id} onChange={(e) => setF({ ...f, pm_unit_id: e.target.value })} required>
      <option value="">—</option>{units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('الإيجار السنوي', 'Yearly rent')}<input className="form-input text-xs" inputMode="decimal" value={f.annual_rent} onChange={(e) => setF({ ...f, annual_rent: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('الدفع', 'Paid')}<select className="form-input text-xs" value={f.payment_cycle} onChange={(e) => setF({ ...f, payment_cycle: e.target.value })}>
      {Object.keys(CYCLES).map((c) => <option key={c} value={c}>{word(CYCLES, c, isAr)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('يبدأ', 'Starts')}<input type="date" className="form-input text-xs" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('عدد الأشهر', 'Months')}<input className="form-input text-xs" inputMode="numeric" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} required /></label>
    <div className="sm:col-span-5"><button type="submit" className="app-secondary" disabled={busy}>{t('تقديم الطلب', 'Submit the application')}</button><Refusal text={error} /></div>
  </form>;
}

function Viewings({ rows, can, reload }: Props) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { busy, error, act } = useAct();
  if (rows.length === 0) return <Empty text={t('لا توجد معاينات.', 'No viewings.')} />;
  return <ul className="grid gap-2">{rows.map((v) => <li key={String(v.id)} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
    <strong className="text-[#6B4226]">{text(v.name)}</strong><span className="text-xs">{text(v.unit)}</span>
    <span className="text-xs">{new Date(String(v.at)).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' })}</span>
    <Pill text={word(STATUS, String(v.status), isAr)} />
    {can.manage && v.status === 'booked' && (['done', 'no_show', 'cancelled'] as const).map((s) => <button key={s} type="button" className="app-secondary" disabled={busy}
      onClick={() => void act(() => api.leasingAction('viewing_result', { id: v.id, status: s }), reload)}>{{ done: t('تمت', 'Done'), no_show: t('لم يحضر', 'No-show'), cancelled: t('أُلغيت', 'Cancelled') }[s]}</button>)}
    <Refusal text={error} />
  </li>)}</ul>;
}

function Applications({ rows, can, reload }: Props) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [drafting, setDrafting] = useState<string | null>(null);
  const [number, setNumber] = useState('');
  const [deposit, setDeposit] = useState('');
  const { busy, error, act } = useAct();
  if (rows.length === 0) return <Empty text={t('لا توجد طلبات.', 'No applications.')} />;
  return <ul className="grid gap-2">{rows.map((a) => <li key={String(a.id)} className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <strong className="text-[#6B4226]">{text((a.party as Row).name)}</strong><span className="text-xs">{text(a.unit)}</span>
      <span className="text-xs">{sar(a.annual_rent, isAr)} · {word(CYCLES, String(a.payment_cycle), isAr)} · {dayText(a.starts_on, isAr)} · {String(a.months)} {t('شهراً', 'months')}</span>
      <Pill tone={a.status === 'approved' ? 'good' : a.status === 'submitted' ? 'warn' : 'quiet'} text={word(STATUS, String(a.status), isAr)} />
      {can.approve && a.status === 'submitted' && <>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('application_decide', { id: a.id, decision: 'approved' }), reload)}>{t('اعتماد', 'Approve')}</button>
        <button type="button" className="app-secondary" onClick={() => setRejecting(String(a.id))}>{t('رفض', 'Reject')}</button>
      </>}
      {can.manage && a.status === 'approved' && !a.lease_id && <button type="button" className="app-secondary" onClick={() => setDrafting(String(a.id))}>{t('مسودة عقد', 'Draft the lease')}</button>}
    </div>
    {rejecting === a.id && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setRejecting(null)}
      onSubmit={async (reason) => { await api.leasingAction('application_decide', { id: a.id, decision: 'rejected', reason }); setRejecting(null); await reload(); }} />}
    {drafting === a.id && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
      void act(() => api.leasingAction('lease_draft', { application_id: a.id, number, deposit }), async () => { setDrafting(null); await reload(); }); }}>
      <label className="grid gap-1 text-xs">{t('رقم العقد', 'Lease number')}<input className="form-input text-xs" value={number} onChange={(e) => setNumber(e.target.value)} required /></label>
      <label className="grid gap-1 text-xs">{t('التأمين', 'Deposit')}<input className="form-input text-xs" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('إنشاء المسودة', 'Create the draft')}</button>
    </form>}
    <Refusal text={error} />
  </li>)}</ul>;
}

function Leases({ rows, can, reload }: Props) {
  const isAr = useIsAr();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  if (rows.length === 0) return <Empty text={t('لا توجد عقود.', 'No leases.')} />;
  return <ul className="grid gap-2">{rows.map((l) => <li key={String(l.id)} className="rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
    <button type="button" className="flex w-full flex-wrap items-center gap-3 text-start" onClick={() => setOpen(open === l.id ? null : String(l.id))}>
      <strong className="text-[#6B4226]">{text(l.number)}</strong><span className="text-xs">{text(l.unit)}</span>
      <span className="text-xs">{(l.tenants as Row[]).filter((x) => x.role === 'tenant').map((x) => text(x.name)).join(isAr ? '، ' : ', ')}</span>
      <span className="text-xs text-charcoal/60">{dayText(l.starts_on, isAr)} → {dayText(l.ends_on, isAr)}</span>
      <Pill tone={l.status === 'active' ? 'good' : l.status === 'approved' ? 'info' : l.status === 'draft' ? 'quiet' : 'warn'} text={word(LEASE_STATUS, String(l.status), isAr)} />
      {(l.ejar as Row | null) ? <Pill tone="info" text={`${t('إيجار', 'Ejar')} ${text((l.ejar as Row).number)} · ${(l.ejar as Row).source === 'typed' ? t('مُدخل يدوياً', 'typed') : t('مستورد', 'imported')}`} /> : null}
    </button>
    {open === l.id && <LeasePanel id={String(l.id)} can={can} onChanged={() => void reload()} />}
  </li>)}</ul>;
}

function LeasePanel({ id, can, onChanged }: { id: string; can: Record<string, boolean>; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: l, error, reload } = usePmLoad((a) => a.lease(id), [id]);
  const [mode, setMode] = useState<'version' | 'ejar' | 'end' | 'terminate' | 'cancel' | 'reject' | null>(null);
  const [inspection, setInspection] = useState<string | null>(null);
  const [v, setV] = useState<Record<string, string>>({});
  const [ejar, setEjar] = useState('');
  const { busy, error: actError, act } = useAct();
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!l) return <Loading />;
  const status = String(l.status);
  const versions = l.versions as Row[];
  const draft = versions.find((x) => x.status === 'draft' || x.status === 'submitted');
  const current = l.current as Row | null;
  const states = l.unit_states as Row;
  const inspections = l.inspections as Row[];
  const startInspection = (kind: 'move_in' | 'move_out') => act(async () => {
    const r = await api.inspectionAction('start', { pm_unit_id: l.pm_unit_id, lease_id: id, kind });
    setInspection(String(r.id));
  }, reload);
  const openVersion = () => {
    const base = draft ?? current ?? {};
    setV({ starts_on: text(base.starts_on), ends_on: text(base.ends_on), annual_rent: text(base.annual_rent), payment_cycle: text(base.payment_cycle) || 'annual',
      deposit: text(base.deposit), service_charge: text(base.service_charge), vat_percent: text(base.vat_percent), terms_note: text(base.terms_note), reason: '' });
    setMode('version');
  };
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <div className="grid gap-2 sm:grid-cols-3">
      <p>{t('الإيجار السنوي', 'Yearly rent')}: <strong>{sar(current?.annual_rent, isAr)}</strong> · {word(CYCLES, text(current?.payment_cycle), isAr)}</p>
      <p>{t('التأمين', 'Deposit')}: <strong>{sar(current?.deposit, isAr)}</strong></p>
      <p>{t('الوحدة الآن', 'The unit now')}: {word(OCCUPANCY, text(states.occupancy), isAr)} · {word(KEYS, text(states.keys_with), isAr)} · {word(READINESS, text(states.readiness), isAr)} · {word(MARKETING, text(states.marketing), isAr)}</p>
      {l.ejar ? <p>{t('رقم إيجار', 'Ejar number')}: <strong>{text((l.ejar as Row).number)}</strong> · {(l.ejar as Row).source === 'typed' ? t('أدخله', 'typed by') : t('استُورد بواسطة', 'imported by')} {text(((l.ejar as Row).entered_by as Row | null)?.name)}
        <small className="block text-charcoal/50">{t('غير مؤكد من إيجار: لا يوجد ربط بعد.', 'Not confirmed by Ejar: there is no connection yet.')}</small></p> : null}
      {l.moved_in_at ? <p>{t('سكن في', 'Moved in')}: {dayText(l.moved_in_at, isAr)}</p> : null}
      {l.moved_out_at ? <p>{t('خرج في', 'Moved out')}: {dayText(l.moved_out_at, isAr)}</p> : null}
    </div>

    <Section title={t('النسخ', 'Versions')} actions={can.manage && !['ended', 'terminated', 'cancelled'].includes(status) && <button type="button" className="app-secondary" onClick={openVersion}>
      {draft ? t('تعديل المسودة', 'Edit the draft') : t('تعديل العقد (نسخة جديدة)', 'Amend (new version)')}</button>}>
      <ul className="space-y-1 text-xs">{versions.map((x) => <li key={String(x.id)} className="flex flex-wrap items-center gap-2">
        <strong>v{String(x.version_no)}</strong> {dayText(x.starts_on, isAr)} → {dayText(x.ends_on, isAr)} · {sar(x.annual_rent, isAr)} · {word(CYCLES, String(x.payment_cycle), isAr)}
        <Pill tone={x.status === 'approved' ? 'good' : x.status === 'submitted' ? 'warn' : 'quiet'} text={word(VERSION_STATUS, String(x.status), isAr)} />
        {x.reason ? <span className="text-charcoal/60">{text(x.reason)}</span> : null}
      </li>)}</ul>
      {mode === 'version' && <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void act(() => api.leasingAction('version_save', { lease_id: id, ...v }), done); }}>
        {([['starts_on', t('يبدأ', 'Starts'), 'date'], ['ends_on', t('ينتهي', 'Ends'), 'date'], ['annual_rent', t('الإيجار السنوي', 'Yearly rent'), 'text'],
          ['deposit', t('التأمين', 'Deposit'), 'text'], ['service_charge', t('الخدمات سنوياً', 'Service charge a year'), 'text'], ['vat_percent', t('ضريبة الإيجار ٪', 'VAT on rent %'), 'text']] as const).map(([k, label, type]) =>
          <label key={k} className="grid gap-1 text-xs">{label}<input type={type} className="form-input text-xs" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}
        <label className="grid gap-1 text-xs">{t('الدفع', 'Paid')}<select className="form-input text-xs" value={v.payment_cycle} onChange={(e) => setV({ ...v, payment_cycle: e.target.value })}>
          {Object.keys(CYCLES).map((c) => <option key={c} value={c}>{word(CYCLES, c, isAr)}</option>)}</select></label>
        {!draft && <label className="grid gap-1 text-xs sm:col-span-3">{t('سبب التعديل', 'Why the lease changes')}<input className="form-input text-xs" value={v.reason ?? ''} onChange={(e) => setV({ ...v, reason: e.target.value })} required /></label>}
        <div className="sm:col-span-4"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ النسخة', 'Save the version')}</button></div>
      </form>}
    </Section>

    <div className="flex flex-wrap gap-2">
      {can.manage && versions.some((x) => x.status === 'draft') && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('version_submit', { lease_id: id }), done)}>{t('إرسال للاعتماد', 'Send for approval')}</button>}
      {can.approve && versions.some((x) => x.status === 'submitted') && <>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('version_approve', { lease_id: id }), done)}>{t('اعتماد النسخة', 'Approve the version')}</button>
        <button type="button" className="app-secondary" onClick={() => setMode('reject')}>{t('رفض النسخة', 'Reject the version')}</button>
      </>}
      {can.ejar && ['approved', 'active'].includes(status) && <button type="button" className="app-secondary" onClick={() => setMode('ejar')}>{t('إدخال رقم إيجار', 'Type the Ejar number')}</button>}
      {can.approve && status === 'approved' && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('activate', { lease_id: id }), done)}>{t('بدء العقد', 'Start the lease')}</button>}
      {can.inspect && status === 'active' && !l.moved_in_at && !inspections.some((x) => x.kind === 'move_in' && x.status !== 'cancelled') &&
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void startInspection('move_in')}><ClipboardCheck size={13} />{t('فحص الاستلام', 'Move-in inspection')}</button>}
      {can.manage && status === 'active' && !l.moved_in_at && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.leasingAction('move_in', { lease_id: id }), done)}><KeyRound size={13} />{t('تسجيل السكن', 'Record the move-in')}</button>}
      {can.approve && status === 'active' && <><button type="button" className="app-secondary" onClick={() => setMode('end')}>{t('انتهاء العقد', 'End the lease')}</button>
        <button type="button" className="app-secondary" onClick={() => setMode('terminate')}>{t('فسخ', 'Terminate')}</button></>}
      {can.manage && ['ended', 'terminated'].includes(status) && !l.moved_out_at && <button type="button" className="app-secondary" disabled={busy}
        onClick={() => void act(() => api.leasingAction('move_out', { lease_id: id, keys_returned: true }), done)}><KeyRound size={13} />{t('تسجيل الخروج واستلام المفاتيح', 'Record the move-out, keys back')}</button>}
      {can.inspect && ['ended', 'terminated'].includes(status) && Boolean(l.moved_out_at) && !inspections.some((x) => x.kind === 'move_out' && x.status !== 'cancelled') &&
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void startInspection('move_out')}><ClipboardCheck size={13} />{t('فحص التسليم', 'Move-out inspection')}</button>}
      {can.approve && ['draft', 'approved'].includes(status) && !l.moved_in_at && <button type="button" className="app-secondary" onClick={() => setMode('cancel')}>{t('إلغاء', 'Cancel')}</button>}
    </div>
    {mode === 'ejar' && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.leasingAction('ejar_record', { lease_id: id, ejar_number: ejar }), done); }}>
      <label className="grid gap-1 text-xs">{t('رقم العقد كما يظهر في إيجار', 'The contract number as Ejar shows it')}<input className="form-input text-xs" value={ejar} onChange={(e) => setEjar(e.target.value)} required /></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
    </form>}
    {(mode === 'end' || mode === 'terminate' || mode === 'cancel' || mode === 'reject') && <ReasonForm
      label={mode === 'end' ? t('السبب (لا تتغير حالة الوحدة حتى الخروج والفحص)', 'Reason (the unit\'s state changes only at move-out and its inspection)') : t('السبب', 'Reason')}
      action={t('تأكيد', 'Confirm')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.leasingAction(mode === 'reject' ? 'version_reject' : mode, { lease_id: id, reason }); await done(); }} />}
    <Refusal text={actError} />
    {inspections.length > 0 && <Section title={t('الفحوصات', 'Inspections')}>
      <ul className="flex flex-wrap gap-2 text-xs">{inspections.map((x) => <li key={String(x.id)}><button type="button" className="app-secondary" onClick={() => setInspection(inspection === x.id ? null : String(x.id))}>
        {x.kind === 'move_in' ? t('الاستلام', 'Move-in') : x.kind === 'move_out' ? t('التسليم', 'Move-out') : t('دوري', 'Routine')} · {x.status === 'completed' ? t('مكتمل', 'done') : t('مفتوح', 'open')}</button></li>)}</ul>
    </Section>}
    {inspection && <InspectionPanel id={inspection} onDone={() => void done()} />}
  </div>;
}
