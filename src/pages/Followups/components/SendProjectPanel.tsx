/**
 * "Send a project" inside a follow-up task (docs/whatsapp/sales-lines.md).
 * The salesperson picks a project and sends it in Arabic or English from
 * their own WhatsApp line: the project's saved message (Settings → Sales →
 * Project messages), then its saved files. One press sends: the send runs in
 * the background (lib/projectSend/background), so the salesperson can complete
 * the task or leave the page at once and the result arrives as a toast. The
 * server sends the text then each file, paced, records it on the task, and
 * never sends the same press twice. A project with a price list asks, on every
 * send, whether to include it (lib/projectSend/priceList).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { CheckCircle2, FileText, Loader2, Send, Smartphone, TriangleAlert } from 'lucide-react';
import {
  newSendReference, projectSendApi, suggestedProject,
  type ProjectSendApi, type SendContext,
} from '@/lib/projectSend/client';
import { allSends, sendTarget, startProjectSend, subscribeSends } from '@/lib/projectSend/background';
import { priceListFiles, sendFileIds } from '@/lib/projectSend/priceList';

const when = (iso: string, isAr: boolean) => new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUS: Record<string, [string, string, string]> = {
  sent: ['Sent', 'أُرسل', 'bg-emerald-100 text-emerald-800'], partial: ['Partly sent', 'أُرسل جزئياً', 'bg-amber-100 text-amber-800'],
  failed: ['Not sent', 'لم يُرسل', 'bg-red-100 text-red-700'], sending: ['Sending', 'جارٍ الإرسال', 'bg-sand/40 text-charcoal/70'],
};

export default function SendProjectPanel({ taskId, clientId, isAr, readOnly = false, projectId: taskProjectId = null, api = projectSendApi }: {
  /** null: a missed call from a number that is not a client yet — the task carries the phone. */
  taskId: string | null; clientId: string | null; isAr: boolean; readOnly?: boolean; projectId?: string | null; api?: ProjectSendApi;
}) {
  const [ctx, setCtx] = useState<SendContext | null>(null);
  const [loadError, setLoadError] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [reference, setReference] = useState(newSendReference);
  // Asked on every send when the project has a price list: null until answered.
  const [withPrices, setWithPrices] = useState<boolean | null>(null);
  // Sends live outside this panel: they continue after the task is completed or the page is left.
  const background = useSyncExternalStore(subscribeSends, allSends);
  const mine = background.filter((s) => s.target === sendTarget(clientId, taskId));
  const sending = mine.find((s) => s.state === 'sending') ?? null;
  const finished = mine.filter((s) => s.state !== 'sending').length;
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const contextOf = () => (clientId ? api.context(clientId) : api.contextForTask(taskId ?? ''));
  const load = async () => {
    try { const c = await contextOf(); setCtx(c); setLoadError(''); return c; }
    catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); return null; }
  };
  useEffect(() => { let live = true; void contextOf().then((c) => { if (live) { setCtx(c); setProjectId(suggestedProject(c, taskProjectId)); } })
    .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); }); return () => { live = false; }; }, [api, clientId, taskId, taskProjectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const project = useMemo(() => ctx?.projects.find((p) => p.project_id === projectId) ?? null, [ctx, projectId]);
  const priceLists = useMemo(() => priceListFiles(project), [project]);
  useEffect(() => { setWithPrices(null); }, [projectId]);
  const last = [...mine].reverse().find((s) => s.state !== 'sending' && s.projectId === projectId) ?? null;
  // A finished send shows up in "Sent to this client".
  useEffect(() => { if (finished) void load(); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError && /cannot see/i.test(loadError)) return null;
  if (!ctx) return <section className="card p-5 text-sm text-charcoal/50 flex items-center gap-2">{loadError
    ? <span role="alert" className="text-red-700">{loadError}</span> : <><Loader2 size={15} className="animate-spin" />{t('Loading projects…', 'جارٍ تحميل المشاريع…')}</>}</section>;

  const line = ctx.line;
  const lineLabel = line ? `${(isAr ? line.label_ar : line.label_en) || line.session}${line.phone ? ` · ${line.phone}` : ''}` : '';
  const sendable = ctx.projects.filter((p) => p.body_ar || p.body_en);
  const bodyOf = (lang: 'ar' | 'en') => (project ? (lang === 'ar' ? project.body_ar : project.body_en) : '');
  const mustAsk = priceLists.length > 0 && withPrices === null;
  const canSend = (lang: 'ar' | 'en') => !readOnly && !!line?.ready && !!project && bodyOf(lang).trim().length > 0 && !sending && !mustAsk;

  const send = (lang: 'ar' | 'en') => {
    if (!project || !canSend(lang)) return;
    // The saved message and its saved files, as set in Project messages; the price list only when asked for.
    const fileIds = sendFileIds(project, withPrices === true);
    void startProjectSend({ clientId, taskId, projectId: project.project_id, lang, body: bodyOf(lang), fileIds, reference },
      { project: project.name ?? '', client: ctx.client.name ?? ctx.client.phone ?? '', isAr }, api);
    setReference(newSendReference());
    setWithPrices(null);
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
        <select className="form-input" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)} disabled={!!sending}>
          {!project && <option value="">{t('Choose a project', 'اختر مشروعاً')}</option>}
          {sendable.map((p) => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}
        </select>
      </label>

      {!sending && last?.message && <p role={last.state === 'failed' ? 'alert' : 'status'} className={`text-sm rounded-xl px-3 py-2 ${last.state === 'sent' ? 'bg-emerald-50 text-emerald-800' : last.state === 'partial' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'}`}>
        {last.state === 'sent' && <CheckCircle2 size={14} className="inline me-1" />}{last.message}</p>}

      {sending && <p role="status" className="text-sm rounded-xl px-3 py-2 bg-sand/30 text-charcoal/80 flex items-center gap-2">
        <Loader2 size={14} className="animate-spin shrink-0" />{t('Sending in the background — you can complete the task or leave this page; you will be told when it is sent.',
          'جارٍ الإرسال في الخلفية — يمكنك إكمال المهمة أو مغادرة الصفحة، وسيصلك إشعار عند الإرسال.')}</p>}

      {!readOnly && !sending && priceLists.length > 0 && <div role="group" aria-label={t('Send the price list?', 'إرسال قائمة الأسعار؟')}
        className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center gap-2 text-sm ${mustAsk ? 'border-amber-300 bg-amber-50' : 'border-sand/60 bg-white'}`}>
        <FileText size={15} className="text-copper shrink-0" />
        <span className="font-semibold text-charcoal/80 me-auto">{t('Send the price list with it?', 'إرسال قائمة الأسعار معه؟')}
          <span className="block text-xs font-normal text-charcoal/55">{priceLists.map((f) => f.name).join('، ')}</span></span>
        {([[true, 'Yes, send it', 'نعم، أرسلها'], [false, 'No', 'لا']] as const).map(([v, en, ar]) => <button key={String(v)} type="button" aria-pressed={withPrices === v}
          onClick={() => setWithPrices(v)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold border ${withPrices === v ? 'bg-chocolate text-white border-chocolate' : 'bg-white text-charcoal/80 border-sand'}`}>{isAr ? ar : en}</button>)}
      </div>}

      {!readOnly && <div className="flex flex-wrap items-center gap-2">
        {(['ar', 'en'] as const).map((l) => <button key={l} type="button" disabled={!canSend(l)} onClick={() => send(l)}
          className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2">
          {sending?.lang === l ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}{l === 'ar' ? 'إرسال بالعربية' : 'Send in English'}</button>)}
        {mustAsk && !sending && <span className="text-xs text-amber-800">{t('Answer the price-list question first.', 'اختر أولاً: مع قائمة الأسعار أو بدونها.')}</span>}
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
