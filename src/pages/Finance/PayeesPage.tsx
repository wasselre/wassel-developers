/**
 * Finance → «المستفيدون»: the shared list of outside parties as payees (docs/shared-groundwork.md).
 * Finance owns bank details: holders of finance.payees.bank add an account, a second person verifies it
 * (four eyes), and a change is a new account with the old one retired. Others see IBANs masked. While
 * Procurement is switched off, Finance may add parties and edit their names and numbers.
 */
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, ShieldCheck } from 'lucide-react';
import { ALSO_ON_PARTIES_WORDS, ibanForDisplay, partyName, partyRequestKey, PARTY_ACTION_WORDS, type Party, type PartyDetail } from '@/lib/parties/api';
import { Empty, Field, FilePick, Heading, Loading, Note, Pill, ReasonForm, Refusal, Section, day, personName, useAct, useFinApi, useFinLoad, useIsAr, useT } from './parts';

function AddParty({ onDone, onClose }: { onDone: (id: string) => Promise<void>; onClose: () => void }) {
  const api = useFinApi(); const t = useT();
  const [f, setF] = useState({ kind: 'company', name_ar: '', name_en: '', cr_number: '', vat_number: '', phone: '', email: '', city: '' });
  const [key] = useState(() => partyRequestKey());
  const { busy, error, act } = useAct();
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return <form className="space-y-2 rounded-xl border border-[#e3ccb866] bg-cream/20 p-3" onSubmit={(e) => {
    e.preventDefault();
    const fields = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== '')) as Record<string, string>;
    void act(async () => { const p = await api.parties.save(null, null, fields as never, key); await onDone(p.id); });
  }}>
    <h4 className="text-sm font-semibold">{t('إضافة طرف خارجي', 'Add an outside party')}</h4>
    <div className="grid gap-2 sm:grid-cols-2">
      <Field label={t('النوع', 'Kind')}><select className="form-input w-full text-xs" value={f.kind} onChange={(e) => set('kind', e.target.value)}>
        <option value="company">{t('شركة', 'Company')}</option><option value="person">{t('فرد', 'Person')}</option></select></Field>
      <Field label={t('الاسم بالعربية', 'Name in Arabic')}><input className="form-input w-full text-xs" value={f.name_ar} onChange={(e) => set('name_ar', e.target.value)} /></Field>
      <Field label={t('الاسم بالإنجليزية', 'Name in English')}><input className="form-input w-full text-xs" value={f.name_en} onChange={(e) => set('name_en', e.target.value)} /></Field>
      <Field label={t('السجل التجاري (10 أرقام)', 'Commercial registration (10 digits)')}><input className="form-input w-full text-xs" dir="ltr" inputMode="numeric" value={f.cr_number} onChange={(e) => set('cr_number', e.target.value)} /></Field>
      <Field label={t('الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)')}><input className="form-input w-full text-xs" dir="ltr" inputMode="numeric" value={f.vat_number} onChange={(e) => set('vat_number', e.target.value)} /></Field>
      <Field label={t('الجوال', 'Phone')}><input className="form-input w-full text-xs" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
    </div>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-button" disabled={busy}>{t('إضافة', 'Add')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function AddBank({ partyId, onDone, onClose }: { partyId: string; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useFinApi(); const t = useT();
  const [f, setF] = useState({ bank_name: '', iban: '', account_name: '' });
  const { busy, error, act } = useAct();
  return <form className="space-y-2 rounded-lg bg-cream/30 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.parties.addBank(partyId, { ...f, iban: f.iban.replace(/\s+/g, '').toUpperCase() }), onDone); }}>
    <div className="grid gap-2 sm:grid-cols-3">
      <Field label={t('البنك', 'Bank')}><input className="form-input w-full text-xs" value={f.bank_name} onChange={(e) => setF({ ...f, bank_name: e.target.value })} required /></Field>
      <Field label={t('الآيبان', 'IBAN')} hint={t('SA ثم 22 رقماً، كما في كشف البنك', 'SA and 22 digits, as on the bank statement')}>
        <input className="form-input w-full text-xs" dir="ltr" value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value })} required /></Field>
      <Field label={t('اسم صاحب الحساب', 'Account name')}><input className="form-input w-full text-xs" value={f.account_name} onChange={(e) => setF({ ...f, account_name: e.target.value })} required /></Field>
    </div>
    <p className="text-[11px] text-charcoal/60">{t('يتحقق منه زميل غيرك قبل أي سداد.', 'A colleague other than you verifies it before any payment.')}</p>
    <div className="flex flex-wrap gap-2"><button type="submit" className="app-button" disabled={busy}>{t('إضافة الحساب', 'Add the account')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <Refusal text={error} />
  </form>;
}

function PartyPage({ id, onBack }: { id: string; onBack: () => void }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const { data: p, error, reload } = useFinLoad((a) => a.parties.get(id), [id]);
  const [adding, setAdding] = useState(false);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  const Back = isAr ? ArrowRight : ArrowLeft;
  if (error) return <div className="space-y-2"><button type="button" className="app-secondary" onClick={onBack}><Back size={14} />{t('المستفيدون', 'Payees')}</button><Refusal text={error} /></div>;
  if (!p) return <Loading />;
  const detail = p as PartyDetail;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><button type="button" className="app-secondary" onClick={onBack}><Back size={14} />{t('المستفيدون', 'Payees')}</button>
      <h3 className="text-base font-semibold">{partyName(detail, isAr)}</h3>{detail.status === 'archived' && <Pill text={t('مؤرشف', 'Archived')} />}</div>
    <Section title={t('البيانات', 'Details')}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-charcoal/60">{t('السجل التجاري', 'CR number')}</dt><dd><span dir="ltr">{detail.cr_number ?? '—'}</span></dd>
        <dt className="text-charcoal/60">{t('الرقم الضريبي', 'VAT number')}</dt><dd><span dir="ltr">{detail.vat_number ?? '—'}</span></dd>
        <dt className="text-charcoal/60">{t('الجوال', 'Phone')}</dt><dd><span dir="ltr">{detail.phone ?? '—'}</span></dd>
      </dl>
    </Section>
    <Section title={t('الحسابات البنكية', 'Bank accounts')} actions={detail.can.bank && !adding && <button type="button" className="app-secondary" onClick={() => setAdding(true)}><Plus size={14} />{t('حساب', 'Account')}</button>}>
      {adding && <AddBank partyId={detail.id} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await reload(); }} />}
      {detail.bank.length === 0 ? <Empty text={t('لا حسابات.', 'No accounts.')} /> : <ul className="space-y-2">{detail.bank.map((b) => <li key={b.id} className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
        <div className="flex flex-wrap items-center gap-2"><strong>{b.bank_name}</strong><span>{b.account_name}</span><span>{ibanForDisplay(b.iban)}</span>
          <Pill tone={b.status === 'verified' ? 'good' : b.status === 'pending' ? 'warn' : 'quiet'} text={b.status === 'verified' ? t('متحقق منه', 'Verified') : b.status === 'pending' ? t('بانتظار التحقق', 'Waiting for verification') : t('موقوف', 'Retired')} /></div>
        <p className="text-charcoal/70">{t('أدخله', 'Entered by')} {personName(b.entered_by, isAr)} · {day(b.entered_at, isAr)}{b.verified_by ? ` · ${t('تحقق منه', 'verified by')} ${personName(b.verified_by, isAr)}` : ''}</p>
        {b.retire_reason && <p className="text-charcoal/70">{b.retire_reason}</p>}
        {b.also_on_parties?.length > 0 && <p className="text-amber-800">{ALSO_ON_PARTIES_WORDS[isAr ? 0 : 1]} ({b.also_on_parties.map((x) => partyName(x, isAr)).join('، ')})</p>}
        {detail.can.bank && b.status === 'pending' && (verifying === b.id
          ? <div className="flex flex-wrap items-end gap-2"><FilePick label={t('إثبات التحقق (اختياري)', 'Verification evidence (optional)')} fileId={evidence} onChange={(fid) => setEvidence(fid)} />
              <button type="button" className="app-button" disabled={busy} onClick={() => void act(() => api.parties.verifyBank(b.id, evidence), async () => { setVerifying(null); setEvidence(null); await reload(); })}>
                <ShieldCheck size={14} />{t('تأكيد التحقق', 'Confirm verification')}</button>
              <button type="button" className="app-secondary" onClick={() => setVerifying(null)}>{t('إغلاق', 'Close')}</button></div>
          : <div className="flex flex-wrap items-center gap-2"><button type="button" className="app-secondary" onClick={() => setVerifying(b.id)}><Check size={14} />{t('التحقق من الحساب', 'Verify the account')}</button>
              <span className="text-[11px] text-charcoal/60">{t('يتحقق منه شخص غير من أدخله وغير من أضاف الطرف أو غيّر بياناته منذ آخر تحقق.', 'Verified by someone other than who entered it, and other than who added this party or changed its details since its accounts were last verified.')}</span></div>)}
        {detail.can.bank && b.status !== 'retired' && (retiring === b.id
          ? <ReasonForm label={t('سبب الإيقاف', 'Why it is retired')} action={t('إيقاف الحساب', 'Retire account')} onClose={() => setRetiring(null)}
              onSubmit={async (r) => { await api.parties.retireBank(b.id, r); setRetiring(null); await reload(); }} />
          : <button type="button" className="app-secondary" onClick={() => setRetiring(b.id)}>{t('إيقاف الحساب', 'Retire account')}</button>)}
      </li>)}</ul>}
      {!detail.can.bank && <p className="text-[11px] text-charcoal/60">{t('تظهر أرقام الحسابات مخفية؛ يراها ويحررها من لديه صلاحية الحسابات البنكية.', 'Account numbers show masked; holders of the bank-details permission see and change them.')}</p>}
      <Refusal text={actError} />
    </Section>
    {detail.history && detail.history.length > 0 && <Section title={t('السجل', 'History')}>
      <ul className="space-y-0.5 text-xs">{detail.history.map((h, i) => <li key={i}>{day(h.at, isAr)} · {PARTY_ACTION_WORDS[h.action]?.[isAr ? 0 : 1] ?? h.action} · {personName(h.by, isAr)}{h.reason ? ` · ${h.reason}` : ''}</li>)}</ul>
    </Section>}
  </div>;
}

export default function PayeesPage() {
  const t = useT(); const isAr = useIsAr();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useFinLoad((a) => a.parties.list(search.trim() || null, false, 200), [search]);
  if (selected) return <PartyPage id={selected} onBack={() => { setSelected(null); void reload(); }} />;
  return <section className="space-y-4" aria-label={t('المستفيدون', 'Payees')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('المستفيدون', 'Payees')}
      text={t('قائمة الأطراف الخارجية المشتركة. المالية تملك الحسابات البنكية: يُدخلها شخص ويتحقق منها آخر.', 'The shared list of outside parties. Finance owns bank details: one person enters an account and another verifies it.')}
      onReload={() => void reload()} loading={loading}>
      {data?.can.create && <button type="button" className="app-button" onClick={() => setAdding(true)}><Plus size={14} />{t('طرف خارجي', 'Outside party')}</button>}
    </Heading>
    {adding && <AddParty onClose={() => setAdding(false)} onDone={async (id) => { setAdding(false); setSelected(id); }} />}
    {data && !data.can.create && data.can.bank && <Note>{t('يُضاف الموردون من المشتريات ما دامت تعمل؛ تضيف المالية الأطراف حين تتوقف المشتريات.', 'Suppliers are added in Procurement while it runs; Finance adds parties when Procurement is switched off.')}</Note>}
    <input className="form-input w-64 max-w-full text-xs" placeholder={t('بحث بالاسم أو السجل أو الرقم الضريبي', 'Search by name, CR or VAT number')} value={search} onChange={(e) => setSearch(e.target.value)} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && (data.parties.length === 0 ? <Empty text={t('لا أطراف.', 'No parties.')} /> : <ul className="grid gap-2 md:grid-cols-2">{data.parties.map((p: Party) => <li key={p.id}>
      <button type="button" className="w-full space-y-1 rounded-xl border border-[#e3ccb866] bg-white p-3 text-start text-xs hover:border-[#6B4226]" onClick={() => setSelected(p.id)}>
        <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{partyName(p, isAr)}</strong>
          <Pill tone={p.has_verified_bank ? 'good' : 'warn'} text={p.has_verified_bank ? t('حساب متحقق منه', 'Verified account') : t('بلا حساب متحقق منه', 'No verified account')} /></div>
        <p className="text-charcoal/70">{p.cr_number && <>{t('سجل', 'CR')} <span dir="ltr">{p.cr_number}</span></>}{p.vat_number && <>{p.cr_number ? ' · ' : ''}{t('ضريبي', 'VAT')} <span dir="ltr">{p.vat_number}</span></>}</p>
      </button></li>)}</ul>)}
  </section>;
}
