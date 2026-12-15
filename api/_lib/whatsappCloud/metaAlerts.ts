/**
 * Meta's account, number and template changes (webhook fields other than messages) are kept once each and, when they
 * need someone's attention, become in-app notifications for the people who get line alerts (migration
 * 20261222300000, docs/whatsapp/workspace.md "Meta alerts"). The database decides what is told and words it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CloudOtherChange } from './webhook.js';

export interface MetaEventResult { recorded: boolean; reason?: string; id?: number; alert?: boolean; told?: number }

export async function recordMetaEvent(database: SupabaseClient, change: CloudOtherChange, at = new Date()): Promise<MetaEventResult> {
  const { data, error } = await database.rpc('app_whatsapp_meta_event_record', {
    p_waba: change.wabaId,
    p_field: change.field,
    p_value: change.value,
    p_at: at.toISOString(),
  });
  if (error) throw new Error(`Meta change not kept: ${error.message}`);
  return data as MetaEventResult;
}
