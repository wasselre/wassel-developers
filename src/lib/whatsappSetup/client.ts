import { supabase } from '@/lib/supabase';
import { proposedWhatsAppSession, setWhatsAppTenant, type WhatsAppDraft } from './config';

/** Why the WhatsApp line setup could not be read: this person may not manage lines, the company has no
 *  line setup yet, or the server could not answer. Each is told differently. */
export type WhatsAppSetupProblem = 'not_allowed' | 'not_set_up' | 'unavailable';
export class WhatsAppSetupLoadError extends Error {
  constructor(readonly problem: WhatsAppSetupProblem, message: string) {
    super(message);
    this.name = 'WhatsAppSetupLoadError';
  }
}

async function readWhatsAppTenant(): Promise<string | null> {
  if (!supabase) throw new WhatsAppSetupLoadError('unavailable', 'The database is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new WhatsAppSetupLoadError('unavailable', 'The WhatsApp tenant could not be read.');
  const token = data.session?.access_token;
  const response = await fetch('/api/whatsapp/session?mode=tenant', {
    cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await response.json().catch(() => ({})) as { tenant?: unknown; error?: string; code?: string };
  if (response.status === 401 || response.status === 403) throw new WhatsAppSetupLoadError('not_allowed', body.error ?? 'Not allowed to manage WhatsApp lines.');
  if (response.status === 503 && body.code === 'PAIRING_NOT_ENABLED') throw new WhatsAppSetupLoadError('not_set_up', body.error ?? 'Line pairing is not set up.');
  if (!response.ok) throw new WhatsAppSetupLoadError('unavailable', body.error ?? 'The WhatsApp tenant could not be read.');
  if (body.tenant !== null && typeof body.tenant !== 'string') throw new Error('The server returned an invalid WhatsApp tenant.');
  const tenant = body.tenant ?? null;
  setWhatsAppTenant(tenant);
  return tenant;
}

/** The company's lines, without the pairing tenant: what Sales `lines.assign` holders need to pick a line's
 *  owner (app_whatsapp_setup admits them; the session endpoint is connections.manage only). */
export async function loadWhatsAppLines(): Promise<WhatsAppDraft[]> {
  if (!supabase) throw new WhatsAppSetupLoadError('unavailable', 'The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_setup');
  if (error) throw setupReadError(error);
  return (data ?? []) as WhatsAppDraft[];
}

function setupReadError(error: unknown): WhatsAppSetupLoadError {
  const code = (error as { code?: string }).code ?? '';
  if (code === '42501') return new WhatsAppSetupLoadError('not_allowed', 'This account cannot manage WhatsApp lines.');
  if (code === '42883' || code === 'PGRST202' || code === '42P01') return new WhatsAppSetupLoadError('not_set_up', 'WhatsApp line setup is not installed for this company yet.');
  return new WhatsAppSetupLoadError('unavailable', 'WhatsApp line setup could not be read.');
}

/** The company's line drafts and the pairing tenant. Call only for holders of Technical `connections.manage`. */
export async function loadWhatsAppDrafts(): Promise<WhatsAppDraft[]> {
  if (!supabase) throw new WhatsAppSetupLoadError('unavailable', 'The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_setup');
  if (error) throw setupReadError(error);
  await readWhatsAppTenant();
  return (data ?? []) as WhatsAppDraft[];
}
/** A refused save keeps the database's code (and its text, for the console) so the screen can say it in plain words (writeFailureMessage). */
function saveError(error: { message: string; code?: string | null }): Error {
  return Object.assign(new Error(error.message), { code: error.code ?? null });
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
  if (error) throw saveError(error);
  return data as WhatsAppDraft;
}
/** Opens a saved line for pairing, or pauses it (it leaves messaging and can be edited again). */
export async function setWhatsAppPairing(draft: WhatsAppDraft, enabled: boolean): Promise<WhatsAppDraft> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_pairing_set', { p_session: draft.session_name, p_enabled: enabled, p_version: draft.version });
  if (error) throw saveError(error);
  return data as WhatsAppDraft;
}
