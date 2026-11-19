/**
 * Settings → Workspaces → Sales → Project messages (docs/whatsapp/sales-lines.md).
 * One message per project in Arabic and English, no AI, and the files sent
 * after it (in the order chosen). Salespeople send these from a follow-up task on their own line.
 */
import { useEffect, useState } from 'react';
import { FileText, Image as ImageIcon, RefreshCw, Save } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import { fileSize, isPdf, projectSendApi, type ProjectMessage, type ProjectSendApi } from '@/lib/projectSend/client';
import { Button, Empty, Field, Panel, inputClass, useIsAr, type SectionProps } from './ui';

export default function ProjectMessagesSection({ config, api = projectSendApi }: SectionProps & { api?: ProjectSendApi }) {
  const isAr = useIsAr();
  const canEdit = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [rows, setRows] = useState<ProjectMessage[] | null>(null);
  const [error, setError] = useState('');
  const load = async () => { setError(''); try { setRows(await api.messages()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) return <div className="text-sm text-(--standard-earth)">{error ? <><p role="alert" className="text-(--standard-danger) mb-2">{error}</p>
    <Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{isAr ? 'إعادة المحاولة' : 'Retry'}</Button></> : (isAr ? 'جارٍ التحميل…' : 'Loading…')}</div>;
  return <div>
    <Panel title={isAr ? 'رسائل المشاريع' : 'Project messages'}
      hint={isAr ? 'رسالة كل مشروع بالعربية والإنجليزية، دون ذكاء اصطناعي، والملفات التي تُرسل بعدها بالترتيب. يرسلها موظف المبيعات من المهمة عبر رقمه.'
        : 'Each project’s message in Arabic and English — no AI — and the files sent after it, in order. Salespeople send it from a task on their own line.'}>
      {!rows.length ? <Empty>{isAr ? 'لا توجد مشاريع.' : 'No projects.'}</Empty> : rows.map((p) => <ProjectEditor key={p.project_id} row={p} isAr={isAr} canEdit={canEdit} api={api} onSaved={setRows} />)}
    </Panel>
  </div>;
}

function ProjectEditor({ row, isAr, canEdit, api, onSaved }: { row: ProjectMessage; isAr: boolean; canEdit: boolean; api: ProjectSendApi; onSaved: (rows: ProjectMessage[]) => void }) {
  const [ar, setAr] = useState(row.body_ar);
  const [en, setEn] = useState(row.body_en);
  const [files, setFiles] = useState<string[]>(row.file_ids);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setAr(row.body_ar); setEn(row.body_en); setFiles(row.file_ids); }, [row]);
  const dirty = ar !== row.body_ar || en !== row.body_en || files.join() !== row.file_ids.join();
  const toggle = (id: string) => setFiles((f) => (f.includes(id) ? f.filter((x) => x !== id) : f.length >= 6 ? f : [...f, id]));
  const save = async () => {
    setBusy(true); setMsg(null);
    try { onSaved(await api.saveMessage(row.project_id, { body_ar: ar, body_en: en, file_ids: files })); setMsg({ ok: true, text: isAr ? 'تم الحفظ.' : 'Saved.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  return <details className="border border-sand/60 rounded-xl mb-3 bg-white">
    <summary className="cursor-pointer px-4 py-3 flex flex-wrap items-center gap-2">
      <b className="text-(--standard-earth)">{row.name}</b>
      <span className={`text-sm rounded-full px-2 py-0.5 ${row.source === 'imported' ? 'bg-(--standard-cream) text-(--standard-shade) border border-(--standard-sand)' : row.source ? 'bg-sand/40 text-(--standard-earth)' : 'bg-(--standard-cream) text-(--standard-earth)'}`}>
        {row.source === 'imported' ? (isAr ? 'مستوردة' : 'Imported') : row.source ? (isAr ? 'معدّلة' : 'Edited') : (isAr ? 'بلا رسالة' : 'No message')}</span>
      <span className="text-sm text-(--standard-earth)">{row.file_ids.length} {isAr ? 'ملف' : 'files'}</span>
    </summary>
    <div className="px-4 pb-4 grid gap-3">
      <div className="grid md:grid-cols-2 gap-3">
        <Field label={isAr ? 'بالعربية' : 'Arabic'}><textarea className={`${inputClass} min-h-44 font-normal`} dir="rtl" value={ar} maxLength={4000} disabled={!canEdit} onChange={(e) => setAr(e.target.value)} /></Field>
        <Field label={isAr ? 'بالإنجليزية' : 'English'}><textarea className={`${inputClass} min-h-44 font-normal`} dir="ltr" value={en} maxLength={4000} disabled={!canEdit} onChange={(e) => setEn(e.target.value)} /></Field>
      </div>
      <div>
        <p className="text-base font-bold text-(--standard-earth) mb-1.5">{isAr ? 'الملفات بعد الرسالة (بالترتيب، حتى 6)' : 'Files after the message (in order, up to 6)'}</p>
        {!row.files.length ? <p className="text-lg text-(--standard-earth)">{isAr ? 'لا توجد ملفات قابلة للإرسال. أضف كتيّب المشروع وصوره في ملف المشروع (لا تُرسل المخططات والملفات الداخلية).'
          : 'No sendable files. Add the brochure and photos on the project (floor plans and internal files are never sent).'}</p> : (
          <ul className="grid gap-1.5">{row.files.map((f) => { const n = files.indexOf(f.id); return <li key={f.id}>
            <label className="flex items-center gap-2 text-base"><input type="checkbox" checked={n >= 0} disabled={!canEdit} onChange={() => toggle(f.id)} />
              {n >= 0 && <span className="text-sm font-bold rounded-full bg-copper text-white w-5 h-5 inline-flex items-center justify-center">{n + 1}</span>}
              {isPdf(f) ? <FileText size={15} className="text-(--standard-earth)" /> : <ImageIcon size={15} className="text-(--standard-earth)" />}
              <span className="truncate">{f.name ?? f.id}</span><span className="text-sm text-(--standard-earth)">{f.category} · {fileSize(f.size_bytes)}</span></label>
          </li>; })}</ul>)}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-(--standard-success)' : 'text-(--standard-danger)'}`}>{msg.text}</p>}
      {canEdit && <div><Button disabled={busy || !dirty} onClick={() => void save()}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button></div>}
    </div>
  </details>;
}
