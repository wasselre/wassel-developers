/**
 * The browser's reads and writes for WhatsApp line health (docs/whatsapp/line-alerts.md).
 * The database checks each permission. Every read throws when it fails, because "no rows" must
 * only ever mean there is no outage or active new-contact restriction.
 */
import { supabase } from '@/lib/supabase';
import type { LineInfo } from './labels';

export interface DownLine extends LineInfo {
  last_good_at: string | null;
  /** Past the grace period: a real outage, not a restart. */
  is_outage: boolean;
}

export interface LineNotice {
  id: string;
  title_ar: string;
  title_en: string | null;
  body_ar: string | null;
  body_en: string | null;
  url: string | null;
  created_at: string;
}

export interface LineAlertPerson { id: string; name_ar: string; name_en: string }

export interface LineAlertSettings {
  recipient_user_ids: string[];
  grace_minutes: number;
  version: number;
  people: LineAlertPerson[];
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function loadDownLines(): Promise<DownLine[]> {
  if (!supabase) return [];
  return (await rpc<DownLine[] | null>('app_whatsapp_lines_down')) ?? [];
}

/** A Wassel line whose grace days ran out while the wallet is owed: the assistant's new messages wait. */
export interface BillingWaitLine { session_name: string; label_ar: string; label_en: string }

export async function loadBillingWaitLines(): Promise<BillingWaitLine[]> {
  if (!supabase) return [];
  return (await rpc<BillingWaitLine[] | null>('app_whatsapp_lines_billing_wait')) ?? [];
}

export async function loadLineNotices(): Promise<LineNotice[]> {
  if (!supabase) return [];
  return (await rpc<LineNotice[] | null>('app_whatsapp_line_notices')) ?? [];
}

export const markLineNoticeRead = (id: string) => rpc<void>('app_whatsapp_line_notice_read', { p_id: id });

export const lineAlertsApi = {
  load: () => rpc<LineAlertSettings>('app_whatsapp_line_alerts'),
  save: (recipients: string[], graceMinutes: number, version: number) => rpc<LineAlertSettings>('app_whatsapp_line_alerts_save', {
    p_recipient_user_ids: recipients, p_grace_minutes: graceMinutes, p_version: version,
  }),
};
export type LineAlertsApi = typeof lineAlertsApi;
