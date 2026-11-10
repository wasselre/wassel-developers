/**
 * Legal → «القضايا المقيّدة»: disputes and other restricted matters. A matter opens only to
 * the people named on it, whatever their role says; a project or party named on it grants
 * nothing. Its leads choose its people. System owners can open everything, and this says so.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { LegalApiContext, requestKey, type MatterDetail } from '@/lib/legal/api';
import { HISTORY_ACTION, MATTER_KIND, MATTER_ROLE, MATTER_STATUS, partyName, personName, riyadhDateTime, word } from '@/lib/legal/labels';
import { HoldForm, HoldList } from './HoldsPanel';
import { ObligationForm, ObligationRow } from './ObligationsPage';
import { Empty, FileList, Heading, Loading, Notice, PartySelect, PersonSelect, Pill, Refusal, Section, TextForm, UploadButton, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function MattersPage() {
  const t = useT();
  const isAr = useIsAr();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLegalLoad((api) => api.matters(), []);
  const openId = params.get('open');
  const setOpen = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('open', id); else p.delete('open'); setParams(p, { replace: true }); };
  return <section className="space-y-4" aria-label={t('القضايا المقيّدة', 'Restricted matters')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('القضايا المقيّدة', 'Restricted matters')} onReload={() => void reload()} loading={loading}
      text={t('لا تظهر القضية إلا للأشخاص المسمَّين فيها، مهما كانت أدوارهم.', 'A matter shows only to the people named on it, whatever their role.')}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('قضية', 'Matter')}</button>}
    </Heading>
    {data?.system_owner && <Notice tone="warn">{t('أنت مالك للنظام: ترى كل القضايا، ومنها ما لست مسمّى فيه.', 'You are a system owner: you see every matter, including those you are not named on.')}</Notice>}
    {adding && <MatterForm onDone={(m) => { setAdding(false); void reload(); setOpen(m.id); }} onClose={() => setAdding(false)} />}
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.matters.length === 0 && <Empty text={t('لا توجد قضايا مسمّى فيها.', 'No matters you are named on.')} />}
    <ul className="grid gap-2">{data?.matters.map((m) => <li key={m.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={openId === m.id} onClick={() => setOpen(openId === m.id ? null : m.id)}>
        <strong className="text-sm text-[#6B4226]">{m.number}</strong><span className="min-w-0 grow basis-48 break-words text-sm">{m.title}</span>
        <span className="text-[11px] text-charcoal/60">{word(MATTER_KIND, m.kind, isAr)}{m.my_role ? ` · ${word(MATTER_ROLE, m.my_role, isAr)}` : ''} · {t(`${m.people_count} أشخاص`, `${m.people_count} people`)}</span>
        <Pill tone={m.status === 'open' ? 'info' : 'quiet'} text={word(MATTER_STATUS, m.status, isAr)} />
      </button>
      {openId === m.id && <MatterPanel id={m.id} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function MatterForm({ onDone, onClose }: { onDone: (m: MatterDetail) => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-matter'), []);
  const [f, setF] = useState({ title: '', kind: 'dispute', summary: '', party_id: '' });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.saveMatter(null, null, { ...f, summary: f.summary || null, party_id: f.party_id || null }, key), (m) => onDone(m as MatterDetail)); }}>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('العنوان', 'Title')}<input className="form-input text-xs" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
      {Object.keys(MATTER_KIND).map((k) => <option key={k} value={k}>{word(MATTER_KIND, k, isAr)}</option>)}</select></label>
    <PartySelect value={f.party_id} onChange={(v) => setF({ ...f, party_id: v })} label={t('الطرف الآخر (اختياري)', 'The other side (optional)')} />
    <label className="grid gap-1 text-xs sm:col-span-2">{t('الملخص (خاص بأشخاص القضية)', 'Summary (for the matter\'s people only)')}<textarea className="form-input text-xs" rows={3} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></label>
    <p className="text-[11px] text-charcoal/60 sm:col-span-2">{t('تكون أنت مسؤول القضية الأول، وتختار من يُسمّى فيها.', 'You become its first lead and choose who is named on it.')}</p>
    <div className="flex gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('فتح القضية', 'Open the matter')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

function MatterPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const { data: m, error, reload, setData } = useLegalLoad((a) => a.matter(id), [id]);
  const [form, setForm] = useState<string | null>(null);
  const [person, setPerson] = useState('');
  const [role, setRole] = useState<'member' | 'lead'>('member');
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!m) return <Loading />;
  const done = (x: unknown) => { setData(x as MatterDetail); setForm(null); onChanged(); };
  return <div className="mt-3 grid gap-3">
    <Notice>{t('تفتح هذه القضية لأشخاصها المسمّين فقط، ولمالكي النظام.', 'This matter opens to its named people only, and to system owners.')}</Notice>
    {m.summary && <p className="whitespace-pre-wrap break-words text-sm">{m.summary}</p>}
    <p className="text-[11px] text-charcoal/60">{m.party ? `${partyName(m.party, isAr)} · ` : ''}{personName(m.created_by, isAr)} · {riyadhDateTime(m.created_at, isAr)}
      {m.close_reason ? ` · ${t('أُغلقت', 'closed')}: ${m.close_reason}` : ''}</p>
    <div className="flex flex-wrap gap-2">
      {m.can.note && <button type="button" className="app-secondary" onClick={() => setForm(form === 'note' ? null : 'note')}>{t('ملاحظة', 'Note')}</button>}
      {m.can.hold && <button type="button" className="app-secondary" onClick={() => setForm(form === 'hold' ? null : 'hold')}>{t('إيقاف قانوني', 'Legal hold')}</button>}
      {m.can.obligation && <button type="button" className="app-secondary" onClick={() => setForm(form === 'duty' ? null : 'duty')}>{t('التزام', 'Duty')}</button>}
      {m.can.close && <button type="button" className="app-secondary" onClick={() => setForm(form === 'close' ? null : 'close')}>{t('إغلاق القضية', 'Close the matter')}</button>}
    </div>
    <Refusal text={actError} />
    {form === 'note' && <TextForm long label={t('ملاحظة لأشخاص القضية', 'Note for the matter\'s people')} action={t('حفظ', 'Save')} onClose={() => setForm(null)} onSubmit={(v) => api.addNote('matter', m.id, v).then(() => reload())} />}
    {form === 'hold' && <HoldForm matterId={m.id} partyId={m.party?.id ?? null} onDone={() => { setForm(null); void reload(); }} onClose={() => setForm(null)} />}
    {form === 'duty' && <ObligationForm matterId={m.id} onDone={() => { setForm(null); void reload(); }} onClose={() => setForm(null)} />}
    {form === 'close' && <TextForm label={t('سبب الإغلاق', 'Why it is closed')} action={t('إغلاق', 'Close')} onClose={() => setForm(null)} onSubmit={(v) => api.saveMatter(m.id, m.version, { close_reason: v }).then(done)} />}
    <Section title={t('الأشخاص المسمّون', 'Named people')}>
      <ul className="grid gap-1">{m.people.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2 text-xs">
        <span>{personName(p, isAr)}</span><Pill tone={p.role === 'lead' ? 'info' : 'quiet'} text={word(MATTER_ROLE, p.role, isAr)} />
        {!p.opens_matters && <Pill tone="warn" text={t('لا يملك صلاحية فتح القضايا بعد', 'Cannot open matters yet')} />}
        {m.can.people && <button type="button" className="text-[11px] text-red-700 underline" disabled={busy} onClick={() => void act(() => api.setMatterPerson(m.id, m.version, p.id, null, true), done)}>{t('إزالة', 'Remove')}</button>}
      </li>)}</ul>
      {m.can.people && <div className="flex flex-wrap items-end gap-2">
        <PersonSelect purpose="anyone" value={person} onChange={setPerson} label={t('شخص', 'Person')} />
        <select className="form-input text-xs" value={role} onChange={(e) => setRole(e.target.value as 'member' | 'lead')} aria-label={t('الدور', 'Role')}>
          <option value="member">{word(MATTER_ROLE, 'member', isAr)}</option><option value="lead">{word(MATTER_ROLE, 'lead', isAr)}</option></select>
        <button type="button" className="app-secondary" disabled={!person || busy} onClick={() => void act(() => api.setMatterPerson(m.id, m.version, person, role, false), (x) => { setPerson(''); done(x); })}>{t('تسمية', 'Name')}</button>
      </div>}
    </Section>
    <Section title={t('الملفات', 'Files')} actions={m.can.attach ? <UploadButton label={t('إرفاق ملف', 'Attach a file')} onUploaded={(f) => api.attach('matter', m.id, f.id, f.sha256, null).then(() => reload())} /> : undefined}>
      {m.files.length ? <FileList files={m.files} /> : <p className="text-xs text-charcoal/60">{t('لا توجد ملفات.', 'No files.')}</p>}
    </Section>
    {m.notes.length > 0 && <Section title={t('الملاحظات', 'Notes')}><ul className="grid gap-2">{m.notes.map((n) => <li key={n.id} className="text-xs">
      <p className="whitespace-pre-wrap break-words">{n.body}</p><p className="text-[11px] text-charcoal/60">{personName(n.by, isAr)} · {riyadhDateTime(n.at, isAr)}</p></li>)}</ul></Section>}
    {m.obligations.length > 0 && <Section title={t('الالتزامات', 'Duties')}><ul className="grid gap-2">{m.obligations.map((o) => <ObligationRow key={o.id} o={o} onChanged={() => void reload()} />)}</ul></Section>}
    {m.holds.length > 0 && <Section title={t('الإيقافات القانونية', 'Legal holds')}><HoldList holds={m.holds} onChanged={() => void reload()} /></Section>}
    {m.history && m.history.length > 0 && <Section title={t('سجل التغييرات', 'Change history')}>
      <ul className="grid gap-1">{m.history.map((h, i) => <li key={i} className="text-[11px]">{riyadhDateTime(h.at, isAr)} · {personName(h.by, isAr)} · {word(HISTORY_ACTION, h.action, isAr)}{h.reason ? ` — ${h.reason}` : ''}</li>)}</ul>
    </Section>}
  </div>;
}
