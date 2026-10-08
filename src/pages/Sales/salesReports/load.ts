import { supabase } from '@/lib/supabase';
import { bulkReadBudget, readKeysetRows } from '@/lib/volumeReadiness/loading';
import type { AppRecord, AppModel } from '@/types';
import { REPORT_MODELS, type SalesData, type ReportModel } from './metrics';

// Project only reporting fields: imported source payloads, chat history, notes
// and unrelated record contents need not travel to this read-only report.
const fields = ['client_name','name','client_id','client_stage','client_status','client_sources','client_owner','is_retired','lost_reason','sales_rep','sales_representative','project_id','main_project_id','scheduled_datetime','actual_datetime','followup_status','whatsapp_state','appointment_date','appointment_status','visit_result','reservation_date','reservation_status','confirmed_at','expires_at','sold_at','agreed_price'];
export async function loadSalesData(models: AppModel[]): Promise<SalesData> {
  if (!supabase) throw new Error('Sales connection unavailable');
  const result = await Promise.all(REPORT_MODELS.map(async name => {
    const model = models.find(m => m.name === name);
    if (!model) throw new Error(`Sales model unavailable: ${name}`);
    const projection = `id,model_id,${fields.map(f => `${f}:data->${f}`).join(',')}`;
    const rows = await readKeysetRows<Record<string, unknown>>(async ({ after, through, limit }) => {
      const { data, error } = await bulkReadBudget(async () => {
        let q = supabase!.from('records').select(projection).eq('model_id', model.id).order('id').limit(limit);
        if (after) q = q.gt('id', after);
        if (through) q = q.lte('id', through);
        return await q;
      });
      if (error) throw error;
      return (data ?? []) as unknown as Record<string, unknown>[];
    }, row => String(row.id));
    return [name, rows.map(row => ({ id: String(row.id), model_id: model.id, created_at: '', updated_at: '', data: Object.fromEntries(fields.map(f => [f, row[f]])) }))] as [ReportModel, AppRecord[]];
  }));
  return Object.fromEntries(result) as SalesData;
}
