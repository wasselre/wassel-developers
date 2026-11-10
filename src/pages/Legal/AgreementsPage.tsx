/**
 * Legal → «الاتفاقيات»: every agreement under review with its numbered versions, the three
 * badges (Legal, business, Finance) each naming its decision and version, the signatory's
 * decision on the exact pack and the signed copy. Holders of legal.holds.manage also see the
 * holds in force here.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { LegalApiContext, requestKey, type AgreementDetail, type AgreementStatus } from '@/lib/legal/api';
import { AGREEMENT_KIND, AGREEMENT_STATUS, AGREEMENT_TONE, ORIGIN, partyName, personName, word } from '@/lib/legal/labels';
import AgreementPanel from './AgreementDetail';
import { HoldForm, HoldList } from './HoldsPanel';
import { Empty, Heading, Loading, PartySelect, Pill, Refusal, Section, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function AgreementsPage() {
  const t = useT();
  const isAr = useIsAr();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<'' | AgreementStatus>('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [holding, setHolding] = useState(false);
  const { data, error, loading, reload } = useLegalLoad((api) => api.agreements({ status: status ? [status] : null, search: search.trim() || null }), [status, search]);
  const openId = params.get('open');
  const setOpen = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('open', id); else p.delete('open'); setParams(p, { replace: true }); };
  // A new agreement or amendment opens in the list: clear the filters that could hide it, reload, and
  // bring it into view once it is listed (R16-U-1, R18-U-1: the list is newest first).
  const scrollTo = useRef<string | null>(null);
  const openNew = (id: string) => { scrollTo.current = id; setOpen(id); if (status || search) { setStatus(''); setSearch(''); } else void reload(); };
  useEffect(() => {
    const id = scrollTo.current;
    if (!id || !data?.agreements.some((a) => a.id === id)) return;
    scrollTo.current = null;
    // Instant (the list is in the DOM by now): a smooth scroll is cut short when the opened panel grows meanwhile.
    document.getElementById(`legal-agreement-${id}`)?.scrollIntoView({ block: 'start' });
  }, [data]);
  return <section className="space-y-4" aria-label={t('الاتفاقيات', 'Agreements')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('الاتفاقيات', 'Agreements')} onReload={() => void reload()} loading={loading}
      text={t('كل نسخة مرقّمة ومحفوظة. الإجازة لنسخة واحدة بعينها، وأي تغيير لاحق في النص أو الطرف أو الملاحق يعيدها للمراجعة.',
        'Every version is numbered and kept. A clearance is for one exact version; any later change to its text, other side or annexes returns it to review.')}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('اتفاقية', 'Agreement')}</button>}
    </Heading>
    {adding && <AgreementForm onDone={(a) => { setAdding(false); openNew(a.id); }} onClose={() => setAdding(false)} />}
    {data?.holds && <Section title={t('الإيقافات القانونية السارية', 'Legal holds in force')}
      actions={data.can.hold ? <button type="button" className="app-secondary" onClick={() => setHolding(!holding)}>{t('إيقاف مورد', 'Hold a supplier')}</button> : undefined}>
      {holding && <HoldForm onDone={() => { setHolding(false); void reload(); }} onClose={() => setHolding(false)} />}
      <HoldList holds={data.holds} onChanged={() => void reload()} />
    </Section>}
    <div className="app-toolbar flex flex-wrap gap-2">
      <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={t('الحالة', 'Status')}>
        <option value="">{t('كل الحالات', 'All statuses')}</option>{Object.keys(AGREEMENT_STATUS).map((s) => <option key={s} value={s}>{word(AGREEMENT_STATUS, s, isAr)}</option>)}
      </select>
      <input className="form-input min-w-0 flex-1 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('ابحث بالرقم أو العنوان أو الطرف', 'Search by number, title or other side')} aria-label={t('بحث', 'Search')} />
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.agreements.length === 0 && <Empty text={t('لا توجد اتفاقيات تراها.', 'No agreements you can see.')} />}
    <ul className="grid gap-2">{data?.agreements.map((a) => <li key={a.id} id={`legal-agreement-${a.id}`} className="min-w-0 scroll-mt-4 rounded-xl border border-[#e3ccb866] bg-white p-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={openId === a.id} onClick={() => setOpen(openId === a.id ? null : a.id)}>
        <strong className="text-sm text-[#6B4226]">{a.number}</strong>
        <span className="min-w-0 grow basis-48 break-words text-sm">{a.title}</span>
        <span className="text-[11px] text-charcoal/60">{word(AGREEMENT_KIND, a.kind, isAr)}{a.party || a.counterparty ? ` · ${a.party ? partyName(a.party, isAr) : a.counterparty}` : ''}
          {a.version_no ? ` · ${t('النسخة', 'v')} ${a.version_no}` : ''} · {word(ORIGIN, a.origin.kind, isAr)}</span>
        {a.on_hold && <Pill tone="bad" text={t('عليها إيقاف قانوني', 'Under a legal hold')} />}
        <Pill tone={AGREEMENT_TONE[a.status]} text={word(AGREEMENT_STATUS, a.status, isAr)} />
      </button>
      {a.reviewer && <p className="mt-1 text-[11px] text-charcoal/60">{t('المراجع', 'Reviewer')}: {personName(a.reviewer, isAr)}</p>}
      {openId === a.id && <AgreementPanel id={a.id} onChanged={() => void reload()} onOpen={openNew} />}
    </li>)}</ul>
  </section>;
}

function AgreementForm({ onDone, onClose }: { onDone: (a: AgreementDetail) => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-agreement'), []);
  const [f, setF] = useState({ title: '', kind: 'service', counterparty: '', party_id: '' });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.saveAgreement(null, null, { title: f.title, kind: f.kind, party_id: f.party_id || null, counterparty: f.counterparty || null }, key),
      (a) => onDone(a as AgreementDetail)); }}>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('العنوان', 'Title')}<input className="form-input text-xs" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
      {Object.keys(AGREEMENT_KIND).map((k) => <option key={k} value={k}>{word(AGREEMENT_KIND, k, isAr)}</option>)}</select></label>
    <PartySelect value={f.party_id} onChange={(v) => setF({ ...f, party_id: v })} label={t('الطرف الآخر من القائمة', 'The other side, from the list')} />
    <label className="grid gap-1 text-xs sm:col-span-2">{t('أو اسمه إن لم يكن في القائمة', 'Or its name, when it is not on the list')}
      <input className="form-input text-xs" value={f.counterparty} maxLength={200} onChange={(e) => setF({ ...f, counterparty: e.target.value })} /></label>
    <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('فتح الاتفاقية', 'Open the agreement')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}
