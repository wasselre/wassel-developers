/**
 * A WhatsApp line on the shared phone (Saad, 13 Dec 2026, in place of the brown one of the 12th). It shows only what the
 * app knows about the line (P13.S6.2): its name, its number, where it stands, and the messages the page gives it. The
 * messages say things the person needs, so they keep the app's reading size (`readable`).
 */
import type { ReactNode } from 'react';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { WhatsAppPreview } from '@/components/ui/standard/WhatsAppPreview';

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
  return (
    <DevicePreview label={label} caption={null} size="small" className="wa-phone">
      <WhatsAppPreview readable language={ar ? 'ar' : 'en'} day={day} lines={bubbles.map((bubble) => ({ key: bubble.key, side: bubble.from, content: bubble.children }))}
        business={{ name, nameApproved: verified, under: phone || status ? <>{phone && <bdi dir="ltr">{phone}</bdi>}{phone && status ? ' · ' : null}{status}</> : undefined }} />
    </DevicePreview>
  );
}
