import { useEffect, useRef, useState } from 'react';
import { BellOff } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useHas } from '@/lib/access/useAccess';
import { loadStopEntry, startAutomaticMessages, type StopEntry } from '@/lib/whatsappCloud/stopList';
import { whenText } from './chatFormat';
import { failureWords } from './failureWords';

const TEXT = {
  ar: {
    stopped: 'أوقف العميل الرسائل التلقائية',
    undo: 'تراجع',
    title: 'إعادة الرسائل التلقائية؟',
    consequence: 'فقط إذا كان العميل يريدها وأُوقفت بالخطأ. يُحفظ اسمك والوقت.',
    action: 'إعادة الرسائل التلقائية',
    still: 'لم يتغيّر شيء: ما زالت الرسائل التلقائية متوقفة. أعد المحاولة.',
  },
  en: {
    stopped: 'Customer stopped automatic messages',
    undo: 'Undo',
    title: 'Start automatic messages again?',
    consequence: 'Only if the customer wants them and they were stopped by mistake. Your name and the time are kept.',
    action: 'Start automatic messages',
    still: 'Nothing changed: automatic messages are still stopped. Try again.',
  },
} as const;

/**
 * One quiet line above the message box when this customer is on the stop list: every automatic message has ended,
 * since when, and «Undo» for a mistake (Saad, 13 Dec 2026). Writing to the customer by hand still works, so nothing
 * here touches the message box. Render it with `key={chatWid}`.
 * @param newest changes whenever the conversation moves; the list is read again then, with no polling of its own.
 */
export default function StopLine({ chatWid, newest }: { chatWid: string; newest: string | null }) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const canUndo = useHas('sales', 'conversations.send');
  const [entry, setEntry] = useState<StopEntry | null>(null);
  const [asking, setAsking] = useState(false);
  // Only the latest read counts: one that started before an undo must not bring the line back.
  const read = useRef(0);

  useEffect(() => {
    const turn = ++read.current;
    void loadStopEntry(chatWid)
      .then((row) => { if (read.current === turn) setEntry(row); })
      .catch((err: unknown) => console.error('[stop-line] stop list:', err));
    return () => { read.current += 1; };
  }, [chatWid, newest]);

  const undo = async () => {
    let back: boolean;
    try {
      // Not taken off by this press: a colleague may have done it first, so the list itself decides.
      back = (await startAutomaticMessages(chatWid)) || (await loadStopEntry(chatWid)) === null;
    } catch (err) {
      throw new UserFacingError(failureWords(err, isAr));
    }
    if (!back) throw new UserFacingError(t.still);
    read.current += 1;
    setEntry(null);
  };

  return (
    <>
      {entry && (
        <div className="chats-stop-line" data-stop-line>
          <div className="chats-stop-line__row">
            <BellOff className="chats-stop-line__icon" aria-hidden="true" />
            <p className="chats-stop-line__text">
              {t.stopped} <span aria-hidden="true">·</span> <bdi>{whenText(entry.opted_out_at, language)}</bdi>
            </p>
            {canUndo && <Button tone="quiet" onClick={() => setAsking(true)} aria-haspopup="dialog">{t.undo}</Button>}
          </div>
        </div>
      )}
      {/* Outside the line, so the window closes by itself after the line has gone. */}
      <ConfirmAction
        open={asking}
        onClose={() => setAsking(false)}
        title={t.title}
        consequence={t.consequence}
        actionLabel={t.action}
        onConfirm={undo}
      />
    </>
  );
}
