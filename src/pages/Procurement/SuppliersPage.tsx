/**
 * Procurement → «الموردون»: the shared list of outside parties (ruling 2) with Procurement's trade
 * details. Bank details belong to Finance: this screen only says whether a verified account
 * exists. A name that reads like another party's only warns; parties are never merged.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { partyRequestKey, type Party, type SimilarParty } from '@/lib/parties/api';
import { ProcApiContext, tradeOf, type TradeDetails } from '@/lib/procurement/api';
import { TRADE_STATUS, supplierName, word } from '@/lib/procurement/labels';
import { Empty, Heading, Loading, Note, Pill, Refusal, asciiNumber, useAct, useIsAr, useProcLoad, useT } from './parts';

export default function SuppliersPage() {
  const t = useT();
  const isAr = useIsAr();
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useProcLoad((api) => api.parties(search || null), [search]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="space-y-4" aria-label={t('الموردون', 'Suppliers')}>
    <Heading title={t('الموردون', 'Suppliers')} text={t('قائمة الأطراف الخارجية المشتركة؛ البيانات البنكية لدى المالية.', 'The shared list of outside parties; bank details belong to Finance.')} onReload={() => void reload()} loading={loading}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('مورد جديد', 'New supplier')}</button>}
    </Heading>
    {adding && <AddSupplier onDone={async () => { setAdding(false); await reload(); }} onClose={() => setAdding(false)} />}
    <input className="form-input w-full text-xs" placeholder={t('بحث بالاسم أو السجل التجاري أو الرقم الضريبي', 'Search by name, commercial registration or VAT number')} value={search} onChange={(e) => setSearch(e.target.value)} />
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.parties.length === 0 && <Empty text={t('لا يوجد موردون.', 'No suppliers.')} />}
    <ul className="grid grid-cols-1 gap-2">{(data?.parties ?? []).map((p) => { const trade = tradeOf(p.trade); return <li key={p.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-sm">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
        <strong className="min-w-0 break-words text-[#6B4226]">{supplierName(p, isAr)}</strong>
        <Pill tone={trade.status === 'approved' ? 'good' : trade.status === 'suspended' ? 'bad' : 'quiet'} text={word(TRADE_STATUS, trade.status, isAr)} />
        {p.cr_number && <span className="text-xs">{t('س.ت', 'CR')} <bdi dir="ltr">{p.cr_number}</bdi></span>}
        {(trade.categories ?? []).map((c) => <Pill key={c} tone="info" text={c} />)}
        <Pill tone={p.has_verified_bank ? 'good' : 'quiet'} text={p.has_verified_bank ? t('حساب بنكي متحقق منه', 'Verified bank account') : t('لا حساب متحقق منه', 'No verified bank account')} />
      </button>
      {open === p.id && <TradePanel party={p} canTrade={data!.can.trade} onChanged={() => void reload()} />}
    </li>; })}</ul>
  </section>;
}

function AddSupplier({ onDone, onClose }: { onDone: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const key = useMemo(() => partyRequestKey(), []);
  const [f, setF] = useState({ name_ar: '', name_en: '', cr_number: '', vat_number: '', phone: '', email: '', city: '' });
  const [similar, setSimilar] = useState<SimilarParty[]>([]);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act(async () => {
    const saved = await api.saveParty(null, null, { kind: 'company', ...f, trade: { status: 'provisional' } }, key);
    setSimilar(saved.similar);
    if (saved.similar.length === 0) await onDone();
  }); }}>
    <label className="grid gap-1 text-xs">{t('الاسم بالعربية', 'Arabic name')}<input className="form-input text-xs" value={f.name_ar} maxLength={200} onChange={(e) => setF({ ...f, name_ar: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('الاسم بالإنجليزية', 'English name')}<input className="form-input text-xs" dir="ltr" value={f.name_en} maxLength={200} onChange={(e) => setF({ ...f, name_en: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('السجل التجاري (10 أرقام)', 'Commercial registration (10 digits)')}<input className="form-input text-xs" inputMode="numeric" dir="ltr" value={f.cr_number} onChange={(e) => setF({ ...f, cr_number: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('الرقم الضريبي (15 رقماً)', 'VAT number (15 digits)')}<input className="form-input text-xs" inputMode="numeric" dir="ltr" value={f.vat_number} onChange={(e) => setF({ ...f, vat_number: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('الجوال', 'Phone')}<input className="form-input text-xs" inputMode="tel" dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('البريد', 'Email')}<input className="form-input text-xs" type="email" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
    <label className="grid gap-1 text-xs">{t('المدينة', 'City')}<input className="form-input text-xs" value={f.city} maxLength={120} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
    {similar.length > 0 && <div className="sm:col-span-2"><Note tone="warn">{t('أُضيف المورد. أطراف بأسماء مشابهة (لا تُدمج):', 'The supplier was added. Parties with similar names (never merged):')} {similar.map((s) => supplierName(s, isAr)).join('، ')}</Note>
      <button type="button" className="app-secondary mt-1" onClick={() => void onDone()}>{t('تم', 'Done')}</button></div>}
    <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy || similar.length > 0}>{t('إضافة', 'Add')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

function TradePanel({ party, canTrade, onChanged }: { party: Party; canTrade: boolean; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const current = tradeOf(party.trade);
  const [f, setF] = useState({ status: current.status, status_reason: current.status_reason ?? '', categories: (current.categories ?? []).join('، '),
    lead_time_days: current.lead_time_days?.toString() ?? '', payment_terms_days: current.payment_terms_days?.toString() ?? '',
    contact_name: current.contact_name ?? '', contact_phone: current.contact_phone ?? '', notes: current.notes ?? '' });
  const [saved, setSaved] = useState(false);
  const { busy, error, act } = useAct();
  const facts = <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
    <div><dt className="text-charcoal/60">{t('الرقم الضريبي', 'VAT number')}</dt><dd dir="ltr">{party.vat_number ?? '—'}</dd></div>
    <div><dt className="text-charcoal/60">{t('الجوال', 'Phone')}</dt><dd dir="ltr">{party.phone ?? '—'}</dd></div>
    <div><dt className="text-charcoal/60">{t('المدينة', 'City')}</dt><dd>{party.city ?? '—'}</dd></div>
    <div><dt className="text-charcoal/60">{t('مدة التوريد', 'Lead time')}</dt><dd>{current.lead_time_days ?? '—'} {t('يوم', 'days')}</dd></div>
    <div><dt className="text-charcoal/60">{t('مدة السداد', 'Payment terms')}</dt><dd>{current.payment_terms_days ?? '—'} {t('يوم', 'days')}</dd></div>
    <div><dt className="text-charcoal/60">{t('جهة التواصل', 'Contact')}</dt><dd>{[current.contact_name, current.contact_phone].filter(Boolean).join(' · ') || '—'}</dd></div>
    {current.status_reason && <div className="sm:col-span-3"><dt className="text-charcoal/60">{t('سبب الإيقاف', 'Why suspended')}</dt><dd>{current.status_reason}</dd></div>}
  </dl>;
  if (!canTrade) return <div className="mt-3 border-t border-[#e3ccb866] pt-3">{facts}</div>;
  return <form className="mt-3 grid gap-2 border-t border-[#e3ccb866] pt-3 text-xs sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act(async () => {
    const trade: TradeDetails = { status: f.status, ...(f.status === 'suspended' ? { status_reason: f.status_reason } : {}),
      categories: f.categories.split(/[,،]/).map((c) => c.trim()).filter(Boolean),
      ...(f.lead_time_days ? { lead_time_days: Number(asciiNumber(f.lead_time_days)) } : {}), ...(f.payment_terms_days ? { payment_terms_days: Number(asciiNumber(f.payment_terms_days)) } : {}),
      ...(f.contact_name ? { contact_name: f.contact_name } : {}), ...(f.contact_phone ? { contact_phone: f.contact_phone } : {}), ...(f.notes ? { notes: f.notes } : {}) };
    await api.saveTrade(party.id, party.version, trade);
    setSaved(true);
  }, onChanged); }}>
    <label className="grid gap-1">{t('حالة المورد', 'Supplier status')}<select className="form-input text-xs" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TradeDetails['status'] })}>
      {(['approved', 'provisional', 'suspended'] as const).map((s) => <option key={s} value={s}>{word(TRADE_STATUS, s, isAr)}</option>)}</select></label>
    {f.status === 'suspended' && <label className="grid gap-1 sm:col-span-2">{t('سبب الإيقاف', 'Why suspended')}<input className="form-input text-xs" value={f.status_reason} maxLength={500} onChange={(e) => setF({ ...f, status_reason: e.target.value })} required /></label>}
    <label className="grid gap-1 sm:col-span-3">{t('الفئات (افصل بفاصلة)', 'Categories (separate with commas)')}<input className="form-input text-xs" value={f.categories} onChange={(e) => setF({ ...f, categories: e.target.value })} /></label>
    <label className="grid gap-1">{t('مدة التوريد (أيام)', 'Lead time (days)')}<input className="form-input text-xs" inputMode="numeric" dir="ltr" value={f.lead_time_days} onChange={(e) => setF({ ...f, lead_time_days: e.target.value })} /></label>
    <label className="grid gap-1">{t('مدة السداد (أيام)', 'Payment terms (days)')}<input className="form-input text-xs" inputMode="numeric" dir="ltr" value={f.payment_terms_days} onChange={(e) => setF({ ...f, payment_terms_days: e.target.value })} /></label>
    <label className="grid gap-1">{t('اسم جهة التواصل', 'Contact name')}<input className="form-input text-xs" value={f.contact_name} maxLength={120} onChange={(e) => setF({ ...f, contact_name: e.target.value })} /></label>
    <label className="grid gap-1">{t('جوال جهة التواصل', 'Contact phone')}<input className="form-input text-xs" inputMode="tel" dir="ltr" value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></label>
    <label className="grid gap-1 sm:col-span-2">{t('ملاحظات', 'Notes')}<input className="form-input text-xs" value={f.notes} maxLength={1000} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
    <div className="sm:col-span-3"><Note>{t('المورد الموقوف لا يُسجل له عرض ولا يُرسى عليه.', 'A suspended supplier gets no new quotes and no awards.')}</Note></div>
    <div className="flex flex-wrap items-center gap-2 sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ البيانات التجارية', 'Save the trade details')}</button>{saved && <span>{t('حُفظ.', 'Saved.')}</span>}</div>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}
