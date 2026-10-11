/**
 * "Send a project" inside a follow-up task (docs/whatsapp/sales-lines.md).
 * The salesperson picks a project and sends it in Arabic or English from
 * their own WhatsApp line: the project's saved message (Settings → Sales →
 * Project messages), then its saved files. The server sends the text then each
 * file, paced, and records it on the task; one press never sends twice.
 */
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Send, Smartphone, TriangleAlert } from 'lucide-react';
import {
  newSendReference, projectSendApi, suggestedProject,
  type ProjectSendApi, type SendContext, type SendResult,
} from '@/lib/projectSend/client';

const when = (iso: string, isAr: boolean) => new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUS: Record<string, [string, string, string]> = {
  sent: ['Sent', 'أُرسل', 'bg-emerald-100 text-emerald-800'], partial: ['Partly sent', 'أُرسل جزئياً', 'bg-amber-100 text-amber-800'],
  failed: ['Not sent', 'لم يُرسل', 'bg-red-100 text-red-700'], sending: ['Sending', 'جارٍ الإرسال', 'bg-sand/40 text-charcoal/70'],
};
const LANG = { ar: ['Arabic', 'العربية'], en: ['English', 'الإنجليزية'] } as const;

export default function SendProjectPanel({ taskId, clientId, isAr, readOnly = false, projectId: taskProjectId = null, api = projectSendApi }: {
  taskId: string | null; clientId: string; isAr: boolean; readOnly?: boolean; projectId?: string | null; api?: ProjectSendApi;
}) {
  const [ctx, setCtx] = useState<SendContext | null>(null);
  const [loadError, setLoadError] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'ar' | 'en' | null>(null);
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
  // A new project starts a new send.
  useEffect(() => { setConfirming(null); setResult(null); setReference(newSendReference()); }, [project]);

  if (loadError && /cannot see/i.test(loadError)) return null;
  if (!ctx) return <section className="card p-5 text-sm text-charcoal/50 flex items-center gap-2">{loadError
    ? <span role="alert" className="text-red-700">{loadError}</span> : <><Loader2 size={15} className="animate-spin" />{t('Loading projects…', 'جارٍ تحميل المشاريع…')}</>}</section>;

  const line = ctx.line;
  const lineLabel = line ? `${(isAr ? line.label_ar : line.label_en) || line.session}${line.phone ? ` · ${line.phone}` : ''}` : '';
  const sendable = ctx.projects.filter((p) => p.body_ar || p.body_en);
  const bodyOf = (lang: 'ar' | 'en') => (project ? (lang === 'ar' ? project.body_ar : project.body_en) : '');
  const canSend = (lang: 'ar' | 'en') => !readOnly && !!line?.ready && !!project && bodyOf(lang).trim().length > 0 && !sending;

  const send = async (lang: 'ar' | 'en') => {
    if (!project) return;
    // The saved message and its saved files, exactly as set in Project messages.
    const fileIds = project.file_ids.filter((id) => project.files.some((f) => f.id === id));
    setSending(true); setResult(null);
    try {
      const r: SendResult = await api.send({ clientId, taskId, projectId: project.project_id, lang, body: bodyOf(lang), fileIds, reference });
      const failed = (r.results ?? []).filter((x) => x.outcome === 'failed').length;
      setResult({ ok: failed === 0, text: r.replayed ? t('Already sent — not sent again.', 'أُرسل من قبل — لم يُرسل مرة أخرى.')
        : failed === 0 ? t(`Sent: the message${fileIds.length ? ` and ${fileIds.length} file(s)` : ''}.`, `تم الإرسال: الرسالة${fileIds.length ? ` و${fileIds.length} ملف` : ''}.`)
        : t(`Sent with ${failed} part(s) not delivered — check the chat before resending.`, `أُرسل وتعذّر إرسال ${failed} جزء — راجع المحادثة قبل إعادة الإرسال.`) });
      setReference(newSendReference());
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally { setSending(false); setConfirming(null); void load(); }
  };

  return <section className="card p-5 space-y-4" aria-label={t('Send a project on WhatsApp', 'إرسال مشروع عبر واتساب')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-chocolate text-sm flex items-center gap-2"><Send size={16} className="text-copper" />{t('Send a project on WhatsApp', 'إرسال مشروع عبر واتساب')}</h3>
      {line?.ready ? <span className="text-xs text-emerald-800 bg-emerald-50 rounded-full px-2.5 py-1 flex items-center gap-1"><Smartphone size={13} />{t('From your line: ', 'من رقمك: ')}<span dir="ltr">{lineLabel}</span></span>
        : <span role="status" className="text-xs text-amber-800 bg-amber-50 rounded-full px-2.5 py-1 flex items-center gap-1"><TriangleAlert size={13} />{line
          ? t('Your WhatsApp line is not linked yet', 'رقم واتساب الخاص بك لم يُربط بعد') : t('No WhatsApp line is linked to you — ask your manager', 'لا يوجد رقم واتساب مرتبط بك — اطلب ذلك من مديرك')}</span>}
    </div>

    {!sendable.length ? <p className="text-sm text-charcoal/60">{t('No project has a message yet. A manager adds them in Settings → Sales → Project messages.', 'لا توجد رسالة لأي مشروع بعد. يضيفها المدير من الإعدادات ← المبيعات ← رسائل المشاريع.')}</p> : <>
      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Project', 'المشروع')}
        <select className="form-input" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)} disabled={sending || !!confirming}>
          {!project && <option value="">{t('Choose a project', 'اختر مشروعاً')}</option>}
          {sendable.map((p) => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}
        </select>
      </label>

      {result && <p role={result.ok ? 'status' : 'alert'} className={`text-sm rounded-xl px-3 py-2 ${result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
        {result.ok && <CheckCircle2 size={14} className="inline me-1" />}{result.text}</p>}

      {!readOnly && <div className="flex flex-wrap items-center gap-2">
        {!confirming ? (['ar', 'en'] as const).map((l) => <button key={l} type="button" disabled={!canSend(l)} onClick={() => setConfirming(l)}
          className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2">
          <Send size={15} />{l === 'ar' ? 'إرسال بالعربية' : 'Send in English'}</button>) : <>
          <span className="text-sm text-charcoal/70">{t(`Send ${project?.name ?? ''} in ${LANG[confirming][0]} to ${ctx.client.name ?? ''} from your line?`,
            `إرسال ${project?.name ?? ''} ب${LANG[confirming][1]} إلى ${ctx.client.name ?? ''} من رقمك؟`)}</span>
          <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2" disabled={!canSend(confirming)}
            onClick={() => void send(confirming)}>{sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}{sending ? t('Sending…', 'جارٍ الإرسال…') : t('Yes, send', 'نعم، أرسل')}</button>
          <button type="button" className="rounded-xl px-3 py-2.5 border border-sand bg-white text-sm" disabled={sending} onClick={() => setConfirming(null)}>{t('Cancel', 'إلغاء')}</button>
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
