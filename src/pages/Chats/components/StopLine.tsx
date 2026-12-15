import { useCallback, useEffect, useRef, useState } from 'react';
import { BellOff, MegaphoneOff, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { standardText, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useHas } from '@/lib/access/useAccess';
import { loadFlowSkip, loadMarketingOff, loadStopEntry, startAutomaticMessages, startMarketingMessages, type FlowSkipEntry, type MarketingOffEntry, type StopEntry } from '@/lib/whatsappCloud/stopList';
import { whenText } from './chatFormat';
import { failureWords } from './failureWords';
import MarketingConsent from './MarketingConsent';

const TEXT = {
  ar: {
    stopped: 'أوقف العميل الرسائل التلقائية',
    stoppedByPerson: 'الرسائل التلقائية متوقفة',
    undo: 'تراجع',
    title: 'إعادة الرسائل التلقائية؟',
    consequence: 'فقط إذا كان العميل يريدها وأُوقفت بالخطأ. يُحفظ اسمك والوقت.',
    action: 'إعادة الرسائل التلقائية',
    still: 'لم يتغيّر شيء: ما زالت الرسائل التلقائية متوقفة. أعد المحاولة.',
    marketingOff: 'أوقف العميل الرسائل التسويقية من واتساب',
    marketingUndo: 'تفعيل التسويق',
    marketingTitle: 'إعادة الرسائل التسويقية؟',
    marketingConsequence: 'فقط إذا أعاد العميل تفعيلها في واتساب أو طلبها منك. إن بقيت موقوفة لدى واتساب يُسجَّل ذلك من جديد مع أول رسالة تسويقية. يُحفظ اسمك والوقت.',
    marketingAction: 'إعادة الرسائل التسويقية',
    marketingStill: 'لم يتغيّر شيء: ما زالت الرسائل التسويقية متوقفة. أعد المحاولة.',
    // The flow's name keeps its own direction (<bdi>): a Latin name or one ending in a digit must not move the words around it.
    flowSkipped: (name: string) => (name ? <>لم يُرسل المسار الآلي «<bdi>{name}</bdi>» رسالة تسويقية لعدم وجود موافقة مسجّلة</> : 'لم يُرسل مسار آلي رسالة تسويقية لعدم وجود موافقة مسجّلة'),
    recordConsent: 'تسجيل الموافقة',
    viewConsent: 'عرض الموافقة',
  },
  en: {
    stopped: 'Customer stopped automatic messages',
    stoppedByPerson: 'Automatic messages stopped',
    undo: 'Undo',
    title: 'Start automatic messages again?',
    consequence: 'Only if the customer wants them and they were stopped by mistake. Your name and the time are kept.',
    action: 'Start automatic messages',
    still: 'Nothing changed: automatic messages are still stopped. Try again.',
    marketingOff: 'Customer turned off marketing messages in WhatsApp',
    marketingUndo: 'Turn marketing on',
    marketingTitle: 'Send marketing messages again?',
    marketingConsequence: 'Only if the customer turned them back on in WhatsApp or asked you for them. If they are still off at WhatsApp, that is recorded again with the first marketing message. Your name and the time are kept.',
    marketingAction: 'Send marketing again',
    marketingStill: 'Nothing changed: marketing messages are still off. Try again.',
    flowSkipped: (name: string) => (name ? <>Flow “<bdi>{name}</bdi>” did not send a marketing message: no recorded consent</> : 'A flow did not send a marketing message: no recorded consent'),
    recordConsent: 'Record consent',
    viewConsent: 'View consent',
  },
} as const;

/** The server saves a customer's «stop» just after the message itself, so the list is read once more this much later. */
const AFTER_MESSAGE_MS = 3000;

/**
 * One quiet line above the message box when this customer is on the stop list: every automatic message has ended,
 * since when, and «Undo» for a mistake (Saad, 13 Dec 2026). Writing to the customer by hand still works, so nothing
 * here touches the message box. Without a stop, the same kind of line says the customer turned off marketing messages
 * in WhatsApp (Meta's 131050; marketing broadcasts skip them), with «Turn marketing on» for when they want it again.
 * Without either, a flow's marketing step skipped for no recorded consent in the last 30 days is said the same way,
 * with the consent window for whoever holds a consent key; it goes once consent is recorded.
 * Render it with `key={chatWid}`.
 * @param newest changes whenever the conversation moves; the list is read again then, with no polling of its own.
 * @param inbound the customer's newest message; a new one is followed by one later read.
 * @param onUndone takes focus to the message box once the line, and the button that had it, are gone.
 */
export default function StopLine({ chatWid, newest, inbound, onUndone }: {
  chatWid: string;
  newest: string | null;
  inbound: string | null;
  onUndone?: () => void;
}) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const canUndo = useHas('sales', 'conversations.send');
  const [entry, setEntry] = useState<StopEntry | null>(null);
  // Marketing turned off at WhatsApp (Meta's 131050): shown only while no full stop is, which covers it.
  const [marketing, setMarketing] = useState<MarketingOffEntry | null>(null);
  // A flow's marketing step skipped for no recorded consent: shown only while neither line above is (each covers it).
  const [skip, setSkip] = useState<FlowSkipEntry | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const canConsentView = useHas('whatsapp', 'whatsapp.consent.view');
  const canConsentManage = useHas('whatsapp', 'whatsapp.consent.manage');
  const canConsentRecord = useHas('sales', 'conversations.consent_record');
  const [asking, setAsking] = useState<false | 'stop' | 'marketing'>(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);
  const runningText = standardText[language].running;
  // Only the latest read counts: one that started before an undo must not bring the line back.
  const turn = useRef(0);
  const read = useCallback(() => {
    const mine = ++turn.current;
    void loadStopEntry(chatWid)
      .then((row) => { if (turn.current === mine) setEntry(row); })
      .catch((err: unknown) => console.error('[stop-line] stop list:', err));
    void loadMarketingOff(chatWid)
      .then((row) => { if (turn.current === mine) setMarketing(row); })
      .catch((err: unknown) => console.error('[stop-line] marketing off:', err));
    void loadFlowSkip(chatWid)
      .then((row) => { if (turn.current === mine) setSkip(row); })
      .catch((err: unknown) => console.error('[stop-line] flow skip:', err));
  }, [chatWid]);

  useEffect(() => {
    read();
    return () => { turn.current += 1; };
  }, [read, newest]);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const seenInbound = useRef(inbound);
  useEffect(() => {
    if (!inbound || seenInbound.current === inbound) return;
    seenInbound.current = inbound;
    const timer = setTimeout(read, AFTER_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [read, inbound]);

  const ask = (kind: 'stop' | 'marketing') => { setFailure(null); setAsking(kind); };
  const close = () => { if (!running.current) setAsking(false); };
  const undo = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    let problem: string | null;
    try {
      // Not taken off by this press: a colleague may have done it first, so the list itself decides.
      const back = asking === 'marketing'
        ? (await startMarketingMessages(chatWid)) || (await loadMarketingOff(chatWid)) === null
        : (await startAutomaticMessages(chatWid)) || (await loadStopEntry(chatWid)) === null;
      problem = back ? null : asking === 'marketing' ? t.marketingStill : t.still;
    } catch (err) {
      problem = failureWords(err, isAr);
    }
    running.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (problem) {
      const message = problem;
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message }));
      return;
    }
    turn.current += 1;
    if (asking === 'marketing') setMarketing(null); else setEntry(null);
    setAsking(false);
    // After the window has closed and tried to give focus back to «Undo», which is gone.
    setTimeout(() => onUndone?.(), 0);
  };

  return (
    <>
      {entry && (
        <div className="chats-stop-line" data-stop-line>
          <div className="chats-stop-line__row">
            <BellOff className="chats-stop-line__icon" aria-hidden="true" />
            <p className="chats-stop-line__text">
              {entry.source === 'person' ? t.stoppedByPerson : t.stopped} <span aria-hidden="true">·</span> <bdi>{whenText(entry.opted_out_at, language)}</bdi>
            </p>
            {canUndo && <Button tone="quiet" onClick={() => ask('stop')} aria-haspopup="dialog">{t.undo}</Button>}
          </div>
        </div>
      )}
      {!entry && marketing && (
        <div className="chats-stop-line" data-stop-line="marketing">
          <div className="chats-stop-line__row">
            <MegaphoneOff className="chats-stop-line__icon" aria-hidden="true" />
            <p className="chats-stop-line__text">
              {t.marketingOff} <span aria-hidden="true">·</span> <bdi>{whenText(marketing.off_at, language)}</bdi>
            </p>
            {canUndo && <Button tone="quiet" onClick={() => ask('marketing')} aria-haspopup="dialog">{t.marketingUndo}</Button>}
          </div>
        </div>
      )}
      {!entry && !marketing && skip && (
        <div className="chats-stop-line" data-stop-line="flow-skip">
          <div className="chats-stop-line__row">
            <Workflow className="chats-stop-line__icon" aria-hidden="true" />
            <p className="chats-stop-line__text">
              {t.flowSkipped(isAr ? skip.flow_name_ar || skip.flow_name_en : skip.flow_name_en || skip.flow_name_ar)} <span aria-hidden="true">·</span> <bdi>{whenText(skip.at, language)}</bdi>
            </p>
            {(canConsentManage || canConsentRecord || canConsentView) && (
              <Button tone="quiet" onClick={() => setConsentOpen(true)} aria-haspopup="dialog">
                {canConsentManage || canConsentRecord ? t.recordConsent : t.viewConsent}
              </Button>
            )}
          </div>
        </div>
      )}
      {consentOpen && <MarketingConsent open chatWid={chatWid} onClose={() => { setConsentOpen(false); read(); }} />}
      {/* Not ConfirmAction: its red button is for what cannot be undone (P1.3), and a stop can be recorded again. */}
      <Overlay
        open={!!asking}
        onClose={close}
        title={asking === 'marketing' ? t.marketingTitle : t.title}
        closeBlocked={busy}
        closeDisabledReason={busy ? runningText : undefined}
        primary={{ label: asking === 'marketing' ? t.marketingAction : t.action, onClick: undo, busy }}
        secondary={{ label: standardText[language].cancel, onClick: close, disabledReason: busy ? runningText : undefined, initialFocus: true }}
      >
        <p className="chats-stop-line__ask">{asking === 'marketing' ? t.marketingConsequence : t.consequence}</p>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      </Overlay>
    </>
  );
}
