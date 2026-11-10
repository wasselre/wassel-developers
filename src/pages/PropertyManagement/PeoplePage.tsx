/**
 * Property management → «الأشخاص»: one record per person, who can be owner, tenant,
 * contractor and a Sales buyer at once (app_pm_parties). Roles come from what the person
 * is linked to; identity numbers show only to whoever holds pm.parties.identity.
 *
 * A contractor can be linked to its party on the shared supplier list (app_pm_contractor_link),
 * which a company-paid repair's cost needs before it goes to Finance. Only someone who may read
 * that list links it (`can_link_shared`); everyone who sees the contractor sees the name.
 */
import { useContext, useState } from 'react';
import { Link2, Plus, UserCheck } from 'lucide-react';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { partyName } from '@/lib/parties/api';
import { ROLES, word } from '@/lib/propertyManagement/labels';
import { useHas } from '@/lib/access/useAccess';
import { Empty, Heading, Loading, Pill, ReasonForm, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';
import { HistoryList } from './PropertiesPage';

export default function PeoplePage() {
  const isAr = useIsAr();
  const t = useT();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const { data, error, loading, reload } = usePmLoad((api) => api.parties({ q, role }), [q, role]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('الأشخاص', 'People')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('الأشخاص', 'People')}
      text={t('سجل واحد لكل شخص: قد يكون مالكاً ومستأجراً ومقاولاً ومشترياً في المبيعات معاً.', 'One record per person: they can be an owner, a tenant, a contractor and a Sales buyer at once.')}
      onReload={() => void reload()} loading={loading}>
      {data?.can.manage && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('شخص', 'Person')}</button>}
    </Heading>
    {adding && <PartyForm onDone={() => { setAdding(false); void reload(); }} />}
    <div className="app-toolbar flex-wrap">
      <input className="form-input" placeholder={t('بحث بالاسم أو الجوال', 'Search by name or phone')} value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={role} onChange={(e) => setRole(e.target.value)} aria-label={t('الدور', 'Role')}>
        <option value="">{t('كل الأدوار', 'All roles')}</option>
        {Object.keys(ROLES).map((r) => <option key={r} value={r}>{word(ROLES, r, isAr)}</option>)}
      </select>
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.parties.length === 0 && <Empty text={t('لا يوجد أشخاص في هذا العرض.', 'No people in this view.')} />}
    <ul className="grid gap-2">
      {data?.parties.map((p) => <li key={String(p.id)} className="rounded-xl border border-[#e3ccb866] bg-white p-3">
        <button type="button" className="flex w-full flex-wrap items-center gap-3 text-start" onClick={() => setOpen(open === p.id ? null : String(p.id))} aria-expanded={open === p.id}>
          <span className="min-w-[180px] flex-1"><strong className="block text-sm text-[#6B4226]">{text(p.name)}</strong>
            <small className="text-xs text-charcoal/60">{[p.phone, p.email].filter(Boolean).map(String).join(' · ')}</small></span>
          <span className="flex flex-wrap gap-1">{(p.roles as string[]).map((r) => <Pill key={r} tone="info" text={word(ROLES, r, isAr)} />)}</span>
          {p.has_portal ? <Pill tone="good" text={t('له بوابة', 'Has a portal')} /> : null}
        </button>
        {open === p.id && <PartyPanel id={String(p.id)} onChanged={() => void reload()} />}
      </li>)}
    </ul>
  </section>;
}

function PartyForm({ party, onDone }: { party?: Row; onDone: () => void }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [f, setF] = useState<Record<string, string>>({
    kind: text(party?.kind) || 'person', name_ar: text(party?.name_ar), name_en: text(party?.name_en), phone: text(party?.phone), email: text(party?.email),
    id_type: text(party?.id_type), id_number: '', trade: text(party?.trade), notes: text(party?.notes),
  });
  const [contractor, setContractor] = useState(Boolean(party?.is_contractor));
  const { busy, error, act } = useAct();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    const payload: Row = { ...f, is_contractor: contractor, id: party?.id, expected_version: party?.version, id_type: f.id_type || null, id_number: f.id_number || null };
    // A number already on file that this person cannot see is kept by the database.
    if (party && !f.id_number) { delete payload.id_type; delete payload.id_number; }
    void act(() => api.partyAction('save', payload), onDone); }}>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => set('kind', e.target.value)}>
      <option value="person">{t('شخص', 'Person')}</option><option value="organisation">{t('جهة', 'Organisation')}</option></select></label>
    {([['name_ar', t('الاسم بالعربية', 'Name in Arabic')], ['name_en', t('الاسم بالإنجليزية', 'Name in English')], ['phone', t('الجوال', 'Mobile')],
      ['email', t('البريد', 'Email')], ['trade', t('المهنة (للمقاول)', 'Trade (contractors)')]] as const).map(([k, label]) =>
      <label key={k} className="grid gap-1 text-xs">{label}<input className="form-input text-xs" value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>)}
    <label className="grid gap-1 text-xs">{t('نوع الهوية', 'Identity type')}<select className="form-input text-xs" value={f.id_type} onChange={(e) => set('id_type', e.target.value)}>
      <option value="">—</option><option value="national_id">{t('هوية وطنية', 'National ID')}</option><option value="iqama">{t('إقامة', 'Iqama')}</option>
      <option value="passport">{t('جواز سفر', 'Passport')}</option><option value="commercial_registration">{t('سجل تجاري', 'Commercial registration')}</option><option value="other">{t('أخرى', 'Other')}</option></select></label>
    <label className="grid gap-1 text-xs">{t('رقم الهوية', 'Identity number')}<input className="form-input text-xs" value={f.id_number} onChange={(e) => set('id_number', e.target.value)} /></label>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={contractor} onChange={(e) => setContractor(e.target.checked)} />{t('مقاول أو مورد', 'Contractor or supplier')}</label>
    <label className="grid gap-1 text-xs sm:col-span-3">{t('ملاحظات', 'Notes')}<textarea className="form-input text-xs" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></label>
    <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><Refusal text={error} /></div>
  </form>;
}

function PartyPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const { data: p, error, reload } = usePmLoad((a) => a.party(id), [id]);
  const [mode, setMode] = useState<'edit' | 'client' | 'portal' | 'unportal' | 'archive' | 'shared' | null>(null);
  const canHistory = useHas('property', 'pm.history.view');
  const done = async () => { setMode(null); await reload(); onChanged(); };
  if (error) return <Refusal text={error} />;
  if (!p) return <Loading />;
  const can = p.can as Record<string, boolean>;
  return <div className="mt-3 space-y-3 border-t border-[#e3ccb866] pt-3 text-sm">
    <div className="grid gap-2 sm:grid-cols-3">
      <p>{t('الهوية', 'Identity')}: <strong>{p.id_number ? `${text(p.id_type)} ${text(p.id_number)}` : '—'}</strong></p>
      <p>{t('عميل في المبيعات', 'Sales client')}: <strong>{(p.client as Row | null)?.name ? text((p.client as Row).name) : '—'}</strong></p>
      <p>{t('البوابة', 'Portal')}: <strong>{p.has_portal ? t('مفعّلة', 'Linked') : '—'}</strong></p>
    </div>
    {Boolean(p.is_contractor) && <SharedLink party={p} open={mode === 'shared'} onOpen={() => setMode(mode === 'shared' ? null : 'shared')} onDone={done} />}
    {(p.ownership as Row[]).length > 0 && <Section title={t('يملك', 'Owns')}>
      <ul className="text-xs">{(p.ownership as Row[]).map((o) => <li key={String(o.id)}>{text(o.unit)} · {String(o.share)}%{o.until ? ` · ${t('حتى', 'until')} ${text(o.until)}` : ''}</li>)}</ul>
    </Section>}
    {can.manage && <div className="flex flex-wrap gap-2">
      <button type="button" className="app-secondary" onClick={() => setMode('edit')}>{t('تعديل', 'Edit')}</button>
      <button type="button" className="app-secondary" onClick={() => setMode('client')}><Link2 size={13} />{p.client ? t('تغيير ربط المبيعات', 'Change the Sales link') : t('ربط بعميل في المبيعات', 'Link a Sales client')}</button>
      {p.has_portal ? <button type="button" className="app-secondary" onClick={() => setMode('unportal')}>{t('إيقاف البوابة', 'End the portal sign-in')}</button>
        : <button type="button" className="app-secondary" onClick={() => setMode('portal')}><UserCheck size={13} />{t('ربط بحساب بوابة', 'Link a portal sign-in')}</button>}
      <button type="button" className="app-secondary" onClick={() => setMode('archive')}>{t('أرشفة', 'Archive')}</button>
    </div>}
    {mode === 'edit' && <PartyForm party={p} onDone={() => void done()} />}
    {mode === 'client' && <ClientLink party={id} onDone={done} />}
    {mode === 'portal' && <PortalLink party={id} onDone={done} />}
    {mode === 'unportal' && <ReasonForm label={t('لماذا تُوقف البوابة؟', 'Why does the portal sign-in end?')} action={t('إيقاف', 'End it')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.portalUnlink(id, reason); await done(); }} />}
    {mode === 'archive' && <ReasonForm label={t('سبب الأرشفة', 'Why archive this person?')} action={t('أرشفة', 'Archive')} onClose={() => setMode(null)}
      onSubmit={async (reason) => { await api.partyAction('archive', { id, reason }); await done(); }} />}
    {canHistory && <Section title={t('سجل التغييرات', 'Change history')}><HistoryList entity="party" id={id} /></Section>}
    <p className="text-xs text-charcoal/50">{(p.roles as string[]).map((r) => word(ROLES, r, isAr)).join(isAr ? '، ' : ', ')}</p>
  </div>;
}

function ClientLink({ party, onDone }: { party: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [q, setQ] = useState('');
  const hits = usePmLoad((a) => (q.length >= 2 ? a.clientSearch(q) : Promise.resolve([])), [q]);
  const { busy, error, act } = useAct();
  return <div className="space-y-2 rounded-lg bg-cream/40 p-2">
    <input className="form-input w-full text-xs" placeholder={t('ابحث عن العميل في المبيعات بالاسم أو الجوال', 'Search the Sales client by name or phone')} value={q} onChange={(e) => setQ(e.target.value)} />
    <ul className="text-xs">{hits.data?.map((c) => <li key={String(c.id)} className="flex items-center gap-2 py-1">
      {text(c.name)} · {text(c.phone)} <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.partyAction('link_client', { id: party, client_id: c.id }), onDone)}>{t('ربط', 'Link')}</button>
    </li>)}</ul>
    <p className="text-xs text-charcoal/60">{t('يظهر فقط العملاء الذين تراهم في المبيعات.', 'Only clients you can see in Sales are listed.')}</p>
    <Refusal text={error} />
  </div>;
}

function PortalLink({ party, onDone }: { party: string; onDone: () => Promise<void> }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [user, setUser] = useState('');
  const [aud, setAud] = useState<string[]>(['owner']);
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-cream/40 p-2 text-xs" onSubmit={(e) => { e.preventDefault(); void act(() => api.portalLink(party, user, aud), onDone); }}>
    <p>{t('ادعُ الشخص أولاً من الإعدادات ← الفريق، ثم الصق رقم حسابه هنا. لا يُربط حساب موظف.', 'Invite the person first in Settings → Team, then paste their account id here. A staff sign-in cannot be linked.')}</p>
    <input className="form-input w-full text-xs" value={user} onChange={(e) => setUser(e.target.value.trim())} placeholder={t('رقم الحساب', 'Account id')} required />
    <div className="flex flex-wrap gap-3">{(['owner', 'tenant', 'contractor'] as const).map((a) => <label key={a} className="flex items-center gap-1">
      <input type="checkbox" checked={aud.includes(a)} onChange={(e) => setAud((x) => (e.target.checked ? [...x, a] : x.filter((y) => y !== a)))} />
      {{ owner: t('مالك', 'Owner'), tenant: t('مستأجر', 'Tenant'), contractor: t('مقاول', 'Contractor') }[a]}</label>)}</div>
    <button type="submit" className="app-secondary" disabled={busy || aud.length === 0}>{t('ربط', 'Link')}</button>
    <Refusal text={error} />
  </form>;
}

/** The contractor's party on the shared supplier list: shown to all who see it, linked by the list's readers. */
function SharedLink({ party, open, onOpen, onDone }: { party: Row; open: boolean; onOpen: () => void; onDone: () => Promise<void> }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const shared = party.shared_party as { id: string; name_ar: string | null; name_en: string | null; cr_number?: string | null } | null;
  const can = Boolean(party.can_link_shared);
  const [q, setQ] = useState('');
  const hits = usePmLoad((a) => (open && q.trim().length >= 2 ? a.sharedParties(q.trim()) : Promise.resolve([])), [open, q]);
  const { busy, error, act } = useAct();
  return <div className="space-y-2 rounded-lg bg-cream/40 p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <span>{t('في قائمة الموردين المشتركة', 'On the shared supplier list')}: <strong>{shared ? partyName(shared, isAr) : t('غير مربوط', 'Not linked')}</strong>
        {shared?.cr_number ? ` · ${t('السجل التجاري', 'CR')} ${shared.cr_number}` : ''}</span>
      {can && <button type="button" className="app-secondary" onClick={onOpen}>{shared ? t('تغيير', 'Change') : t('ربط', 'Link')}</button>}
      {can && shared && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.contractorLink(String(party.id), null), onDone)}>{t('فك الربط', 'Unlink')}</button>}
    </div>
    {!shared && !can && <p className="text-charcoal/70">{t('يربطه من يدير أشخاص الأملاك ويرى قائمة الموردين المشتركة في المشتريات أو المالية؛ إن لم يجمعهما دور، يمنحهما المالك لدور واحد في إعدادات الأدوار. تُحال تكلفة إصلاح تدفعه الشركة إلى المالية بعد ربطه.',
      'Someone who manages Property\'s people and sees the shared supplier list in Procurement or Finance links it; if no role has both, the owner gives one role both in Roles settings. A company-paid repair\'s cost goes to Finance once it is linked.')}</p>}
    {open && can && <div className="space-y-1">
      <input className="form-input w-full text-xs" placeholder={t('ابحث بالاسم أو السجل التجاري أو الرقم الضريبي', 'Search by name, CR or VAT number')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul>{(hits.data ?? []).map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2 py-1">
        {partyName(x, isAr)}{x.cr_number ? ` · ${x.cr_number}` : ''}
        <button type="button" className="app-secondary" disabled={busy || x.id === shared?.id} onClick={() => void act(() => api.contractorLink(String(party.id), x.id), onDone)}>{t('ربط', 'Link')}</button>
      </li>)}</ul>
      {q.trim().length >= 2 && hits.data?.length === 0 && <p className="text-charcoal/60">{t('لا توجد جهة نشطة بهذا البحث.', 'No active party matches.')}</p>}
      <Refusal text={hits.error} />
    </div>}
    <Refusal text={error} />
  </div>;
}
