import { getServiceSupabase } from './supabaseServer.js';
import { normalizePhone } from '../../src/lib/phone.js';
import { type MaqsamCall, type MaqsamConnection, maqsamCallData, maqsamCallUuid, parseCall, resolveApiMaqsamConnection } from './maqsam.js';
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
  const digits = trimmed.replace(/\D/g, '').replace(/^00/, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

/** The same trusted ingest path as Edge imports; audio remains independently retryable. */
export async function ingestMaqsamCall(input: MaqsamCall, _rawEvent?: unknown, suppliedConnection?: MaqsamConnection): Promise<MaqsamIngestResult> {
  const call = parseCall(input); const maqsamId = String(call.id); const fallbackId = await maqsamCallUuid(maqsamId);
  if (call.type === 'internal') return { id: fallbackId, maqsamId, skipped: 'internal' };
  const connection = suppliedConnection ?? await resolveApiMaqsamConnection();
  const data = maqsamCallData(call);
  const contactPhone = providerPhone(typeof data.customer_phone === 'string' ? data.customer_phone : null);
  if (!contactPhone) throw new Error('Call has no valid customer number.');
  data.customer_phone = contactPhone;
  const supa = getServiceSupabase();
  const { data: id, error } = await supa.rpc('app_telephony_ingest_service', { p_connection: connection.connectionId, p_call: data });
  if (error || typeof id !== 'string') throw new Error('Call and Sales evidence could not be saved.');
  const status = typeof data.status === 'string' ? data.status : 'unknown';
  const recording = status !== 'active' && status !== 'ringing' ? await archiveMaqsamRecording(id, maqsamId, connection) : 'pending';
  return { id, maqsamId, recording };
}
