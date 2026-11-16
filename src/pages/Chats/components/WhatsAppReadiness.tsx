import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { loadWhatsAppLines } from '@/lib/whatsappSetup/client';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';

/** What the company's sales lines amount to, in one line (UI-S7-2, BW-S7-7). */
export type ReadinessState = 'checking' | 'unknown' | 'none' | 'waiting' | 'working';

/** From the company's lines (app_whatsapp_connections, official lines included): never "pending" from a list not read. */
export function readinessOf(lines: WhatsAppDraft[] | null | 'error'): { state: ReadinessState; working: number; official: number; waiting: number } {
  if (lines === null) return { state: 'checking', working: 0, official: 0, waiting: 0 };
  if (lines === 'error') return { state: 'unknown', working: 0, official: 0, waiting: 0 };
  const sales = lines.filter((l) => l.purpose === 'sales' && l.version > 0);
  const working = sales.filter((l) => l.inbound_enabled);
  const official = working.filter((l) => l.provider === 'meta_cloud').length;
  const waiting = sales.length - working.length;
  return { state: working.length ? 'working' : sales.length ? 'waiting' : 'none', working: working.length, official, waiting };
}

function sentence(r: ReturnType<typeof readinessOf>, isAr: boolean): string {
  switch (r.state) {
    case 'checking': return isAr ? 'جارٍ التحقق من خطوط واتساب…' : 'Checking the WhatsApp lines…';
    case 'unknown': return isAr ? 'تعذّر معرفة حالة خطوط واتساب الآن. راجعها من الإعدادات ← واتساب.' : 'The WhatsApp lines could not be checked right now. See Settings → WhatsApp.';
    case 'none': return isAr ? 'لا يوجد خط واتساب للمبيعات بعد. يُضاف من الإعدادات ← واتساب ← إضافة خط.' : 'There is no sales WhatsApp line yet. Add one in Settings → WhatsApp → Add a line.';
    case 'waiting': return isAr ? 'خط المبيعات محفوظ وينتظر ربط الهاتف قبل أن يستقبل الرسائل ويرسلها.' : 'The sales line is saved and waits for its phone to be linked before it receives and sends messages.';
    default: {
      const total = isAr ? (r.working === 1 ? 'خط مبيعات واحد يعمل' : r.working === 2 ? 'خطا مبيعات يعملان' : `${r.working} خطوط مبيعات تعمل`) : `${r.working} sales ${r.working === 1 ? 'line works' : 'lines work'}`;
      const official = r.official ? (isAr ? ` (${r.official === r.working ? 'رسمي' : `منها ${r.official} رسمي`})` : ` (${r.official === r.working ? 'official' : `${r.official} official`})`) : '';
      const waiting = r.waiting ? (isAr ? `، و${r.waiting === 1 ? 'خط واحد ينتظر' : `${r.waiting} تنتظر`} الربط` : `, ${r.waiting} waiting to be linked`) : '';
      return `${total}${official}${waiting}.`;
    }
  }
}

/**
 * The company's WhatsApp lines in one line. `lines` when the page already read them; otherwise it reads them
 * itself (app_whatsapp_setup). Nothing is called "pending" until the lines were read.
 */
export default function WhatsAppReadiness({ isAr, canManage = false, lines }: { isAr: boolean; canManage?: boolean; lines?: WhatsAppDraft[] | null | 'error' }) {
  const [own, setOwn] = useState<WhatsAppDraft[] | null | 'error'>(null);
  useEffect(() => {
    if (lines !== undefined) return;
    let alive = true;
    loadWhatsAppLines().then((rows) => { if (alive) setOwn(rows); }).catch(() => { if (alive) setOwn('error'); });
    return () => { alive = false; };
  }, [lines]);
  const r = readinessOf(lines !== undefined ? lines : own);
  return <aside className="shrink-0 border-b border-sand bg-cream px-4 py-3 text-base" role="status" aria-live="polite" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <MessageCircle size={20} aria-hidden="true" className="text-copper" />
      <strong>{isAr ? 'واتساب المبيعات' : 'Sales WhatsApp'}</strong>
      <span className="text-brand-earth">{sentence(r, isAr)}</span>
      {canManage && <Link to="/settings/whatsapp" className="ms-auto text-brand-earth underline underline-offset-2">{isAr ? 'إعداد الاتصال' : 'Connection settings'}</Link>}
    </div>
  </aside>;
}
