import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { PlatformMark, isPlatformKey } from '@/components/ui/standard/PlatformMark';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { phone as phoneText } from '@/components/ui/standard/format';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import type { ThreadDetail, ThreadItem } from '@/lib/marketingEngagement/api';
import {
  KIND, SENTIMENT, hideOffReason, personName, platformCan, platformWord, reasonOf, reasonText, replyOffReason, sentimentTone, topicWord, whenText,
} from '@/lib/marketingEngagement/words';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { LabelSheet } from './LabelSheet';
import { SendToSalesSheet } from './SendToSalesSheet';
import { NO_ME, useEngagementApi, useEngagementMe, useRead } from './shared';
import './engagement.css';

const REPLY_LIMIT = 2000;
const DAY = 86_400_000;

/**
 * /m/engagement/:threadId: one conversation (P13.K1 record page). The main column is the conversation and the reply;
 * the side holds the person, the post, who it is assigned to, Sales and the opinion reading. Every step is checked by
 * its own permission in the database; a step that cannot be taken here stays visible with its reason (P13.S7.2).
 */
/** Why a reply did not go, from its fixed reason (older rows without one read as a refusal). */
function sendFailText(reason: string | null): [string, string] {
  if (reason === 'not_connected' || reason === 'reconnect') return ['لم يُرسل لأن الحساب يحتاج إلى إعادة ربط. أعد ربطه من حسابات النشر ثم أعد الإرسال.', 'Not sent because the account needs reconnecting. Reconnect it from publishing accounts, then send again.'];
  if (reason === 'switched_off') return ['لم يُرسل لأن الرد على هذه المنصة غير مفعّل لشركتك.', 'Not sent because replying on this platform is not switched on for your company.'];
  if (reason === 'failed') return ['لم يُرسل بسبب خطأ لدينا. أعد إرساله.', 'Not sent because of a problem on our side. Send it again.'];
  return ['رفضت المنصة هذا الرد. أعد إرساله أو عدّله أولًا.', 'The platform refused this reply. Send it again or edit it first.'];
}
function resendable(reason: string | null): boolean {
  return reason !== 'not_connected' && reason !== 'reconnect' && reason !== 'switched_off';
}
/** Why hiding or showing a comment did not go through. */
function hideFailText(reason: string | null): [string, string] {
  if (reason === 'not_connected' || reason === 'reconnect') return ['لم يتغير إخفاء هذا التعليق لأن الحساب يحتاج إلى إعادة ربط من حسابات النشر.', 'Hiding this comment did not change because the account needs reconnecting from publishing accounts.'];
  if (reason === 'switched_off') return ['إخفاء التعليقات على هذه المنصة غير مفعّل لشركتك.', 'Hiding comments on this platform is not switched on for your company.'];
  if (reason === 'no_answer') return ['لم تؤكد المنصة تغيير إخفاء هذا التعليق. افتحه في المنصة للتأكد قبل إعادة المحاولة.', 'The platform did not confirm the change. Open the comment on the platform to check before trying again.'];
  return ['لم يتغير إخفاء هذا التعليق في المنصة. أعد المحاولة.', 'Hiding this comment did not change on the platform. Try again.'];
}

export function ThreadPage() {
  const { threadId = '' } = useParams();
  const s = useStudio();
  const { text, ar } = s;
  const language = ar ? 'ar' : 'en';
  const api = useEngagementApi();
  const me = useEngagementMe();
  const navigate = useNavigate();
  const { run: runUndoable } = useUndoableAction();
  const thread = useRead(() => api.thread(threadId), `thread:${threadId}`, Boolean(threadId));
  // Only the people this conversation may be given to: they hold the inbox and see its client.
  const people = useRead(() => api.people(threadId), `people:${threadId}`, Boolean(me.data?.can.assign && threadId));
  const listHref = `/m/engagement${window.location.search}`;
  const { back } = useBackWithState({ fallbackHref: listHref, navigate, ready: Boolean(thread.data) });

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failure, setFailureState] = useState<{ message: string; attempt: number; retry?: () => Promise<void> } | null>(null);
  const setFailure = (next: { message: string; retry?: () => Promise<void> } | null) =>
    setFailureState((before) => (next ? { ...next, attempt: (before?.attempt ?? 0) + 1 } : null));
  const [labelling, setLabelling] = useState<ThreadItem | null>(null);
  const [toSales, setToSales] = useState(false);
  const [hiding, setHiding] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const can = (me.data ?? NO_ME).can;
  const t = thread.data;

  const Back = ar ? ArrowRight : ArrowLeft;
  // The way back returns to the page behind (the inbox, or the analysis a mention was opened from).
  const backName = text('رجوع', 'Back');
  const backButton = <button type="button" className="standard-button standard-button--secondary standard-icon-button" onClick={back} aria-label={backName} title={backName}><Back size={20} aria-hidden="true" /></button>;

  const title = t ? (t.person_name || t.person_handle || text('شخص من المنصة', 'Someone on the platform')) : text('محادثة', 'Conversation');
  if (thread.error && !t) {
    const missing = reasonOf(thread.error) === 'mkt_eng_missing' || reasonOf(thread.error) === 'forbidden';
    return <div className="mw-page"><MarketingPageHead title={text('محادثة', 'Conversation')} back={backButton} />
      {missing ? <NoAccessState message={text('هذه المحادثة ليست في صندوقك: ربما أُسندت لغيرك أو تخص عميلًا لا تتابعه.', 'This conversation is not in your inbox: it may be assigned to someone else or belong to a client you do not follow.')} />
        : <FailedState message={reasonText(thread.error, language)} onRetry={() => void thread.reload()} />}</div>;
  }
  if (!t || !me.data) return <div className="mw-page"><MarketingPageHead title={title} back={backButton} /><LoadingShapes variant="record" label={text('جارٍ تحميل المحادثة', 'Loading the conversation')} /></div>;

  const isMessage = t.kind === 'message';
  const replyAction = isMessage ? 'messages' : 'reply';
  const outsideWindow = isMessage && (t.platform === 'facebook' || t.platform === 'instagram') && (!t.last_in_at || Date.now() - new Date(t.last_in_at).getTime() >= DAY);
  const busySending = t.items.some((i) => i.direction === 'out' && i.send_state === 'queued');
  const replyReason = !can.reply ? text('الرد يحتاج صلاحية «الرد على التعليقات والرسائل».', 'Replying needs the "Reply to comments and messages" permission.')
    : !platformCan(t.platform, replyAction) ? replyOffReason(t.platform, t.kind, language)
      : !t.account ? text('الحساب الذي وصلت عليه المحادثة لم يعد متصلًا. أعد ربطه من حسابات النشر.', 'The account this arrived on is no longer connected. Reconnect it from publishing accounts.')
        : outsideWindow ? text('مرّ أكثر من 24 ساعة على آخر رسالة من هذا الشخص، فلم تعد المنصة تقبل الرد.', 'More than 24 hours have passed since this person last wrote, so the platform no longer accepts a reply.')
          : busySending ? text('ما زال الرد السابق يُرسل.', 'The last reply is still being sent.')
            : !draft.trim() ? text('اكتب الرد أولًا.', 'Write the reply first.')
              : draft.length > REPLY_LIMIT ? text('الرد أطول من 2,000 حرف.', 'The reply is longer than 2,000 characters.') : undefined;

  const sendReply = async (body = draft) => {
    setSending(true); setFailure(null);
    try {
      const result = await api.reply(t.id, body);
      if (result.state === 'failed') setFailure({ message: text('رفضت المنصة الرد. نصّك ما زال هنا؛ راجعه ثم أعد الإرسال.', 'The platform refused the reply. Your text is still here; check it and send again.') });
      else { setDraft(''); }
      await thread.reload();
    } catch (error) {
      setFailure({ message: reasonText(error, language), retry: () => sendReply(body) });
      await thread.reload();
    } finally { setSending(false); }
  };

  const setStatus = (status: 'open' | 'done') => runUndoable({
    action: async () => { thread.set({ ...t, ...(await api.setStatus(t.id, status)) }); },
    undo: async () => { await api.setStatus(t.id, status === 'done' ? 'open' : 'done'); await thread.reload(); },
    message: status === 'done' ? text(`أنهينا محادثة ${title}`, `Marked the conversation with ${title} done`) : text(`أعدنا فتح محادثة ${title}`, `Opened the conversation with ${title} again`),
  }).catch((error) => setFailure({ message: reasonText(error, language) }));

  const assign = async (userId: string) => {
    const before = t.assigned?.id ?? null;
    const next = userId || null;
    if (next === before) return;
    setAssigning(true);
    try {
      await runUndoable({
        action: async () => { thread.set({ ...t, ...(await api.assign(t.id, next)) }); },
        undo: async () => { await api.assign(t.id, before); await thread.reload(); },
        message: next ? text(`أسندنا المحادثة إلى ${peopleName(next)}`, `Assigned the conversation to ${peopleName(next)}`) : text('ألغينا إسناد المحادثة', 'The conversation is no longer assigned'),
      });
    } catch (error) { setFailure({ message: reasonText(error, language) }); } finally { setAssigning(false); }
  };
  const peopleName = (id: string) => personName((people.data ?? []).map((p) => ({ ...p, id: p.user_id })).find((p) => p.id === id), language) || '';

  const hide = async (item: ThreadItem) => {
    setHiding(item.id); setFailure(null);
    try {
      const result = await api.hide(item.id, !item.hidden);
      if (result.state !== 'sent') setFailure({ message: text('لم تؤكد المنصة التغيير. سيظهر هنا ما تقوله المنصة في المزامنة القادمة.', 'The platform did not confirm the change. What the platform says shows here at the next sync.') });
    } catch (error) { setFailure({ message: reasonText(error, language), retry: () => hide(item) }); } finally { setHiding(null); await thread.reload(); }
  };

  // Header: the conversation's state as at most three tags; done/open is the secondary button; the rest in the menu.
  const tags = [
    { key: 'kind', label: `${platformWord(t.platform, language)} · ${text(...KIND[t.kind])}`, tone: 'quiet' as const },
    t.status === 'done' ? { key: 'status', label: text('منتهية', 'Done'), tone: 'success' as const }
      : t.needs_reply ? { key: 'status', label: text('تنتظر ردًا', 'Waiting for a reply'), tone: 'sand' as const } : { key: 'status', label: text('مفتوحة', 'Open'), tone: 'quiet' as const },
    ...(t.sales_client_id ? [{ key: 'sales', label: text('أُرسل إلى المبيعات', 'Sent to Sales'), tone: 'success' as const }] : []),
  ];
  const closeReason = !can.close ? text('يحتاج صلاحية «إنهاء المحادثة».', 'Needs the "Mark a conversation done" permission.') : undefined;
  const otherClient = Boolean(me.data?.company_client_id) && t.client_id !== me.data?.company_client_id;
  const salesReason = !can.to_sales ? text('يحتاج صلاحية «إرسال صاحب التعليق إلى المبيعات».', 'Needs the "Send a person to Sales" permission.')
    : t.sales_client_id ? text('أُرسل هذا الشخص إلى المبيعات من قبل.', 'This person was already sent to Sales.')
      : otherClient ? text('هذه المحادثة تحت منشور عميل تسويق آخر، فلا تذهب إلى مبيعات شركتك.', 'This conversation is under another marketing client\'s post, so it does not go to your company\'s Sales.') : undefined;
  // Hiding that is not possible here is said once, above the comments, not under each one (P13.S7.2).
  const hideNote = isMessage ? undefined : !can.moderate ? text('إخفاء التعليقات يحتاج صلاحية «إخفاء تعليق».', 'Hiding comments needs the "Hide a comment" permission.')
    : !platformCan(t.platform, 'hide') ? hideOffReason(t.platform, language) : undefined;
  const menu: ActionsMenuItem[] = [
    { key: 'sales', label: text('إرسال إلى المبيعات', 'Send to Sales'), onClick: () => setToSales(true), disabledReason: salesReason },
    ...(t.post_url ? [{ key: 'post', label: text('فتح المنشور في المنصة', 'Open the post on the platform'), onClick: () => window.open(t.post_url!, '_blank', 'noopener,noreferrer') }] : []),
  ];

  const conversation = (
    <section className="eng-card" aria-labelledby="eng-conv">
      <h2 id="eng-conv" className="eng-card__title">{isMessage ? text('الرسائل', 'Messages') : text('التعليقات والردود', 'Comments and replies')}</h2>
      {t.post_excerpt && !isMessage && <p className="eng-post">{text('على منشور: ', 'On the post: ')}<bdi>{t.post_excerpt}</bdi></p>}
      {hideNote && <p className="eng-reason">{hideNote}</p>}
      <ol className="eng-items">
        {t.items.map((item) => <Item key={item.id} item={item} t={t} ar={ar} canLabel={can.inbox} hideBlocked={Boolean(hideNote)}
          hiding={hiding === item.id} onLabel={() => setLabelling(item)} onHide={() => void hide(item)} onResend={(body) => void sendReply(body)} canResend={!replyReason || replyReason === text('اكتب الرد أولًا.', 'Write the reply first.')} />)}
      </ol>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={failure.retry} onClose={() => setFailure(null)} />}
      <div className="eng-reply">
        <TextField textarea rows={3} label={isMessage ? text('ردّك في الرسالة الخاصة', 'Your private reply') : text('ردّك على التعليق', 'Your reply to the comment')}
          value={draft} onChange={setDraft} maxLength={REPLY_LIMIT} disabled={!can.reply || !platformCan(t.platform, replyAction)}
          hint={isMessage ? text('يصل الرد إلى الشخص وحده.', 'Only this person sees the reply.') : text('يظهر الرد للجميع تحت التعليق باسم الحساب.', 'Everyone sees the reply under the comment, in the account\'s name.')} />
        <div className="eng-reply__send">
          <Button tone="main" busy={sending} disabledReason={replyReason} onClick={() => void sendReply()}>{text('إرسال الرد', 'Send the reply')}</Button>
        </div>
      </div>
    </section>
  );

  const assignedOptions = [{ value: '', label: text('غير مسندة', 'Unassigned') },
    ...(people.data ?? []).map((p) => ({ value: p.user_id, label: personName(p, language) || '' }))];
  const side = (
    <>
      <section className="eng-card" aria-labelledby="eng-person">
        <h2 id="eng-person" className="eng-card__title">{text('الشخص', 'Person')}</h2>
        <dl className="eng-facts">
          {t.person_handle && <div><dt>{text('الحساب', 'Handle')}</dt><dd><bdi dir="ltr">{t.person_handle}</bdi></dd></div>}
          <div><dt>{text('الحساب المستقبِل', 'Received on')}</dt><dd className="eng-person">{isPlatformKey(t.platform) && <PlatformMark platform={t.platform} size={24} />}<bdi>{t.account?.name ?? text('حساب لم يعد متصلًا', 'An account no longer connected')}</bdi></dd></div>
          {t.phone_hint && <div><dt>{text('رقم ذكره', 'Number they gave')}</dt><dd><bdi dir="ltr">{phoneText(t.phone_hint)}</bdi></dd></div>}
        </dl>
      </section>
      <section className="eng-card" aria-labelledby="eng-sales">
        <h2 id="eng-sales" className="eng-card__title">{text('المبيعات', 'Sales')}</h2>
        {t.sales_client_id ? <p className="eng-line">{text('أُرسل إلى المبيعات', 'Sent to Sales')} {whenText(t.sent_to_sales_at, language)}
          {t.sent_to_sales_by ? text(` بواسطة ${personName(t.sent_to_sales_by, 'ar')}`, ` by ${personName(t.sent_to_sales_by, 'en')}`) : ''}.{' '}
          {me.data?.sales_names
            ? <Link className="eng-link" to={`/model/clients/${t.sales_client_id}`}>{text(`ملف ${t.sales_client?.name ?? 'العميل'}`, `${t.sales_client?.name ?? 'The client'}'s file`)}</Link>
            : text('يتابعه فريق المبيعات.', 'The Sales team follows up.')}</p>
          : <EmptyLine message={t.buying_signal ? text('في كلامه اهتمام بالشراء، ولم يُرسل إلى المبيعات بعد.', 'They showed buying interest and have not been sent to Sales yet.')
            : text('لم يُرسل إلى المبيعات.', 'Not sent to Sales.')}
            action={can.to_sales ? { label: text('إرسال إلى المبيعات', 'Send to Sales'), onClick: () => setToSales(true), disabledReason: salesReason } : undefined} />}
      </section>
      <section className="eng-card" aria-labelledby="eng-assigned">
        <h2 id="eng-assigned" className="eng-card__title">{text('المسؤول', 'Assigned to')}</h2>
        {can.assign ? <>
          <SelectField label={text('أسندها إلى', 'Assign to')} value={t.assigned?.id ?? ''} options={assignedOptions} disabled={assigning || !people.data} onChange={(v) => void assign(v)} />
          <p className="eng-reason">{text('الأسماء هنا لمن يعمل في الوارد ويتابع عميل هذه المحادثة.', 'Listed: people who work the inbox and follow this conversation\'s client.')}</p>
          {people.error && <p className="eng-reason" role="alert">{text('تعذّر تحميل الأسماء.', 'The names could not be loaded.')}{' '}
            <Button tone="quiet" onClick={() => void people.reload()}>{text('إعادة المحاولة', 'Try again')}</Button></p>}
        </>
          : <p className="eng-line">{personName(t.assigned, language) || text('غير مسندة', 'Unassigned')}<span className="eng-reason"> · {text('الإسناد يحتاج صلاحية «إسناد المحادثات».', 'Assigning needs the "Assign conversations" permission.')}</span></p>}
      </section>
      <section className="eng-card" aria-labelledby="eng-post-card">
        <h2 id="eng-post-card" className="eng-card__title">{isMessage ? text('من أين جاء', 'Where it came from') : text('المنشور', 'The post')}</h2>
        <dl className="eng-facts">
          <div><dt>{text('المشروع', 'Project')}</dt><dd>{t.project?.name ?? '—'}</dd></div>
          {t.campaign && <div><dt>{text('الحملة', 'Campaign')}</dt><dd><Link className="eng-link" to={`/m/campaigns/${t.campaign.id}`}>{t.campaign.name}</Link></dd></div>}
          {t.content && <div><dt>{text('المحتوى', 'Content')}</dt><dd><Link className="eng-link" to={`/m/content/${t.content.id}`}>{t.content.title}</Link></dd></div>}
          {t.post_url && <div><dt>{text('في المنصة', 'On the platform')}</dt><dd><a className="eng-link" href={t.post_url} target="_blank" rel="noopener noreferrer">{text('فتح المنشور', 'Open the post')} <ExternalLink size={16} aria-hidden="true" /></a></dd></div>}
        </dl>
      </section>
      <section className="eng-card" aria-labelledby="eng-opinion">
        <h2 id="eng-opinion" className="eng-card__title">{text('الرأي', 'Opinion')}</h2>
        <div className="eng-chips">
          <StatusChip tone={sentimentTone(t.sentiment)}>{text(...SENTIMENT[t.sentiment ?? 'unread'])}</StatusChip>
          {t.buying_signal && <StatusChip tone="success">{text('اهتمام بالشراء', 'Buying interest')}</StatusChip>}
          {(t.topics ?? []).map((topic) => <StatusChip key={topic} tone="sand">{topicWord(topic, language)}</StatusChip>)}
        </div>
        {!t.sentiment && <p className="eng-reason">{me.data.settings.analysis_enabled
          ? text('لم يُقرأ بعد. تُقرأ الآراء من صفحة تحليل الآراء، ويمكنك تصحيح أي قراءة من التعليق نفسه.', 'Not read yet. Opinions are read from the opinion analysis page, and any reading can be corrected on the comment itself.')
          : text('قراءة الآراء بالذكاء الاصطناعي متوقفة؛ يمكنك تسجيل الرأي يدويًا من التعليق نفسه.', 'Reading opinions with AI is off; you can record the opinion by hand on the comment itself.')}</p>}
      </section>
    </>
  );

  return (
    <div className="mw-page eng-page">
      <MarketingPageHead title={title} back={backButton} kind={text('محادثة', 'Conversation')} tags={tags}
        secondary={{ label: t.status === 'done' ? text('إعادة فتحها', 'Open again') : text('إنهاء المحادثة', 'Mark done'), onClick: () => void setStatus(t.status === 'done' ? 'open' : 'done'), disabledReason: closeReason }}
        menu={menu} refresh={{ onClick: () => void thread.reload(), busy: thread.loading }} />
      <RecordLayout main={conversation} side={side} />
      {labelling && <LabelSheet item={labelling} topics={me.data.topics} onClose={() => setLabelling(null)}
        onSave={async (r) => { await api.label(labelling.id, r.sentiment, r.topics, r.buying, r.question); setLabelling(null); await thread.reload(); }} />}
      {toSales && <SendToSalesSheet thread={t} onClose={() => setToSales(false)}
        onSent={async () => { setToSales(false); await thread.reload(); }} />}
    </div>
  );
}

function Item({ item, t, ar, canLabel, hideBlocked, hiding, onLabel, onHide, onResend, canResend }: {
  item: ThreadItem; t: ThreadDetail; ar: boolean; canLabel: boolean; hideBlocked: boolean; hiding: boolean;
  onLabel: () => void; onHide: () => void; onResend: (body: string) => void; canResend: boolean;
}) {
  const text = (a: string, e: string) => (ar ? a : e);
  const language = ar ? 'ar' : 'en';
  const out = item.direction === 'out';
  const who = out ? (personName(item.sent_by, language) || item.author_name || t.account?.name || text('الحساب', 'The account')) : (item.author_name || t.person_name || text('الشخص', 'The person'));
  const hideReason = hideBlocked ? text('غير متاح الآن؛ السبب أعلى المحادثة.', 'Not possible now; the reason is above the conversation.')
    : item.hide_state === 'queued' ? text('ما زال التغيير السابق يُرسل.', 'The last change is still being sent.') : undefined;
  return (
    <li className={`eng-item eng-item--${out ? 'out' : 'in'}`}>
      <div className="eng-item__head">
        <strong><bdi>{who}</bdi></strong>
        <span className="eng-item__when">{whenText(item.sent_at, language)}</span>
        {item.hidden && <StatusChip tone="quiet">{text('مخفي في المنصة', 'Hidden on the platform')}</StatusChip>}
      </div>
      <p className="eng-item__body"><bdi>{item.body ?? text('(لم تُرسل المنصة نص هذا التعليق)', '(The platform did not send this comment\'s text)')}</bdi></p>
      {out && item.send_state === 'queued' && <p className="eng-reason" role="status">{text('يُرسل الآن…', 'Sending…')}</p>}
      {out && item.send_state === 'failed' && <div className="eng-item__problem" role="alert">
        <StatusChip tone="danger">{text('لم يُرسل', 'Not sent')}</StatusChip>
        <span>{text(...sendFailText(item.send_error))}</span>
        {item.body && resendable(item.send_error) && <Button tone="secondary" disabledReason={canResend ? undefined : text('لا يمكن الرد من هنا الآن؛ السبب تحت مربع الرد.', 'Replying is not possible from here now; the reason is under the reply box.')} onClick={() => onResend(item.body!)}>{text('إعادة الإرسال', 'Send again')}</Button>}
      </div>}
      {out && item.send_state === 'unclear' && <p className="eng-reason">{text('لم تؤكد المنصة وصول هذا الرد. افتح المنشور في المنصة للتأكد قبل إعادة الإرسال، حتى لا يظهر مرتين.',
        'The platform did not confirm this reply. Open the post on the platform to check before sending again, so it does not show twice.')}</p>}
      {item.hide_state === 'failed' && <p className="eng-reason" role="alert">{text(...hideFailText(item.hide_error))}</p>}
      {!out && <div className="eng-item__foot">
        <span className="eng-chips">
          {item.sentiment ? <StatusChip tone={sentimentTone(item.sentiment)}>{text(...SENTIMENT[item.sentiment])}</StatusChip> : null}
          {item.is_question && <StatusChip tone="sand">{text('سؤال', 'Question')}</StatusChip>}
          {item.buying_signal && <StatusChip tone="success">{text('اهتمام بالشراء', 'Buying interest')}</StatusChip>}
          {(item.topics ?? []).map((topic) => <StatusChip key={topic} tone="sand">{topicWord(topic, language)}</StatusChip>)}
          {item.read_by && <span className="eng-item__who">{item.read_by === 'ai' ? text('قرأه الذكاء الاصطناعي', 'Read by AI') : text('قرأه شخص', 'Read by a person')}</span>}
        </span>
        <span className="eng-item__actions">
          {canLabel && <Button tone="quiet" onClick={onLabel}>{item.read_by ? text('تصحيح القراءة', 'Correct the reading') : text('تسجيل الرأي', 'Record the opinion')}</Button>}
          {t.kind === 'comment' && <span className="eng-item__action">
            <Button tone="quiet" busy={hiding} disabledReason={hideReason} onClick={onHide}>{item.hidden ? text('إظهار التعليق', 'Show the comment') : text('إخفاء التعليق', 'Hide the comment')}</Button>
          </span>}
        </span>
      </div>}
    </li>
  );
}
