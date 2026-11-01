import { supabase } from '@/lib/supabase';
import type { WhatsAppDraft } from './config';

export async function loadWhatsAppDrafts(): Promise<WhatsAppDraft[]> {
  if (!supabase) throw new Error('Alkhoyool database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_setup');
  if (error) throw new Error('WhatsApp setup is not installed or this account cannot manage it.');
  return (data ?? []) as WhatsAppDraft[];
}
export async function saveWhatsAppDraft(draft: WhatsAppDraft): Promise<WhatsAppDraft> {
  if (!supabase) throw new Error('Alkhoyool database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_save_draft', { p_draft: {
    session_name: draft.session_name, expected_phone: draft.expected_phone, purpose: draft.purpose,
    label_ar: draft.label_ar, label_en: draft.label_en, version: draft.version,
  } });
  if (error) throw new Error(error.message);
  return data as WhatsAppDraft;
}
