/**
 * Sales → «الوسطاء» (docs/sales/brokers-and-collections.md, docs/sales/broker-portal.md): the
 * broker directory, the clients registered for a broker and a project, the requests a person
 * reviews, each broker's portal access, and the rules. Each part opens with its own
 * permission and the database enforces it (app_broker_directory, app_broker_registration_list,
 * app_broker_action, app_broker_review_list, app_broker_portal_admin).
 */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Loader2, Pencil, Plus, RefreshCw, Search, UserPlus, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import {
  BROKER_STATUSES, BROKER_STATUS_LABEL, BrokersApiContext, COMMISSION_STATUS_LABEL, REGISTRATION_STATES, REGISTRATION_STATE_LABEL,
  type Broker, type BrokerDirectory, type BrokerInput, type BrokerStatus, type ClientHit, type Registration, type RegistrationFilters, type RegistrationList, type RegistrationState,
} from '@/lib/commerce/brokers';
import { commerceError } from '@/lib/commerce/errors';
import { daysText, dayText, percent } from '@/lib/commerce/format';
import { Button, Field, inputClass } from '@/pages/Settings/Workspaces/ui';
import { BrokerRulesPanel } from './RulesPanels';
import { PortalPanel } from './PortalPanel';
import { RequestsPanel } from './RequestsPanel';
import { ReviewApiContext } from '@/lib/commerce/brokerPortal';

type View = 'directory' | 'registrations' | 'requests' | 'portal' | 'rules';
const STATUS_TONE: Record<BrokerStatus, string> = { active: 'bg-emerald-100 text-emerald-800', suspended: 'bg-amber-100 text-amber-800', inactive: 'bg-slate-100 text-slate-700' };
const STATE_TONE: Record<RegistrationState, string> = { active: 'bg-emerald-100 text-emerald-800', expired: 'bg-amber-100 text-amber-800', ended: 'bg-slate-100 text-slate-700' };

export default function BrokersPage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const canDirectory = useHas('sales', 'brokers.view');
  const canRegistrations = useHas('sales', 'brokers.registrations.view');
  const canRules = useHas('sales', 'brokers.settings');
  const canReview = useHas('sales', 'brokers.registrations.review');
  const canPortal = useHas('sales', 'brokers.portal.view');
  const views = useMemo(() => [
    canDirectory && { key: 'directory' as const, ar: 'الدليل', en: 'Directory' },
    canRegistrations && { key: 'registrations' as const, ar: 'التسجيلات', en: 'Registrations' },
    canReview && { key: 'requests' as const, ar: 'الطلبات', en: 'Requests' },
    canPortal && { key: 'portal' as const, ar: 'البوابة', en: 'Portal' },
    canRules && { key: 'rules' as const, ar: 'القواعد', en: 'Rules' },
  ].filter((v): v is { key: View; ar: string; en: string } => !!v), [canDirectory, canRegistrations, canReview, canPortal, canRules]);
  const [picked, setPicked] = useState<View | null>(null);
  const view = picked && views.some((v) => v.key === picked) ? picked : views[0]?.key;

  return <section className="space-y-4" aria-label={t('الوسطاء', 'Brokers')}>
    <div className="app-work-heading">
      <div>
        <p className="app-eyebrow">{t('الوسطاء العقاريون', 'REAL-ESTATE BROKERS')}</p>
        <h2>{t('الوسطاء', 'Brokers')}</h2>
        <p>{t('دليل الوسطاء، وتسجيل عملائهم لكل مشروع، وبوابتهم. لا يصبح طلب الوسيط تسجيلاً إلا باعتماد شخص.', 'The broker directory, the clients registered for each project, and their portal. A broker’s request becomes a registration only when a person approves it.')}</p>
      </div>
    </div>
    {views.length > 1 && <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('أقسام الوسطاء', 'Broker sections')}>
      {views.map((v) => <button key={v.key} type="button" role="tab" aria-selected={view === v.key} onClick={() => setPicked(v.key)}
        className={`rounded-xl border px-3 py-2 text-xs ${view === v.key ? 'border-[#6B4226] bg-[#6B4226] text-white' : 'border-[#e3ccb8aa] bg-white text-charcoal'}`}>{isAr ? v.ar : v.en}</button>)}
    </div>}
    {view === 'directory' && <Directory isAr={isAr} />}
    {view === 'registrations' && <Registrations isAr={isAr} />}
    {view === 'requests' && <RequestsPanel isAr={isAr} />}
    {view === 'portal' && <PortalPanel isAr={isAr} />}
    {view === 'rules' && <BrokerRulesPanel />}
  </section>;
}

function Directory({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const canManage = useHas('sales', 'brokers.manage');
  const [list, setList] = useState<BrokerDirectory | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Broker | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'' | BrokerStatus>('');

  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await api.directory()); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, isAr]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (list?.brokers ?? []).filter((b) => (!status || b.status === status)
      && (!needle || [b.name, b.company, b.phone, b.fal_licence].filter(Boolean).join(' ').toLowerCase().includes(needle)));
  }, [list, search, status]);

  return <div className="space-y-3">
    <div className="app-toolbar flex-wrap">
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('ابحث بالاسم أو الشركة أو الجوال أو رقم الرخصة', 'Search name, company, phone or licence')} aria-label={t('بحث', 'Search')} />
      <select value={status} onChange={(e) => setStatus(e.target.value as '' | BrokerStatus)} aria-label={t('الحالة', 'Status')}>
        <option value="">{t('كل الحالات', 'All statuses')}</option>
        {BROKER_STATUSES.map((s) => <option key={s} value={s}>{BROKER_STATUS_LABEL[s][isAr ? 0 : 1]}</option>)}
      </select>
      <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
      {canManage && <button type="button" className="app-button" onClick={() => setEditing('new')}><Plus size={14} />{t('وسيط جديد', 'New broker')}</button>}
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {editing && <BrokerForm isAr={isAr} broker={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {list && shown.length === 0 && <div className="app-empty"><Users size={28} /><p>{list.brokers.length === 0 ? t('لا يوجد وسطاء بعد.', 'No brokers yet.') : t('لا وسطاء يطابقون هذا العرض.', 'No brokers match this view.')}</p></div>}
    <ul className="grid gap-2" aria-label={t('قائمة الوسطاء', 'Brokers list')}>
      {shown.map((b) => <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
        <span className="min-w-[180px] flex-1">
          <strong className="block text-sm text-[#6B4226]">{b.name}</strong>
          <small className="block text-xs text-charcoal/60">{b.company ?? t('بدون شركة', 'No company')}</small>
        </span>
        <span className="text-xs text-charcoal/70"><bdi dir="ltr">{b.phone}</bdi>
          <small className="block text-[11px] text-charcoal/50">{t('رخصة فال', 'FAL licence')}: <bdi dir="ltr">{b.fal_licence ?? '—'}</bdi></small></span>
        <span className="text-xs text-charcoal/70">{b.commission_percent === null ? `${percent(list?.rules.default_commission_percent, isAr)} ${t('(الافتراضية)', '(default)')}` : percent(b.commission_percent, isAr)}
          <small className="block text-[11px] text-charcoal/50">{t(`تسجيلات سارية: ${b.live_registrations}`, `${b.live_registrations} live registration${b.live_registrations === 1 ? '' : 's'}`)}</small></span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[b.status]}`}>{BROKER_STATUS_LABEL[b.status][isAr ? 0 : 1]}</span>
        {canManage && <button type="button" className="app-secondary" onClick={() => setEditing(b)} aria-label={`${t('تعديل', 'Edit')} ${b.name}`}><Pencil size={13} />{t('تعديل', 'Edit')}</button>}
      </li>)}
    </ul>
  </div>;
}

function BrokerForm({ isAr, broker, onClose, onSaved }: { isAr: boolean; broker: Broker | null; onClose: () => void; onSaved: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const [form, setForm] = useState<BrokerInput>({
    id: broker?.id, name: broker?.name ?? '', company: broker?.company ?? '', phone: broker?.phone ?? '', fal_licence: broker?.fal_licence ?? '',
    status: broker?.status ?? 'active', commission_percent: broker?.commission_percent === null || broker?.commission_percent === undefined ? '' : String(Number(broker.commission_percent)),
    expected_version: broker?.version,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<BrokerInput>) => setForm((f) => ({ ...f, ...patch }));
  const submit = async () => {
    setBusy(true); setError('');
    try { await api.saveBroker(form); onSaved(); } catch (e) { setError(commerceError(e, isAr)); } finally { setBusy(false); }
  };
  return <form className="grid gap-3 rounded-xl border border-sand/60 bg-white p-4 sm:grid-cols-2" aria-label={broker ? t('تعديل وسيط', 'Edit broker') : t('وسيط جديد', 'New broker')}
    onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <Field label={t('الاسم', 'Name')}><input className={inputClass} value={form.name} required maxLength={160} onChange={(e) => set({ name: e.target.value })} /></Field>
    <Field label={t('الشركة', 'Company')}><input className={inputClass} value={form.company} maxLength={160} onChange={(e) => set({ company: e.target.value })} /></Field>
    <Field label={t('الجوال', 'Phone')}><input className={inputClass} dir="ltr" inputMode="tel" value={form.phone} required onChange={(e) => set({ phone: e.target.value })} /></Field>
    <Field label={t('رقم رخصة فال', 'FAL licence number')}><input className={inputClass} dir="ltr" value={form.fal_licence} maxLength={40} onChange={(e) => set({ fal_licence: e.target.value })} /></Field>
    <Field label={t('الحالة', 'Status')}>
      <select className={inputClass} value={form.status} onChange={(e) => set({ status: e.target.value as BrokerStatus })}>
        {BROKER_STATUSES.map((s) => <option key={s} value={s}>{BROKER_STATUS_LABEL[s][isAr ? 0 : 1]}</option>)}
      </select></Field>
    <Field label={t('العمولة الافتراضية للوسيط (٪) — فارغة تتبع إعدادات المساحة', 'Broker’s default commission (%) — empty follows the workspace setting')}>
      <input type="number" min={0} max={100} step={0.001} className={inputClass} value={form.commission_percent} onChange={(e) => set({ commission_percent: e.target.value })} /></Field>
    <div className="flex gap-2 sm:col-span-2">
      <Button type="submit" disabled={busy}><BadgeCheck size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}</Button>
      <Button tone="secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</Button>
    </div>
  </form>;
}

function Registrations({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const canManage = useHas('sales', 'brokers.registrations.manage');
  const [filters, setFilters] = useState<RegistrationFilters>({ broker: '', project: '', state: '' });
  const [list, setList] = useState<RegistrationList | null>(null);
  const [rows, setRows] = useState<Registration[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    setLoading(true);
    try {
      const next = await api.registrations(filters, offset);
      setList(next); setRows((old) => (offset ? [...old, ...next.registrations] : next.registrations)); setError('');
    } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, filters, isAr]);
  useEffect(() => { void load(); }, [load]);

  return <div className="space-y-3">
    <div className="app-toolbar flex-wrap">
      <select value={filters.broker} onChange={(e) => setFilters((f) => ({ ...f, broker: e.target.value }))} aria-label={t('الوسيط', 'Broker')}>
        <option value="">{t('كل الوسطاء', 'All brokers')}</option>
        {list?.brokers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <select value={filters.project} onChange={(e) => setFilters((f) => ({ ...f, project: e.target.value }))} aria-label={t('المشروع', 'Project')}>
        <option value="">{t('كل المشاريع', 'All projects')}</option>
        {list?.projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
      </select>
      <select value={filters.state} onChange={(e) => setFilters((f) => ({ ...f, state: e.target.value as RegistrationFilters['state'] }))} aria-label={t('الحالة', 'Status')}>
        <option value="">{t('كل الحالات', 'All statuses')}</option>
        {REGISTRATION_STATES.map((s) => <option key={s} value={s}>{REGISTRATION_STATE_LABEL[s][isAr ? 0 : 1]}</option>)}
      </select>
      <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
      {canManage && <button type="button" className="app-button" onClick={() => setAdding(true)}><UserPlus size={14} />{t('تسجيل عميل', 'Register a client')}</button>}
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {adding && list && <RegistrationForm isAr={isAr} list={list} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} />}
    {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {list && rows.length === 0 && <div className="app-empty"><UserPlus size={28} /><p>{t('لا توجد تسجيلات في هذا العرض.', 'No registrations in this view.')}</p></div>}
    <ul className="grid gap-2" aria-label={t('قائمة التسجيلات', 'Registrations list')}>
      {rows.map((r) => <li key={r.id} className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="min-w-[180px] flex-1">
            <strong className="block text-sm text-[#6B4226]">{r.client.name ?? t('عميل', 'Client')}</strong>
            <small className="block text-xs text-charcoal/60">{[r.project.name, r.broker.name, r.broker.company].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="text-xs text-charcoal/70">{t('سُجّل', 'Registered')}: {dayText(r.registered_at, isAr)}
            <small className="block text-[11px] text-charcoal/50">{t('حتى', 'Until')}: {dayText(r.expires_at, isAr)}</small></span>
          {r.commission_status && <span className="text-xs text-charcoal/70">{t('العمولة', 'Commission')}: {COMMISSION_STATUS_LABEL[r.commission_status][isAr ? 0 : 1]}</span>}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_TONE[r.state]}`}>{REGISTRATION_STATE_LABEL[r.state][isAr ? 0 : 1]}</span>
          {canManage && r.state !== 'ended' && <button type="button" className="app-secondary" onClick={() => setEnding(ending === r.id ? null : r.id)}>{t('إنهاء', 'End')}</button>}
        </div>
        {r.end_reason && <p className="text-xs text-charcoal/60">{t('سبب الإنهاء', 'Ended because')}: {r.end_reason === 'expired' ? t('انتهت المدة', 'it expired') : r.end_reason}</p>}
        {ending === r.id && <ReasonForm isAr={isAr} label={t('سبب إنهاء التسجيل', 'Why is this registration ending?')} action={t('إنهاء التسجيل', 'End the registration')}
          onSubmit={async (reason) => { await api.endRegistration(r.id, reason); setEnding(null); await load(); }} onClose={() => setEnding(null)} />}
      </li>)}
    </ul>
    {list && rows.length < list.total && <button type="button" className="app-secondary" disabled={loading} onClick={() => void load(rows.length)}>{t(`عرض المزيد (${rows.length} من ${list.total})`, `Show more (${rows.length} of ${list.total})`)}</button>}
  </div>;
}

function RegistrationForm({ isAr, list, onClose, onSaved }: { isAr: boolean; list: RegistrationList; onClose: () => void; onSaved: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(BrokersApiContext);
  const [broker, setBroker] = useState('');
  const [project, setProject] = useState('');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ClientHit[]>([]);
  const [client, setClient] = useState<ClientHit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const reviewApi = useContext(ReviewApiContext);
  useEffect(() => {
    if (client || query.trim().length < 2) { setHits([]); return; }
    let live = true;
    const timer = setTimeout(() => { api.searchClients(query).then((r) => { if (live) setHits(r); }).catch((e: unknown) => { if (live) setError(commerceError(e, isAr)); }); }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [api, client, query, isAr]);
  const submit = async () => {
    if (!client) { setError(t('اختر عميلاً موجوداً.', 'Choose an existing client.')); return; }
    setBusy(true); setError(''); setConflict(false);
    try { await api.register({ broker_id: broker, client_id: client.id, project_id: project, note }); onSaved(); }
    catch (e) {
      setError(commerceError(e, isAr));
      setConflict(e instanceof Error && e.message.startsWith('client_has_broker'));
    } finally { setBusy(false); }
  };
  const days = list.rules.registration_valid_days;
  return <form className="grid gap-3 rounded-xl border border-sand/60 bg-white p-4 sm:grid-cols-2" aria-label={t('تسجيل عميل لوسيط', 'Register a client for a broker')}
    onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    {conflict && client && <div className="sm:col-span-2"><ReasonForm isAr={isAr} label={t('إن كان للوسيطين حق، اكتب السبب وأرسل التعارض للمراجعة', 'If both brokers may have a claim, write why and send the conflict for review')}
      action={t('إرسال للمراجعة', 'Send for review')} onClose={() => setConflict(false)}
      onSubmit={async (reason) => { await reviewApi.requestAction('request_file', { broker_id: broker, client_id: client.id, project_id: project, reason }); onSaved(); }} /></div>}
    <Field label={t('الوسيط', 'Broker')}>
      <select className={inputClass} value={broker} required onChange={(e) => setBroker(e.target.value)}>
        <option value="">{t('اختر الوسيط', 'Choose the broker')}</option>
        {list.brokers.map((b) => <option key={b.id} value={b.id}>{[b.name, b.company].filter(Boolean).join(' · ')}</option>)}
      </select></Field>
    <Field label={t('المشروع', 'Project')}>
      <select className={inputClass} value={project} required onChange={(e) => setProject(e.target.value)}>
        <option value="">{t('اختر المشروع', 'Choose the project')}</option>
        {list.projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
      </select></Field>
    <div className="sm:col-span-2">
      {client
        ? <div className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('العميل', 'Client')}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-sand bg-cream/40 px-3 py-2 text-sm font-normal">
              <span>{client.name ?? t('عميل', 'Client')} <bdi dir="ltr" className="text-charcoal/60">{client.phone}</bdi></span>
              <button type="button" className="text-xs text-copper" onClick={() => { setClient(null); setQuery(''); }}>{t('تغيير', 'Change')}</button>
            </div></div>
        : <Field label={t('العميل', 'Client')}>
            <span className="relative block">
              <Search size={14} className="pointer-events-none absolute start-3 top-3 text-charcoal/40" />
              <input className={`${inputClass} ps-8`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('ابحث بالاسم أو الجوال', 'Search by name or phone')} />
            </span>
          </Field>}
      {!client && hits.length > 0 && <ul className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-sand bg-white" aria-label={t('نتائج البحث', 'Search results')}>
        {hits.map((h) => <li key={h.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-cream/40" onClick={() => setClient(h)}>
          <span>{h.name ?? t('عميل', 'Client')}</span><bdi dir="ltr" className="text-xs text-charcoal/60">{h.phone}</bdi></button></li>)}
      </ul>}
      {!client && query.trim().length >= 2 && hits.length === 0 && <p className="mt-1 text-xs text-charcoal/50">{t('لا يوجد عميل مطابق ضمن عملائك.', 'No matching client among those you can register.')}</p>}
    </div>
    <div className="sm:col-span-2"><Field label={t('ملاحظة', 'Note')}><input className={inputClass} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field></div>
    <p className="text-xs text-charcoal/60 sm:col-span-2">{t(`يبقى التسجيل سارياً ${daysText(days, true)}.`, `The registration stays valid for ${daysText(days, false)}.`)} {list.rules.multiple_brokers ? t('يمكن أن يكون للعميل أكثر من وسيط.', 'A client can have more than one broker.') : t('للعميل وسيط واحد فقط.', 'A client has one broker only.')}</p>
    <div className="flex gap-2 sm:col-span-2">
      <Button type="submit" disabled={busy || !broker || !project || !client}><UserPlus size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('تسجيل', 'Register')}</Button>
      <Button tone="secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</Button>
    </div>
  </form>;
}

/** One reason, one button: ending, cancelling, waiving and reversing all ask the same. */
export function ReasonForm({ isAr, label, action, onSubmit, onClose }: { isAr: boolean; label: string; action: string; onSubmit: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => {
    e.preventDefault(); setBusy(true); setError('');
    onSubmit(reason.trim()).catch((err: unknown) => { setError(commerceError(err, isAr)); setBusy(false); });
  }}>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} required onChange={(e) => setReason(e.target.value)} /></label>
    <button type="submit" disabled={busy || !reason.trim()} className="app-secondary">{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{isAr ? 'تراجع' : 'Back'}</button>
  </form>;
}
