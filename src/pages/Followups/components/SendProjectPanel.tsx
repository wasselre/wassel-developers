/**
 * "Send a project" inside a follow-up task (docs/whatsapp/sales-lines.md).
 * The salesperson picks a project and a language, sees exactly what will go
 * out (the project's ManyChat message, editable for this send, and the files
 * after it), and sends from their own WhatsApp line. The server sends the text
 * then each file, paced, and records it on the task; one press never sends twice.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Image as ImageIcon, Loader2, RotateCcw, Send, Smartphone, TriangleAlert } from 'lucide-react';
import {
  fileSize, isPdf, newSendReference, projectSendApi, suggestedProject,
  type ProjectSendApi, type SendContext, type SendResult,
} from '@/lib/projectSend/client';

const when = (iso: string, isAr: boolean) => new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUS: Record<string, [string, string, string]> = {
  sent: ['Sent', 'أُرسل', 'bg-emerald-100 text-emerald-800'], partial: ['Partly sent', 'أُرسل جزئياً', 'bg-amber-100 text-amber-800'],
  failed: ['Not sent', 'لم يُرسل', 'bg-red-100 text-red-700'], sending: ['Sending', 'جارٍ الإرسال', 'bg-sand/40 text-charcoal/70'],
};

export default function SendProjectPanel({ taskId, clientId, isAr, readOnly = false, projectId: taskProjectId = null, api = projectSendApi }: {
  taskId: string | null; clientId: string; isAr: boolean; readOnly?: boolean; projectId?: string | null; api?: ProjectSendApi;
}) {
  const [ctx, setCtx] = useState<SendContext | null>(null);
  const [loadError, setLoadError] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [lang, setLang] = useState<'ar' | 'en'>(isAr ? 'ar' : 'en');
  const [body, setBody] = useState('');
  const [fileIds, setFileIds] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState(newSendReference);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const load = async () => {
    try { const c = await api.context(clientId); setCtx(c); setLoadError(''); return c; }
    catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); return null; }
  };
  useEffect(() => { let live = true; void api.context(clientId).then((c) => { if (live) { setCtx(c); setProjectId(suggestedProject(c, taskProjectId)); } })
    .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); }); return () => { live = false; }; }, [api, clientId, taskProjectId]);

  const project = useMemo(() => ctx?.projects.find((p) => p.project_id === projectId) ?? null, [ctx, projectId]);
  const saved = project ? (lang === 'ar' ? project.body_ar : project.body_en) : '';
  // A new project or language starts from its saved message and default files.
  useEffect(() => {
    if (!project) return;
    if (!(lang === 'ar' ? project.body_ar : project.body_en) && (lang === 'ar' ? project.body_en : project.body_ar)) setLang(lang === 'ar' ? 'en' : 'ar');
    setBody(lang === 'ar' ? project.body_ar : project.body_en);
    setFileIds(project.file_ids.filter((id) => project.files.some((f) => f.id === id)));
    setConfirming(false); setResult(null); setReference(newSendReference());
  }, [project, lang]);

  if (loadError && /cannot see/i.test(loadError)) return null;
  if (!ctx) return <section className="card p-5 text-sm text-charcoal/50 flex items-center gap-2">{loadError
    ? <span role="alert" className="text-red-700">{loadError}</span> : <><Loader2 size={15} className="animate-spin" />{t('Loading projects…', 'جارٍ تحميل المشاريع…')}</>}</section>;

  const line = ctx.line;
  const lineLabel = line ? `${(isAr ? line.label_ar : line.label_en) || line.session}${line.phone ? ` · ${line.phone}` : ''}` : '';
  const sendable = ctx.projects.filter((p) => p.body_ar || p.body_en);
  const canSend = !readOnly && !!line?.ready && !!project && body.trim().length > 0 && !sending;
  const toggleFile = (id: string) => setFileIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= 6 ? ids : [...ids, id]));

  const send = async () => {
    if (!project) return;
    setSending(true); setResult(null);
    try {
      const r: SendResult = await api.send({ clientId, taskId, projectId: project.project_id, lang, body, fileIds, reference });
      const failed = (r.results ?? []).filter((x) => x.outcome === 'failed').length;
      setResult({ ok: failed === 0, text: r.replayed ? t('Already sent — not sent again.', 'أُرسل من قبل — لم يُرسل مرة أخرى.')
        : failed === 0 ? t(`Sent: the message${fileIds.length ? ` and ${fileIds.length} file(s)` : ''}.`, `تم الإرسال: الرسالة${fileIds.length ? ` و${fileIds.length} ملف` : ''}.`)
        : t(`Sent with ${failed} part(s) not delivered — check the chat before resending.`, `أُرسل وتعذّر إرسال ${failed} جزء — راجع المحادثة قبل إعادة الإرسال.`) });
      setReference(newSendReference());
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally { setSending(false); setConfirming(false); void load(); }
  };

  return <section className="card p-5 space-y-4" aria-label={t('Send a project on WhatsApp', 'إرسال مشروع عبر واتساب')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-chocolate text-sm flex items-center gap-2"><Send size={16} className="text-copper" />{t('Send a project on WhatsApp', 'إرسال مشروع عبر واتساب')}</h3>
      {line?.ready ? <span className="text-xs text-emerald-800 bg-emerald-50 rounded-full px-2.5 py-1 flex items-center gap-1"><Smartphone size={13} />{t('From your line: ', 'من رقمك: ')}<span dir="ltr">{lineLabel}</span></span>
        : <span role="status" className="text-xs text-amber-800 bg-amber-50 rounded-full px-2.5 py-1 flex items-center gap-1"><TriangleAlert size={13} />{line
          ? t('Your WhatsApp line is not linked yet', 'رقم واتساب الخاص بك لم يُربط بعد') : t('No WhatsApp line is linked to you — ask your manager', 'لا يوجد رقم واتساب مرتبط بك — اطلب ذلك من مديرك')}</span>}
    </div>

    {!sendable.length ? <p className="text-sm text-charcoal/60">{t('No project has a message yet. A manager adds them in Settings → Sales → Project messages.', 'لا توجد رسالة لأي مشروع بعد. يضيفها المدير من الإعدادات ← المبيعات ← رسائل المشاريع.')}</p> : <>
      <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
        <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Project', 'المشروع')}
          <select className="form-input" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)} disabled={sending}>
            {sendable.map((p) => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}
          </select>
        </label>
        <div role="radiogroup" aria-label={t('Language', 'اللغة')} className="inline-flex border border-sand rounded-xl overflow-hidden">
          {(['ar', 'en'] as const).map((l) => {
            const has = project ? !!(l === 'ar' ? project.body_ar : project.body_en) : false;
            return <button key={l} type="button" role="radio" aria-checked={lang === l} disabled={!has || sending} onClick={() => setLang(l)}
              className={`px-4 py-2 text-sm disabled:opacity-35 ${lang === l ? 'bg-chocolate text-white font-bold' : 'bg-white text-charcoal/70'}`}>{l === 'ar' ? 'العربية' : 'English'}</button>;
          })}
        </div>
      </div>

      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">
        <span className="flex items-center justify-between">{t('Message (as it will be sent)', 'الرسالة (كما ستُرسل)')}
          {body !== saved && <button type="button" className="text-copper font-semibold inline-flex items-center gap-1" onClick={() => setBody(saved)}><RotateCcw size={12} />{t('Saved message', 'الرسالة المحفوظة')}</button>}</span>
        <textarea className="form-input min-h-40 font-normal text-sm leading-relaxed" dir={lang === 'ar' ? 'rtl' : 'ltr'} value={body} maxLength={4000}
          onChange={(e) => setBody(e.target.value)} disabled={sending || readOnly} />
      </label>

      {project && <div>
        <p className="text-xs font-semibold text-charcoal/70 mb-1.5">{t('Files sent after the message', 'الملفات المرسلة بعد الرسالة')}</p>
        {!project.files.length ? <p className="text-xs text-charcoal/50">{t('This project has no files that can be sent.', 'لا توجد ملفات قابلة للإرسال لهذا المشروع.')}</p> : (
          <ul className="grid gap-1.5">{project.files.map((f) => <li key={f.id}>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fileIds.includes(f.id)} onChange={() => toggleFile(f.id)} disabled={sending || readOnly} />
              {isPdf(f) ? <FileText size={15} className="text-copper" /> : <ImageIcon size={15} className="text-copper" />}
              <span className="truncate">{f.name ?? f.id}</span><span className="text-xs text-charcoal/45 shrink-0">{fileSize(f.size_bytes)}</span></label>
          </li>)}</ul>)}
      </div>}

      {result && <p role={result.ok ? 'status' : 'alert'} className={`text-sm rounded-xl px-3 py-2 ${result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
        {result.ok && <CheckCircle2 size={14} className="inline me-1" />}{result.text}</p>}

      {!readOnly && <div className="flex flex-wrap items-center gap-2">
        {!confirming ? <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2"
          disabled={!canSend} onClick={() => setConfirming(true)}><Send size={15} />{t('Send', 'إرسال')}</button> : <>
          <span className="text-sm text-charcoal/70">{t(`Send to ${ctx.client.name ?? ''} from your line?`, `إرسال إلى ${ctx.client.name ?? ''} من رقمك؟`)}</span>
          <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2" disabled={!canSend}
            onClick={() => void send()}>{sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}{sending ? t('Sending…', 'جارٍ الإرسال…') : t('Yes, send', 'نعم، أرسل')}</button>
          <button type="button" className="rounded-xl px-3 py-2.5 border border-sand bg-white text-sm" disabled={sending} onClick={() => setConfirming(false)}>{t('Cancel', 'إلغاء')}</button>
        </>}
        {sending && <span className="text-xs text-charcoal/50">{t('Sending the message, then each file a few seconds apart…', 'تُرسل الرسالة ثم كل ملف بفاصل ثوانٍ…')}</span>}
      </div>}
    </>}

    {ctx.sends.length > 0 && <div className="border-t border-sand/50 pt-3">
      <p className="text-xs font-semibold text-charcoal/60 mb-1.5">{t('Sent to this client', 'ما أُرسل لهذا العميل')}</p>
      <ul className="grid gap-1 text-sm">{ctx.sends.slice(0, 6).map((s) => { const st = STATUS[s.status] ?? STATUS.sending!; return <li key={s.id} className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-charcoal/45 tabular-nums">{when(s.created_at, isAr)}</span><span>{s.project_name}</span>
        <span className="text-xs text-charcoal/50">{s.lang === 'ar' ? 'العربية' : 'English'}{s.files ? ` · ${s.files} ${t('files', 'ملفات')}` : ''}</span>
        <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${st[2]}`}>{isAr ? st[1] : st[0]}</span></li>; })}</ul>
    </div>}
  </section>;
}
