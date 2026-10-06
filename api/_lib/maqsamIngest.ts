import { getServiceSupabase } from './supabaseServer.js';
import { normalizePhone } from '../../src/lib/phone.js';
import { type MaqsamCall, MAQSAM_CHANNEL_ID, mapMaqsamDirection, mapMaqsamSentiment, mapMaqsamStatus, maqsamCallUuid, parseCall } from './maqsam.js';
import { archiveMaqsamRecording } from './maqsamAssets.js';

export interface MaqsamIngestResult { id: string; maqsamId: string; skipped?: 'internal'; recording?: string }
export function callSummary(call: MaqsamCall): string | null {
  const value = call.summary;
  if (typeof value === 'string') return value.trim() || null;
  if (value && typeof value === 'object') return value.ar || value.en || Object.values(value).find(v => typeof v === 'string' && v.trim()) || null;
  return null;
}
export function transcriptionText(call: MaqsamCall): string | null {
  if (typeof call.transcription === 'string') return call.transcription.trim() || null;
  if (call.transcription && typeof call.transcription === 'object' && 'text' in call.transcription && typeof call.transcription.text === 'string') return call.transcription.text.trim() || null;
  return call.segments?.filter(s => typeof s.content === 'string').map(s => `${s.speaker}: ${s.content}`).join('\n') || null;
}
export function providerPhone(raw: string | null | undefined): string | null {
  if (!raw || !/^[+0-9\s()-]+$/.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('0') && !trimmed.startsWith('00')) return normalizePhone(trimmed);
  const digits = trimmed.replace(/\D/g,'').replace(/^00/,'');
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}
/** Metadata + Sales evidence commit atomically. Audio failures remain visible and retryable. */
export async function ingestMaqsamCall(input: MaqsamCall, _rawEvent?: unknown): Promise<MaqsamIngestResult> {
  const call = parseCall(input); const maqsamId = String(call.id); const id = await maqsamCallUuid(maqsamId);
  if (call.type === 'internal') return { id, maqsamId, skipped: 'internal' };
  const supa = getServiceSupabase();
  const direction = mapMaqsamDirection(call.type); const status = mapMaqsamStatus(call.state);
  const contactPhone = providerPhone(direction === 'inbound' ? call.callerNumber : call.calleeNumber);
  if (!contactPhone || !/^\+[1-9]\d{7,14}$/.test(contactPhone)) throw new Error('Call has no valid customer number.');
  const creationTime = new Date(call.timestamp! * 1000).toISOString();
  const text = transcriptionText(call); const summary = callSummary(call);
  const emails = (call.agents ?? []).map(a => a.email?.trim().toLowerCase()).filter((e): e is string => !!e);
  let agentUserId: string | null = null;
  if (emails.length) {
    const { data, error } = await supa.from('alk_maqsam_agents').select('user_id,email').eq('enabled', true).in('email', emails);
    if (error) throw new Error('Agent attribution lookup failed.');
    agentUserId = data?.find(a => a.email === emails[0])?.user_id ?? null;
  }
  const log = {
    id, channel_id: MAQSAM_CHANNEL_ID, provider: 'maqsam', direction, status,
    caller_number: call.callerNumber ?? null, callee_number: call.calleeNumber ?? null,
    contact_phone: contactPhone, agent_user_id: agentUserId, agent_name: call.agents?.[0]?.name ?? null,
    duration_seconds: typeof call.duration === 'number' && Number.isFinite(call.duration) ? Math.max(0, Math.floor(call.duration)) : null,
    ...(summary ? { summary } : {}), sentiment: mapMaqsamSentiment(call.sentiment),
    ...(text ? { transcription: { text, words: [], segments: call.segments ?? [] } } : {}),
    raw_event: { maqsamId, referenceId: call.referenceId, state: call.state, type: call.type }, creation_time: creationTime,
  };
  const mirror = {
    call_id: id, provider: 'maqsam', maqsam_call_id: maqsamId, reference_id: call.referenceId,
    direction, status, customer_phone: contactPhone, duration_seconds: log.duration_seconds,
    call_time: creationTime, agent_name: agentUserId,
    ...(summary ? { ai_summary: summary } : {}), ...(text ? { transcription_text: text } : {}),
    sentiment: log.sentiment, recording_url: null,
  };
  const { error } = await supa.rpc('alk_maqsam_ingest', { p_id: id, p_log: log, p_data: mirror });
  if (error) throw new Error('Call and Sales evidence could not be saved.');
  const recording = status !== 'active' && status !== 'ringing' ? await archiveMaqsamRecording(id, maqsamId) : 'pending';
  return { id, maqsamId, recording };
}
