/**
 * Legal → «الالتزامات»: duties with an owner and a Riyadh due date, on an agreement or a
 * matter or on their own. Their owner is reminded on Today, in the app only; nothing is sent
 * outside. The owner marks a duty done; only a manager of duties waives one.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { LegalApiContext, requestKey, type Obligation } from '@/lib/legal/api';
import { OBLIGATION_STATUS, personName, riyadhDateTime, riyadhDay, riyadhToday, word } from '@/lib/legal/labels';
import { Empty, FileLink, Heading, Loading, PersonSelect, Pill, Refusal, TextForm, UploadButton, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function ObligationsPage() {
  const t = useT();
  const [params] = useSearchParams();
  const [mine, setMine] = useState(false);
  const [openOnly, setOpenOnly] = useState(true);
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLegalLoad((api) => api.obligations({ status: openOnly ? ['open'] : null, mine }), [mine, openOnly]);
  const focus = params.get('open');
  return <section className="space-y-4" aria-label={t('الالتزامات', 'Obligations')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('الالتزامات', 'Obligations')} onReload={() => void reload()} loading={loading}
      text={t('لكل التزام مسؤول وموعد بتوقيت الرياض. التذكير داخل التطبيق فقط.', 'Each duty has an owner and a Riyadh due date. Reminders appear in the app only.')}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('التزام', 'Duty')}</button>}
    </Heading>
    {adding && <ObligationForm onDone={() => { setAdding(false); void reload(); }} onClose={() => setAdding(false)} />}
    <div className="app-toolbar flex flex-wrap gap-3 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />{t('التي أنا مسؤول عنها', 'Mine only')}</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />{t('المفتوحة فقط', 'Open only')}</label>
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.obligations.length === 0 && <Empty text={t('لا توجد التزامات.', 'No duties.')} />}
    <ul className="grid gap-2">{data?.obligations.map((o) => <ObligationRow key={o.id} o={o} highlight={focus === o.id} onChanged={() => void reload()} />)}</ul>
  </section>;
}

export function ObligationRow({ o, onChanged, highlight }: { o: Obligation; onChanged: () => void; highlight?: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [form, setForm] = useState<'done' | 'waive' | null>(null);
  const [proof, setProof] = useState<{ id: string; name: string } | null>(null);
  return <li className={`min-w-0 rounded-xl border bg-white p-3 text-xs ${highlight ? 'border-[#6B4226]' : 'border-[#e3ccb866]'}`}>
    <div className="flex flex-wrap items-center gap-2">
      <strong className="min-w-0 grow basis-48 break-words text-sm">{o.title}</strong>
      <Pill tone={o.status !== 'open' ? 'quiet' : o.overdue ? 'bad' : o.due_soon ? 'warn' : 'info'}
        text={o.status === 'open' ? `${o.overdue ? t('متأخر منذ', 'Overdue since') : t('مستحق', 'Due')} ${riyadhDay(o.due_on, isAr)}` : word(OBLIGATION_STATUS, o.status, isAr)} />
    </div>
    {o.detail && <p className="mt-1 whitespace-pre-wrap break-words">{o.detail}</p>}
    <p className="text-[11px] text-charcoal/60">{t('المسؤول', 'Owner')}: {personName(o.owner, isAr)}
      {o.agreement ? ` · ${o.agreement.number} ${o.agreement.title}` : ''}{o.matter ? ` · ${o.matter.number}` : ''}</p>
    {o.status !== 'open' && <p className="text-[11px]">{personName(o.closed_by, isAr)} · {riyadhDateTime(o.closed_at, isAr)}{o.done_note ? ` — ${o.done_note}` : ''}</p>}
    {o.evidence_file_id && <FileLink fileId={o.evidence_file_id} name={t('الإثبات', 'Evidence')} />}
    <div className="mt-1 flex flex-wrap gap-2">
      {o.can.done && <button type="button" className="app-secondary" onClick={() => setForm(form === 'done' ? null : 'done')}>{t('تم', 'Mark done')}</button>}
      {o.can.waive && <button type="button" className="app-secondary" onClick={() => setForm(form === 'waive' ? null : 'waive')}>{t('إعفاء', 'Waive')}</button>}
    </div>
    {form === 'done' && <div className="mt-2 grid gap-2">
      <div className="flex flex-wrap items-center gap-2"><UploadButton label={t('إرفاق إثبات (اختياري)', 'Attach evidence (optional)')} onUploaded={(f) => setProof(f)} />{proof && <span className="break-all">{proof.name}</span>}</div>
      <TextForm label={t('ما تم', 'What was done')} action={t('تم', 'Done')} onClose={() => setForm(null)}
        onSubmit={(v) => api.closeObligation(o.id, o.version, 'done', v, proof?.id ?? null).then(onChanged)} />
    </div>}
    {form === 'waive' && <TextForm label={t('سبب الإعفاء', 'Why it is waived')} action={t('إعفاء', 'Waive')} onClose={() => setForm(null)}
      onSubmit={(v) => api.closeObligation(o.id, o.version, 'waived', v, null).then(onChanged)} />}
  </li>;
}

export function ObligationForm({ agreementId, matterId, onDone, onClose }: { agreementId?: string; matterId?: string; onDone: () => void; onClose: () => void }) {
  const t = useT();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-duty'), []);
  const [f, setF] = useState({ title: '', detail: '', owner_id: '', due_on: riyadhToday() });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.saveObligation(null, null, { ...f, detail: f.detail || null, agreement_id: agreementId ?? null, matter_id: matterId ?? null }, key), onDone); }}>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('الالتزام', 'The duty')}<input className="form-input text-xs" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <PersonSelect purpose="anyone" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} label={t('المسؤول', 'Owner')} required />
    <label className="grid gap-1 text-xs">{t('الموعد (الرياض)', 'Due (Riyadh)')}<input type="date" className="form-input text-xs" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('التفاصيل (اختياري)', 'Detail (optional)')}<textarea className="form-input text-xs" rows={2} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></label>
    <div className="flex gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}
