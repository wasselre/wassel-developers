/**
 * A WhatsApp message as the customer sees it, for the screen of a DevicePreview: the approved template (header, text with
 * its sample values, footer, buttons), then the customer's reply and our answer when the page gives them. Everything said
 * comes from the page. The messages are read by a screen reader and scroll when long; the app drawn around them is not.
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ShownDevice } from './DevicePreview';
import { LAPTOP, PHONE } from './deviceScreens/parts';
import { useScale } from './deviceScreens/scale';
import { whatsappScreen, type ChatLine, type WhatsAppMessage } from './deviceScreens/whatsapp';
import { useStandardLanguage } from './language';
import './PostPreview.css';
import './deviceScreens/whatsapp.css';

export type { ChatLine, WhatsAppButton, WhatsAppMessage } from './deviceScreens/whatsapp';

export interface WhatsAppPreviewProps {
  /** `nameApproved` draws the tick: pass it only when Meta approved the name. */
  business: { name: string; avatarUrl?: string; nameApproved?: boolean; /** Under the name, instead of «Business account»: the line's number, its state. */ under?: ReactNode };
  message?: WhatsAppMessage;
  /** A conversation the page holds, instead of `message`. */
  lines?: readonly ChatLine[];
  /** The small pill above the conversation. */
  day?: string;
  /** The messages must be read here: they keep 14 px however small the phone. */
  readable?: boolean;
  /** New lines arrive while the person watches: names the conversation as a live log and keeps its end in view. */
  log?: string;
  /** The sample value of {{1}}, {{2}} …, in order. A value still missing stays marked as {{n}}. */
  samples?: readonly string[];
  /** The customer's answer and ours, when the page shows a conversation. */
  reply?: string;
  answer?: string;
  /** The chat's language, usually the template's own; default the app's. */
  language?: 'ar' | 'en';
  /** Said in the bubble while nothing is written yet. */
  emptyText?: string;
}

/** The text with its sample values in place. */
export const withSamples = (text: string, samples: readonly string[] = []) => text.replace(/\{\{\s*(\d+)\s*\}\}/g, (mark, n: string) => samples[Number(n) - 1]?.trim() || mark);

export function WhatsAppPreview({ business, message, lines, day, readable, log, samples, reply, answer, language, emptyText }: WhatsAppPreviewProps) {
  const app = useStandardLanguage(), ar = (language ?? app) === 'ar', view = useContext(ShownDevice), canvas = view === 'phone' ? PHONE : LAPTOP;
  const ref = useScale(canvas.width);
  const thread = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const node = thread.current;
    if (!node) return;
    setScrolls(node.scrollHeight > node.clientHeight + 1);
    if (log) node.scrollTop = node.scrollHeight;
  }, [message, lines, log, reply, answer, view, samples]);
  const filled = message && { ...message, body: withSamples(message.body, samples) };
  return (
    <article ref={ref} className="standard-post currency-letters" data-kind="whatsapp" data-view={view} dir={ar ? 'rtl' : 'ltr'}>
      <div className="standard-post__drawn" style={{ width: canvas.width, height: canvas.height }}>
        {whatsappScreen({ ar, view, name: business.name, avatarUrl: business.avatarUrl, approvedName: Boolean(business.nameApproved), under: business.under, message: filled, lines, day, readable, reply, answer, emptyText: emptyText ?? (ar ? 'نص الرسالة يظهر هنا.' : 'The message text shows here.') },
          (messages) => <div ref={thread} className="chat-thread" role={log ? 'log' : 'group'} aria-label={log ?? (ar ? 'الرسائل' : 'Messages')} tabIndex={scrolls ? 0 : undefined}>{messages}</div>)}
      </div>
    </article>
  );
}
