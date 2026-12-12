/**
 * A WhatsApp line drawn as a small phone (Saad, 12 Dec 2026), after 21st.dev's «Great UI Mobile Mockup»
 * (https://21st.dev/@saurabh-2607/components/great-ui-mobile-mockup), rebuilt from the standard tokens only: the dark
 * shade band (B1.8) for the frame and the chat header, cream for the chat, white and sand bubbles, copper for the
 * icon. No WhatsApp brand colours. It shows only what the app knows about the line (P13.S6.2): its name, its number,
 * where it stands, and the messages the page gives it; it is a picture of the line, so its parts are not controls.
 */
import type { ReactNode } from 'react';
import { BadgeCheck, MessageCircle } from 'lucide-react';
import './whatsappLines.css';

export interface PhoneBubble { key: string; from: 'in' | 'out'; children: ReactNode }

export default function WhatsAppLinePhone({ ar, name, phone, status, verified = false, day, bubbles, label }: {
  ar: boolean;
  /** The line's name as its chat header shows it. */
  name: string;
  phone?: string | null;
  /** Where the line stands, under its name («يعمل»، «بانتظار الربط»); empty where the card says it already (P13.S2.2). */
  status: string;
  /** Meta has approved the business name: a tick beside it. */
  verified?: boolean;
  /** The quiet pill above the messages («الخطوة التالية»). */
  day?: string;
  bubbles: PhoneBubble[];
  /** What the picture shows, for screen readers. */
  label: string;
}) {
  return <figure className="wa-phone" aria-label={label} dir={ar ? 'rtl' : 'ltr'}>
    <div className="wa-phone__frame">
      <div className="wa-phone__notch" aria-hidden="true" />
      <div className="wa-phone__bar">
        <span className="wa-phone__avatar" aria-hidden="true"><MessageCircle /></span>
        <span className="wa-phone__who">
          <span className="wa-phone__name"><span>{name}</span>{verified && <BadgeCheck aria-label={ar ? 'اسم معتمد' : 'Approved name'} />}</span>
          {(phone || status) && <span className="wa-phone__status">{phone && <bdi dir="ltr">{phone}</bdi>}{phone && status ? ' · ' : null}{status}</span>}
        </span>
      </div>
      <div className="wa-phone__chat">
        {day && <span className="wa-phone__day">{day}</span>}
        {bubbles.map((bubble) => <div key={bubble.key} className={`wa-phone__bubble wa-phone__bubble--${bubble.from}`}>{bubble.children}</div>)}
      </div>
      <div className="wa-phone__input" aria-hidden="true"><span>{ar ? 'رسالة' : 'Message'}</span></div>
    </div>
  </figure>;
}
