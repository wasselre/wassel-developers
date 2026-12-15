/** Each time the client was sent to the leasing team («تحويل لفريق التأجير», docs/shared-unit.md), for their activity. */
import { salesRpc } from '@/lib/appSales/client';
import type { RetirementMoment } from './retirements';

export interface LeasingHandoff { id: number; at: string; by: string | null; source: 'chat' | 'client' | 'assistant' | 'other'; note: string | null; reused: boolean }
export const loadLeasingHandoffs = (clientId: string) => salesRpc<LeasingHandoff[]>('app_client_leasing_handoffs', { p_client: clientId });

export { LEASING_HANDOFF_EVENT } from '@/lib/units/routeToLeasing';

/** One moment each: «حُوّل لفريق التأجير», from where, whether it went to the open request, and the note. */
export function leasingHandoffMoments(list: readonly LeasingHandoff[], language: 'ar' | 'en'): RetirementMoment[] {
  const ar = language === 'ar';
  return list.map((h) => {
    const parts = [
      h.source === 'chat' ? (ar ? 'من المحادثة' : 'From the chat') : h.source === 'assistant' ? (ar ? 'حوّله مساعد واتساب' : 'Sent by the WhatsApp assistant') : '',
      h.reused ? (ar ? 'أُضيف إلى الطلب المفتوح لدى فريق التأجير' : 'Added to the request already open with the leasing team') : '',
      h.note ? `${ar ? 'الملاحظة' : 'Note'}: ${h.note}` : '',
    ].filter(Boolean);
    return { key: `leasing-${h.id}`, at: h.at, by: h.by, title: ar ? 'حُوّل لفريق التأجير' : 'Sent to the leasing team', line: parts.join(' · ') || null };
  });
}
