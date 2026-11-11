import { supabase } from '@/lib/supabase';
import { proposedWhatsAppSession, setWhatsAppTenant, type WhatsAppDraft } from './config';

async function readWhatsAppTenant(): Promise<string | null> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error('The WhatsApp tenant could not be read.');
  const token = data.session?.access_token;
  const response = await fetch('/api/whatsapp/session?mode=tenant', {
    cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await response.json().catch(() => ({})) as { tenant?: unknown; error?: string };
  if (!response.ok) throw new Error(body.error ?? 'The WhatsApp tenant could not be read.');
  if (body.tenant !== null && typeof body.tenant !== 'string') throw new Error('The server returned an invalid WhatsApp tenant.');
  const tenant = body.tenant ?? null;
  setWhatsAppTenant(tenant);
  return tenant;
}

export async function loadWhatsAppDrafts(): Promise<WhatsAppDraft[]> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_setup');
  if (error) throw new Error('WhatsApp setup is not installed or this account cannot manage it.');
  await readWhatsAppTenant();
  return (data ?? []) as WhatsAppDraft[];
}
export async function saveWhatsAppDraft(draft: WhatsAppDraft): Promise<WhatsAppDraft> {
  if (!supabase) throw new Error('The database is not configured.');
  const sessionName = draft.version === 0
    ? proposedWhatsAppSession(draft.session_name, await readWhatsAppTenant())
    : draft.session_name;
  const { data, error } = await supabase.rpc('app_whatsapp_save_draft', { p_draft: {
    session_name: sessionName, expected_phone: draft.expected_phone, purpose: draft.purpose,
    label_ar: draft.label_ar, label_en: draft.label_en, version: draft.version,
  } });
  if (error) throw new Error(error.message);
  return data as WhatsAppDraft;
}
/** Opens a saved line for pairing, or pauses it (it leaves messaging and can be edited again). */
export async function setWhatsAppPairing(draft: WhatsAppDraft, enabled: boolean): Promise<WhatsAppDraft> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_pairing_set', { p_session: draft.session_name, p_enabled: enabled, p_version: draft.version });
  if (error) throw new Error(error.message);
  return data as WhatsAppDraft;
}
