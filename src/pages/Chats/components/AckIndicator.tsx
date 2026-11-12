import { Check, CheckCheck, Clock, AlertCircle } from 'lucide-react';
import type { ChatMessage } from '@/types';
import './chats.css';

/**
 * Outbound-only delivery tick icons. Mirrors WhatsApp's native conventions:
 *   pending   → clock
 *   sent      → one tick (gray)
 *   delivered → two ticks (gray)
 *   read      → two ticks (copper, our "blue-tick" equivalent)
 *   played    → same as read; treat voice-played as read for now
 *   failed    → red warning
 *
 * Inbound messages have no ack indicator — return null.
 */
export default function AckIndicator({ message, isAr = false }: { message: ChatMessage; isAr?: boolean }) {
  if (message.flow !== 'out') return null;
  const ack = message.ack;
  // Design standard: earth ticks, copper for read (an icon, B1.4), danger for failed (B1.6); each says its state.
  const tick = (Icon: typeof Check, tone: string, ar: string, en: string) => (
    <span className={`chats-ack chats-ack--${tone}`} role="img" aria-label={isAr ? ar : en}><Icon aria-hidden="true" /></span>
  );

  if (ack === 'failed') return tick(AlertCircle, 'failed', 'لم تُرسل', 'failed');
  if (ack === 'pending' || message.pending) return tick(Clock, 'quiet', 'قيد الإرسال', 'pending');
  if (ack === 'sent') return tick(Check, 'quiet', 'أُرسلت', 'sent');
  if (ack === 'delivered') return tick(CheckCheck, 'quiet', 'وصلت', 'delivered');
  if (ack === 'read' || ack === 'played') return tick(CheckCheck, 'read', 'قُرئت', 'read');
  return null;
}
