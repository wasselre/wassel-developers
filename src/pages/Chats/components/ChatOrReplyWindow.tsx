import { useEffect, useState } from 'react';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { openReplyAccess, type OpenReply } from '@/lib/levelZero/openReply';
import { useAppStore } from '@/stores/appStore';
import ChatThreadModal from './ChatThreadModal';
import OpenReplyWindow from './OpenReplyWindow';

/**
 * "Open the conversation", for both kinds of people: whoever sees it as a colleague gets the full conversation at once;
 * whoever was only given its reply gets the answer window. The database is asked only when the conversation is not among
 * the ones this person has loaded.
 */
export default function ChatOrReplyWindow({ recordId, line, onClose }: { recordId: string; line?: string | null; onClose: () => void }) {
  const language = useStandardLanguage();
  const known = useAppStore((s) => {
    const model = s.models.find((m) => m.name === 'chats');
    return !!model && (s.records[model.id] ?? []).some((r) => r.id === recordId);
  });
  const [answer, setAnswer] = useState<{ chat: string; reply: OpenReply | null } | null>(null);

  useEffect(() => {
    if (known) return;
    let alive = true;
    openReplyAccess(recordId, true)
      .then((access) => { if (alive) setAnswer({ chat: recordId, reply: access.access === 'open_reply' ? access : null }); })
      .catch((err: unknown) => {
        // The full conversation then opens as before and says itself what it could not load.
        console.error('[open-reply] asking for access failed:', err);
        if (alive) setAnswer({ chat: recordId, reply: null });
      });
    return () => { alive = false; };
  }, [recordId, known]);

  const mine = answer?.chat === recordId ? answer : null;
  if (mine?.reply) return <OpenReplyWindow key={recordId} chatId={recordId} reply={mine.reply} onClose={onClose} />;
  if (known || mine) return <ChatThreadModal recordId={recordId} line={line} onClose={onClose} />;
  return (
    <Overlay open onClose={onClose} title={language === 'ar' ? 'المحادثة' : 'Conversation'}>
      <LoadingShapes variant="list" rows={4} label={language === 'ar' ? 'جارٍ فتح المحادثة…' : 'Opening the conversation…'} />
    </Overlay>
  );
}
