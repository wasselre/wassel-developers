/**
 * Official lines in this company's line registry: a row of `app_whatsapp_connections` with
 * provider `meta_cloud`, and its Meta number in `app_whatsapp_cloud_lines`
 * (migration 20261103210000_whatsapp_official_lines.sql).
 */

import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { getServiceSupabase } from '../supabaseServer.js';

export interface CloudLineRecord {
  /** Server-only: used to read this line's own secret, never selected into a browser answer. */
  id?: string | null;
  tokenSecretName?: string | null;
  /** The line's session name, which is also `device_id` on its messages. */
  session: string;
  phoneNumberId: string;
  wabaId: string;
  purpose: 'sales' | 'operations';
  expectedPhone: string | null;
  /** Opened in Settings: approved for Meta calls. */
  open: boolean;
  /** Meta confirmed the registered number: messages flow. */
  active: boolean;
}

interface Row {
  id?: string | null;
  token_secret_name?: string | null;
  session_name: string;
  phone_number_id: string;
  waba_id: string;
  connection: { purpose: 'sales' | 'operations'; expected_phone: string | null; pairing_enabled: boolean; inbound_enabled: boolean; provider: string } | null;
}

const SELECT = 'id, token_secret_name, session_name, phone_number_id, waba_id, connection:app_whatsapp_connections!inner(purpose, expected_phone, pairing_enabled, inbound_enabled, provider)';

function record(row: Row | null): CloudLineRecord | null {
  if (!row?.connection || row.connection.provider !== 'meta_cloud') return null;
  return {
    id: row.id ?? null,
    tokenSecretName: row.token_secret_name ?? null,
    session: row.session_name,
    phoneNumberId: row.phone_number_id,
    wabaId: row.waba_id,
    purpose: row.connection.purpose,
    expectedPhone: row.connection.expected_phone,
    open: row.connection.pairing_enabled === true,
    active: row.connection.inbound_enabled === true,
  };
}

async function readLine(column: 'session_name' | 'phone_number_id', value: string): Promise<CloudLineRecord | null> {
  const { data, error } = await getServiceSupabase().from('app_whatsapp_cloud_lines').select(SELECT).eq(column, value).maybeSingle();
  if (error) throw new Error(`Official line registry: ${error.message}`);
  return record(data as unknown as Row | null);
}

/** The official line a webhook names by Meta's phone number id; throws when the registry can't be read. */
export function cloudLineByNumber(phoneNumberId: string): Promise<CloudLineRecord | null> {
  return readLine('phone_number_id', phoneNumberId);
}

/** The official line behind a session name; throws when the registry can't be read. */
export function cloudLineBySession(session: string): Promise<CloudLineRecord | null> {
  return readLine('session_name', session);
}

const LINE_MEMORY_MS = 60_000;
const sendLines = new Map<string, { line: CloudLineRecord | null; until: number }>();

/**
 * Whether a send on this session goes to Meta. While official sending is off this answers
 * without a database read, so the gateway's sends cost nothing extra. A registry that can't
 * be read answers "not official": the send then goes to the gateway, which refuses a session
 * it does not hold, instead of a gateway send failing because this read did.
 */
export async function cloudLineForSend(session: string, enabled: boolean = whatsappCloudCapability.sendingEnabled): Promise<CloudLineRecord | null> {
  if (!enabled || !session) return null;
  const known = sendLines.get(session);
  if (known && known.until > Date.now()) return known.line;
  try {
    const line = await cloudLineBySession(session);
    sendLines.set(session, { line, until: Date.now() + LINE_MEMORY_MS });
    return line;
  } catch (err) {
    console.error(`[whatsapp-cloud] registry read failed for ${session}:`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

const approvedNumbers = new Map<string, number>();

/**
 * The egress guard's question for a send: is this Meta number an open line of this company?
 * Only a yes is remembered, so a line closed in Settings stops within a minute and any doubt
 * refuses the call.
 */
export async function cloudNumberApproved(phoneNumberId: string): Promise<boolean> {
  if ((approvedNumbers.get(phoneNumberId) ?? 0) > Date.now()) return true;
  try {
    const line = await cloudLineByNumber(phoneNumberId);
    if (!line?.open) return false;
  } catch (err) {
    console.error(`[whatsapp-cloud] registry check failed for number ${phoneNumberId}:`, err instanceof Error ? err.message : String(err));
    return false;
  }
  approvedNumbers.set(phoneNumberId, Date.now() + LINE_MEMORY_MS);
  return true;
}

const approvedAccounts = new Map<string, number>();

/** The same question for a templates call: does an open line of this company use this account? */
export async function cloudAccountApproved(wabaId: string): Promise<boolean> {
  if ((approvedAccounts.get(wabaId) ?? 0) > Date.now()) return true;
  try {
    const { data, error } = await getServiceSupabase().from('app_whatsapp_cloud_lines').select(SELECT).eq('waba_id', wabaId);
    if (error) throw new Error(error.message);
    if (!(data as unknown as Row[]).some((row) => record(row)?.open === true)) return false;
  } catch (err) {
    console.error(`[whatsapp-cloud] registry check failed for account ${wabaId}:`, err instanceof Error ? err.message : String(err));
    return false;
  }
  approvedAccounts.set(wabaId, Date.now() + LINE_MEMORY_MS);
  return true;
}

/** An edit names only the template: it must be one synced from an account an open line of this company uses. */
export async function cloudTemplateApproved(templateId: string): Promise<boolean> {
  try {
    const { data, error } = await getServiceSupabase().from('app_whatsapp_templates').select('waba_id').eq('template_id', templateId).maybeSingle();
    if (error) throw new Error(error.message);
    const wabaId = (data as { waba_id?: unknown } | null)?.waba_id;
    return typeof wabaId === 'string' && await cloudAccountApproved(wabaId);
  } catch (err) {
    console.error(`[whatsapp-cloud] registry check failed for template ${templateId}:`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Every official line, for the timer and the screens that list them. Throws when the registry can't be read. */
export async function cloudLines(): Promise<CloudLineRecord[]> {
  const { data, error } = await getServiceSupabase().from('app_whatsapp_cloud_lines').select(SELECT).order('session_name');
  if (error) throw new Error(`Official line registry: ${error.message}`);
  return (data as unknown as Row[]).map(record).filter((line): line is CloudLineRecord => line !== null);
}
