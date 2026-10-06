/** Alkhoyool-only server adapter, verified against Maqsam's public v3 docs. */
import binding from '../../config/maqsam.json' with { type: 'json' };

export class MaqsamError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface MaqsamAgentRef { identifier?: string; email?: string | null; name?: string | null }
export interface MaqsamAgent extends MaqsamAgentRef {
  active: boolean; outgoingEnabled: boolean; incomingEnabled?: boolean; state?: { state?: string } | string;
}
export interface MaqsamCall {
  id: number | string; referenceId?: string | null;
  callerNumber?: string | null; calleeNumber?: string | null;
  type?: string | null; state?: string | null; timestamp?: number;
  duration?: number | null; agents?: MaqsamAgentRef[] | null;
  sentiment?: string | null; summary?: string | Record<string, string> | null;
  transcription?: unknown;
  segments?: { speaker: string; start_time: number; end_time: number; content: string }[];
}

export function assertMaqsamConfigured(): void {
  if (!binding.enabled || process.env.MAQSAM_ENABLED !== 'true') throw new MaqsamError(503, 'Maqsam activation is pending.');
  if (!process.env.MAQSAM_ACCESS_KEY_ID || !process.env.MAQSAM_ACCESS_SECRET) throw new MaqsamError(503, 'Maqsam server credentials are missing.');
  if (process.env.MAQSAM_API_BASE && process.env.MAQSAM_API_BASE.replace(/\/$/, '') !== binding.apiOrigin) {
    throw new MaqsamError(503, 'Maqsam account domain does not match Alkhoyool.');
  }
}
export function providerId(value: unknown): string {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^[A-Za-z0-9_-]{1,128}$/.test(String(value))) throw new MaqsamError(400, 'Invalid Maqsam call identifier.');
  return String(value);
}
async function response(path: string, init: RequestInit = {}): Promise<Response> {
  assertMaqsamConfigured();
  let res: Response;
  try {
    res = await fetch(`${binding.apiOrigin}${path}`, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { ...init.headers, Authorization: `Basic ${btoa(`${process.env.MAQSAM_ACCESS_KEY_ID}:${process.env.MAQSAM_ACCESS_SECRET}`)}` },
    });
  } catch { throw new MaqsamError(502, 'Maqsam did not respond.'); }
  if (!res.ok && res.status !== 404) throw new MaqsamError(res.status === 401 || res.status === 403 ? 503 : 502, `Maqsam request failed (HTTP ${res.status}).`);
  return res;
}
async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const res = await response(path, init);
  if (!res.ok) throw new MaqsamError(404, 'Maqsam call was not found.');
  const raw = await res.json() as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || raw.error === true) throw new MaqsamError(502, 'Maqsam returned an invalid response.');
  return raw;
}
export function parseCall(raw: unknown): MaqsamCall {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MaqsamError(502, 'Invalid Maqsam call response.');
  const call = raw as MaqsamCall;
  providerId(call.id);
  if (!Number.isFinite(call.timestamp) || !['inbound','outbound','campaign','internal'].includes(call.type ?? '') || typeof call.state !== 'string') throw new MaqsamError(502, 'Maqsam call is missing required fields.');
  return call;
}
export async function getCall(opts: { id?: string | number; referenceId?: string }): Promise<MaqsamCall> {
  const value = opts.id ?? opts.referenceId;
  const raw = await request(`/v3/calls/${opts.id != null ? 'id' : 'reference_id'}/${providerId(value)}`);
  return parseCall(raw.message);
}
export async function listCalls(params: { page?: number; phone?: string; email?: string; start_time?: number; end_time?: number } = {}): Promise<MaqsamCall[]> {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value != null) qs.set(key, String(value));
  const raw = await request(`/v3/calls?${qs}`);
  if (!Array.isArray(raw.message)) throw new MaqsamError(502, 'Invalid Maqsam call list response.');
  return raw.message.map(parseCall);
}
export async function listAgents(): Promise<MaqsamAgent[]> {
  const agents: MaqsamAgent[] = [];
  for (let page = 1; page <= 20; page++) {
    const raw = await request(`/v1/agents/page/${page}`);
    if (!Array.isArray(raw.message)) throw new MaqsamError(502, 'Invalid Maqsam agent list response.');
    agents.push(...raw.message as MaqsamAgent[]);
    if (raw.message.length < 100) return agents;
  }
  throw new MaqsamError(502, 'Maqsam agent list exceeded the safe page limit.');
}
export async function autoLoginUrl(email: string, phone?: string): Promise<string> {
  const raw = await request('/v2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ UserEmail: email }).toString() });
  const token = (raw.result as { token?: unknown } | undefined)?.token;
  if (typeof token !== 'string' || !token) throw new MaqsamError(502, 'Maqsam did not return a login token.');
  if (phone && !/^[1-9]\d{7,14}$/.test(phone)) throw new MaqsamError(400, 'Invalid destination number.');
  const url = new URL('/autologin', binding.portalOrigin);
  url.searchParams.set('auth_token', token);
  url.searchParams.set('continue_path', `/phone/dialer${phone ? `#autodial=${phone}` : ''}`);
  return url.toString();
}
/** Never return a provider recording URL: download authenticated MP3 bytes. */
export async function fetchRecording(callId: string | number): Promise<ArrayBuffer | null> {
  const res = await response(`/v3/recording/id/${providerId(callId)}`);
  if (res.status === 404) return null;
  if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('audio/mpeg')) throw new MaqsamError(502, 'Maqsam recording is not MP3 audio.');
  if (Number(res.headers.get('content-length')) > binding.recordingMaxBytes) throw new MaqsamError(413, 'Recording exceeds the archive size limit.');
  const reader = res.body?.getReader();
  if (!reader) throw new MaqsamError(502, 'Empty recording response.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > binding.recordingMaxBytes) throw new MaqsamError(413, 'Recording exceeds the archive size limit.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (!size) throw new MaqsamError(502, 'Empty recording response.');
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}
export function mapMaqsamStatus(state: string | null | undefined): import('../../src/types').CallStatus {
  switch ((state ?? '').toLowerCase()) {
    case 'serviced': case 'completed': return 'completed';
    case 'initiated': return 'ringing';
    case 'in_progress': return 'active';
    case 'out_of_hours': case 'abandoned': return 'missed';
    case 'dropped': case 'no_answer': case 'timedout': case 'busy': return 'no_answer';
    case 'canceled': case 'cancelled': return 'cancelled';
    case 'rejected': return 'rejected_by_callee';
    default: return 'failed';
  }
}
export function mapMaqsamDirection(type: string | null | undefined): import('../../src/types').CallDirection {
  return type === 'inbound' ? 'inbound' : 'outbound';
}
export function mapMaqsamSentiment(s: string | null | undefined): import('../../src/types').CallSentiment | null {
  return ['positive','neutral','negative','mixed'].includes(s ?? '') ? s as import('../../src/types').CallSentiment : null;
}
// Independent Alkhoyool namespace; shared helper is also used by the parked Retell adapter.
const CALL_UUID_NAMESPACE = 'd31a4c9e-6cf8-48ac-bb2d-83236b64b02a';
export const MAQSAM_CHANNEL_ID = '8a67e98a-f4bc-4a30-8dcc-fbcdb1ac2f31';
export const maqsamCallUuid = (id: string | number) => deterministicUuid(`maqsam-call:${providerId(id)}`);
export async function deterministicUuid(name: string): Promise<string> {
  const ns = CALL_UUID_NAMESPACE.replace(/-/g, '');
  const nsBytes = Uint8Array.from({ length: 16 }, (_, i) => parseInt(ns.slice(i * 2, i * 2 + 2), 16));
  const input = new Uint8Array(nsBytes.length + new TextEncoder().encode(name).length);
  input.set(nsBytes); input.set(new TextEncoder().encode(name), 16);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', input)).slice(0, 16);
  hash[6] = (hash[6]! & 15) | 80; hash[8] = (hash[8]! & 63) | 128;
  const hex = Array.from(hash, n => n.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
