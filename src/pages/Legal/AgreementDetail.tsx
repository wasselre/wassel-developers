/**
 * One agreement (app_legal_agreement_get): the three badges, the exact pack, its numbered
 * versions with redlines and annexes, clause issues, Legal's decision, the business and Finance
 * decisions, the signatory's decision and the signed copy. Every action names the row version
 * it read, and a decision names the pack it saw, so a change in between is refused.
 */
import { useContext, useMemo, useState } from 'react';
import { handoffsApi, type Handoff } from '@/lib/handoffs/api';
import { useNavigate } from 'react-router-dom';
import { LegalApiContext, requestKey, type AgreementDetail, type Decision, type DecisionLink, type SignedCopy } from '@/lib/legal/api';
import {
  AGREEMENT_KIND, AGREEMENT_STATUS, COPY_STATUS, OUTCOME, DECISION, EXECUTION, HISTORY_ACTION, ISSUE_STATUS, LINK_KIND, LINK_SOURCE, ORIGIN, SEVERITY,
  SYSTEM_REASONS, amountsText, partyName, personName, riyadhDateTime, riyadhDay, riyadhToday, shortSha, word,
} from '@/lib/legal/labels';
import { HoldForm, HoldList } from './HoldsPanel';
import HrTermsPanel from './HrTermsPanel';
import { ObligationForm, ObligationRow } from './ObligationsPage';
import {
  FileLink, FileList, Loading, Notice, PartySelect, PersonSelect, Pill, Refusal, Section, TextForm, UploadButton, useAct, useIsAr, useLegalLoad, useT,
} from './parts';

type Upload = { id: string; sha256: string; name: string };

export default function AgreementPanel({ id, onChanged, onOpen }: { id: string; onChanged: () => void; onOpen?: (id: string) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const navigate = useNavigate();
  // One request key per amendment form: a second click returns the same amendment (R16-U-1).
  const amendKey = useMemo(() => requestKey('legal-amendment'), [id]);
  const { data: a, error, reload, setData } = useLegalLoad((x) => x.agreement(id), [id]);
  const [form, setForm] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  if (error) return <Refusal text={error} />;
  if (!a) return <Loading />;
  const done = (x: unknown) => { setData(x as AgreementDetail); setForm(null); onChanged(); };
  const run = (fn: () => Promise<unknown>) => act(fn, done);
  const current = a.versions[0] ?? null;
  return <div className="mt-3 grid min-w-0 gap-3">
    <div className="grid gap-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span>{word(AGREEMENT_KIND, a.kind, isAr)}</span>
        <span>{a.party ? partyName(a.party, isAr) : a.counterparty}</span>
        <span className="text-charcoal/60">{word(ORIGIN, a.origin.kind, isAr)}{a.origin.version ? ` · ${t('نسخة المصدر', 'source version')} ${a.origin.version}` : ''}</span>
        {!a.execution_required && <Pill tone="quiet" text={t('تُجاز ولا توقّع هنا', 'Cleared, not signed here')} />}
      </div>
      {a.owner && <p>{t('المالك في العمل', 'Business owner')}: {personName(a.owner, isAr)}{a.reviewer ? ` · ${t('المراجع', 'Reviewer')}: ${personName(a.reviewer, isAr)}` : ''}</p>}
      {a.request && <p className="text-charcoal/60">{t('الطلب', 'Request')} {a.request.number}: {a.request.subject}</p>}
      {a.handoff && a.handoff.status === 'superseded' && <Notice tone="warn">{t('أرسلت الجهة نسخة أحدث تنتظر في قائمة المراجعة.', 'The sender sent a newer version, waiting in the review queue.')}</Notice>}
    </div>

    <Badges a={a} />

    {a.pack && current && <p className="text-[11px] text-charcoal/60">{t('الحزمة الحالية', 'Current pack')}: {t('النسخة', 'version')} {current.version_no} ·
      {' '}<span className="font-mono" dir="ltr" title={a.pack_sha256 ?? ''}>{shortSha(a.pack_sha256)}</span> · {t('الملاحق', 'Annexes')}: {current.annexes.length}</p>}
    {a.amends && <p className="text-xs">{t('تعديل على', 'Amends')} {a.amends.number}: {a.amends.title}</p>}
    {a.signed && <Notice>{t('هذه الاتفاقية موقّعة ونسختها محققة، فلا تتغير. أي تغيير يكون تعديلاً عليها في اتفاقية جديدة.',
      'This agreement is signed and its copy verified, so it does not change. Any change is an amendment, in a new agreement.')}</Notice>}
    {a.amendments.length > 0 && <p className="text-xs">{t('التعديلات', 'Amendments')}: {a.amendments.map((x) => `${x.number} (${word(AGREEMENT_STATUS, x.status, isAr)})`).join(isAr ? '، ' : ', ')}</p>}

    <div className="flex flex-wrap gap-2">
      {a.can.edit && <button type="button" className="app-secondary" onClick={() => setForm(form === 'edit' ? null : 'edit')}>{t('تعديل البيانات', 'Edit details')}</button>}
      {a.can.amend && <button type="button" className="app-secondary" onClick={() => setForm(form === 'amend' ? null : 'amend')}>{t('بدء تعديل عليها', 'Start an amendment')}</button>}
      {a.can.assign && <button type="button" className="app-secondary" onClick={() => setForm(form === 'assign' ? null : 'assign')}>{t('المراجع', 'Reviewer')}</button>}
      {a.can.note && <button type="button" className="app-secondary" onClick={() => setForm(form === 'note' ? null : 'note')}>{t('ملاحظة خاصة', 'Private note')}</button>}
      {a.can.hold && <button type="button" className="app-secondary" onClick={() => setForm(form === 'hold' ? null : 'hold')}>{t('إيقاف قانوني', 'Legal hold')}</button>}
      {a.can.obligation && <button type="button" className="app-secondary" onClick={() => setForm(form === 'duty' ? null : 'duty')}>{t('التزام', 'Duty')}</button>}
      {a.can.cancel && <button type="button" className="app-secondary" onClick={() => setForm(form === 'cancel' ? null : 'cancel')}>{t('إلغاء الاتفاقية', 'Cancel the agreement')}</button>}
    </div>
    {a.can.cancel_blocked === 'answered_to_sender' && <p className="text-[11px] text-charcoal/60">{t(
      'أرسلت الشؤون القانونية ردّها إلى الجهة المرسِلة وتبني عليه، فلا تُلغى الاتفاقية هنا؛ تعدّل الجهة عملها أو تسحبه، ونسخة أحدث منها تعيد فتحها.',
      "Legal's answer has gone to the sending workspace, which acts on it, so the agreement is not cancelled here; the sender changes or withdraws its work, and a newer version from it reopens this.")}</p>}
    <Refusal text={actError} />
    {form === 'edit' && <EditForm a={a} onDone={done} onClose={() => setForm(null)} />}
    {form === 'assign' && <AssignForm a={a} onDone={done} onClose={() => setForm(null)} />}
    {form === 'amend' && <TextForm label={t('عنوان التعديل', 'The amendment\'s title')} initial={`${a.title} — ${t('تعديل', 'amendment')}`} action={t('بدء التعديل', 'Start')}
      onClose={() => setForm(null)} onSubmit={(v) => api.saveAgreement(null, null, { title: v, amends_id: a.id }, amendKey)
        .then((x) => { setForm(null); if (onOpen) onOpen(x.id); else { onChanged(); navigate(`/legal/agreements?open=${x.id}`); } })} />}
    {form === 'note' && <TextForm long label={t('ملاحظة خاصة (لا تخرج من الشؤون القانونية)', 'Private note (stays within Legal)')} action={t('حفظ', 'Save')}
      onClose={() => setForm(null)} onSubmit={(v) => api.addNote('agreement', a.id, v).then(() => reload())} />}
    {form === 'hold' && <HoldForm agreementId={a.id} partyId={a.party?.id ?? null} onDone={() => { setForm(null); void reload(); onChanged(); }} onClose={() => setForm(null)} />}
    {form === 'duty' && <ObligationForm agreementId={a.id} onDone={() => { setForm(null); void reload(); }} onClose={() => setForm(null)} />}
    {form === 'cancel' && <TextForm label={a.handoff && ['open', 'accepted'].includes(a.handoff.status)
      ? t('سبب الإلغاء (يقرؤه المرسِل)', 'Why it is cancelled (the sending workspace reads it)') : t('سبب الإلغاء', 'Why it is cancelled')} action={t('إلغاء الاتفاقية', 'Cancel the agreement')} onClose={() => setForm(null)}
      onSubmit={(v) => api.saveAgreement(a.id, a.version, { cancel_reason: v }).then(done)} />}

    {a.handoff?.type === 'hr_terms_review' && <HrTermsPanel handoffId={a.handoff.id} />}
    <VersionsSection a={a} onDone={done} />
    {current && <IssuesSection a={a} onDone={done} />}
    {a.can.clear && current && <ClearForm a={a} onDone={done} />}
    {current && <LinksSection a={a} onDone={done} />}
    {a.execution_required && current && <SignSection a={a} onDone={done} busy={busy} run={run} />}
    {a.execution_required && (a.signed_copies.length > 0 || a.can.add_signed_copy) && <SignedCopiesSection a={a} onDone={done} />}

    {a.clearances.length > 0 && <Section title={t('قرارات الشؤون القانونية', 'Legal decisions')}>
      <ul className="grid gap-1">{a.clearances.map((c) => <li key={c.id} className="text-xs">
        <Pill tone={c.decision === 'changes_required' ? 'warn' : c.superseded_at ? 'quiet' : 'good'} text={`${word(DECISION, c.decision, isAr)} · ${t('النسخة', 'version')} ${c.version_no}`} />
        {' '}{personName(c.decided_by, isAr)} · {riyadhDateTime(c.decided_at, isAr)}{c.superseded_at ? ` · ${t('حلّ محله قرار أحدث', 'superseded')}` : ''}
        {!c.superseded_at && !c.current_pack ? ` · ${t('لم تعد الحزمة كما أُجيزت', 'the pack has changed since')}` : ''}
        {c.conditions && <p>{t('الشروط', 'Conditions')}: {c.conditions}</p>}{c.notes && <p className="break-words">{t('ملاحظات للمرسل', 'Notes for the sender')}: {c.notes}</p>}
      </li>)}</ul>
    </Section>}

    {a.obligations.length > 0 && <Section title={t('الالتزامات', 'Duties')}><ul className="grid gap-2">{a.obligations.map((o) => <ObligationRow key={o.id} o={o} onChanged={() => void reload()} />)}</ul></Section>}
    {a.holds.length > 0 && <Section title={t('الإيقافات القانونية', 'Legal holds')}><HoldList holds={a.holds} onChanged={() => { void reload(); onChanged(); }} /></Section>}

    <Section title={t('ملفات العمل', 'Working files')} actions={a.can.attach ? <UploadButton label={t('إرفاق ملف', 'Attach a file')}
      onUploaded={(f) => api.attach('agreement', a.id, f.id, f.sha256, null).then(() => reload())} /> : undefined}>
      {a.files.length ? <FileList files={a.files} /> : <p className="text-xs text-charcoal/60">{t('لا توجد ملفات.', 'No files.')}</p>}
    </Section>
    {a.notes && <Section title={t('ملاحظات خاصة (لا يراها مقدّم الطلب)', 'Private notes (the requester does not see them)')}>
      {a.notes.length ? <ul className="grid gap-2">{a.notes.map((n) => <li key={n.id} className="text-xs"><p className="whitespace-pre-wrap break-words">{n.body}</p>
        <p className="text-[11px] text-charcoal/60">{personName(n.by, isAr)} · {riyadhDateTime(n.at, isAr)}</p></li>)}</ul> : <p className="text-xs text-charcoal/60">{t('لا توجد ملاحظات.', 'No notes.')}</p>}
    </Section>}
    {a.history && a.history.length > 0 && <Section title={t('سجل التغييرات', 'Change history')}>
      <ul className="grid gap-1">{a.history.map((h, i) => <li key={i} className="break-words text-[11px]">{riyadhDateTime(h.at, isAr)} · {personName(h.by, isAr)} · {word(HISTORY_ACTION, h.action, isAr)}
        {h.reason ? ` — ${word(SYSTEM_REASONS, h.reason, isAr)}` : ''}</li>)}</ul>
    </Section>}
  </div>;
}

function Badges({ a }: { a: AgreementDetail }) {
  const t = useT();
  const isAr = useIsAr();
  const b = a.badges;
  const linkText = (l: DecisionLink | null) => (l ? `${l.source === 'manual' ? l.decided_by_name ?? '' : (isAr ? l.handoff?.label_ar : l.handoff?.label_en) ?? ''} · ${t('النسخة', 'version')} ${l.version_no}` : t('لم يُسجَّل لهذه النسخة', 'Not recorded for this version'));
  return <div className="grid gap-2 sm:grid-cols-3">
    <div className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
      <p className="font-semibold text-[#6B4226]">{t('الشؤون القانونية', 'Legal')}</p>
      {b.legal ? <><Pill tone={!b.legal.current_pack ? 'warn' : b.legal.decision === 'changes_required' ? 'warn' : 'good'}
        text={`${word(DECISION, b.legal.decision, isAr)} · ${t('النسخة', 'version')} ${b.legal.version_no}`} />
        {!b.legal.current_pack && <p className="mt-1 text-amber-900">{t('لا تنطبق على الحزمة الحالية', 'Does not cover the current pack')}</p>}</>
        : <p className="text-charcoal/60">{t('لم تقرّر بعد', 'Not decided yet')}</p>}
    </div>
    <div className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
      <p className="font-semibold text-[#6B4226]">{t('الجهة المالكة', 'Business')}</p>
      <p className={b.business ? '' : 'text-charcoal/60'}>{linkText(b.business)}</p>
    </div>
    <div className="rounded-lg border border-[#e3ccb866] p-2 text-xs">
      <p className="font-semibold text-[#6B4226]">{t('المالية', 'Finance')}</p>
      <p className={b.finance ? '' : 'text-charcoal/60'}>{linkText(b.finance)}</p>
    </div>
  </div>;
}

function EditForm({ a, onDone, onClose }: { a: AgreementDetail; onDone: (x: unknown) => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [f, setF] = useState({ title: a.title, kind: a.kind, party_id: a.party?.id ?? '', counterparty: a.counterparty ?? '', owner_id: a.owner?.id ?? '', execution_required: a.execution_required });
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.saveAgreement(a.id, a.version, a.can.edit_pack
      ? { title: f.title, kind: f.kind, party_id: f.party_id || null, counterparty: f.counterparty || null, owner_id: f.owner_id || null, execution_required: f.execution_required }
      : { title: f.title, kind: f.kind, owner_id: f.owner_id || null }), onDone); }}>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('العنوان', 'Title')}<input className="form-input text-xs" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
    <label className="grid gap-1 text-xs">{t('النوع', 'Kind')}<select className="form-input text-xs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
      {Object.keys(AGREEMENT_KIND).map((k) => <option key={k} value={k}>{word(AGREEMENT_KIND, k, isAr)}</option>)}</select></label>
    <PersonSelect purpose="anyone" value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} label={t('المالك في العمل', 'Business owner')} />
    {a.can.edit_pack && <>
      <PartySelect value={f.party_id} onChange={(v) => setF({ ...f, party_id: v })} label={t('الطرف الآخر من القائمة', 'The other side, from the list')} />
      <label className="grid gap-1 text-xs">{t('أو اسمه', 'Or its name')}<input className="form-input text-xs" value={f.counterparty} onChange={(e) => setF({ ...f, counterparty: e.target.value })} /></label>
      <label className="flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" checked={f.execution_required} onChange={(e) => setF({ ...f, execution_required: e.target.checked })} />
        {t('يوقّعها المفوّض بالتوقيع هنا', 'The signatory signs it here')}</label>
      <Notice tone="warn">{t('تغيير الطرف الآخر يعيد الاتفاقية للمراجعة.', 'Changing the other side returns the agreement to review.')}</Notice>
    </>}
    <div className="flex gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

function AssignForm({ a, onDone, onClose }: { a: AgreementDetail; onDone: (x: unknown) => void; onClose: () => void }) {
  const t = useT();
  const api = useContext(LegalApiContext);
  const [who, setWho] = useState(a.reviewer?.id ?? '');
  const { busy, error, act } = useAct();
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault(); void act(() => api.saveAgreement(a.id, a.version, { reviewer_id: who }), onDone); }}>
    <PersonSelect purpose="reviewer" value={who} onChange={setWho} label={t('المراجع', 'Reviewer')} required />
    <button type="submit" className="app-secondary" disabled={busy || !who}>{t('إسناد', 'Assign')}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    <Refusal text={error} />
  </form>;
}

/** Works out VAT and the total from the amount before VAT and the rate, so they always add up. */
function latin(v: string): string {
  return v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[,،]/g, '');
}

function money(before: string, rate: string): { before_vat: string; vat_rate: string; vat: string; total: string } | null {
  const b = Number(latin(before));
  const r = Number(latin(rate || '0'));
  if (!before.trim() || !Number.isFinite(b) || b < 0 || !Number.isFinite(r) || r < 0 || r > 100) return null;
  const vat = Math.round(b * r) / 100;
  return { before_vat: b.toFixed(2), vat_rate: r.toFixed(2), vat: vat.toFixed(2), total: (Math.round(b * 100) / 100 + vat).toFixed(2) };
}

function VersionsSection({ a, onDone }: { a: AgreementDetail; onDone: (x: unknown) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [adding, setAdding] = useState(a.versions.length === 0);
  const [file, setFile] = useState<Upload | null>(null);
  const [redline, setRedline] = useState<Upload | null>(null);
  const [base, setBase] = useState('');
  const [before, setBefore] = useState('');
  const [rate, setRate] = useState('15');
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  const amounts = money(before, rate);
  const current = a.versions[0];
  return <Section title={t('النسخ', 'Versions')} actions={a.can.add_version ? <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}>{t('نسخة جديدة', 'New version')}</button> : undefined}>
    {adding && a.can.add_version && <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
      if (!file) return;
      void act(() => api.addVersion(a.id, a.version, { file_id: file.id, sha256: file.sha256, redline_file_id: redline?.id ?? null, redline_sha256: redline?.sha256 ?? null,
        base_version_no: redline && base ? Number(base) : null, amounts: before.trim() ? amounts : null, note: note || null }), (x) => { setAdding(false); setFile(null); setRedline(null); onDone(x); }); }}>
      <div className="grid gap-1 text-xs"><span>{t('ملف النسخة', 'The version\'s file')}</span>
        <UploadButton label={file ? file.name : t('اختيار الملف', 'Choose the file')} onUploaded={(f) => setFile(f)} />
        {file && <span className="font-mono text-[10px]" dir="ltr">{shortSha(file.sha256)}</span>}</div>
      <div className="grid gap-1 text-xs"><span>{t('نسخة التعديلات (اختياري)', 'Redline (optional)')}</span>
        <UploadButton label={redline ? redline.name : t('اختيار الملف', 'Choose the file')} onUploaded={(f) => setRedline(f)} />
        {redline && a.versions.length > 0 && <select className="form-input text-xs" value={base} onChange={(e) => setBase(e.target.value)} aria-label={t('مقارنةً بالنسخة', 'Against version')}>
          <option value="">{t('مقارنةً بالنسخة الأخيرة', 'Against the latest version')}</option>{a.versions.map((v) => <option key={v.id} value={v.version_no}>{t('النسخة', 'Version')} {v.version_no}</option>)}</select>}</div>
      <label className="grid gap-1 text-xs">{t('المبلغ قبل الضريبة (ر.س، اختياري)', 'Amount before VAT (SAR, optional)')}<input className="form-input text-xs" inputMode="decimal" value={before} onChange={(e) => setBefore(e.target.value)} /></label>
      <label className="grid gap-1 text-xs">{t('نسبة الضريبة ٪', 'VAT rate %')}<input className="form-input text-xs" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
      {before.trim() && <p className="text-xs sm:col-span-2">{amounts ? amountsText(amounts, isAr) : t('المبلغ غير صحيح', 'The amount is not valid')}</p>}
      <label className="grid gap-1 text-xs sm:col-span-2">{t('ملاحظة (اختياري)', 'Note (optional)')}<input className="form-input text-xs" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
      {a.versions.length > 0 && <Notice tone="warn">{t('نسخة جديدة تلغي صلاحية الإجازة الحالية للتوقيع، ويلزم قرار جديد من الشؤون القانونية والمالية.',
        'A new version voids the current clearance for signing; Legal and Finance decide again.')}</Notice>}
      <div className="sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy || !file || Boolean(before.trim() && !amounts)}>{t('إضافة النسخة', 'Add the version')}</button></div>
      <div className="sm:col-span-2"><Refusal text={error} /></div>
    </form>}
    {a.versions.length === 0 && !adding && <p className="text-xs text-charcoal/60">{t('لا توجد نسخ بعد.', 'No versions yet.')}</p>}
    <ul className="grid gap-2">{a.versions.map((v) => <li key={v.id} className="min-w-0 rounded-lg border border-[#e3ccb866] p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2"><strong>{t('النسخة', 'Version')} {v.version_no}</strong>
        {v === current && <Pill tone="info" text={t('الحالية', 'Current')} />}
        {v.issues_open > 0 && <Pill tone="warn" text={`${t('ملاحظات مفتوحة', 'Open issues')}: ${v.issues_open}`} />}</div>
      <FileLink fileId={v.file_id} name={v.file_name} sha={v.sha256} />
      {v.redline_file_id && <p>{t('التعديلات مقارنةً بالنسخة', 'Redline against version')} {v.base_version_no}: <FileLink fileId={v.redline_file_id} /></p>}
      {v.amounts && <p>{amountsText(v.amounts, isAr)}</p>}
      {v.note && <p className="break-words">{v.note}</p>}
      <p className="text-[11px] text-charcoal/60">{personName(v.uploaded_by, isAr)} · {riyadhDateTime(v.uploaded_at, isAr)}</p>
      {v.annexes.length > 0 && <div className="mt-1"><p className="font-semibold">{t('الملاحق', 'Annexes')}</p>
        <ul className="grid gap-1">{v.annexes.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2"><FileLink fileId={x.file_id} name={x.name} sha={x.sha256} />
          {v === current && a.can.add_version && <button type="button" className="text-[11px] text-red-700 underline" onClick={() => void act(() => api.setAnnex(a.id, a.version, x.file_id, null, true), onDone)}>{t('إزالة', 'Remove')}</button>}
        </li>)}</ul></div>}
      {v === current && a.can.add_version && <div className="mt-1"><UploadButton label={t('إضافة ملحق', 'Add an annex')}
        onUploaded={(f) => act(() => api.setAnnex(a.id, a.version, f.id, f.sha256, false), onDone)} /></div>}
    </li>)}</ul>
  </Section>;
}

function IssuesSection({ a, onDone }: { a: AgreementDetail; onDone: (x: unknown) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ clause: '', issue: '', severity: 'medium' });
  const [resolving, setResolving] = useState<string | null>(null);
  const [res, setRes] = useState({ status: 'resolved', resolution: '' });
  const { busy, error, act } = useAct();
  const currentNo = a.versions[0]?.version_no;
  return <Section title={t('ملاحظات البنود', 'Clause issues')} actions={a.can.raise_issue ? <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}>{t('ملاحظة', 'Issue')}</button> : undefined}>
    {adding && <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
      void act(() => api.saveIssue(a.id, a.version, null, f), (x) => { setAdding(false); setF({ clause: '', issue: '', severity: 'medium' }); onDone(x); }); }}>
      <label className="grid gap-1 text-xs">{t('البند', 'Clause')}<input className="form-input text-xs" value={f.clause} maxLength={120} onChange={(e) => setF({ ...f, clause: e.target.value })} required /></label>
      <label className="grid gap-1 text-xs">{t('الأهمية', 'Severity')}<select className="form-input text-xs" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
        {Object.keys(SEVERITY).map((s) => <option key={s} value={s}>{word(SEVERITY, s, isAr)}</option>)}</select></label>
      <label className="grid gap-1 text-xs sm:col-span-3">{t('الملاحظة', 'The issue')}<textarea className="form-input text-xs" rows={2} value={f.issue} onChange={(e) => setF({ ...f, issue: e.target.value })} required /></label>
      <div className="sm:col-span-3"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button></div>
    </form>}
    <Refusal text={error} />
    {a.issues.length === 0 ? <p className="text-xs text-charcoal/60">{t('لا توجد ملاحظات.', 'No issues.')}</p>
      : <ul className="grid gap-2">{a.issues.map((i) => <li key={i.id} className="min-w-0 text-xs">
        <div className="flex flex-wrap items-center gap-2"><strong>{i.clause}</strong>
          <Pill tone={i.status === 'open' ? (i.severity === 'high' ? 'bad' : 'warn') : 'good'} text={`${word(ISSUE_STATUS, i.status, isAr)} · ${word(SEVERITY, i.severity, isAr)}`} />
          <span className="text-charcoal/60">{t('النسخة', 'version')} {i.version_no}</span></div>
        <p className="break-words">{i.issue}</p>{i.resolution && <p className="break-words text-charcoal/70">{t('الحل', 'Resolution')}: {i.resolution}</p>}
        {i.status === 'open' && i.version_no === currentNo && a.can.issue && (resolving === i.id
          ? <form className="mt-1 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault();
            void act(() => api.saveIssue(a.id, a.version, i.id, { status: res.status, resolution: res.resolution, severity: i.severity }), (x) => { setResolving(null); onDone(x); }); }}>
            <select className="form-input text-xs" value={res.status} onChange={(e) => setRes({ ...res, status: e.target.value })} aria-label={t('الحالة', 'Status')}>
              <option value="resolved">{word(ISSUE_STATUS, 'resolved', isAr)}</option><option value="accepted_risk">{word(ISSUE_STATUS, 'accepted_risk', isAr)}</option></select>
            <input className="form-input min-w-0 flex-1 text-xs" value={res.resolution} onChange={(e) => setRes({ ...res, resolution: e.target.value })} placeholder={t('كيف حُلّت أو لماذا قُبل الخطر', 'How it was resolved, or why the risk is accepted')} required />
            <button type="submit" className="app-secondary" disabled={busy}>{t('حفظ', 'Save')}</button>
          </form>
          : <button type="button" className="mt-1 text-[11px] underline" onClick={() => setResolving(i.id)}>{t('حلّ الملاحظة', 'Resolve')}</button>)}
      </li>)}</ul>}
  </Section>;
}

function ClearForm({ a, onDone }: { a: AgreementDetail; onDone: (x: unknown) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [decision, setDecision] = useState<Decision>('cleared');
  const [conditions, setConditions] = useState('');
  const [notes, setNotes] = useState('');
  const { busy, error, act } = useAct();
  const v = a.versions[0]!;
  return <Section title={t('قرار الشؤون القانونية على هذه الحزمة', 'Legal\'s decision on this pack')}>
    <form className="grid gap-2" onSubmit={(e) => { e.preventDefault();
      void act(() => api.clear(a.id, a.version, a.pack_sha256 ?? '', decision, decision === 'cleared_with_conditions' ? conditions : null, notes || null), onDone); }}>
      <p className="text-xs">{t('تقرّر على النسخة', 'You decide on version')} {v.version_no} · <span className="font-mono" dir="ltr">{shortSha(v.sha256)}</span>
        {' '}· {t('الملاحق', 'Annexes')}: {v.annexes.length} · {a.party ? partyName(a.party, isAr) : a.counterparty}
        {a.origin.version ? ` · ${t('نسخة المصدر', 'source version')} ${a.origin.version}` : ''}</p>
      <div className="flex flex-wrap gap-3 text-xs">{(Object.keys(DECISION) as Decision[]).map((d) => <label key={d} className="flex items-center gap-1">
        <input type="radio" name={`decision-${a.id}`} checked={decision === d} onChange={() => setDecision(d)} />{word(DECISION, d, isAr)}</label>)}</div>
      {decision === 'cleared_with_conditions' && <label className="grid gap-1 text-xs">{t('الشروط (تصل للجهة المرسِلة)', 'Conditions (the sender reads them)')}
        <textarea className="form-input text-xs" rows={2} value={conditions} onChange={(e) => setConditions(e.target.value)} required /></label>}
      <label className="grid gap-1 text-xs">{decision === 'changes_required' ? t('المطلوب تعديله (يصل للجهة المرسِلة)', 'What must change (the sender reads it)') : t('ملاحظات للمرسل (اختياري، يقرؤها)', 'Notes for the sender (optional; they read them)')}
        <textarea className="form-input text-xs" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} required={decision === 'changes_required'} /></label>
      <p className="text-[11px] text-charcoal/60">{t('لا تكتب هنا استشارة خاصة؛ استخدم الملاحظات الخاصة.', 'Do not write private advice here; use the private notes.')}</p>
      <div><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل القرار', 'Record the decision')}</button></div>
      <Refusal text={error} />
    </form>
  </Section>;
}

function LinksSection({ a, onDone }: { a: AgreementDetail; onDone: (x: unknown) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [adding, setAdding] = useState<'business' | 'finance' | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const current = a.versions[0]!;
  const linksNow = a.links.filter((l) => l.version_id === current.id);
  const older = a.links.filter((l) => l.version_id !== current.id);
  const can = (k: 'business' | 'finance') => (k === 'business' ? a.can.link_business : a.can.link);
  return <Section title={t('قرارات العمل والمالية على هذه النسخة', 'Business and Finance decisions on this version')}>
    {a.execution_required && <p className="text-[11px] text-charcoal/60">{t('ينتظر التوقيع حتى يوجد القراران على النسخة الحالية.', 'Signing waits until both exist for the current version.')}</p>}
    <div className="flex flex-wrap gap-2">{(['business', 'finance'] as const).map((k) => can(k) && <button key={k} type="button" className="app-secondary" onClick={() => setAdding(adding === k ? null : k)}>
      {t('تسجيل', 'Record')} {word(LINK_KIND, k, isAr)}</button>)}</div>
    {adding && <LinkForm a={a} kind={adding} onDone={(x) => { setAdding(null); onDone(x); }} onClose={() => setAdding(null)} />}
    {linksNow.length === 0 && <p className="text-xs text-charcoal/60">{t('لا قرارات على هذه النسخة بعد.', 'No decisions on this version yet.')}</p>}
    <ul className="grid gap-2">{[...linksNow, ...older].map((l) => <li key={l.id} className={`min-w-0 text-xs ${l.voided_at || l.version_id !== current.id ? 'text-charcoal/50' : ''}`}>
      <div className="flex flex-wrap items-center gap-2"><strong>{word(LINK_KIND, l.kind, isAr)}</strong><span>{t('النسخة', 'version')} {l.version_no}</span>
        <Pill tone={l.voided_at ? 'quiet' : 'info'} text={word(LINK_SOURCE, l.source, isAr)} />{l.voided_at && <Pill tone="quiet" text={t('لم يعد معتمداً', 'No longer counts')} />}</div>
      {l.source === 'manual' ? <p className="break-words">{l.decided_by_name} · {riyadhDay(l.decided_on, isAr)} · {l.note}</p>
        : <p>{isAr ? l.handoff?.label_ar : l.handoff?.label_en} · {word(OUTCOME, l.handoff?.outcome, isAr)}</p>}
      {l.evidence_file_id && <FileLink fileId={l.evidence_file_id} />}
      <p className="text-[11px]">{t('سجّله', 'Recorded by')} {personName(l.recorded_by, isAr)} · {riyadhDateTime(l.recorded_at, isAr)}{l.void_reason ? ` · ${word(SYSTEM_REASONS, l.void_reason, isAr)}` : ''}</p>
      {!l.voided_at && l.version_id === current.id && a.can.link && (voiding === l.id
        ? <TextForm label={t('لماذا لم يعد يُعتدّ به', 'Why it no longer counts')} action={t('إلغاء الربط', 'Void')} onClose={() => setVoiding(null)} onSubmit={(v) => api.voidLink(l.id, v).then(onDone)} />
        : <button type="button" className="text-[11px] underline" onClick={() => setVoiding(l.id)}>{t('إلغاء الربط', 'Void')}</button>)}
    </li>)}</ul>
  </Section>;
}

function LinkForm({ a, kind, onDone, onClose }: { a: AgreementDetail; kind: 'business' | 'finance'; onDone: (x: unknown) => void; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [source, setSource] = useState<'manual' | 'handoff'>('manual');
  const [f, setF] = useState({ decided_by_name: '', decided_on: riyadhToday(), note: '', handoff_id: '' });
  const [file, setFile] = useState<Upload | null>(null);
  const answered = useLegalLoad(() => handoffsApi.list({ status: ['answered'], limit: 200 })
    .then((list: Handoff[]) => list.filter((h) => h.to_kind !== 'legal' && h.outcome !== 'held' && (kind === 'business' || h.to_kind === 'finance'))), [kind]);
  const { busy, error, act } = useAct();
  const options = useMemo(() => answered.data ?? [], [answered.data]);
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    void act(() => api.addLink(a.id, a.version, source === 'manual'
      ? { kind, source, decided_by_name: f.decided_by_name, decided_on: f.decided_on, note: f.note, evidence_file_id: file?.id ?? null }
      : { kind, source, handoff_id: f.handoff_id }), onDone); }}>
    <div className="flex flex-wrap gap-3 text-xs sm:col-span-2">
      <label className="flex items-center gap-1"><input type="radio" checked={source === 'manual'} onChange={() => setSource('manual')} />{word(LINK_SOURCE, 'manual', isAr)}</label>
      {options.length > 0 && <label className="flex items-center gap-1"><input type="radio" checked={source === 'handoff'} onChange={() => setSource('handoff')} />{word(LINK_SOURCE, 'handoff', isAr)}</label>}
    </div>
    {source === 'manual' ? <>
      <label className="grid gap-1 text-xs">{t('من قرّر', 'Who decided')}<input className="form-input text-xs" value={f.decided_by_name} maxLength={160} onChange={(e) => setF({ ...f, decided_by_name: e.target.value })} required /></label>
      <label className="grid gap-1 text-xs">{t('تاريخ القرار', 'Decided on')}<input type="date" min={yearAgo()} max={riyadhToday()} className="form-input text-xs" value={f.decided_on} onChange={(e) => setF({ ...f, decided_on: e.target.value })} required /></label>
      <label className="grid gap-1 text-xs sm:col-span-2">{t('ما اطّلعت عليه', 'What you saw')}<input className="form-input text-xs" value={f.note} maxLength={1000} onChange={(e) => setF({ ...f, note: e.target.value })} required /></label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2"><UploadButton label={t('إرفاق إثبات (اختياري)', 'Attach evidence (optional)')} onUploaded={(x) => setFile(x)} />{file && <span className="break-all text-xs">{file.name}</span>}</div>
      <p className="text-[11px] text-charcoal/60 sm:col-span-2">{t('من يسجّل قراراً يدوياً لا يقرّر توقيع هذه الحزمة.', 'Whoever records a decision by hand does not decide the signing of this pack.')}</p>
    </> : <label className="grid gap-1 text-xs sm:col-span-2">{t('الرد', 'The answer')}<select className="form-input text-xs" value={f.handoff_id} onChange={(e) => setF({ ...f, handoff_id: e.target.value })} required>
      <option value="">—</option>{options.map((h) => <option key={h.id} value={h.id}>{isAr ? h.label_ar : h.label_en} · {word(OUTCOME, h.outcome, isAr)} · {riyadhDateTime(h.closed_at, isAr)}</option>)}</select></label>}
    <div className="flex gap-2 sm:col-span-2"><button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <div className="sm:col-span-2"><Refusal text={error} /></div>
  </form>;
}

/** A year before today in Riyadh, the earliest date a decision recorded by hand may carry. */
function yearAgo(): string {
  const d = new Date(`${riyadhToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 366);
  return d.toISOString().slice(0, 10);
}

const BLOCKED: Record<string, [string, string]> = {
  not_cleared: ['لم تُجز الشؤون القانونية هذه النسخة بعينها بعد.', 'Legal has not cleared this exact version yet.'],
  decisions_missing: ['بانتظار قرار الجهة المالكة وقرار المالية على هذه النسخة.', 'Waiting for the business and Finance decisions on this version.'],
  already_decided: ['قُرّر توقيع هذه الحزمة.', 'The signing of this pack has been decided.'],
  own_clearance: ['أجزتَ هذه الحزمة بنفسك، فيقرّر مفوّض آخر.', 'You cleared this pack, so another signatory decides.'],
  evidence_by_self: ['سجّلتَ أحد قراراتها أو الإثبات الخارجي لأحدها، فيقرّر مفوّض آخر.', 'You recorded one of its decisions, or the outside evidence behind one, so another signatory decides.'],
};

function SignSection({ a, onDone, busy, run }: { a: AgreementDetail; onDone: (x: unknown) => void; busy: boolean; run: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [refusing, setRefusing] = useState(false);
  const e = a.badges.execution;
  const v = a.versions[0]!;
  return <Section title={t('قرار المفوّض بالتوقيع', 'The signatory\'s decision')}>
    {e ? <div className="text-xs"><Pill tone={e.decision === 'accepted' ? 'good' : 'bad'} text={`${word(EXECUTION, e.decision, isAr)} · ${t('النسخة', 'version')} ${e.version_no}`} />
      {' '}{personName(e.decided_by, isAr)} · {riyadhDateTime(e.decided_at, isAr)}{e.reason && <p className="break-words">{e.reason}</p>}</div>
      : <p className="text-xs text-charcoal/60">{t('لم يُقرَّر بعد.', 'Not decided yet.')}</p>}
    {a.can.decide_blocked && !a.can.decide && BLOCKED[a.can.decide_blocked] && <Notice>{BLOCKED[a.can.decide_blocked]![isAr ? 0 : 1]}</Notice>}
    {a.can.decide && <div className="grid gap-2">
      <Notice>{t('تقرّر على هذه الحزمة بعينها', 'You decide on this exact pack')}: {t('النسخة', 'version')} {v.version_no} (<span className="font-mono" dir="ltr">{shortSha(v.sha256)}</span>),
        {' '}{t('الملاحق', 'annexes')}: {v.annexes.length}, {a.party ? partyName(a.party, isAr) : a.counterparty}
        {v.amounts ? `, ${amountsText(v.amounts, isAr)}` : ''}. {t('أي تغيير لاحق يعيدها للمراجعة.', 'Any later change returns it to review.')}</Notice>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void run(() => api.decide(a.id, a.version, a.pack_sha256 ?? '', 'accepted', null))}>{t('قبول التوقيع', 'Accept for signing')}</button>
        <button type="button" className="app-secondary" onClick={() => setRefusing(!refusing)}>{t('رفض', 'Refuse')}</button>
      </div>
      {refusing && <TextForm label={t('سبب الرفض', 'Why it is refused')} action={t('رفض', 'Refuse')} onClose={() => setRefusing(false)}
        onSubmit={(r) => api.decide(a.id, a.version, a.pack_sha256 ?? '', 'refused', r).then(onDone)} />}
    </div>}
    {a.executions.filter((x) => x.voided_at).length > 0 && <ul className="grid gap-1">{a.executions.filter((x) => x.voided_at).map((x) => <li key={x.id} className="text-[11px] text-charcoal/50">
      {word(EXECUTION, x.decision, isAr)} · {t('النسخة', 'version')} {x.version_no} · {t('أُبطل', 'voided')}: {word(SYSTEM_REASONS, x.void_reason, isAr)}</li>)}</ul>}
  </Section>;
}

function SignedCopiesSection({ a, onDone }: { a: AgreementDetail; onDone: (x: unknown) => void }) {
  const t = useT();
  const api = useContext(LegalApiContext);
  const [correcting, setCorrecting] = useState<Upload | null>(null);
  const [reason, setReason] = useState('');
  const { busy, error, act } = useAct();
  const verified = a.signed_copies.find((s) => s.status === 'verified' && a.badges.execution && s.execution_id === a.badges.execution.id);
  return <Section title={t('النسخة الموقّعة', 'Signed copy')}>
    <p className="text-[11px] text-charcoal/60">{t('تُرفع مرة واحدة وتنتظر تحقق شخص آخر، ثم تُقفل: لا تُستبدل ولا تُحذف، والتصحيح نسخة جديدة مع سبب.',
      'Uploaded once, it waits for someone else to check it, then it is locked: never replaced or removed; a correction is a new copy with a reason.')}</p>
    {a.can.add_signed_copy && !verified && <UploadButton label={t('رفع النسخة الموقّعة', 'Upload the signed copy')}
      onUploaded={(f) => act(() => api.addSignedCopy(a.id, a.version, { file_id: f.id, sha256: f.sha256 }), onDone)} />}
    {a.can.add_signed_copy && verified && !correcting && <UploadButton label={t('رفع نسخة تصحيحية', 'Upload a correction')} onUploaded={(f) => setCorrecting(f)} />}
    {correcting && verified && <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={(e) => { e.preventDefault();
      void act(() => api.addSignedCopy(a.id, a.version, { file_id: correcting.id, sha256: correcting.sha256, corrects_id: verified.id, correction_reason: reason }), (x) => { setCorrecting(null); setReason(''); onDone(x); }); }}>
      <span className="break-all text-xs">{correcting.name}</span>
      <label className="grid min-w-0 flex-1 basis-56 gap-1 text-xs">{t('سبب التصحيح', 'Why it is corrected')}<input className="form-input text-xs" value={reason} onChange={(e) => setReason(e.target.value)} required /></label>
      <button type="submit" className="app-secondary" disabled={busy}>{t('إضافة التصحيح', 'Add the correction')}</button>
      <button type="button" className="app-secondary" onClick={() => setCorrecting(null)}>{t('تراجع', 'Back')}</button>
    </form>}
    <Refusal text={error} />
    <ul className="grid gap-2">{a.signed_copies.map((s) => <CopyRow key={s.id} a={a} s={s} onDone={onDone} />)}</ul>
  </Section>;
}

function CopyRow({ a, s, onDone }: { a: AgreementDetail; s: SignedCopy; onDone: (x: unknown) => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const [checks, setChecks] = useState({ complete: false, signatures: false, matches_version: false });
  const [note, setNote] = useState('');
  const { busy, error, act } = useAct();
  const all = checks.complete && checks.signatures && checks.matches_version;
  return <li className="min-w-0 rounded-lg border border-[#e3ccb866] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2"><Pill tone={s.status === 'verified' ? 'good' : s.status === 'rejected' ? 'quiet' : 'warn'} text={word(COPY_STATUS, s.status, isAr)} />
      <span>{t('النسخة', 'version')} {s.version_no}</span>{s.corrects_id && <Pill tone="info" text={t('تصحيح', 'Correction')} />}</div>
    <FileLink fileId={s.file_id} name={s.file_name} sha={s.sha256} />
    {s.correction_reason && <p className="break-words">{t('سبب التصحيح', 'Correction reason')}: {s.correction_reason}</p>}
    {s.check_note && <p className="break-words">{t('ملاحظة التحقق', 'Check note')}: {s.check_note}</p>}
    {s.reject_reason && <p className="break-words">{t('سبب الرفض', 'Rejected because')}: {word(SYSTEM_REASONS, s.reject_reason, isAr)}</p>}
    <p className="text-[11px] text-charcoal/60">{t('رفعها', 'Uploaded by')} {personName(s.uploaded_by, isAr)} · {riyadhDateTime(s.uploaded_at, isAr)}
      {s.verified_at ? ` · ${t('تحقق منها', 'verified by')} ${personName(s.verified_by, isAr)} · ${riyadhDateTime(s.verified_at, isAr)}` : ''}</p>
    {s.status === 'reconciliation' && !s.can_check && a.can.verify && s.uploaded_by && <p className="mt-1 text-[11px] text-charcoal/60">
      {t('يتحقق منها زميل غير من رفعها.', 'Someone other than its uploader checks it.')}</p>}
    {s.can_check && <form className="mt-2 grid gap-1" onSubmit={(e) => e.preventDefault()}>
      {([['complete', t('كل الصفحات موجودة', 'Every page is there')], ['signatures', t('كل التوقيعات موجودة', 'Every signature is there')],
        ['matches_version', t('تطابق النسخة المجازة', 'It matches the cleared version')]] as const).map(([k, label]) =>
        <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={checks[k]} onChange={(e) => setChecks({ ...checks, [k]: e.target.checked })} />{label}</label>)}
      <input className="form-input text-xs" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('ملاحظة (مطلوبة إن كانت ناقصة أو مرفوضة)', 'Note (needed when incomplete or rejected)')} aria-label={t('ملاحظة', 'Note')} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="app-secondary" disabled={busy || !all} onClick={() => void act(() => api.checkSignedCopy(s.id, s.version, 'verify', checks, note || null), onDone)}>{t('تحقق وقفل', 'Verify and lock')}</button>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.checkSignedCopy(s.id, s.version, 'incomplete', checks, note), onDone)}>{t('ناقصة، تبقى بانتظار', 'Incomplete, keep waiting')}</button>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.checkSignedCopy(s.id, s.version, 'reject', checks, note), onDone)}>{t('رفض', 'Reject')}</button>
      </div>
      <Refusal text={error} />
    </form>}
  </li>;
}
