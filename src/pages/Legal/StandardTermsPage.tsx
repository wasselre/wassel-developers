/**
 * Legal → «الشروط القياسية»: the standard purchase terms, one approved version at a time.
 * Procurement reads the current version (app_private.legal_standard_terms_current): an order
 * that uses that exact version and whose total is within Procurement's limit setting skips
 * Legal; with that limit empty, every order still comes to Legal.
 */
import { useContext, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { LegalApiContext, requestKey } from '@/lib/legal/api';
import { TERMS_STATUS, personName, riyadhDateTime, word } from '@/lib/legal/labels';
import { Empty, FileLink, Heading, Loading, Notice, Pill, Refusal, TextForm, UploadButton, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function StandardTermsPage() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(LegalApiContext);
  const { data, error, loading, reload } = useLegalLoad((a) => a.standardTerms(), []);
  const [adding, setAdding] = useState(false);
  const [retiring, setRetiring] = useState<string | null>(null);
  const { busy, error: actError, act } = useAct();
  return <section className="space-y-4" aria-label={t('الشروط القياسية', 'Standard terms')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('الشروط القياسية للشراء', 'Standard purchase terms')} onReload={() => void reload()} loading={loading}
      text={t('نسخة معتمدة واحدة سارية في كل وقت، ويعتمدها شخص غير من أضافها.', 'One approved version is current at a time, approved by someone other than whoever added it.')}>
      {data?.can.add && <button type="button" className="app-secondary" onClick={() => setAdding(!adding)}><Plus size={14} />{t('نسخة جديدة', 'New version')}</button>}
    </Heading>
    <Notice>{t('أمر الشراء الذي يستخدم النسخة السارية بعينها ولا يتجاوز إجماليه حد الإعفاء في إعدادات المشتريات لا يصل للشؤون القانونية. حد الإعفاء فارغ في البداية، فيصل كل أمر.',
      'A purchase order that uses the current version exactly and whose total is within the exemption limit in Procurement\'s settings does not come to Legal. The limit starts empty, so every order comes.')}</Notice>
    {adding && <TermsForm onDone={() => { setAdding(false); void reload(); }} onClose={() => setAdding(false)} />}
    <Refusal text={error || actError} />
    {!data && !error && <Loading />}
    {data && <p className="text-sm">{data.current ? t(`السارية: النسخة ${data.current.version}`, `Current: version ${data.current.version}`) : t('لا توجد نسخة سارية: يصل كل أمر للشؤون القانونية.', 'No current version: every order comes to Legal.')}</p>}
    {data && data.terms.length === 0 && <Empty text={t('لم تُضف شروط بعد.', 'No terms added yet.')} />}
    <ul className="grid gap-2">{data?.terms.map((s) => <li key={s.id} className="min-w-0 rounded-xl border border-[#e3ccb866] bg-white p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{t('النسخة', 'Version')} {s.version_no}</strong><span className="min-w-0 flex-1 break-words">{s.title}</span>
        <Pill tone={s.status === 'approved' ? 'good' : s.status === 'draft' ? 'warn' : 'quiet'} text={word(TERMS_STATUS, s.status, isAr)} /></div>
      <FileLink fileId={s.file_id} name={s.file_name} sha={s.sha256} />
      {s.note && <p className="break-words">{s.note}</p>}
      {s.status === 'draft' && !s.can_approve && data.can.approve && <p className="text-[11px] text-charcoal/60">{t('يعتمدها شخص غير من أضافها.', 'Someone other than whoever added them approves them.')}</p>}
      <p className="text-[11px] text-charcoal/60">{t('أضافها', 'Added by')} {personName(s.created_by, isAr)} · {riyadhDateTime(s.created_at, isAr)}
        {s.approved_at ? ` · ${t('اعتمدها', 'approved by')} ${personName(s.approved_by, isAr)} · ${riyadhDateTime(s.approved_at, isAr)}` : ''}
        {s.retired_at ? ` · ${t('توقفت', 'retired')} ${riyadhDateTime(s.retired_at, isAr)}` : ''}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {s.can_approve && <button type="button" className="app-secondary" disabled={busy}
          onClick={() => void act(() => api.decideStandardTerms(s.id, 'approve', null), () => reload())}>{t('اعتماد وجعلها السارية', 'Approve and make current')}</button>}
        {s.can_retire && <button type="button" className="app-secondary" onClick={() => setRetiring(s.id)}>{t('إيقاف', 'Retire')}</button>}
      </div>
      {retiring === s.id && <TextForm label={t('سبب الإيقاف', 'Why these terms are retired')} action={t('إيقاف', 'Retire')} onClose={() => setRetiring(null)}
        onSubmit={(v) => api.decideStandardTerms(s.id, 'retire', v).then(() => reload())} />}
    </li>)}</ul>
  </section>;
}

function TermsForm({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const t = useT();
  const api = useContext(LegalApiContext);
  const key = useMemo(() => requestKey('legal-terms'), []);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<{ id: string; sha256: string; name: string } | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-xl border border-[#e3ccb866] bg-white p-3" onSubmit={(e) => { e.preventDefault();
    if (file) void act(() => api.addStandardTerms({ title, file_id: file.id, sha256: file.sha256, note: note || null }, key), onDone); }}>
    <label className="grid gap-1 text-xs">{t('العنوان', 'Title')}<input className="form-input text-xs" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} required /></label>
    <div className="flex flex-wrap items-center gap-2"><UploadButton label={file ? file.name : t('ملف الشروط', 'The terms file')} onUploaded={(f) => setFile(f)} /></div>
    <label className="grid gap-1 text-xs">{t('ملاحظة (اختياري)', 'Note (optional)')}<input className="form-input text-xs" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
    <div className="flex gap-2"><button type="submit" className="app-secondary" disabled={busy || !file}>{t('إضافة كمسودة', 'Add as a draft')}</button><button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button></div>
    <Refusal text={error} />
  </form>;
}
