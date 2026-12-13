import { Button } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { sendLineName } from '@/lib/chat/sendLine';
import type { WhatsAppNumber } from '@/types';
import type { ChatLineRow } from '../lib/chatLines';

/**
 * Beside the message box of a customer who has more than one line with us: which line this answer leaves from, in the
 * switcher's words with the end of the number, and, quietly, that they wrote on another one meanwhile.
 */
export default function ChatLineName({ line, others, lines, onOpenLine }: {
  line: WhatsAppNumber;
  /** The customer's other chats with us. */
  others: ChatLineRow[];
  lines: WhatsAppNumber[];
  onOpenLine: (line: string) => void;
}) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const waiting = others.filter((row) => row.unread_count > 0);
  return (
    <div className="chats-line-name" data-chat-line={line.device_id}>
      <p className="chats-line-name__from">{isAr ? 'ترد من' : 'You answer from'} <strong>{sendLineName(line, isAr)}</strong></p>
      {waiting.map((row) => {
        const other = lines.find((d) => d.device_id === row.group);
        return other && (
          <Button key={row.group} tone="quiet" onClick={() => onOpenLine(row.group)} data-other-line={row.group}>
            <Num>{row.unread_count}</Num> {isAr ? `غير مقروءة على ${sendLineName(other, true)}` : `unread on ${sendLineName(other, false)}`}
          </Button>
        );
      })}
    </div>
  );
}
