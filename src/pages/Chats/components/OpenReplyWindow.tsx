import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BellOff, ChevronUp, Copy, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { LoadingShapes } from '@/components/ui/standard/States';
import { markReplyRead, mergeMessages, openReplyAccess, openReplyMessages, sendOpenReply, textStillGoes, type OpenReply } from '@/lib/levelZero/openReply';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { lineDownSendError, restrictionSendError } from '@/lib/whatsappLine/labels';
import type { ChatMessage } from '@/types';
import { useLinkedTo } from '@/lib/appSales/linkedPeople';
import { LinkedPersonNote } from '@/pages/Sales/components/LinkedPersonNote';
import { loadDraftText, saveDraftText } from '../lib/drafts';
import { clockTime, dayLabel, riyadhDay } from './chatFormat';
import { failureWords } from './failureWords';
import MessageBubble from './MessageBubble';
import './chats.css';
import './openReply.css';

const REFRESH_MS = 5000;

const TEXT = {
  ar: {
    title: 'الرد على العميل',
    with: (name: string) => `هذا العميل لدى ${name}.`,
    rest: (name: string) => `لإرسال ملف أو مشروع، اطلب ذلك من ${name}.`,
    stopped: 'أوقف العميل الرسائل التلقائية. يمكنك الرد عليه بنفسك.',
    until: (time: string) => `يمكنك إكمال ردّك حتى ${time}.`,
    thread: 'رسائل المحادثة',
    loading: 'جارٍ تحميل الرسائل…',
    loadFailed: 'تعذّر تحميل الرسائل.',
    older: 'تحميل الرسائل الأقدم',
    box: 'ردّك',
    send: 'إرسال الرد',
    close: 'إغلاق',
    empty: 'اكتب ردّك أولاً',
    noRight: 'لا تملك صلاحية إرسال رسائل واتساب.',
    dayOver: (name: string | null) => `مرّت 24 ساعة على آخر رسالة من العميل، وواتساب لا يقبل نصاً هنا بعدها.${name ? ` اطلب من ${name} إرسال قالب معتمد.` : ''}`,
    dayOverShort: 'واتساب لا يقبل نصاً الآن',
    timeOver: 'انتهت الدقائق الثلاثون بعد ردّك، فأُغلقت المحادثة.',
    over: 'لم يعد هذا الرد لك: أُغلق، أو انتقل إلى زميل.',
    kept: 'لم يُرسل النص أدناه. انسخه إن احتاجه زميلك.',
    overShort: 'لم يعد هذا الرد لك',
    copy: 'نسخ النص',
    copied: 'نُسخ النص',
    notSent: 'لم يُرسل ردّك، وما زال نصه هنا.',
  },
  en: {
    title: 'Answer the customer',
    with: (name: string) => `This client is with ${name}.`,
    rest: (name: string) => `To send a file or a project, ask ${name}.`,
    stopped: 'The customer stopped automatic messages. You can still answer yourself.',
    until: (time: string) => `You can finish your answer until ${time}.`,
    thread: 'Conversation messages',
    loading: 'Loading messages…',
    loadFailed: 'The messages could not be loaded.',
    older: 'Load older messages',
    box: 'Your answer',
    send: 'Send the answer',
    close: 'Close',
    empty: 'Write your answer first',
    noRight: 'You do not have permission to send WhatsApp messages.',
    dayOver: (name: string | null) => `The customer's last message is more than 24 hours old, and WhatsApp takes no text here after that.${name ? ` Ask ${name} to send an approved template.` : ''}`,
    dayOverShort: 'WhatsApp takes no text now',
    timeOver: 'The 30 minutes after your answer are over, so the conversation closed.',
    over: 'This answer is no longer yours: it was closed, or given to a colleague.',
    kept: 'The text below was not sent. Copy it if your colleague needs it.',
    overShort: 'This answer is no longer yours',
    copy: 'Copy the text',
    copied: 'Text copied',
    notSent: 'Your answer was not sent. Its text is still here.',
  },
} as const;

/** Reactions belong on the message they were placed on, as in the full conversation. */
function arrange(messages: ChatMessage[], language: 'ar' | 'en') {
  const reactions = new Map<string, ChatMessage[]>();
  const days: Array<{ key: string; label: string; messages: ChatMessage[] }> = [];
  for (const m of messages) {
    if (m.kind === 'reaction') {
      if (m.quoted?.wid) reactions.set(m.quoted.wid, [...(reactions.get(m.quoted.wid) ?? []), m]);
      continue;
    }
    const key = riyadhDay(m.date);
    if (days[days.length - 1]?.key !== key) days.push({ key, label: dayLabel(key, language), messages: [] });
    days[days.length - 1]!.messages.push(m);
  }
  return { days, reactions };
}

/**
 * One customer's conversation for somebody who was only given the reply (owner, 13 Dec 2026): they read it, answer with
 * text on the line the customer wrote to, and see whose client it is. Everything else of the conversation stays with the
 * client's owner, so there is no status, link, tag, file or template here. When the reply stops being theirs the messages
 * go, and what they typed stays until they close the window.
 */
export default function OpenReplyWindow({ chatId, reply, onClose }: { chatId: string; reply: OpenReply; onClose: () => void }) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const phone = useNarrowScreen();
  const owner = (isAr ? reply.owner_name_ar : reply.owner_name_en) || null;
  // Nobody's client: perhaps a person linked to one.
  const linkedTo = useLinkedTo(reply.phone, !owner).filter((person) => !person.has_profile);

  const draftKey = `reply:${reply.reply_id}`;
  const [text, setText] = useState(() => loadDraftText(draftKey));
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [facts, setFacts] = useState<{ stopped_at: string | null; last_in_at: string | null; until: string | null } | null>(null);
  const [older, setOlder] = useState<'none' | 'more' | 'busy'>('none');
  const [loadFailure, setLoadFailure] = useState(0);
  const [sendFailure, setSendFailure] = useState<{ attempt: number; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [ended, setEnded] = useState<'time' | 'given' | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const alive = useRef(true);
  const untilRef = useRef<string | null>(reply.until);
  const firstRead = useRef(true);
  const end = useCallback(() => {
    if (!alive.current) return;
    setEnded(untilRef.current && Date.now() >= Date.parse(untilRef.current) - 1000 ? 'time' : 'given');
    setMessages([]);
  }, []);

  const read = useCallback(async () => {
    const answer = await openReplyMessages(chatId);
    if (!alive.current) return;
    if (answer.access === 'none') { end(); return; }
    untilRef.current = answer.until;
    setNow(Date.now());
    setFacts({ stopped_at: answer.stopped_at, last_in_at: answer.last_in_at, until: answer.until });
    setMessages((shown) => mergeMessages(shown ?? [], answer.messages));
    if (firstRead.current) { firstRead.current = false; setOlder(answer.has_more ? 'more' : 'none'); }
    setLoadFailure(0);
  }, [chatId, end]);

  useEffect(() => {
    alive.current = true;
    if (ended) return () => { alive.current = false; };
    let timer = 0;
    const turn = async () => {
      try { await read(); } catch (err) {
        console.error('[open-reply] reading the conversation failed:', err);
        if (alive.current) setLoadFailure((n) => n + 1);
      }
      if (alive.current) timer = window.setTimeout(() => void turn(), REFRESH_MS);
    };
    void turn();
    return () => { alive.current = false; window.clearTimeout(timer); };
  }, [read, ended]);

  useEffect(() => { markReplyRead(reply); }, [reply]);

  // The newest message stays in view, unless the person scrolled up to read older ones.
  // Held as state: the window draws its content a moment after this component, so a plain ref would be empty in the effect.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const last = useRef({ top: 0, height: 0 });
  useEffect(() => {
    const content = scroller?.firstElementChild;
    if (!scroller || !content) return;
    // A picture grows its bubble after it is drawn, so the content's own height is watched, not the list of messages.
    const keep = new ResizeObserver(() => { if (pinned.current) scroller.scrollTop = scroller.scrollHeight; });
    keep.observe(content);
    return () => keep.disconnect();
  }, [scroller]);

  const loadOlder = async () => {
    const first = messages?.[0];
    const box = scroller;
    if (!first || older !== 'more') return;
    setOlder('busy');
    pinned.current = false;
    const fromBottom = box ? box.scrollHeight - box.scrollTop : 0;
    try {
      const answer = await openReplyMessages(chatId, first);
      if (!alive.current) return;
      if (answer.access === 'none') { end(); return; }
      setMessages((shown) => mergeMessages(shown ?? [], answer.messages));
      setOlder(answer.has_more ? 'more' : 'none');
      requestAnimationFrame(() => { if (box) box.scrollTop = box.scrollHeight - fromBottom; });
    } catch (err) {
      console.error('[open-reply] older messages failed:', err);
      if (alive.current) { setOlder('more'); setLoadFailure((n) => n + 1); }
    }
  };

  const write = (value: string) => { setText(value); saveDraftText(draftKey, value); };
  // The same text keeps its key until it has gone, so a retry after a lost answer never reaches the customer twice.
  const attempt = useRef<{ text: string; reference: string } | null>(null);
  const body = text.trim();
  const goes = textStillGoes(reply, facts?.last_in_at ?? null, now);
  const blocked = ended ? t.overShort : !reply.can_send ? t.noRight : facts && !goes ? t.dayOverShort : !body ? t.empty : undefined;

  const send = async () => {
    if (blocked || sending) return;
    if (attempt.current?.text !== body) attempt.current = { text: body, reference: crypto.randomUUID() };
    setSending(true);
    setSendFailure(null);
    try {
      await sendOpenReply(reply, body, attempt.current.reference);
      attempt.current = null;
      if (!alive.current) return;
      write('');
      pinned.current = true;
      await read().catch((err: unknown) => console.error('[open-reply] reading after the answer failed:', err));
    } catch (err) {
      console.error('[open-reply] the answer was not sent:', err);
      // Refused because the reply moved on while they were writing: the window says that, not "refused".
      const access = await openReplyAccess(chatId).catch(() => null);
      if (!alive.current) return;
      if (access && access.access !== 'open_reply') { end(); return; }
      const why = lineDownSendError(err, isAr) ?? restrictionSendError(err, isAr) ?? `${t.notSent} ${failureWords(err, isAr)}`;
      setSendFailure((before) => ({ attempt: (before?.attempt ?? 0) + 1, message: why }));
    } finally {
      if (alive.current) setSending(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };

  const { days, reactions } = useMemo(() => arrange(messages ?? [], language), [messages, language]);
  const limit = facts?.until ?? null;

  return (
    <Overlay
      open
      onClose={onClose}
      title={`${t.title} · \u2066${formatPhone(reply.phone).replace(/ /g, '\u00a0')}\u2069`}
      phonePresentation="full-screen"
      closeBlocked={sending}
      primary={{ label: t.send, onClick: send, busy: sending, disabledReason: blocked }}
      secondary={{ label: t.close, onClick: onClose }}
    >
      <div className="open-reply" data-ended={ended ?? undefined}>
        {!ended && (owner || facts?.stopped_at) && (
          <div className="open-reply__facts">
            {owner && <p><UserRound aria-hidden="true" /><span><strong>{t.with(owner)}</strong> {t.rest(owner)}</span></p>}
            {facts?.stopped_at && <p><BellOff aria-hidden="true" /><span>{t.stopped}</span></p>}
          </div>
        )}
        {!ended && <LinkedPersonNote people={linkedTo} />}
        {ended && (
          <p className="open-reply__over" role="alert">
            <strong>{ended === 'time' ? t.timeOver : t.over}</strong>{body ? ` ${t.kept}` : ''}
          </p>
        )}
        {!ended && (
          <div
            ref={setScroller}
            className="open-reply__thread"
            role="log"
            aria-label={t.thread}
            tabIndex={0}
            onScroll={(event) => {
              // Only the person scrolling up lets go of the newest message; content that grew or shrank moves the place too.
              const box = event.currentTarget;
              if (box.scrollHeight - box.scrollTop - box.clientHeight < 40) pinned.current = true;
              else if (box.scrollTop < last.current.top && box.scrollHeight === last.current.height) pinned.current = false;
              last.current = { top: box.scrollTop, height: box.scrollHeight };
            }}
          >
            <div className="open-reply__content">
            {loadFailure > 0 && (
              <FailureBanner placement="in-place" message={t.loadFailed} attempt={loadFailure} onRetry={read} />
            )}
            {messages === null && loadFailure === 0 && <LoadingShapes variant="list" rows={3} label={t.loading} />}
            {older !== 'none' && (
              <div className="open-reply__older"><Button tone="secondary" icon={<ChevronUp aria-hidden="true" />} busy={older === 'busy'} onClick={loadOlder}>{t.older}</Button></div>
            )}
            {days.map((day) => (
              <div key={day.key} className="chats-thread__day">
                <div className="chats-day-row"><span className="chats-day">{day.label}</span></div>
                {day.messages.map((m) => <MessageBubble key={m.id} message={m} isAr={isAr} reactions={reactions.get(m.id)} />)}
              </div>
            ))}
            </div>
          </div>
        )}
        {sendFailure && <FailureBanner message={sendFailure.message} attempt={sendFailure.attempt} onRetry={send} onClose={() => setSendFailure(null)} />}
        {!ended && facts && !goes && <p className="open-reply__over">{t.dayOver(owner)}</p>}
        {(!ended || body) && (
          <TextField
            label={t.box}
            value={text}
            onChange={write}
            textarea
            rows={phone ? 2 : 3}
            readOnly={ended !== null}
            maxLength={4000}
            hint={limit && !ended ? <Num>{t.until(clockTime(limit, language))}</Num> : undefined}
          />
        )}
        {ended && body && (
          <div className="open-reply__copy">
            <Button tone="secondary" icon={<Copy aria-hidden="true" />} onClick={copy}>{copied ? t.copied : t.copy}</Button>
          </div>
        )}
      </div>
    </Overlay>
  );
}
