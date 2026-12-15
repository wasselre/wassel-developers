import { HaberchatError } from '../whatsappTypes.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { classifyGraphError, phoneNumberInfoRequest, registryPhone } from './graph.js';
import { cloudLineBySession } from './lines.js';
import { observeLine } from '../whatsappLine.js';
import { refusalFor } from './send.js';
import { tokenForLine } from './token.js';

interface NumberFacts {
  display_phone_number?: unknown;
  verified_name?: unknown;
  name_status?: unknown;
  quality_rating?: unknown;
  messaging_limit_tier?: unknown;
  status?: unknown;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

/** The one Meta number check and activation path, shared by manual pairing and sign-up. */
export async function activateCloudLine(session: string, acceptPhone?: (phone: string) => Promise<void>): Promise<unknown> {
  const line = await cloudLineBySession(session);
  if (!line) throw new HaberchatError(404, 'No official line has this name');
  if (!line.open) throw new HaberchatError(409, 'Open the line in Settings before checking it with Meta');
  const token = await tokenForLine(line);
  if (!token) throw new HaberchatError(503, 'This official line has no token');
  const request = phoneNumberInfoRequest({ token }, line.phoneNumberId);
  const response = await fetch(request.url, request.init);
  const facts = (await response.json().catch(() => null)) as NumberFacts | null;
  if (!response.ok) {
    const refusal = refusalFor(classifyGraphError(response.status, facts));
    throw new HaberchatError(refusal.status, refusal.message, { code: refusal.code });
  }
  const phone = registryPhone(facts?.display_phone_number);
  if (!phone) throw new HaberchatError(502, 'Meta did not say which number this is');
  if (acceptPhone) { await acceptPhone(phone); line.expectedPhone = phone; }
  if (phone !== line.expectedPhone) {
    throw new HaberchatError(409, "Meta's number is not the phone registered for this line", { code: 'NUMBER_MISMATCH', meta_phone: phone });
  }
  const { data, error } = await getServiceSupabase().rpc('app_whatsapp_cloud_line_activate', {
    p_session: session,
    p_phone: phone,
    p_phone_number_id: line.phoneNumberId,
    p_facts: {
      verified_name: text(facts?.verified_name),
      name_status: text(facts?.name_status),
      quality_rating: text(facts?.quality_rating),
      messaging_limit: text(facts?.messaging_limit_tier),
    },
  });
  if (error) throw new Error(`line activation failed: ${error.message}`);
  // The same answer is a health read: it stores Meta's number status and clears a refusal, so a successful check
  // takes down the warning that asked for it (review BW-3a). A failure here leaves the activation as it is.
  const health = await getServiceSupabase().rpc('app_whatsapp_cloud_line_health', {
    p_session: session,
    p_phone_number_id: line.phoneNumberId,
    p_facts: { status: text(facts?.status) },
  });
  if (health.error) {
    console.warn(`[whatsapp-cloud] health of ${session} not stored after the check:`, health.error.message);
    return data;
  }
  const answer = data as { cloud?: Record<string, unknown> } | null;
  return answer?.cloud ? { ...answer, cloud: { ...answer.cloud, ...(health.data as Record<string, unknown>) } } : data;
}

/** How long a line's health counts as fresh; older, the lines page reads it again (docs/whatsapp/workspace.md). */
export const HEALTH_FRESH_MS = 6 * 60 * 60 * 1000;

/**
 * Meta's facts about an open line (name review, quality rating, daily limit), read again and stored without activating
 * anything: activation stays activateCloudLine's. A closed line is skipped (its calls to Meta are refused) and answers
 * null. The same read as the check, so it needs no other egress.
 */
export async function refreshCloudLineHealth(session: string): Promise<unknown> {
  const line = await cloudLineBySession(session);
  if (!line) throw new HaberchatError(404, 'No official line has this name');
  if (!line.open) return null;
  const svc = getServiceSupabase();
  // A refused read is kept with its reason code, so the lines page can say why (review BW-3).
  const refused = async (code: string, status: number, message: string, pause = false): Promise<never> => {
    const { error } = await svc.rpc('app_whatsapp_cloud_line_health_failed', { p_session: session, p_code: code });
    if (error) console.warn(`[whatsapp-cloud] health refusal of ${session} not saved:`, error.message);
    if (pause) await observeLine(svc, session, 'FAILED', 'meta');
    throw new HaberchatError(status, message, { code });
  };
  const token = await tokenForLine(line);
  if (!token) return refused('NO_TOKEN', 503, 'This official line has no token');
  const request = phoneNumberInfoRequest({ token }, line.phoneNumberId);
  let response: Response;
  try {
    response = await fetch(request.url, { ...request.init, signal: AbortSignal.timeout(8_000) });
  } catch {
    return refused('META_UNAVAILABLE', 503, 'Meta did not answer in time. Try again in a moment.');
  }
  const facts = (await response.json().catch(() => null)) as NumberFacts | null;
  if (!response.ok) {
    const graph = classifyGraphError(response.status, facts);
    const refusal = refusalFor(graph);
    return refused(refusal.code, refusal.status, refusal.message, graph.pauseLine);
  }
  const { data, error } = await getServiceSupabase().rpc('app_whatsapp_cloud_line_health', {
    p_session: session,
    p_phone_number_id: line.phoneNumberId,
    p_facts: {
      verified_name: text(facts?.verified_name),
      name_status: text(facts?.name_status),
      quality_rating: text(facts?.quality_rating),
      messaging_limit: text(facts?.messaging_limit_tier),
      status: text(facts?.status),
    },
  });
  if (error) throw new Error(`line health not saved: ${error.message}`);
  return data;
}

/** The timer's part: the open lines whose health is due (six hours old, not refused in the last hour), a few a round. */
export async function refreshDueHealth(max = 10): Promise<{ read: number; refused: number }> {
  const { data, error } = await getServiceSupabase().rpc('app_whatsapp_cloud_health_due');
  if (error) throw new Error(`due line health not read: ${error.message}`);
  let read = 0, refused = 0;
  for (const session of ((data ?? []) as string[]).slice(0, max)) {
    try { await refreshCloudLineHealth(session); read += 1; }
    catch { refused += 1; }
  }
  return { read, refused };
}

/** Meta's account changes that move a line's health: its quality, its name review, the account itself. */
export const HEALTH_FIELDS = new Set(['phone_number_quality_update', 'phone_number_name_update', 'account_update', 'account_review_update']);
