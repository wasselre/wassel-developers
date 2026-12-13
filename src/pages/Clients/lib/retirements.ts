/** Every time a client was retired, from the change history (app_client_retirements, docs/client-retire.md). */
import { formatDate, normalizeDateValue } from '@/components/ui/standard/dates';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { salesRpc } from '@/lib/appSales/client';

export interface Retirement {
  id: number; at: string; reason: string | null; note: string | null; return_on: string | null; by: string | null;
  back_at: string | null; back_by: string | null; back_source: string | null;
}
export const loadRetirements = (clientId: string) => salesRpc<Retirement[]>('app_client_retirements', { p_client: clientId });

/** Two moments for the client's activity: retired, with the reason, and active again, with how. */
export interface RetirementMoment { key: string; at: string; by: string | null; title: string; line: string | null }
export function retirementMoments(list: readonly Retirement[], language: StandardLanguage): RetirementMoment[] {
  const ar = language === 'ar';
  return list.flatMap((r) => {
    const parts = [
      r.note ? `${ar ? 'السبب' : 'Reason'}: ${r.note}` : r.reason?.startsWith('caller_') ? (ar ? 'المتصل ليس عميلاً' : 'The caller is not a client') : '',
      r.return_on ? `${ar ? 'تاريخ الرجوع' : 'Return to them on'}: ${formatDate(normalizeDateValue(r.return_on), new Date(), language)}` : '',
    ].filter(Boolean);
    const how = r.back_source === 'return_date' ? (ar ? 'في التاريخ المتفق عليه' : 'On the agreed day')
      : r.back_source === 'whatsapp' ? (ar ? 'راسلنا العميل على واتساب' : 'The client wrote on WhatsApp')
        : r.back_source === 'call_result' ? (ar ? 'بعد مكالمة' : 'After a call')
          : r.back_by ? null : (ar ? 'راسلنا العميل' : 'The client wrote');
    return [
      { key: `retired-${r.id}`, at: r.at, by: r.by, title: ar ? 'تقاعد العميل' : 'Client retired', line: parts.join(' · ') || null },
      ...(r.back_at ? [{ key: `active-${r.id}`, at: r.back_at, by: how ? null : r.back_by, title: ar ? 'عاد العميل نشطًا' : 'Client active again', line: how }] : []),
    ];
  });
}
