import type { AppRecord, AppModel } from '@/types';
import { REPORT_MODELS, type SalesData, type ReportModel } from './metrics';

// Project only reporting fields: imported source payloads, chat history, notes
// and unrelated record contents are not part of this read-only report.
const fields = ['client_name','name','client_id','client_stage','client_status','client_sources','client_owner','is_retired','lost_reason','lost_at','sales_rep','sales_representative','project_id','main_project_id','scheduled_datetime','actual_datetime','followup_status','whatsapp_state','appointment_date','appointment_status','visit_result','reservation_date','reservation_status','confirmed_at','expires_at','sold_at','agreed_price','correction_kind','request_credit','reservation_credit','sale_credit'];

/**
 * The report's rows from the records already in memory (2026-10-20). The report
 * is on the home page since that day, and it loaded every report record from
 * the network again on every open: 31 requests and 10.9 MB of JSON for the
 * owner (twice when the device config copy gave way to the server's models),
 * competing with the login's own reads. Every report model is in the login's
 * main wave, read under the same row security and kept current by realtime and
 * the device record cache, so these are the rows that query returned: the same
 * report fields (null when absent), in id order. Call it only once the report
 * models have landed (useModelsPending(REPORT_MODELS)).
 */
export function salesDataFromRecords(models: AppModel[], records: Record<string, AppRecord[] | undefined>): SalesData {
  return Object.fromEntries(REPORT_MODELS.map((name): [ReportModel, AppRecord[]] => {
    const model = models.find(m => m.name === name);
    if (!model) throw new Error(`Sales model unavailable: ${name}`);
    const rows = [...(records[model.id] ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return [name, rows.map(row => ({ id: row.id, model_id: model.id, created_at: '', updated_at: '', data: Object.fromEntries(fields.map(f => [f, row.data[f] ?? null])) }))];
  })) as SalesData;
}
