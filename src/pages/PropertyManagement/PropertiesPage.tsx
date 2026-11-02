/**
 * Property management → «الأملاك»: buildings and managed units with their four rental
 * states (app_pm_portfolio, app_pm_unit). A state changes by a recorded step; a correction
 * by hand needs a reason, and the database names what blocks it.
 */
import { useContext, useState } from 'react';
import { Building2, History, Plus } from 'lucide-react';
import { dayText } from '@/lib/commerce/format';
import { PmApiContext, type Person, type Row, type Unit, type UnitDetail } from '@/lib/propertyManagement/api';
import { ALERTS, BLOCKERS, KEYS, LEASE_STATE, MARKETING, OCCUPANCY, READINESS, word } from '@/lib/propertyManagement/labels';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';

const STATE_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'quiet'> = {
  vacant: 'info', occupied: 'good', unknown: 'warn', ready: 'good', inspection_required: 'warn', repair: 'bad', cleaning: 'warn', blocked: 'bad',
  published: 'good', approved: 'info', paused: 'warn', withdrawn: 'quiet', not_authorised: 'quiet', active: 'good', pending: 'info', draft: 'quiet', ended: 'warn', none: 'quiet',
};

export function StatePills({ u }: { u: Pick<Unit, 'occupancy' | 'lease_state' | 'readiness' | 'marketing'> }) {
  const isAr = useIsAr();
  return <span className="flex flex-wrap gap-1">
    <Pill tone={STATE_TONE[u.occupancy]} text={word(OCCUPANCY, u.occupancy, isAr)} />
    <Pill tone={STATE_TONE[u.lease_state]} text={word(LEASE_STATE, u.lease_state, isAr)} />
    <Pill tone={STATE_TONE[u.readiness]} text={word(READINESS, u.readiness, isAr)} />
    <Pill tone={STATE_TONE[u.marketing]} text={word(MARKETING, u.marketing, isAr)} />
  </span>;
}

export default function PropertiesPage() {
  const isAr = useIsAr();
  const t = useT();
  const [filters, setFilters] = useState<Record<string, string>>({ q: '', occupancy: '', readiness: '', marketing: '', lease_state: '', building: '' });
  const { data, error, loading, reload } = usePmLoad((api) => api.portfolio(filters), [JSON.stringify(filters)]);
  const staff = usePmLoad((api) => api.staff(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<'building' | 'unit' | null>(null);
  const set = (k: string, v: string) => setFilters((f) => ({ ...f, [k]: v }));

  return <section className="space-y-4" aria-label={t('الأملاك', 'Properties')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الأملاك', 'Properties')}
      text={t('الوحدات التي تديرها الشركة، بحالاتها الأربع: الإشغال والعقد والجاهزية والتسويق.', 'The units the company manages, with their four states: occupancy, lease, readiness and marketing.')}
      onReload={() => void reload()} loading={loading}>
      {data?.can.manage && <>
        <button type="button" className="app-secondary" onClick={() => setForm(form === 'building' ? null : 'building')}><Building2 size={14} />{t('مبنى', 'Building')}</button>
        <button type="button" className="app-secondary" onClick={() => setForm(form === 'unit' ? null : 'unit')}><Plus size={14} />{t('وحدة', 'Unit')}</button>
      </>}
    </Heading>
    {form === 'building' && <BuildingForm staff={staff.data ?? []} onDone={() => { setForm(null); void reload(); }} />}
    {form === 'unit' && <UnitForm staff={staff.data ?? []} buildings={data?.buildings ?? []} onDone={() => { setForm(null); void reload(); }} />}

    {data && <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {(['occupancy', 'readiness', 'marketing', 'lease_state'] as const).map((k) => <div key={k} className="rounded-xl border border-[#e3ccb8aa] bg-white p-3 text-xs">
        <strong className="block text-[#6B4226]">{{ occupancy: t('الإشغال', 'Occupancy'), readiness: t('الجاهزية', 'Readiness'), marketing: t('التسويق', 'Marketing'), lease_state: t('العقد', 'Lease') }[k]}</strong>
        {Object.entries(data.counts[k] ?? {}).map(([state, n]) => <button type="button" key={state} className="me-2 underline-offset-2 hover:underline"
          onClick={() => set(k, filters[k] === state ? '' : state)}>{word({ occupancy: OCCUPANCY, readiness: READINESS, marketing: MARKETING, lease_state: LEASE_STATE }[k], state, isAr)} {String(n)}</button>)}
      </div>)}
    </div>}

    <div className="app-toolbar flex-wrap">
      <input className="form-input" placeholder={t('بحث بالوحدة أو المبنى أو المشروع', 'Search unit, building or project')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
      <select value={filters.building} onChange={(e) => set('building', e.target.value)} aria-label={t('المبنى', 'Building')}>
        <option value="">{t('كل المباني', 'All buildings')}</option>
        {data?.buildings.map((b) => <option key={String(b.id)} value={String(b.id)}>{String((isAr ? b.name : b.name_en) ?? b.name)}</option>)}
      </select>
      {Object.values(filters).some((v) => v) && <button type="button" className="app-secondary" onClick={() => setFilters({ q: '', occupancy: '', readiness: '', marketing: '', lease_state: '', building: '' })}>{t('مسح الفلاتر', 'Clear filters')}</button>}
    </div>

    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.units.length === 0 && <Empty text={t('لا توجد وحدات في هذا العرض.', 'No units in this view.')} />}
    <ul className="grid gap-2" aria-label={t('الوحدات', 'Units')}>
      {data?.units.map((u) => <li key={u.id} className="rounded-xl border border-[#e3ccb866] bg-white p-3">
        <button type="button" className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-start" onClick={() => setOpen(open === u.id ? null : u.id)} aria-expanded={open === u.id}>
          <span className="min-w-[180px] flex-1">
            <strong className="block text-sm text-[#6B4226]">{u.label}</strong>
            <small className="block text-xs text-charcoal/60">{[u.building?.name, u.project?.name, u.owners.map((o) => o.name).join(isAr ? '، ' : ', ')].filter(Boolean).join(' · ')}</small>
          </span>
          <StatePills u={u} />
          <span className="text-xs text-charcoal/60">{u.manager?.name ?? t('بلا مسؤول', 'No manager')}</span>
          {u.alerts.filter((a) => a !== 'no_manager').length > 0 && <span className="flex flex-wrap gap-1">{u.alerts.filter((a) => a !== 'no_manager').map((a) => <Pill key={a} tone="warn" text={word(ALERTS, a, isAr)} />)}</span>}
        </button>
        {open === u.id && <UnitPanel id={u.id} onChanged={() => void reload()} />}
      </li>)}
    </ul>
    {data && data.total > data.units.length && <p className="text-xs text-charcoal/60">{t(`يظهر ${data.units.length} من ${data.total}؛ ضيّق البحث.`, `Showing ${data.units.length} of ${data.total}; narrow the search.`)}</p>}
  </section>;
}

function UnitPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: u, error, reload } = usePmLoad((a) => a.unit(id), [id]);
  const [ask, setAsk] = useState<null | { field: string; value: string }>(null);
  const [ownerForm, setOwnerForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const { busy, error: actError, act } = useAct();
  const done = async () => { await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!u) return <Loading />;
  const d = u as UnitDetail;
  const stateButtons: Array<{ field: string; value: string; label: string; show: boolean }> = [
    { field: 'occupancy', value: 'vacant', label: t('شاغرة', 'Vacant'), show: Boolean(d.can.states) && d.occupancy !== 'vacant' },
    { field: 'occupancy', value: 'occupied', label: t('مشغولة', 'Occupied'), show: Boolean(d.can.states) && d.occupancy !== 'occupied' },
    { field: 'keys_with', value: 'office', label: t('المفاتيح لدى المكتب', 'Keys with the office'), show: Boolean(d.can.states) && d.keys_with !== 'office' },
    { field: 'readiness', value: 'ready', label: t('جاهزة', 'Ready'), show: Boolean(d.can.states) && d.readiness !== 'ready' },
    { field: 'readiness', value: 'repair', label: t('تحتاج صيانة', 'Needs repair'), show: Boolean(d.can.states) && d.readiness !== 'repair' },
    { field: 'readiness', value: 'blocked', label: t('موقوفة', 'Blocked'), show: Boolean(d.can.states) && d.readiness !== 'blocked' },
  ];
  const marketing: Array<{ value: string; label: string; show: boolean; reason: boolean }> = [
    { value: 'approved', label: t('اعتماد للتسويق', 'Approve for marketing'), show: Boolean(d.can.marketing) && ['not_authorised', 'withdrawn'].includes(d.marketing), reason: false },
    { value: 'published', label: t('نشر', 'Publish'), show: Boolean(d.can.marketing) && ['approved', 'paused'].includes(d.marketing), reason: false },
    { value: 'paused', label: t('إيقاف مؤقت', 'Pause'), show: Boolean(d.can.marketing) && d.marketing === 'published', reason: true },
    { value: 'withdrawn', label: t('سحب', 'Withdraw'), show: Boolean(d.can.marketing) && !['not_authorised', 'withdrawn'].includes(d.marketing), reason: true },
  ];
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <p>{t('رقم الوحدة', 'Unit number')}: <strong>{text(d.unit_number) || '—'}</strong></p>
      <p>{t('الدور', 'Floor')}: <strong>{text(d.floor) || '—'}</strong></p>
      <p>{t('المساحة', 'Area')}: <strong>{d.area ? `${d.area} ${t('م²', 'm²')}` : '—'}</strong></p>
      <p>{t('الغرف', 'Bedrooms')}: <strong>{d.bedrooms ?? '—'}</strong></p>
      <p>{t('المفاتيح', 'Keys')}: <strong>{word(KEYS, d.keys_with, isAr)}</strong></p>
      {d.inventory && <p>{t('حالة البيع لدى المطور', 'Developer\'s sales status')}: <strong>{text(d.inventory.sales_status)}</strong> <small className="text-charcoal/50">{t('(للقراءة فقط)', '(read only)')}</small></p>}
      <p>{t('الاتفاقية', 'Agreement')}: <strong>{d.agreement?.number ?? t('لا توجد', 'None')}</strong></p>
    </div>

    <Section title={t('الحالة', 'State')}>
      <StatePills u={d} />
      <div className="flex flex-wrap gap-2">
        {stateButtons.filter((b) => b.show).map((b) => <button key={`${b.field}${b.value}`} type="button" className="app-secondary" disabled={busy} onClick={() => setAsk(b)}>{b.label}</button>)}
        {marketing.filter((m) => m.show).map((m) => <button key={m.value} type="button" className="app-secondary" disabled={busy}
          onClick={() => (m.reason ? setAsk({ field: 'marketing', value: m.value }) : void act(() => api.property('marketing_set', { pm_unit_id: d.id, value: m.value }), done))}>{m.label}</button>)}
      </div>
      {ask && <ReasonForm label={t('السبب (يُحفظ في السجل)', 'Reason (kept in the history)')} action={t('تأكيد', 'Confirm')} onClose={() => setAsk(null)}
        onSubmit={async (reason) => {
          if (ask.field === 'marketing') await api.property('marketing_set', { pm_unit_id: d.id, value: ask.value, reason });
          else await api.property('state_set', { pm_unit_id: d.id, field: ask.field, value: ask.value, reason });
          setAsk(null); await done();
        }} />}
      <Refusal text={actError} />
      {([['ready', t('ما يمنع الجاهزية', 'What stops "ready"')], ['publish', t('ما يمنع النشر', 'What stops publishing')]] as const).map(([k, label]) =>
        d.blockers[k].length > 0 && <p key={k} className="text-xs text-amber-800">{label}: {d.blockers[k].map((b) => word(BLOCKERS, b, isAr)).join(isAr ? '، ' : ', ')}</p>)}
    </Section>

    <Section title={t('الملاك', 'Owners')} actions={d.can.ownership && <button type="button" className="app-secondary" onClick={() => setOwnerForm(!ownerForm)}><Plus size={13} />{t('حصة ملكية', 'Ownership share')}</button>}>
      {d.owners.length === 0 && <p className="text-xs text-amber-800">{t('لم يُسجّل مالك لهذه الوحدة.', 'No owner is recorded for this unit.')}</p>}
      <ul className="space-y-1">{(d.ownership_history as Row[]).map((o) => <li key={String(o.id)} className="flex flex-wrap items-center gap-2 text-xs">
        <strong>{text(o.name)}</strong> {String(o.share)}% · {dayText(o.since, isAr)} {o.until ? `→ ${dayText(o.until, isAr)}` : ''}
        {o.end_reason ? <span className="text-charcoal/60">({text(o.end_reason)})</span> : null}
        {d.can.ownership && !o.until && <EndOwnership unit={d.id} ownership={String(o.id)} onDone={done} />}
      </li>)}</ul>
      {ownerForm && <OwnershipForm unit={d.id} onDone={async () => { setOwnerForm(false); await done(); }} />}
    </Section>

    {d.can.history && <Section title={t('سجل التغييرات', 'Change history')} actions={<button type="button" className="app-secondary" onClick={() => setShowHistory(!showHistory)}><History size={13} />{showHistory ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</button>}>
      {showHistory && <HistoryList entity="unit" id={d.id} />}
    </Section>}
  </div>;
}

export function HistoryList({ entity, id }: { entity: string; id: string }) {
  const isAr = useIsAr();
  const { data, error } = usePmLoad((a) => a.history(entity, id), [entity, id]);
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  return <ol className="max-h-72 space-y-1 overflow-y-auto text-xs">
    {data.map((h) => <li key={String(h.id)} className="border-b border-[#e3ccb833] pb-1">
      <span className="text-charcoal/60">{new Date(String(h.at)).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</span> ·{' '}
      <strong>{String(h.action)}</strong> · {(h.actor as Person | null)?.name ?? text(h.source)}
      {h.reason ? <span> · {text(h.reason)}</span> : null}
    </li>)}
  </ol>;
}

function EndOwnership({ unit, ownership, onDone }: { unit: string; ownership: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="text-xs underline" onClick={() => setOpen(true)}>{t('إنهاء', 'End')}</button>;
  return <ReasonForm label={t('سبب إنهاء الملكية', 'Why does this ownership end?')} action={t('إنهاء اليوم', 'End today')} onClose={() => setOpen(false)}
    onSubmit={async (reason) => { await api.property('ownership_end', { pm_unit_id: unit, ownership_id: ownership, reason }); setOpen(false); await onDone(); }} />;
}

function OwnershipForm({ unit, onDone }: { unit: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [q, setQ] = useState('');
  const people = usePmLoad((a) => (q.length >= 2 ? a.parties({ q }) : Promise.resolve({ total: 0, parties: [], can: {} })), [q]);
  const [party, setParty] = useState('');
  const [share, setShare] = useState('100');
  const [since, setSince] = useState(riyadhToday());
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void act(() => api.property('ownership_add', { pm_unit_id: unit, party_id: party, share, effective_from: since }), onDone); }}>
    <label className="grid gap-1 text-xs">{t('ابحث عن الشخص', 'Find the person')}<input className="form-input text-xs" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    <label className="grid gap-1 text-xs">{t('المالك', 'Owner')}<select className="form-input text-xs" value={party} onChange={(e) => setParty(e.target.value)} required>
      <option value="">—</option>{people.data?.parties.map((p) => <option key={String(p.id)} value={String(p.id)}>{text(p.name)} {p.phone ? `· ${text(p.phone)}` : ''}</option>)}
    </select></label>
    <label className="grid gap-1 text-xs">{t('الحصة ٪', 'Share %')}<input className="form-input text-xs" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs">{t('منذ', 'Since')}<input type="date" className="form-input text-xs" value={since} onChange={(e) => setSince(e.target.value)} required /></label>
    <div className="sm:col-span-4"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

function BuildingForm({ staff, onDone }: { staff: Person[]; onDone: () => void }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [f, setF] = useState<Record<string, string>>({ name_ar: '', name_en: '', building_number: '', city: '', district: '', address: '', manager_user_id: '', areas: '' });
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  // Shared areas: one per line, its name; the key is made from the line's position.
  const areas = () => (f.areas ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    void act(() => api.property('building_save', { ...f, manager_user_id: f.manager_user_id || null, common_areas: areas() }), onDone); }}>
    {([['name_ar', t('الاسم بالعربية', 'Name in Arabic')], ['name_en', t('الاسم بالإنجليزية', 'Name in English')], ['building_number', t('رقم المبنى', 'Building number')],
      ['city', t('المدينة', 'City')], ['district', t('الحي', 'District')], ['address', t('العنوان', 'Address')]] as const).map(([k, label]) =>
      <label key={k} className="grid gap-1 text-xs">{label}<input className="form-input text-xs" value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>)}
    <label className="grid gap-1 text-xs">{t('المسؤول', 'Manager')}<select className="form-input text-xs" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
      <option value="">—</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')}<textarea className="form-input text-xs" rows={2} value={f.areas} onChange={(e) => set('areas', e.target.value)} /></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ المبنى', 'Save the building')}</button><Refusal text={error} /></div>
  </form>;
}

function UnitForm({ staff, buildings, onDone }: { staff: Person[]; buildings: Row[]; onDone: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const [mode, setMode] = useState<'inventory' | 'own'>('inventory');
  const [q, setQ] = useState('');
  const found = usePmLoad((a) => (mode === 'inventory' && q.length >= 1 ? a.inventorySearch(q) : Promise.resolve([])), [q, mode]);
  const [f, setF] = useState<Record<string, string>>({ inventory_unit_id: '', label: '', building_id: '', floor: '', area: '', bedrooms: '', unit_type: '', manager_user_id: '' });
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    const payload: Row = { building_id: f.building_id || null, manager_user_id: f.manager_user_id || null };
    if (mode === 'inventory') payload.inventory_unit_id = f.inventory_unit_id;
    else Object.assign(payload, { label: f.label, floor: f.floor, area: f.area, bedrooms: f.bedrooms, unit_type: f.unit_type });
    void act(() => api.property('unit_save', payload), onDone); }}>
    <div className="flex gap-2 sm:col-span-3" role="radiogroup">
      <label className="text-xs"><input type="radio" checked={mode === 'inventory'} onChange={() => setMode('inventory')} /> {t('وحدة من مخزون المطور', 'A developer\'s unit')}</label>
      <label className="text-xs"><input type="radio" checked={mode === 'own'} onChange={() => setMode('own')} /> {t('وحدة خارج المخزون', 'A unit in no inventory')}</label>
    </div>
    {mode === 'inventory' ? <>
      <label className="grid gap-1 text-xs">{t('ابحث برمز الوحدة أو المشروع', 'Search by unit code or project')}<input className="form-input text-xs" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <label className="grid gap-1 text-xs sm:col-span-2">{t('الوحدة', 'Unit')}<select className="form-input text-xs" value={f.inventory_unit_id} onChange={(e) => set('inventory_unit_id', e.target.value)} required>
        <option value="">—</option>{found.data?.map((r) => <option key={String(r.id)} value={String(r.id)} disabled={Boolean(r.managed)}>
          {text(r.code ?? r.number)} · {text(r.project)} · {text(r.sales_status)}{r.managed ? t(' (مُدارة)', ' (managed)') : ''}</option>)}
      </select></label>
    </> : ([['label', t('اسم الوحدة', 'Unit name')], ['floor', t('الدور', 'Floor')], ['area', t('المساحة م²', 'Area m²')], ['bedrooms', t('الغرف', 'Bedrooms')], ['unit_type', t('النوع', 'Type')]] as const).map(([k, label]) =>
      <label key={k} className="grid gap-1 text-xs">{label}<input className="form-input text-xs" value={f[k]} onChange={(e) => set(k, e.target.value)} required={k === 'label'} /></label>)}
    <label className="grid gap-1 text-xs">{t('المبنى', 'Building')}<select className="form-input text-xs" value={f.building_id} onChange={(e) => set('building_id', e.target.value)}>
      <option value="">—</option>{buildings.map((b) => <option key={String(b.id)} value={String(b.id)}>{text(isAr ? b.name : b.name_en)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المسؤول', 'Manager')}<select className="form-input text-xs" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
      <option value="">{t('مسؤول المبنى', 'The building\'s manager')}</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ الوحدة', 'Save the unit')}</button><Refusal text={error} /></div>
  </form>;
}
