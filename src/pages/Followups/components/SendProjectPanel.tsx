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
import { CheckCircle2, FileText, Send, Smartphone, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { LoadingShapes } from '@/components/ui/standard/States';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import { FuCard, FuChoice, FuNotice, fuWhen } from '../standard';
import {
  newSendReference, projectSendApi, suggestedProject,
  type ProjectSendApi, type SendContext,
} from '@/lib/projectSend/client';
import { allSends, sendTarget, startProjectSend, subscribeSends } from '@/lib/projectSend/background';
import { priceListFiles, sendFileIds } from '@/lib/projectSend/priceList';
import { followupPreviewApis } from '../lib/previewApis';

const STATUS: Record<string, [string, string, StatusTone]> = {
  sent: ['Sent', 'أُرسل', 'success'], partial: ['Partly sent', 'أُرسل جزئياً', 'sand'],
  failed: ['Not sent', 'لم يُرسل', 'danger'], sending: ['Sending', 'جارٍ الإرسال', 'quiet'],
};
/** The sends the panel lists (the newest first, as the server returns them). */
const SENDS_SHOWN = 6;

export default function SendProjectPanel({ taskId, clientId, isAr, readOnly = false, projectId: taskProjectId = null, oneProject = false, api = followupPreviewApis.send ?? projectSendApi }: {
  /** null: a missed call from a number that is not a client yet — the task carries the phone. */
  taskId: string | null; clientId: string | null; isAr: boolean; readOnly?: boolean; projectId?: string | null; api?: ProjectSendApi;
  /** Opened from one project's card: that project only, without the list of earlier sends. */
  oneProject?: boolean;
}) {
  const [ctx, setCtx] = useState<SendContext | null>(null);
  const [loadError, setLoadError] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [reference, setReference] = useState(newSendReference);
  // Asked on every send when the project has a price list: null until answered.
  const [withPrices, setWithPrices] = useState<boolean | null>(null);
  // Sends live outside this panel: they continue after the task is completed or the page is left.
  const background = useSyncExternalStore(subscribeSends, allSends, allSends);
  const mine = background.filter((s) => s.target === sendTarget(clientId, taskId));
  const sending = mine.find((s) => s.state === 'sending') ?? null;
  const finished = mine.filter((s) => s.state !== 'sending').length;
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const contextOf = () => (clientId ? api.context(clientId) : api.contextForTask(taskId ?? ''));
  const load = async () => {
    try { const c = await contextOf(); setCtx(c); setLoadError(''); return c; }
    catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); return null; }
  };
  useEffect(() => { let live = true; void contextOf().then((c) => { if (live) { setCtx(c); setProjectId(oneProject ? taskProjectId : suggestedProject(c, taskProjectId)); } })
    .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); }); return () => { live = false; }; }, [api, clientId, taskId, taskProjectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const project = useMemo(() => ctx?.projects.find((p) => p.project_id === projectId) ?? null, [ctx, projectId]);
  const priceLists = useMemo(() => priceListFiles(project), [project]);
  useEffect(() => { setWithPrices(null); }, [projectId]);
  const last = [...mine].reverse().find((s) => s.state !== 'sending' && s.projectId === projectId) ?? null;
  // A finished send shows up in "Sent to this client".
  useEffect(() => { if (finished) void load(); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError && /cannot see/i.test(loadError)) return null;
  const title = t('Send a project on WhatsApp', 'إرسال مشروع عبر واتساب');
  if (!ctx) {
    return loadError
      ? <FuCard title={title} icon={<Send />}><FuNotice tone="danger" role="alert">{t(`The projects could not be loaded: ${loadError} Nothing was sent. Reload the page to try again.`, `تعذّر تحميل المشاريع: ${loadError} لم يُرسل شيء. أعد تحميل الصفحة للمحاولة مرة أخرى.`)}</FuNotice></FuCard>
      : <LoadingShapes variant="cards" rows={1} label={t('Loading projects…', 'جارٍ تحميل المشاريع…')} />;
  }

  const line = ctx.line;
  const lineName = line ? ((isAr ? line.label_ar : line.label_en) || line.session) : '';
  const sendable = ctx.projects.filter((p) => p.body_ar || p.body_en);
  const bodyOf = (lang: 'ar' | 'en') => (project ? (lang === 'ar' ? project.body_ar : project.body_en) : '');
  const mustAsk = priceLists.length > 0 && withPrices === null;
  const canSend = (lang: 'ar' | 'en') => !readOnly && !!line?.ready && !!project && bodyOf(lang).trim().length > 0 && !sending && !mustAsk;
  // W7: the reason a send button cannot be used, written under it.
  const sendReason = (lang: 'ar' | 'en') => canSend(lang) ? undefined
    : !line?.ready ? t('Your WhatsApp line is not linked yet.', 'رقم واتساب الخاص بك لم يُربط بعد.')
      : !project ? t('Choose a project first.', 'اختر مشروعاً أولاً.')
        : sending ? t('A send is running.', 'يجري إرسال الآن.')
          : mustAsk ? t('Answer the price-list question first.', 'اختر أولاً: مع قائمة الأسعار أو بدونها.')
            : t('This project has no message in this language.', 'لا توجد رسالة لهذا المشروع بهذه اللغة.');

  const send = (lang: 'ar' | 'en') => {
    if (!project || !canSend(lang)) return;
    // The saved message and its saved files, as set in Project messages; the price list only when asked for.
    const fileIds = sendFileIds(project, withPrices === true);
    void startProjectSend({ clientId, taskId, projectId: project.project_id, lang, body: bodyOf(lang), fileIds, reference },
      { project: project.name ?? '', client: ctx.client.name ?? ctx.client.phone ?? '', isAr }, api);
    setReference(newSendReference());
    setWithPrices(null);
  };

  const lineChip = line?.ready
    ? <p className="fu-text fu-row"><Smartphone aria-hidden="true" className="fu-small-icon" />{t('From your line: ', 'من رقمك: ')}{lineName}{line.phone ? <> · <Num>{formatPhone(line.phone)}</Num></> : null}</p>
    : <FuNotice tone="sand"><TriangleAlert aria-hidden="true" />{line
      ? t('Your WhatsApp line is not linked yet. Whoever manages connections (Settings → WhatsApp → Numbers) finishes linking it.', 'رقم واتساب الخاص بك لم يُربط بعد. يكمل ربطه من يملك صلاحية «الربط وفك الربط وتجديد بيانات الاعتماد» من الإعدادات ← واتساب ← الأرقام.')
      : t('No WhatsApp line is yours yet. Someone with «See WhatsApp lines and choose who owns each» makes a line yours in Settings → WhatsApp → Numbers.', 'لا يوجد خط واتساب باسمك بعد. يجعله باسمك من يملك صلاحية «عرض خطوط واتساب وتحديد مسؤول كل خط» من الإعدادات ← واتساب ← الأرقام.')}</FuNotice>;

  return <FuCard title={title} icon={<Send />} label={title} className="fu-send">
    {lineChip}

    {!sendable.length ? <p className="fu-text">{t('No project has a message yet. They are added in Sales → Sales settings → Project messages.', 'لا توجد رسالة لأي مشروع بعد. تُضاف من المبيعات ← إعدادات المبيعات ← رسائل المشاريع.')}</p> : <>
      {!oneProject && <FuChoice
        label={t('Project', 'المشروع')}
        options={sendable.map((p) => ({ value: p.project_id, label: p.name ?? t('Unnamed project', 'مشروع بلا اسم') }))}
        value={projectId ?? ''}
        onChange={(value) => setProjectId(value || null)}
        disabled={!!sending}
        recentKey="followup-send-project"
      />}

      {!sending && last?.message && <FuNotice tone={last.state === 'sent' ? 'success' : last.state === 'partial' ? 'sand' : 'danger'} role={last.state === 'failed' ? 'alert' : 'status'}>
        {last.state === 'sent' && <CheckCircle2 aria-hidden="true" />}{last.message}</FuNotice>}

      {sending && <FuNotice tone="sand">{t('Sending in the background — you can complete the task or leave this page; you will be told when it is sent.',
        'جارٍ الإرسال في الخلفية — يمكنك إكمال المهمة أو مغادرة الصفحة، وسيصلك إشعار عند الإرسال.')}</FuNotice>}

      {!readOnly && !sending && priceLists.length > 0 && <div className="fu-stack" data-price-list>
        <FuChoice
          label={t('Send the price list with it?', 'إرسال قائمة الأسعار معه؟')}
          options={[{ value: 'yes', label: t('Yes, send it', 'نعم، أرسلها') }, { value: 'no', label: t('No', 'لا') }]}
          value={withPrices === null ? '' : withPrices ? 'yes' : 'no'}
          onChange={(value) => setWithPrices(value === 'yes')}
          hint={<span className="fu-row"><FileText aria-hidden="true" className="fu-small-icon" />{priceLists.map((f) => f.name).join('، ')}</span>}
        />
      </div>}

      {!readOnly && <div className="fu-row fu-send">
        {(['ar', 'en'] as const).map((l) => <Button key={l} tone="secondary" busy={sending?.lang === l} icon={<Send aria-hidden="true" />}
          disabledReason={sending?.lang === l ? undefined : sendReason(l)} onClick={() => send(l)}>
          {l === 'ar' ? 'إرسال بالعربية' : 'Send in English'}</Button>)}
      </div>}
    </>}

    {!oneProject && ctx.sends.length > 0 && <div className="fu-stack">
      <h3>{t('Sent to this client', 'ما أُرسل لهذا العميل')}</h3>
      <ul className="fu-list">{ctx.sends.slice(0, SENDS_SHOWN).map((s) => { const st = STATUS[s.status] ?? STATUS.sending!; return <li key={s.id}>
        <span className="fu-meta"><Num>{fuWhen(s.created_at, isAr ? 'ar' : 'en')}</Num></span><span className="fu-strong">{s.project_name}</span>
        <span className="fu-meta">{s.lang === 'ar' ? t('Arabic', 'العربية') : t('English', 'الإنجليزية')}{s.files ? <> · <Num>{s.files}</Num> {t('files', 'ملفات')}</> : ''}</span>
        <StatusChip tone={st[2]}>{isAr ? st[1] : st[0]}</StatusChip></li>; })}</ul>
      {ctx.sends.length > SENDS_SHOWN && <p className="fu-hint">{isAr ? <>آخر <Num>{SENDS_SHOWN}</Num> من <Num>{ctx.sends.length}</Num> مرات إرسال.</> : <>The latest <Num>{SENDS_SHOWN}</Num> of <Num>{ctx.sends.length}</Num> sends.</>}</p>}
    </div>}
  </FuCard>;
}
