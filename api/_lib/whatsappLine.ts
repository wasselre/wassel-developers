/**
 * Is a WhatsApp line up? (docs/whatsapp/line-alerts.md)
 *
 * app_whatsapp_line_observe in Postgres is the one writer of a line's health state;
 * restriction observations stay separate. Everything here reports or reads that state.
 * This file knows nothing of the gateway, so the
 * webhook and the gateway module can both use it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { HaberchatError } from './whatsappTypes.js';

export const LINE_DOWN_CODE = 'LINE_DOWN';
export const NEW_CONTACT_SEND_BLOCKED_CODE = 'NEW_CONTACT_SEND_BLOCKED';

/** Enough to tell a person which line, since when and what to do. */
export interface DownLine {
  session_name: string;
  label_ar: string;
  label_en: string;
  status: string;
  down_since: string | null;
  needs_relink: boolean;
  failure_kind?: 'banned' | 'outdated' | 'logged_out' | null;
  banned_until?: string | null;
  time_zone?: string;
}

export const LINE_OFF_CODE = 'LINE_OFF';

/** A person named a line the company has switched off. It is refused: another line's number would answer instead. */
export class WhatsAppLineOffError extends HaberchatError {
  code = LINE_OFF_CODE;
  constructor() {
    super(409, 'This WhatsApp line is switched off, so nothing was sent. Choose another line.', { code: LINE_OFF_CODE });
  }
}

/** A send that met a dead line. It is not a bad message, so callers treat it apart. */
export class WhatsAppLineDownError extends HaberchatError {
  code = LINE_DOWN_CODE;
  constructor(public line: DownLine) {
    super(409, `WhatsApp line ${line.session_name} is down (${line.status})`);
  }
}

/**
 * Report what was seen. Bookkeeping: it logs a failure and never throws, because it runs inside
 * the webhook and the send paths. Returns whether the report reached the database.
 */
export async function observeLine(svc: SupabaseClient, session: string, status: string, source: string, at?: string | null, detail: Record<string, unknown> | null = null): Promise<boolean> {
  try {
    const { error } = await svc.rpc('app_whatsapp_line_observe', { p_session: session, p_status: status, p_source: source, p_at: at ?? null, p_detail: detail });
    if (error) { console.error(`[whatsapp-line] observe failed for ${session}: ${error.message}`); return false; }
    return true;
  } catch (err) {
    console.error(`[whatsapp-line] observe failed for ${session}:`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** The line when it is down, null when it is up. Throws when the state cannot be read. */
export async function readDownLine(svc: SupabaseClient, session: string): Promise<DownLine | null> {
  const { data, error } = await svc.rpc('app_whatsapp_line_down_state', { p_session: session });
  if (error) throw new Error(`app_whatsapp_line_down_state failed: ${error.message}`);
  return (data ?? null) as DownLine | null;
}

/**
 * Only a genuinely new contact is refused. A failed lookup throws: treating it as "not blocked"
 * could repeat exactly the sends WhatsApp restricted, and this is not a down-line verdict.
 */
export async function isNewContactSendBlocked(svc: SupabaseClient, session: string, chatWid: string): Promise<boolean> {
  const { data, error } = await svc.rpc('app_whatsapp_new_contact_send_blocked', { p_session: session, p_chat_wid: chatWid });
  if (error) throw new HaberchatError(503, `WhatsApp restriction state is unavailable: ${error.message}`);
  return data === true;
}

export async function newContactSendRestriction(svc: SupabaseClient, session: string, chatWid: string): Promise<{ restricted_until: string | null } | null> {
  const { data, error } = await svc.rpc('app_whatsapp_new_contact_send_restriction', { p_session: session, p_chat_wid: chatWid });
  if (error) throw new HaberchatError(503, `WhatsApp restriction state is unavailable: ${error.message}`);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const until = (data as { restricted_until?: unknown }).restricted_until;
  return { restricted_until: typeof until === 'string' ? until : null };
}

/**
 * Does this refusal from the gateway mean the line is down, rather than the message being bad?
 * WAHA answers a send on a dead line with a 422 naming the session's status:
 *
 *   {"error":"Session status is not as expected…","session":"sales","status":"STOPPED","expected":["WORKING"]}
 *
 * The gateway refused before sending, so such a message never left. Returns the status it named.
 */
export function refusedLineStatus(status: number, body: unknown, message: string): string | null {
  if (status !== 422) return null;
  const named = body && typeof body === 'object' ? (body as { status?: unknown }).status : null;
  if (typeof named === 'string' && named) return named.toUpperCase() === 'WORKING' ? null : named.toUpperCase();
  if (/status is not as expected/i.test(message)) return 'UNKNOWN';
  if (/does not exist/i.test(message)) return 'NOT_FOUND';
  return null;
}

/** What a send endpoint answers. The browser words it in the person's language from `line`. */
export function lineDownResponse(err: WhatsAppLineDownError, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error: err.message, code: LINE_DOWN_CODE, line: err.line, ...extra }, { status: err.status, headers: { 'Cache-Control': 'no-store' } });
}

/** The browser words it in the person's language from `code`; null for any other error. */
export function lineOffResponse(err: unknown): Response | null {
  if (!(err instanceof WhatsAppLineOffError)) return null;
  return Response.json({ error: err.message, code: LINE_OFF_CODE }, { status: err.status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * A send WhatsApp is restricting for new contacts (api/_lib/waha.ts sendMessage). The browser
 * words it in the person's language from `code` and `restricted_until`; null for any other error.
 */
export function restrictionResponse(err: unknown): Response | null {
  const body = err && typeof err === 'object' ? (err as { body?: unknown }).body : null;
  if (!body || typeof body !== 'object' || (body as { code?: unknown }).code !== NEW_CONTACT_SEND_BLOCKED_CODE) return null;
  const until = (body as { restricted_until?: unknown }).restricted_until;
  return Response.json({
    error: err instanceof Error ? err.message : 'WhatsApp is restricting new-contact sends from this line.',
    code: NEW_CONTACT_SEND_BLOCKED_CODE,
    restricted_until: typeof until === 'string' ? until : null,
  }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
}
