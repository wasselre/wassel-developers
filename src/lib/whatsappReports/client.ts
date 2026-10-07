import { supabase } from '@/lib/supabase';
import type { EvidencePage, Report, ReportApi } from './types';

function database() { if (!supabase) throw new Error('REPORT_UNAVAILABLE'); return supabase; }
function failure(error: { code?: string } | null) {
  if (error?.code === 'PGRST202' || error?.code === '42883') return new Error('REPORT_NOT_INSTALLED');
  return new Error('REPORT_UNAVAILABLE');
}
/** Caller JWT + existing mirror RLS; no provider requests or privileged key. */
export const reportApi: ReportApi = {
  async report(query, signal) {
    const { data, error } = await database().rpc('alkhoyool_whatsapp_insights', { p_from: query.from, p_to: query.to }).abortSignal(signal);
    if (error) throw failure(error);
    if (!data || !data.clients || !data.history || !data.requests) throw new Error('REPORT_UNAVAILABLE');
    return data as Report;
  },
  async evidence(query, filter, offset, signal) {
    const { data, error } = await database().rpc('alkhoyool_whatsapp_insight_evidence', { p_from: query.from, p_to: query.to, p_filter: filter, p_offset: offset }).abortSignal(signal);
    if (error) throw failure(error);
    if (!data || !Array.isArray(data.rows)) throw new Error('REPORT_UNAVAILABLE');
    return data as EvidencePage;
  },
};
