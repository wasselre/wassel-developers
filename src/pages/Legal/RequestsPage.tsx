/**
 * Legal → «الطلبات»: anyone holding legal.requests.create asks Legal; a requester follows their
 * own requests and reads only what Legal released (the summary, and the decision on the
 * agreement Legal made from it). Legal staff see the private side: notes, everyone's files,
 * the handoff a request came from.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LegalApiContext, requestKey, type LegalRequestDetail, type RequestStatus } from '@/lib/legal/api';
import { DECISION, HISTORY_ACTION, ORIGIN, REQUEST_KIND, REQUEST_STATUS, personName, riyadhDateTime, riyadhDay, riyadhToday, word } from '@/lib/legal/labels';
import HrTermsPanel from './HrTermsPanel';
import { Empty, FileList, Heading, Loading, Notice, PersonSelect, Pill, Refusal, Section, TextForm, UploadButton, useAct, useIsAr, useLegalLoad, useT } from './parts';

const STATUS_TONE: Record<string, 'good' | 'warn' | 'info' | 'quiet'> = { new: 'info', needs_info: 'warn', in_review: 'info', answered: 'good', closed: 'quiet', withdrawn: 'quiet' };

export default function RequestsPage() {
  const t = useT();
  const isAr = useIsAr();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<'' | 'mine' | 'assigned' | 'unassigned'>('');
  const [status, setStatus] = useState<'' | RequestStatus>('');
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useLegalLoad((api) => api.requests({ scope: scope || null, status: status ? [status] : null, search: search.trim() || null }),
    [scope, status, search]);
  const openId = params.get('open');
  const adding = params.get('new') === '1';
  const setOpen = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('open', id); else p.delete('open'); p.delete('new'); setParams(p, { replace: true }); };
  const setAdding = (on: boolean) => { const p = new URLSearchParams(params); if (on) p.set('new', '1'); else p.delete('new'); setParams(p, { replace: true }); };
  return <section className="space-y-4" aria-label={t('الطلبات', 'Requests')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('الطلبات', 'Requests')} onReload={() => void reload()} loading={loading}
      text={t('اسأل الشؤون القانونية وتابع طلباتك. لا يرى مقدّم الطلب إلا ما تتيحه له الشؤون القانونية.', 'Ask Legal and follow your requests. A requester sees only what Legal releases to them.')}>
      {data?.can.create && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('طلب جديد', 'New request')}</button>}
    </Heading>
    {adding && data?.can.create && <RequestForm onDone={(id) => { void reload(); setOpen(id); }} onClose={() => setAdding(false)} />}
    <div className="app-toolbar flex flex-wrap gap-2">
      <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} aria-label={t('أي طلبات', 'Which requests')}>
        <option value="">{t('كل ما أراه', 'All I can see')}</option><option value="mine">{t('التي قدّمتها', 'Raised by me')}</option>
        {data?.can.staff && <option value="assigned">{t('المسندة إليّ', 'Given to me')}</option>}
        {data?.can.triage && <option value="unassigned">{t('دون مراجع', 'With no reviewer')}</option>}
      </select>
      <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={t('الحالة', 'Status')}>
        <option value="">{t('كل الحالات', 'All statuses')}</option>{Object.keys(REQUEST_STATUS).map((s) => <option key={s} value={s}>{word(REQUEST_STATUS, s, isAr)}</option>)}
      </select>
      <input className="form-input min-w-0 flex-1 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('ابحث بالرقم أو العنوان', 'Search by number or subject')} aria-label={t('بحث', 'Search')} />
    </div>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && data.requests.length === 0 && <Empty text={t('لا توجد طلبات.', 'No requests.')} />}
    <ul className="grid gap-2">{data?.requests.map((r) => <li key={r.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" onClick={() => setOpen(openId === r.id ? null : r.id)} aria-expanded={openId === r.id}>
        <strong className="text-sm text-[#6B4226]">{r.number}</strong>
        <span className="min-w-0 grow basis-48 break-words text-sm">{r.subject}</span>
        <span className="text-[11px] text-charcoal/60">{word(ORIGIN, r.origin.kind, isAr)} · {personName(r.requester, isAr)}</span>
        <Pill tone={STATUS_TONE[r.status]} text={word(REQUEST_STATUS, r.status, isAr)} />
      </button>
      {openId === r.id && <RequestPanel id={r.id} onChanged={() => void reload()} />}
    </li>)}</ul>
  </section>;
}

function RequestForm({ onDone, onClose }: { onDone: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-request'), []);
  const [f, setF] = useState({ kind: 'advice', subject: '', question: '', due_on: '' });
  const [file, setFile] = useState<{ id: string; sha256: string; name: string } | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3 sm:grid-cols-2" onSubmit={(e) => {
    e.preventDefault();
    void act(async () => {
      const r = await api.submitRequest({ kind: f.kind, subject: f.subject, question: f.question, due_on: f.due_on || null }, key);
      if (file) await api.attach('request', r.id, file.id, file.sha256, null);
      return r;
    }, (r) => { onDone((r as LegalRequestDetail).id); });
  }}>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
      {Object.keys(REQUEST_KIND).map((k) => <option key={k} value={k}>{word(REQUEST_KIND, k, isAr)}</option>)}</select></label>
    <label className="grid gap-1 text-xs">{t('مطلوب قبل (اختياري)', 'Needed by (optional)')}<input type="date" min={riyadhToday()} className="form-input text-xs" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('العنوان', 'Subject')}<input className="form-input text-xs" value={f.subject} maxLength={200} onChange={(e) => setF({ ...f, subject: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ما الذي تريد من الشؤون القانونية النظر فيه؟', 'What should Legal look at?')}
      <textarea className="form-input text-xs" rows={4} value={f.question} maxLength={4000} onChange={(e) => setF({ ...f, question: e.target.value })} required /></label>
    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
      <UploadButton label={t('إرفاق ملف', 'Attach a file')} onUploaded={(x) => setFile(x)} />
      {file && <span className="break-all text-xs">{file.name}</span>}
    </div>
    <div className="flex flex-wrap gap-2 sm:col-span-2">
      <button type="submit" className="app-secondary" disabled={busy}>{t('إرسال للشؤون القانونية', 'Send to Legal')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    </div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

function RequestPanel({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const navigate = useNavigate();
  const { data: r, error, reload, setData } = useLegalLoad((a) => a.request(id), [id]);
  const [form, setForm] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState('');
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!r) return <Loading />;
  const done = (x: unknown) => { setData(x as LegalRequestDetail); setForm(null); onChanged(); };
  const doAct = (action: string, fields: Record<string, unknown>) => api.requestAct(r.id, r.version, action, fields).then(done);
  return <div className="mt-3 grid gap-3">
    <Section title={t('السؤال', 'The question')}>
      {/* Each line takes its own reading direction: a sender's terms come as an Arabic line and an English line (R26-U-6). */}
      <p className="whitespace-pre-wrap break-words text-start text-sm [unicode-bidi:plaintext]">{r.question}</p>
      <p className="text-[11px] text-charcoal/60">{word(REQUEST_KIND, r.kind, isAr)} · {personName(r.requester, isAr)} · {riyadhDateTime(r.created_at, isAr)}
        {r.due_on ? ` · ${t('مطلوب قبل', 'needed by')} ${riyadhDay(r.due_on, isAr)}` : ''}</p>
      {r.assigned_to && <p className="text-xs">{t('المراجع', 'Reviewer')}: {personName(r.assigned_to, isAr)}</p>}
      {r.info_question && <Notice tone={r.status === 'needs_info' ? 'warn' : 'info'}>
        <strong>{t('طلبت الشؤون القانونية', 'Legal asked')}:</strong> {r.info_question}
        {r.info_reply && <><br /><strong>{t('الرد', 'Reply')}:</strong> {r.info_reply}</>}
      </Notice>}
    </Section>
    {r.staff && r.handoff?.type === 'hr_terms_review' && <HrTermsPanel handoffId={r.handoff.id} />}
    <Section title={t('ما أتاحته الشؤون القانونية', 'What Legal released')}>
      {!r.summary && !r.decision && <p className="text-xs text-charcoal/60">{t('لا شيء بعد.', 'Nothing yet.')}</p>}
      {r.summary && <p className="whitespace-pre-wrap break-words text-sm">{r.summary}</p>}
      {r.summary_released_at && <p className="text-[11px] text-charcoal/60">{personName(r.summary_released_by, isAr)} · {riyadhDateTime(r.summary_released_at, isAr)}</p>}
      {r.decision && <div className="grid gap-1 text-xs">
        <Pill tone={r.decision.decision === 'changes_required' ? 'warn' : 'good'} text={`${word(DECISION, r.decision.decision, isAr)} · ${t('النسخة', 'version')} ${r.decision.version_no}`} />
        {r.decision.conditions && <p><strong>{t('الشروط', 'Conditions')}:</strong> {r.decision.conditions}</p>}
        {r.decision.decision === 'changes_required' && r.decision.notes && <p><strong>{t('المطلوب تعديله', 'Changes required')}:</strong> {r.decision.notes}</p>}
      </div>}
      {r.agreement && <button type="button" className="app-secondary w-fit" onClick={() => navigate(`/legal/agreements?open=${r.agreement!.id}`)}>{t('فتح الاتفاقية', 'Open the agreement')} {r.agreement.number}</button>}
    </Section>
    <Section title={t('الملفات', 'Files')} actions={r.can.attach ? <UploadButton label={t('إرفاق ملف', 'Attach a file')}
      onUploaded={(f) => act(() => api.attach('request', r.id, f.id, f.sha256, null), () => reload())} /> : undefined}>
      {r.files.length ? <FileList files={r.files} /> : <p className="text-xs text-charcoal/60">{t('لا توجد ملفات.', 'No files.')}</p>}
      {!r.staff && <p className="text-[11px] text-charcoal/60">{t('ترى الملفات التي أرفقتها أنت فقط.', 'You see the files you attached.')}</p>}
    </Section>
    <div className="flex flex-wrap gap-2">
      {r.can.assign && <span className="flex flex-wrap items-end gap-2">
        <PersonSelect purpose="reviewer" value={reviewer} onChange={setReviewer} label={t('المراجع', 'Reviewer')} />
        <button type="button" className="app-secondary" disabled={!reviewer || busy} onClick={() => void act(() => doAct('assign', { reviewer_id: reviewer }))}>{t('إسناد', 'Assign')}</button>
      </span>}
      {r.can.ask_info && <button type="button" className="app-secondary" onClick={() => setForm('ask_info')}>{t('طلب معلومات', 'Ask for information')}</button>}
      {r.can.reply && <button type="button" className="app-secondary" onClick={() => setForm('reply')}>{t('الرد على الشؤون القانونية', 'Reply to Legal')}</button>}
      {r.can.release && <button type="button" className="app-secondary" onClick={() => setForm('release')}>{t('إتاحة الملخص لمقدّم الطلب', 'Release a summary to the requester')}</button>}
      {r.can.create_agreement && <button type="button" className="app-secondary" onClick={() => setForm('agreement')}>{t('فتح اتفاقية لهذا الطلب', 'Open an agreement for this request')}</button>}
      {r.can.note && <button type="button" className="app-secondary" onClick={() => setForm('note')}>{t('ملاحظة خاصة', 'Private note')}</button>}
      {r.can.close && <button type="button" className="app-secondary" onClick={() => setForm('close')}>{t('إغلاق', 'Close')}</button>}
      {r.can.withdraw && <button type="button" className="app-secondary" onClick={() => setForm('withdraw')}>{t('سحب الطلب', 'Withdraw')}</button>}
    </div>
    <Refusal text={actError} />
    {form === 'ask_info' && <TextForm long label={t('ما المعلومة الناقصة؟', 'What is missing?')} action={t('إرسال', 'Send')} onClose={() => setForm(null)} onSubmit={(v) => doAct('ask_info', { question: v })} />}
    {form === 'reply' && <TextForm long label={t('ردك', 'Your reply')} action={t('إرسال', 'Send')} onClose={() => setForm(null)} onSubmit={(v) => doAct('reply', { reply: v })} />}
    {form === 'release' && <TextForm long initial={r.summary ?? ''} label={t('ما يقرؤه مقدّم الطلب (دون الملاحظات الخاصة)', 'What the requester may read (no private notes)')} action={t('إتاحة', 'Release')}
      onClose={() => setForm(null)} onSubmit={(v) => doAct('release', { summary: v })} />}
    {form === 'close' && <TextForm label={r.handoff && ['open', 'accepted'].includes(r.handoff.status)
      ? t('سبب الإغلاق (يقرؤه المرسِل)', 'Why it is closed (the sending workspace reads it)') : t('سبب الإغلاق', 'Why it is closed')} action={t('إغلاق', 'Close')} onClose={() => setForm(null)} onSubmit={(v) => doAct('close', { reason: v })} />}
    {form === 'withdraw' && <TextForm label={t('سبب السحب', 'Why it is withdrawn')} action={t('سحب', 'Withdraw')} onClose={() => setForm(null)} onSubmit={(v) => doAct('withdraw', { reason: v })} />}
    {form === 'note' && <TextForm long label={t('ملاحظة خاصة لفريق الشؤون القانونية', 'Private note for Legal')} action={t('حفظ', 'Save')} onClose={() => setForm(null)}
      onSubmit={(v) => api.addNote('request', r.id, v).then(() => reload())} />}
    {form === 'agreement' && <TextForm label={t('عنوان الاتفاقية', 'Agreement title')} initial={r.subject} action={t('فتح', 'Open')} onClose={() => setForm(null)}
      onSubmit={(v) => api.saveAgreement(null, null, { title: v, kind: 'other', request_id: r.id, party_id: r.party?.id ?? null }, requestKey('legal-agreement'))
        .then((a) => navigate(`/legal/agreements?open=${a.id}`))} />}
    {r.staff && r.notes && <Section title={t('ملاحظات خاصة (لا يراها مقدّم الطلب)', 'Private notes (the requester does not see them)')}>
      {r.notes.length ? <ul className="grid gap-2">{r.notes.map((n) => <li key={n.id} className="text-xs"><p className="whitespace-pre-wrap break-words">{n.body}</p>
        <p className="text-[11px] text-charcoal/60">{personName(n.by, isAr)} · {riyadhDateTime(n.at, isAr)}</p></li>)}</ul>
        : <p className="text-xs text-charcoal/60">{t('لا توجد ملاحظات.', 'No notes.')}</p>}
    </Section>}
    {r.history && r.history.length > 0 && <Section title={t('سجل التغييرات', 'Change history')}>
      <ul className="grid gap-1">{r.history.map((h, i) => <li key={i} className="text-[11px]">{riyadhDateTime(h.at, isAr)} · {personName(h.by, isAr)} · {word(HISTORY_ACTION, h.action, isAr)}{h.reason ? ` — ${h.reason}` : ''}</li>)}</ul>
    </Section>}
  </div>;
}
