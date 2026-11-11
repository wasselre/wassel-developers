/** Server adapter for Maqsam's public v3 API, bound to this company's stored connection. */
import { maqsam as binding } from '../../config/runtimeBindings.js';
import { resolveMaqsamConnection, validMaqsamOrigin, maqsamPortalOrigin, type MaqsamConnection } from '../../supabase/functions/_shared/maqsamConnection.js';
import { callData, mapMaqsamStatus as mapState, parseCall as parseProviderCall, type ProviderCall } from '../../supabase/functions/_shared/maqsamCalls.js';
import { getServiceSupabase } from './supabaseServer.js';

export type { MaqsamConnection } from '../../supabase/functions/_shared/maqsamConnection.js';
export class MaqsamError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface MaqsamAgentRef { identifier?: string; id?: string; email?: string | null; name?: string | null }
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
  [key: string]: unknown;
}

export function assertMaqsamConfigured(): void {
  if (!binding.enabled || process.env.MAQSAM_ENABLED !== 'true') throw new MaqsamError(503, 'Maqsam activation is pending.');
}

export async function resolveApiMaqsamConnection(): Promise<MaqsamConnection> {
  assertMaqsamConfigured();
  try {
    const db = getServiceSupabase();
    return await resolveMaqsamConnection(async (name, args) => {
      const { data, error } = await db.rpc(name, args);
      if (error) throw new Error('Maqsam connection lookup failed.');
      return data;
    }, {
      origin: process.env.MAQSAM_API_BASE,
      clientId: process.env.MAQSAM_ACCESS_KEY_ID,
      clientSecret: process.env.MAQSAM_ACCESS_SECRET,
    });
  } catch (error) {
    if (error instanceof MaqsamError) throw error;
    throw new MaqsamError(503, 'Maqsam connection is unavailable.');
  }
}

async function resolved(connection?: MaqsamConnection): Promise<MaqsamConnection> {
  const value = connection ?? await resolveApiMaqsamConnection();
  if (!validMaqsamOrigin(value.apiOrigin) || value.portalOrigin !== maqsamPortalOrigin(value.apiOrigin) || !value.clientId || !value.clientSecret) {
    throw new MaqsamError(503, 'Maqsam connection is invalid.');
  }
  return value;
}

export function providerId(value: unknown): string {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^[A-Za-z0-9_-]{1,128}$/.test(String(value))) throw new MaqsamError(400, 'Invalid Maqsam call identifier.');
  return String(value);
}

async function response(path: string, init: RequestInit = {}, connection?: MaqsamConnection): Promise<Response> {
  const account = await resolved(connection);
  let res: Response;
  try {
    res = await fetch(`${account.apiOrigin}${path}`, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { ...init.headers, Authorization: `Basic ${btoa(`${account.clientId}:${account.clientSecret}`)}` },
    });
  } catch { throw new MaqsamError(502, 'Maqsam did not respond.'); }
  if (!res.ok && res.status !== 404) throw new MaqsamError(res.status === 401 || res.status === 403 ? 503 : 502, `Maqsam request failed (HTTP ${res.status}).`);
  return res;
}

async function request(path: string, init: RequestInit = {}, connection?: MaqsamConnection): Promise<Record<string, unknown>> {
  const res = await response(path, init, connection);
  if (!res.ok) throw new MaqsamError(404, 'Maqsam call was not found.');
  const raw = await res.json() as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || raw.error === true) throw new MaqsamError(502, 'Maqsam returned an invalid response.');
  return raw;
}

export function parseCall(raw: unknown): MaqsamCall {
  try { return parseProviderCall(raw) as MaqsamCall; }
  catch { throw new MaqsamError(502, 'Invalid Maqsam call response.'); }
}

export async function getCall(opts: { id?: string | number; referenceId?: string }, connection?: MaqsamConnection): Promise<MaqsamCall> {
  const value = opts.id ?? opts.referenceId;
  const raw = await request(`/v3/calls/${opts.id != null ? 'id' : 'reference_id'}/${providerId(value)}`, {}, connection);
  return parseCall(raw.message);
}

export async function listCalls(params: { page?: number; phone?: string; email?: string; start_time?: number; end_time?: number } = {}, connection?: MaqsamConnection): Promise<MaqsamCall[]> {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value != null) qs.set(key, String(value));
  const raw = await request(`/v3/calls?${qs}`, {}, connection);
  if (!Array.isArray(raw.message)) throw new MaqsamError(502, 'Invalid Maqsam call list response.');
  return raw.message.map(parseCall);
}

export async function listAgents(connection?: MaqsamConnection): Promise<MaqsamAgent[]> {
  const agents: MaqsamAgent[] = [];
  for (let page = 1; page <= 20; page++) {
    const raw = await request(`/v1/agents/page/${page}`, {}, connection);
    if (!Array.isArray(raw.message)) throw new MaqsamError(502, 'Invalid Maqsam agent list response.');
    agents.push(...raw.message as MaqsamAgent[]);
    if (raw.message.length < 100) return agents;
  }
  throw new MaqsamError(502, 'Maqsam agent list exceeded the safe page limit.');
}

export async function autoLoginUrl(email: string, phone?: string, connection?: MaqsamConnection): Promise<string> {
  const account = await resolved(connection);
  const raw = await request('/v2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ UserEmail: email }).toString() }, account);
  const token = (raw.result as { token?: unknown } | undefined)?.token;
  if (typeof token !== 'string' || !token) throw new MaqsamError(502, 'Maqsam did not return a login token.');
  if (phone && !/^[1-9]\d{7,14}$/.test(phone)) throw new MaqsamError(400, 'Invalid destination number.');
  const url = new URL('/autologin', account.portalOrigin);
  url.searchParams.set('auth_token', token);
  url.searchParams.set('continue_path', `/phone/dialer${phone ? `#autodial=${phone}` : ''}`);
  return url.toString();
}

/** Never return a provider recording URL: download authenticated MP3 bytes. */
export async function fetchRecording(callId: string | number, connection?: MaqsamConnection): Promise<ArrayBuffer | null> {
  const res = await response(`/v3/recording/id/${providerId(callId)}`, {}, connection);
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
  return mapState(state) as import('../../src/types').CallStatus;
}
export function mapMaqsamDirection(type: string | null | undefined): import('../../src/types').CallDirection {
  return type === 'inbound' ? 'inbound' : 'outbound';
}
export function mapMaqsamSentiment(s: string | null | undefined): import('../../src/types').CallSentiment | null {
  return ['positive', 'neutral', 'negative', 'mixed'].includes(s ?? '') ? s as import('../../src/types').CallSentiment : null;
}
export function maqsamCallData(call: MaqsamCall): Record<string, unknown> {
  return callData(call as ProviderCall);
}

// Independent namespace; shared helper is also used by the parked Retell adapter.
const CALL_UUID_NAMESPACE = 'd31a4c9e-6cf8-48ac-bb2d-83236b64b02a';
export const maqsamCallUuid = (id: string | number) => deterministicUuid(`maqsam-call:${providerId(id)}`);
export async function deterministicUuid(name: string): Promise<string> {
  const ns = CALL_UUID_NAMESPACE.replace(/-/g, '');
  const nsBytes = Uint8Array.from({ length: 16 }, (_, i) => parseInt(ns.slice(i * 2, i * 2 + 2), 16));
  const input = new Uint8Array(nsBytes.length + new TextEncoder().encode(name).length);
  input.set(nsBytes); input.set(new TextEncoder().encode(name), 16);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', input)).slice(0, 16);
  hash[6] = (hash[6]! & 15) | 80; hash[8] = (hash[8]! & 63) | 128;
  const hex = Array.from(hash, n => n.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
