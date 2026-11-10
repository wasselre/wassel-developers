/**
 * Property management → «الأملاك»: buildings and managed units with their four rental
 * states (app_pm_portfolio, app_pm_unit). A state changes by a recorded step; a correction
 * by hand needs a reason, and the database names what blocks it.
 *
 * Before a new building or a unit in no inventory is saved, the forms show what it may
 * repeat (app_pm_property_matches); adding it anyway needs a reason. A unit nobody would be in
 * charge of is saved only once the person has seen who will see it (app_pm_unit_viewers); its
 * manager and building can be set later from the unit (unit_assign). A sold developer's unit
 * offers its buyer in Sales as the owner (app_pm_sold_buyer), asking who someone already on
 * file with the buyer's phone is, and whether the owners recorded before end on the sale day.
 * Every save carries a request key, so a repeat after a dropped connection saves nothing twice.
 */
import { useContext, useState } from 'react';
import { Building2, History, Plus, UserCheck, Users } from 'lucide-react';
import { dayText } from '@/lib/commerce/format';
import { STATUS_OPTIONS } from '@/lib/inventory/commercial';
import { PmApiContext, requestKey, type Person, type PropertyMatch, type Row, type SoldBuyer, type Unit, type UnitDetail, type UnitViewers } from '@/lib/propertyManagement/api';
import { ALERTS, BLOCKERS, KEYS, LEASE_STATE, MARKETING, MATCH_WHY, OCCUPANCY, READINESS, historyWord, pmError, storedText, word } from '@/lib/propertyManagement/labels';

/** A refusal that says the save found likely duplicates the form had not shown yet (someone saved one meanwhile). */
const isDuplicateRefusal = (e: unknown) => String(e instanceof Error ? e.message : e).startsWith('possible_duplicate');
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, riyadhToday, text, useAct, useIsAr, usePmLoad, useT } from './parts';

const STATE_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'quiet'> = {
  vacant: 'info', occupied: 'good', unknown: 'warn', ready: 'good', inspection_required: 'warn', repair: 'bad', cleaning: 'warn', blocked: 'bad',
  published: 'good', approved: 'info', paused: 'warn', withdrawn: 'quiet', not_authorised: 'quiet', active: 'good', pending: 'info', draft: 'quiet', ended: 'warn', none: 'quiet',
};
const SAVE_CLASS = 'app-secondary disabled:cursor-not-allowed disabled:opacity-50';

/** The developer's sales status in the person's words (the inventory's own labels). */
function salesStatus(code: unknown, isAr: boolean): string {
  const o = STATUS_OPTIONS.find((x) => x.value === code);
  return o ? (isAr ? o.label_ar : o.label_en) : text(code);
}
function personName(p: Person | null | undefined, isAr: boolean): string {
  return (isAr ? p?.name : p?.name_en ?? p?.name) ?? '';
}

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
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(null);
  const [buildingHistory, setBuildingHistory] = useState(false);
  const set = (k: string, v: string) => { setFilters((f) => ({ ...f, [k]: v })); if (k === 'building') setBuildingHistory(false); };
  const saved = (message: string, warn = false) => { setForm(null); setNotice({ text: message, warn }); void reload(); };

  return <section className="space-y-4" aria-label={t('الأملاك', 'Properties')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الأملاك', 'Properties')}
      text={t('الوحدات التي تديرها الشركة، بحالاتها الأربع: الإشغال والعقد والجاهزية والتسويق.', 'The units the company manages, with their four states: occupancy, lease, readiness and marketing.')}
      onReload={() => void reload()} loading={loading}>
      {data?.can.manage && <>
        <button type="button" className="app-secondary" onClick={() => { setNotice(null); setForm(form === 'building' ? null : 'building'); }}><Building2 size={14} />{t('مبنى', 'Building')}</button>
        <button type="button" className="app-secondary" onClick={() => { setNotice(null); setForm(form === 'unit' ? null : 'unit'); }}><Plus size={14} />{t('وحدة', 'Unit')}</button>
      </>}
    </Heading>
    {notice && <p role="status" className={`rounded-lg p-3 text-sm ${notice.warn ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>}
    {form === 'building' && <BuildingForm staff={staff.data ?? []} onDone={saved} />}
    {form === 'unit' && <UnitForm staff={staff.data ?? []} buildings={data?.buildings ?? []} canOwnership={Boolean(data?.can.ownership)} onDone={saved} />}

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
      {filters.building && data?.can.history && <button type="button" className="app-secondary" aria-expanded={buildingHistory} onClick={() => setBuildingHistory(!buildingHistory)}>
        <History size={14} />{t('سجل المبنى', 'Building history')}</button>}
      {Object.values(filters).some((v) => v) && <button type="button" className="app-secondary" onClick={() => setFilters({ q: '', occupancy: '', readiness: '', marketing: '', lease_state: '', building: '' })}>{t('مسح الفلاتر', 'Clear filters')}</button>}
    </div>
    {buildingHistory && filters.building && <Section title={t('سجل تغييرات المبنى', 'The building\'s change history')}><HistoryList entity="building" id={filters.building} /></Section>}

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
          <span className="text-xs text-charcoal/60">{u.manager ? personName(u.manager, isAr) : t('بلا مسؤول', 'No manager')}</span>
          {u.alerts.filter((a) => a !== 'no_manager').length > 0 && <span className="flex flex-wrap gap-1">{u.alerts.filter((a) => a !== 'no_manager').map((a) => <Pill key={a} tone="warn" text={word(ALERTS, a, isAr)} />)}</span>}
        </button>
        {open === u.id && <UnitPanel id={u.id} staff={staff.data ?? []} buildings={data?.buildings ?? []} onChanged={() => void reload()} />}
      </li>)}
    </ul>
    {data && data.total > data.units.length && <p className="text-xs text-charcoal/60">{t(`يظهر ${data.units.length} من ${data.total}؛ ضيّق البحث.`, `Showing ${data.units.length} of ${data.total}; narrow the search.`)}</p>}
  </section>;
}

function UnitPanel({ id, staff, buildings, onChanged }: { id: string; staff: Person[]; buildings: Row[]; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: u, error, reload } = usePmLoad((a) => a.unit(id), [id]);
  const [ask, setAsk] = useState<null | { field: string; value: string }>(null);
  const [ownerForm, setOwnerForm] = useState(false);
  const [assign, setAssign] = useState(false);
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
      {d.inventory && <p>{t('حالة البيع لدى المطور', 'Developer\'s sales status')}: <strong>{salesStatus(d.inventory.sales_status, isAr)}</strong> <small className="text-charcoal/50">{t('(للقراءة فقط)', '(read only)')}</small></p>}
      <p>{t('الاتفاقية', 'Agreement')}: <strong>{d.agreement?.number ?? t('لا توجد', 'None')}</strong></p>
    </div>

    <Section title={t('المسؤول عن الوحدة', 'Who is in charge')} actions={d.can.manage && <button type="button" className="app-secondary" aria-expanded={assign} onClick={() => setAssign(!assign)}>
      <Users size={13} />{t('تغيير المسؤول أو المبنى', 'Change the manager or building')}</button>}>
      <p className="text-xs">{d.manager ? personName(d.manager, isAr) : <span className="text-amber-800">{t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.')}</span>}
        {d.building ? ` · ${t('المبنى', 'Building')}: ${text(isAr ? d.building.name : d.building.name_en ?? d.building.name)}` : ''}</p>
      {assign && <AssignForm unit={d} staff={staff} buildings={buildings} onDone={async () => { setAssign(false); await done(); }} />}
    </Section>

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
      {d.inventory?.sales_status === 'sold' && d.can.ownership && <BuyerOffer unit={d.id} inventory={d.inventory.id} onDone={done} />}
      <ul className="space-y-1">{(d.ownership_history as Row[]).map((o) => <li key={String(o.id)} className="flex flex-wrap items-center gap-2 text-xs">
        <strong>{text(o.name)}</strong> {String(o.share)}% · {dayText(o.since, isAr)} {o.until ? `→ ${dayText(o.until, isAr)}` : ''}
        {o.end_reason ? <span className="text-charcoal/60">({storedText(text(o.end_reason), isAr)})</span> : null}
        {d.can.ownership && !o.until && <EndOwnership unit={d.id} ownership={String(o.id)} onDone={done} />}
      </li>)}</ul>
      {ownerForm && <OwnershipForm unit={d.id} onDone={async () => { setOwnerForm(false); await done(); }} />}
    </Section>

    {d.can.history && <Section title={t('سجل التغييرات', 'Change history')} actions={<button type="button" className="app-secondary" onClick={() => setShowHistory(!showHistory)}><History size={13} />{showHistory ? t('إخفاء', 'Hide') : t('عرض', 'Show')}</button>}>
      {showHistory && <HistoryList entity="unit" id={d.id} />}
    </Section>}
  </div>;
}

/** Who is in charge of a unit and its building, set after it was added (unit_assign). */
function AssignForm({ unit, staff, buildings, onDone }: { unit: UnitDetail; staff: Person[]; buildings: Row[]; onDone: () => Promise<void> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const [building, setBuilding] = useState(String((unit as Row).building_id ?? unit.building?.id ?? ''));
  const own = String((unit as Row).own_manager_id ?? '');
  // A manager who no longer works in property management is not offered again: choose someone else.
  // Decided only from a staff list that has loaded, so a list that failed never empties the manager.
  const gone = Boolean(own) && staff.length > 0 && !staff.some((s) => s.id === own);
  const [picked, setPicked] = useState<string | null>(null);
  const manager = picked ?? (gone ? '' : own);
  const setManager = (v: string) => setPicked(v);
  const [viewers, setViewers] = useState<UnitViewers | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  const b = buildings.find((x) => String(x.id) === building);
  const buildingManager = (b?.manager as Person | null | undefined) ?? null;
  const inCharge = Boolean(manager || buildingManager);
  const pick = (setter: (v: string) => void) => (v: string) => { setter(v); setViewers(null); setConfirmed(false); setMatches(null); };
  const moving = Boolean(building) && building !== String((unit as Row).building_id ?? unit.building?.id ?? '');
  const search = () => api.propertyMatches('unit', { id: unit.id, building_id: building, label: unit.label, unit_number: unit.unit_number });
  const save = () => act(async () => {
    let seen = matches;
    if (moving && seen === null) { seen = await search(); setMatches(seen); if (seen.length > 0) return; }
    if (!inCharge && !confirmed) { setViewers(await api.unitViewers(building || null, null)); return; }
    try {
      await api.property('unit_assign', { pm_unit_id: unit.id, building_id: building || null, manager_user_id: manager || null,
        ...(inCharge ? {} : { confirm_no_manager: true }), ...(seen && seen.length > 0 ? { duplicate_reason: reason } : {}) });
    } catch (e) {
      // Someone added a likely duplicate meanwhile: show it and ask for the reason.
      if (isDuplicateRefusal(e)) { setMatches(await search()); return; }
      throw e;
    }
    await onDone();
  });
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <label className="grid gap-1 text-xs">{t('المبنى', 'Building')}<select className="form-input text-xs" value={building} onChange={(e) => pick(setBuilding)(e.target.value)}>
      <option value="">—</option>{buildings.map((x) => <option key={String(x.id)} value={String(x.id)}>{text(isAr ? x.name : x.name_en)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المسؤول', 'Manager')}<select className="form-input text-xs" value={manager} onChange={(e) => pick(setManager)(e.target.value)}>
      <option value="">{buildingManager ? t(`مسؤول المبنى: ${personName(buildingManager, true)}`, `The building's manager: ${personName(buildingManager, false)}`) : t('لا أحد', 'Nobody')}</option>
      {Boolean(own) && !staff.some((s) => s.id === own) && <option value={own} disabled>
        {personName(unit.manager, isAr)}{gone ? ` ${t('(لم يعد ضمن موظفي الأملاك)', '(no longer property staff)')}` : ''}</option>}
      {staff.map((s) => <option key={s.id} value={s.id}>{personName(s, isAr)}</option>)}</select></label>
    {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    {gone && <p className="text-xs text-amber-900 sm:col-span-3">{t(`${personName(unit.manager, true)} لم يعد يعمل في إدارة الأملاك؛ اختر مسؤولاً جديداً.`, `${personName(unit.manager, false)} no longer works in property management; choose a new manager.`)}</p>}
    {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    <div className="sm:col-span-3"><button type="submit" className={SAVE_CLASS} disabled={busy || (Boolean(viewers) && !inCharge && !confirmed)}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

export function HistoryList({ entity, id }: { entity: string; id: string }) {
  const isAr = useIsAr();
  const { data, error } = usePmLoad((a) => a.history(entity, id), [entity, id]);
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <p className="text-xs text-charcoal/60">{isAr ? 'لا تغييرات مسجلة.' : 'No changes recorded.'}</p>;
  return <ol className="max-h-72 space-y-1 overflow-y-auto text-xs">
    {data.map((h) => <li key={String(h.id)} className="border-b border-[#e3ccb833] pb-1">
      <span className="text-charcoal/60">{new Date(String(h.at)).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</span> ·{' '}
      <strong>{historyWord(String(h.action), isAr)}</strong> · {personName(h.actor as Person | null, isAr) || text(h.source)}
      {h.reason ? <span> · {storedText(text(h.reason), isAr)}</span> : null}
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
    <label className="grid gap-1 text-xs">{t('الحصة %', 'Share %')}<input className="form-input text-xs" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs">{t('منذ', 'Since')}<input type="date" className="form-input text-xs" value={since} onChange={(e) => setSince(e.target.value)} required /></label>
    <div className="sm:col-span-4"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

/** What a new building or unit may repeat, and the reason to add it anyway (kept in the history). */
function MatchList({ matches, reason, setReason }: { matches: PropertyMatch[]; reason: string; setReason: (v: string) => void }) {
  const isAr = useIsAr();
  const t = useT();
  const name = (m: PropertyMatch) => (m.kind === 'building'
    ? [isAr ? m.name : m.name_en ?? m.name, m.number, m.district, m.city]
    : [m.label, m.unit_number ? t(`رقم ${m.unit_number}`, `No. ${m.unit_number}`) : null, isAr ? m.building?.name : m.building?.name_en ?? m.building?.name]
  ).filter(Boolean).join(' · ');
  return <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs sm:col-span-3" role="status">
    <strong className="block text-amber-900">{t('قد يكون هذا مسجلاً من قبل:', 'This may already be on file:')}</strong>
    <ul className="space-y-1">{matches.map((m, i) => <li key={m.id ?? `hidden-${i}`} className="flex flex-wrap items-center gap-2">
      {m.visible ? <span className="min-w-0 break-words font-semibold">{name(m)}</span>
        : <span className="text-charcoal/70">{m.kind === 'building' ? t('مبنى لا يمكنك فتحه', 'A building you cannot open') : t('وحدة لا يمكنك فتحها', 'A unit you cannot open')}</span>}
      <Pill tone="warn" text={word(MATCH_WHY, m.why, isAr)} />
    </li>)}</ul>
    <label className="grid gap-1">{t('إن كان جديداً فعلاً، اكتب لماذا في ثلاثة أحرف على الأقل (يُحفظ في السجل)', 'If it really is new, write why in at least 3 letters (kept in the history)')}
      <input className="form-input text-xs" value={reason} minLength={3} maxLength={500} required
        onChange={(e) => { e.target.setCustomValidity(e.target.value.trim().length >= 3 ? '' : t('اكتب ثلاثة أحرف على الأقل، دون عدّ المسافات.', 'Write at least 3 letters; spaces do not count.')); setReason(e.target.value); }} /></label>
  </div>;
}

/** A unit nobody would be in charge of: who will see it, named before it is saved. */
function NoManagerNotice({ viewers, confirmed, setConfirmed }: { viewers: UnitViewers; confirmed: boolean; setConfirmed: (v: boolean) => void }) {
  const isAr = useIsAr();
  const t = useT();
  const names = viewers.people.map((p) => `${personName(p, isAr)}${p.system_owner ? t(' (مالك النظام)', ' (system owner)') : ''}`);
  return <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs sm:col-span-3" role="status">
    <strong className="block text-amber-900">{t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.')}</strong>
    {viewers.everyone
      ? <p>{t('سيراها كل من في مساحة العمل هذه، لأن دورها الافتراضي يعرض كل الوحدات.', 'Everyone in this workspace will see it: its default role shows every unit.')}</p>
      : <><p>{t('لن يراها إلا من يرى كل الوحدات:', 'Only the people who see every unit will see it:')}</p>
        <p className="break-words font-semibold">{names.length ? names.join(isAr ? '، ' : ', ') : t('لا أحد', 'Nobody')}</p></>}
    {!viewers.you_see && !viewers.everyone && <p className="font-semibold text-amber-900">{t('ولن تراها أنت بعد حفظها.', 'You will not see it yourself once it is saved.')}</p>}
    <p className="text-charcoal/70">{t('اختر مسؤولاً أو مبنى له مسؤول، أو احفظها هكذا ثم عيّن مسؤولها من الوحدة.', 'Choose a manager or a building with one, or save it as it is and set its manager from the unit later.')}</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{t('أحفظها بلا مسؤول', 'Save it with nobody in charge')}</label>
  </div>;
}

/** What the person decides about a sold unit's buyer: who has the phone, the share, the start, and the owners before. */
interface BuyerChoice { share: string; from: string; phoneMatch: '' | 'same' | 'different'; endCurrent: boolean }
function buyerChoice(buyer: SoldBuyer | null | undefined): BuyerChoice {
  const owned = (buyer?.owners ?? []).length > 0;
  const free = Number(buyer?.free_share ?? 100);
  return { share: String(free > 0 ? free : 100), from: buyer?.from ?? riyadhToday(), phoneMatch: '', endCurrent: owned && free <= 0 };
}
function buyerPayload(c: BuyerChoice): Row {
  return { share: c.share, effective_from: c.from, ...(c.phoneMatch ? { phone_match: c.phoneMatch } : {}), ...(c.endCurrent ? { end_current: true } : {}) };
}
function BuyerLine({ buyer }: { buyer: SoldBuyer }) {
  const isAr = useIsAr();
  const t = useT();
  return <p className="min-w-[200px] flex-1 break-words">{t('المشتري في المبيعات', 'Buyer in Sales')}: <strong>{text(buyer.client?.name)}</strong>
    {buyer.client?.phone ? <> · <bdi>{buyer.client.phone}</bdi></> : null}
    {buyer.sold_on ? ` · ${t('بيعت في', 'sold on')} ${dayText(buyer.sold_on, isAr)}` : ` · ${t('لا يذكر الحجز تاريخ البيع', 'the reservation gives no sale date')}`}
    {buyer.party ? ` · ${t('له سجل في الأشخاص', 'already in People')}` : ''}</p>;
}
function BuyerFields({ buyer, value, onChange }: { buyer: SoldBuyer; value: BuyerChoice; onChange: (v: BuyerChoice) => void }) {
  const isAr = useIsAr();
  const t = useT();
  const set = (patch: Partial<BuyerChoice>) => onChange({ ...value, ...patch });
  const match = buyer.phone_match;
  const owners = buyer.owners ?? [];
  const start = /^\d{4}-\d{2}-\d{2}$/.test(value.from) ? Date.parse(`${value.from}T00:00:00Z`) : NaN;
  const dayBefore = Number.isNaN(start) ? null : new Date(start - 86400000).toISOString().slice(0, 10);
  return <div className="w-full space-y-2">
    {match && <fieldset className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-2">
      <legend className="px-1 font-semibold text-amber-900">{match.name ? <>{t('في الأشخاص من يحمل هذا الجوال:', 'Someone in People has this phone:')} <bdi>{text(match.name)}</bdi></>
        : t('في الأشخاص شخص يحمل هذا الجوال', 'Someone in People has this phone')}</legend>
      {match.linked_elsewhere
        ? <p>{t('وهو مرتبط بعميل آخر في المبيعات، فسيُسجّل المشتري شخصاً مستقلاً بلا هذا الجوال.', 'They are linked to another Sales client, so the buyer is added as a separate person without this phone.')}</p>
        : <label className="flex items-center gap-2"><input type="radio" name="buyer-phone-match" checked={value.phoneMatch === 'same'} onChange={() => set({ phoneMatch: 'same' })} required />
          {match.name ? t(`نعم، ${text(match.name)} هو المشتري نفسه`, `Yes, ${text(match.name)} is the buyer`) : t('نعم، هو المشتري نفسه', 'Yes, that person is the buyer')}</label>}
      <label className="flex items-center gap-2"><input type="radio" name="buyer-phone-match" checked={value.phoneMatch === 'different'} onChange={() => set({ phoneMatch: 'different' })} required />
        {t('لا، شخص آخر: سجّل المشتري بلا هذا الجوال', 'No, someone else: add the buyer without this phone')}</label>
    </fieldset>}
    {owners.length > 0 && <div className="space-y-1">
      <p>{t('المالك في تاريخ البيع:', 'Owner on the sale date:')} {owners.map((o, i) => <span key={o.ownership_id}>{i > 0 ? (isAr ? '، ' : ', ') : ''}<bdi>{text(o.name)}</bdi> {String(o.share)}%</span>)}</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={value.endCurrent} onChange={(e) => set({ endCurrent: e.target.checked })} />
        {dayBefore ? t(`تنتهي حصصهم في ${dayText(dayBefore, true)}، اليوم السابق لبدء حصة المشتري`, `Their shares end on ${dayText(dayBefore, false)}, the day before the buyer's starts`)
          : t('تنتهي حصصهم في اليوم السابق لبدء حصة المشتري', 'Their shares end the day before the buyer\'s starts')}</label>
    </div>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1">{t('حصة المشتري %', 'The buyer\'s share %')}<input className="form-input w-24 text-xs" type="number" min={0.0001} max={100} step="any" value={value.share}
        onChange={(e) => set({ share: e.target.value })} required /></label>
      <label className="grid gap-1">{t('من تاريخ', 'From')}<input className="form-input text-xs" type="date" max={riyadhToday()} value={value.from} onChange={(e) => set({ from: e.target.value })} required /></label>
    </div>
  </div>;
}

/** The buyer on a sold developer's unit, offered as its owner with the share to confirm. */
function BuyerOffer({ unit, inventory, onDone }: { unit: string; inventory: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const { data } = usePmLoad((a) => a.soldBuyer(inventory), [inventory]);
  const [choice, setChoice] = useState<BuyerChoice | null>(null);
  const [key] = useState(requestKey);
  const { busy, error, act } = useAct();
  if (!data?.found || data.owner) return null;
  if (!data.visible) return <p className="text-xs text-charcoal/60">{t('المشتري مسجّل في المبيعات وليس من عملائك؛ اطلب إضافته مالكاً ممن يرى هذا العميل في المبيعات ويسجّل الملكية.', 'The buyer is recorded in Sales but is not one of your clients; ask someone who sees this client in Sales and records owners to add them.')}</p>;
  const value = choice ?? buyerChoice(data);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2 text-xs" onSubmit={(e) => { e.preventDefault();
    void act(() => api.property('buyer_owner_add', { pm_unit_id: unit, request_key: key, ...buyerPayload(value) }), onDone); }}>
    <BuyerLine buyer={data} />
    {data.can?.add ? <>
      <BuyerFields buyer={data} value={value} onChange={setChoice} />
      <button type="submit" className="app-secondary" disabled={busy}><UserCheck size={13} />{t('إضافة المشتري مالكاً', 'Add the buyer as owner')}</button>
    </> : <span className="text-charcoal/60">{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص.', 'Adding a new person needs the permission to add people.')}</span>}
    <div className="w-full"><Refusal text={error} /></div>
  </form>;
}

function BuildingForm({ staff, onDone }: { staff: Person[]; onDone: (message: string) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const [f, setF] = useState<Record<string, string>>({ name_ar: '', name_en: '', building_number: '', city: '', district: '', address: '', manager_user_id: '', areas: '' });
  // One key for what this form adds: a repeat after a dropped connection returns the first save.
  const [key] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  // A change to what is being added is searched again.
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); if (k !== 'areas' && k !== 'address') setMatches(null); };
  // Shared areas: one per line, its name; the key is made from the line's position.
  const areas = () => (f.areas ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((name, i) => ({ key: `area_${i + 1}`, label_ar: name, label_en: name }));
  const save = () => act(async () => {
    const payload: Row = { ...f, manager_user_id: f.manager_user_id || null, common_areas: areas(), request_key: key };
    let seen = matches;
    if (seen === null) {
      seen = await api.propertyMatches('building', payload);
      setMatches(seen);
      if (seen.length > 0) return;
    }
    try {
      await api.property('building_save', seen.length > 0 ? { ...payload, duplicate_reason: reason } : payload);
    } catch (e) {
      // Someone added a likely duplicate meanwhile: show it and ask for the reason.
      if (isDuplicateRefusal(e)) { setMatches(await api.propertyMatches('building', payload)); return; }
      throw e;
    }
    onDone(t('حُفظ المبنى.', 'The building is saved.'));
  });
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    {([['name_ar', t('الاسم بالعربية', 'Name in Arabic')], ['name_en', t('الاسم بالإنجليزية', 'Name in English')], ['building_number', t('رقم المبنى', 'Building number')],
      ['city', t('المدينة', 'City')], ['district', t('الحي', 'District')], ['address', t('العنوان', 'Address')]] as const).map(([k, label]) =>
      <label key={k} className="grid gap-1 text-xs">{label}<input className="form-input text-xs" value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>)}
    <label className="grid gap-1 text-xs">{t('المسؤول', 'Manager')}<select className="form-input text-xs" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
      <option value="">—</option>{staff.map((s) => <option key={s.id} value={s.id}>{personName(s, isAr)}</option>)}</select></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('المناطق المشتركة (سطر لكل منطقة)', 'Shared areas (one per line)')}<textarea className="form-input text-xs" rows={2} value={f.areas} onChange={(e) => set('areas', e.target.value)} /></label>
    {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    <div className="sm:col-span-3"><button type="submit" className={SAVE_CLASS} disabled={busy}>{matches?.length ? t('حفظه مبنىً جديداً', 'Save it as a new building') : t('حفظ المبنى', 'Save the building')}</button><Refusal text={error} /></div>
  </form>;
}

function UnitForm({ staff, buildings, canOwnership, onDone }: { staff: Person[]; buildings: Row[]; canOwnership: boolean; onDone: (message: string, warn?: boolean) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(PmApiContext);
  const [mode, setModeRaw] = useState<'inventory' | 'own'>('inventory');
  const [q, setQ] = useState('');
  const found = usePmLoad((a) => (mode === 'inventory' && q.length >= 1 ? a.inventorySearch(q) : Promise.resolve([])), [q, mode]);
  const [f, setF] = useState<Record<string, string>>({ inventory_unit_id: '', label: '', unit_number: '', building_id: '', floor: '', area: '', bedrooms: '', unit_type: '', manager_user_id: '' });
  // One key for the unit and one for its buyer: a repeat after a dropped connection saves nothing twice.
  const [key] = useState(requestKey);
  const [buyerKey] = useState(requestKey);
  const [matches, setMatches] = useState<PropertyMatch[] | null>(null);
  const [reason, setReason] = useState('');
  const [viewers, setViewers] = useState<UnitViewers | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [addBuyer, setAddBuyer] = useState(true);
  const [choice, setChoice] = useState<BuyerChoice | null>(null);
  const buyer = usePmLoad((a) => (mode === 'inventory' && f.inventory_unit_id ? a.soldBuyer(f.inventory_unit_id) : Promise.resolve(null)), [mode, f.inventory_unit_id]);
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    if (['label', 'unit_number', 'building_id'].includes(k)) setMatches(null);
    if (['building_id', 'manager_user_id'].includes(k)) { setViewers(null); setConfirmed(false); }
    if (k === 'inventory_unit_id') setChoice(null);
  };
  const setMode = (m: 'inventory' | 'own') => { setModeRaw(m); setMatches(null); };
  const building = buildings.find((b) => String(b.id) === f.building_id);
  const buildingManager = (building?.manager as Person | null | undefined) ?? null;
  // Who will be in charge: the person chosen here, else the building's manager.
  const inCharge = Boolean(f.manager_user_id || buildingManager);
  const offer = buyer.data?.found && buyer.data.visible && !buyer.data.owner && buyer.data.can?.add && canOwnership ? buyer.data : null;
  const buyerValue = choice ?? buyerChoice(offer);
  const save = () => act(async () => {
    const payload: Row = { building_id: f.building_id || null, manager_user_id: f.manager_user_id || null, request_key: key };
    if (mode === 'inventory') payload.inventory_unit_id = f.inventory_unit_id;
    else Object.assign(payload, { label: f.label, unit_number: f.unit_number, floor: f.floor, area: f.area, bedrooms: f.bedrooms, unit_type: f.unit_type });
    // The first press shows both what it may repeat and who will see it, so nothing is asked twice.
    const firstSearch = mode === 'own' && matches === null;
    const [seen, who] = await Promise.all([
      firstSearch ? api.propertyMatches('unit', payload) : Promise.resolve(matches ?? []),
      !inCharge && !viewers ? api.unitViewers(f.building_id || null, null) : Promise.resolve(viewers),
    ]);
    setMatches(seen); setViewers(who);
    if ((firstSearch && seen.length > 0) || (!inCharge && !confirmed)) return;
    if (seen.length > 0) payload.duplicate_reason = reason;
    if (!inCharge) payload.confirm_no_manager = true;
    let saved: Row;
    try {
      saved = await api.property('unit_save', payload);
    } catch (e) {
      // Someone added a likely duplicate meanwhile: show it and ask for the reason.
      if (isDuplicateRefusal(e)) { setMatches(await api.propertyMatches('unit', payload)); return; }
      throw e;
    }
    let message = saved.repeated ? t('هذه الوحدة محفوظة من قبل.', 'This unit was already saved.') : t('حُفظت الوحدة.', 'The unit is saved.');
    let warn = false;
    if (offer && addBuyer) {
      try {
        await api.property('buyer_owner_add', { pm_unit_id: saved.id, request_key: buyerKey, ...buyerPayload(buyerValue) });
        message = t('حُفظت الوحدة وأُضيف المشتري مالكاً.', 'The unit is saved and the buyer added as its owner.');
      } catch (e) {
        // The unit is kept: say so, and where to add the owner.
        message = t(`حُفظت الوحدة، ولم يُضف المالك: ${pmError(e, true)} أضفه من قسم الملاك في الوحدة.`,
          `The unit is saved, but the owner was not added: ${pmError(e, false)} Add them from the unit's Owners section.`);
        warn = true;
      }
    }
    onDone(message, warn);
  });
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <div className="flex flex-wrap gap-3 sm:col-span-3" role="radiogroup" aria-label={t('نوع الوحدة', 'Kind of unit')}>
      <label className="text-xs"><input type="radio" name="unit-source" checked={mode === 'inventory'} onChange={() => setMode('inventory')} /> {t('وحدة من مخزون المطور', 'A developer\'s unit')}</label>
      <label className="text-xs"><input type="radio" name="unit-source" checked={mode === 'own'} onChange={() => setMode('own')} /> {t('وحدة خارج المخزون', 'A unit in no inventory')}</label>
    </div>
    {mode === 'inventory' ? <>
      <label className="grid gap-1 text-xs">{t('ابحث برمز الوحدة أو المشروع', 'Search by unit code or project')}<input className="form-input text-xs" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <label className="grid gap-1 text-xs sm:col-span-2">{t('الوحدة', 'Unit')}<select className="form-input text-xs" value={f.inventory_unit_id} onChange={(e) => set('inventory_unit_id', e.target.value)} required>
        <option value="">—</option>{found.data?.map((r) => <option key={String(r.id)} value={String(r.id)} disabled={Boolean(r.managed)}>
          {text(r.code ?? r.number)} · {text(r.project)} · {salesStatus(r.sales_status, isAr)}{r.managed ? t(' (مُدارة)', ' (managed)') : ''}</option>)}
      </select></label>
      {buyer.data?.found && <div className="space-y-2 rounded-lg bg-cream/40 p-2 text-xs sm:col-span-3">
        {!buyer.data.visible ? <p className="text-charcoal/60">{t('المشتري مسجّل في المبيعات وليس من عملائك؛ بعد الحفظ اطلب إضافته مالكاً ممن يرى هذا العميل في المبيعات ويسجّل الملكية.', 'The buyer is recorded in Sales but is not one of your clients; after saving, ask someone who sees this client in Sales and records owners to add them.')}</p>
          : <><BuyerLine buyer={buyer.data} />
            {offer ? <>
              <label className="flex items-center gap-1"><input type="checkbox" checked={addBuyer} onChange={(e) => setAddBuyer(e.target.checked)} />{t('إضافة المشتري مالكاً عند الحفظ', 'Add the buyer as owner when saving')}</label>
              {addBuyer && <BuyerFields buyer={offer} value={buyerValue} onChange={setChoice} />}
            </> : buyer.data.owner ? <p className="text-charcoal/60">{t('مسجّل مالكاً لهذه الوحدة.', 'Already recorded as this unit\'s owner.')}</p>
              : <p className="text-charcoal/60">{t('إضافة شخص جديد تحتاج صلاحية إضافة الأشخاص وتسجيل الملكية.', 'Adding a new person needs the permissions to add people and record ownership.')}</p>}</>}
      </div>}
    </> : ([['label', t('اسم الوحدة', 'Unit name')], ['unit_number', t('رقم الوحدة', 'Unit number')], ['floor', t('الدور', 'Floor')], ['area', t('المساحة م²', 'Area m²')],
      ['bedrooms', t('الغرف', 'Bedrooms')], ['unit_type', t('النوع', 'Type')]] as const).map(([k, label]) =>
      <label key={k} className="grid gap-1 text-xs">{label}<input className="form-input text-xs" value={f[k]} onChange={(e) => set(k, e.target.value)} required={k === 'label'} /></label>)}
    <label className="grid gap-1 text-xs">{t('المبنى', 'Building')}<select className="form-input text-xs" value={f.building_id} onChange={(e) => set('building_id', e.target.value)}>
      <option value="">—</option>{buildings.map((b) => <option key={String(b.id)} value={String(b.id)}>{text(isAr ? b.name : b.name_en)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('المسؤول', 'Manager')}<select className="form-input text-xs" value={f.manager_user_id} onChange={(e) => set('manager_user_id', e.target.value)}>
      <option value="">{buildingManager ? t(`مسؤول المبنى: ${personName(buildingManager, true)}`, `The building's manager: ${personName(buildingManager, false)}`)
        : building ? t('لا أحد (المبنى بلا مسؤول)', 'Nobody (the building has none)') : t('لا أحد بعد', 'Nobody yet')}</option>
      {staff.map((s) => <option key={s.id} value={s.id}>{personName(s, isAr)}</option>)}</select></label>
    {matches && matches.length > 0 && <MatchList matches={matches} reason={reason} setReason={setReason} />}
    {viewers && !inCharge && <NoManagerNotice viewers={viewers} confirmed={confirmed} setConfirmed={setConfirmed} />}
    <div className="sm:col-span-3"><button type="submit" className={SAVE_CLASS} disabled={busy || (Boolean(viewers) && !inCharge && !confirmed)}>
      {matches?.length ? t('حفظها وحدةً جديدة', 'Save it as a new unit') : t('حفظ الوحدة', 'Save the unit')}</button><Refusal text={error} /></div>
  </form>;
}
