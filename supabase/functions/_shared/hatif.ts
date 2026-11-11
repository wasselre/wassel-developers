// Product default from config/telephony.json (providers.hatif.apiOrigin). Inlined because this file is
// bundled by both Deno and the Vercel API, which cannot take JSON import attributes;
// telephonyDefaults.test.ts fails if the two ever differ.
export const HATIF_API_ORIGIN = 'https://api.voxa.sa';

export class HatifError extends Error {
  constructor(public status: number, message: string, public retryAfter = 0) { super(message); }
}

export function mapHatifStatus(value: unknown): string {
  const names = ['active','completed','missed','rejected_by_caller','rejected_by_callee','no_answer','cancelled','failed','ringing'];
  if (value === null || value === undefined || typeof value === 'string' && !value.trim()) return 'unknown';
  const code = typeof value === 'number' ? value : Number(value);
  if (Number.isInteger(code) && code >= 0 && code <= 8) return names[code] ?? 'unknown';
  if (code === 9) return 'missed';
  console.error(JSON.stringify({ event: 'hatif_unknown_call_status' }));
  return 'unknown';
}

export function normalizeHatifPhone(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim();
  if (!/^\+?[0-9\s().-]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (digits.startsWith('9660')) digits = `966${digits.slice(4)}`;
  if (digits.startsWith('0')) digits = `966${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

export function hatifTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let text = value.trim();
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) text += 'Z';
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function hatifDuration(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\d+(?:\.\d+)?$/.test(value.trim())) return Math.floor(Number(value));
  const parts = value.trim().split(':').map(Number);
  if (![2,3].includes(parts.length) || parts.some(n => !Number.isFinite(n) || n < 0)) return null;
  const [first = 0, second = 0, third = 0] = parts;
  return Math.floor(parts.length === 3 ? first * 3600 + second * 60 + third : first * 60 + second);
}

function equalText(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a), right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}

export function hatifSecretsEqual(received: string, expected: string): boolean {
  return !!received && !!expected && equalText(received, expected);
}

export async function verifyHatifSignature(raw: string | Uint8Array, secret: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
  const actual = Array.from(digest, b => b.toString(16).padStart(2,'0')).join('');
  return equalText(actual, signature);
}

export function stripHatifRecordingUrls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripHatifRecordingUrls);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/^recording[_-]?url$/i.test(key))
    .map(([key, item]) => [key, stripHatifRecordingUrls(item)]));
}

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const field = (row: Record<string, unknown>, ...names: string[]): unknown => {
  for (const name of names) if (row[name] !== undefined && row[name] !== null) return row[name];
  return undefined;
};
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const uuid = (value: unknown): string | null => {
  const result = text(value);
  return result && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result) ? result : null;
};

function unwrap(value: Record<string, unknown>): Record<string, unknown> {
  let current = value;
  const envelopes = ['data','payload','event','call','callData','call_data','result','body'];
  for (let depth = 0; depth < 8 && !field(current,'callId','call_id','callID'); depth++) {
    let next: Record<string, unknown> | null = null;
    for (const key of envelopes) {
      const candidate = object(current[key]);
      if (candidate && (field(candidate,'callId','call_id','callID') || envelopes.some(name => object(candidate[name])))) { next = candidate; break; }
    }
    if (!next) break;
    current = { ...Object.fromEntries(Object.entries(current).filter(([key]) => !envelopes.includes(key))), ...next };
  }
  return current;
}

export function hatifWebhookChannel(input: unknown): string | null {
  const top = object(input);
  return top ? uuid(field(unwrap(top),'channelId','channel_id')) : null;
}

export type NormalizedHatifEvent =
  | { kind: 'ignored'; eventType: string }
  | { kind: 'invalid'; error: string }
  | { kind: 'call'; channelId: string; recordingUrl: string | null; call: Record<string, unknown> };

export function normalizeHatifWebhook(input: unknown): NormalizedHatifEvent {
  const top = object(input);
  if (!top) return { kind: 'invalid', error: 'JSON object required' };
  const payload = unwrap(top);
  const eventType = text(field(top,'eventType','event_type')) ?? (typeof top.event === 'string' ? top.event : null)
    ?? text(field(payload,'eventType','event_type')) ?? (typeof payload.event === 'string' ? payload.event : null)
    ?? (typeof payload.type === 'string' ? payload.type : null);
  const callId = uuid(field(payload,'callId','call_id','callID','id'));
  if (!callId) return eventType ? { kind: 'ignored', eventType } : { kind: 'invalid', error: 'Call ID required' };
  if (eventType && !/^(?:call[ _-]?completed|call completed)$/i.test(eventType)) return { kind: 'ignored', eventType };
  const workspaceId = uuid(field(payload,'workspaceId','workspace_id'));
  const channelId = uuid(field(payload,'channelId','channel_id'));
  if (!workspaceId || !channelId) return { kind: 'invalid', error: 'Workspace and channel IDs required' };
  const type = Number(field(payload,'type','callType','call_type'));
  const direction = type === 1 ? 'inbound' : 'outbound';
  const caller = text(field(payload,'callerNumber','caller_number'));
  const callee = text(field(payload,'calleeNumber','callee_number'));
  const contact = text(field(payload,'contactNumber','contact_number')) ?? (direction === 'inbound' ? caller : callee);
  const callTime = hatifTimestamp(field(payload,'creationTime','creation_time'));
  if (!callTime) return { kind: 'invalid', error: 'Call time required' };
  const transcription = object(field(payload,'transcription'));
  const sentimentCode = Number(field(payload,'sentiment'));
  const sentiment = ({1:'positive',2:'neutral',3:'negative',4:'mixed',5:'unknown'} as Record<number,string>)[sentimentCode] ?? 'unknown';
  const recording = text(field(payload,'recordingUrl','recording_url'));
  return {
    kind: 'call', channelId, recordingUrl: recording && /^https:\/\//i.test(recording) ? recording : null,
    call: {
      provider: 'hatif', provider_call_id: callId, hatif_workspace_id: workspaceId,
      direction, status: mapHatifStatus(field(payload,'status')), call_time: callTime,
      customer_phone: normalizeHatifPhone(contact) ?? contact,
      caller_number: normalizeHatifPhone(caller) ?? caller, callee_number: normalizeHatifPhone(callee) ?? callee,
      pickup_time: hatifTimestamp(field(payload,'pickupTime','pickup_time')),
      hangup_time: hatifTimestamp(field(payload,'hangupTime','hangup_time')),
      duration_seconds: hatifDuration(field(payload,'callLength','call_length','duration')),
      agent_provider_id: text(field(payload,'userId','user_id')), agent_name: text(field(payload,'userName','user_name')),
      hatif_contact_id: uuid(field(payload,'contactId','contact_id')),
      transcription_text: text(transcription?.text), ai_summary: text(field(payload,'summary')), sentiment,
      evaluation_criteria_result: field(payload,'evaluationCriteriaResult','evaluation_criteria_result') ?? null,
      dtmf_digit: text(field(payload,'selectedDigit','digit','optionDigit','option_digit')),
      dtmf_label: text(field(payload,'selectedOption','optionLabel','option_label')),
      raw_event: stripHatifRecordingUrls(top),
    },
  };
}

export function hatifContactLabel(name: unknown, code: unknown): string {
  const clean = (value: unknown) => String(value ?? '').replace(/\s+/g,' ').trim();
  const person = clean(name), suffix = clean(code);
  const label = person && suffix ? `${person} · ${suffix}` : person || suffix;
  return Array.from(label).slice(0,100).join('');
}

export type HatifContactPlan = { action: 'write' | 'keep' | 'skip'; contactId?: string; name?: string };
export function planHatifContact(input: { desiredName: string; sentName?: string | null; contact?: { id?: string; name?: string | null; phoneNumber?: string | null; isAnonymous?: boolean } | null }): HatifContactPlan {
  const existing = input.contact;
  if (!existing) return { action: 'write', name: input.desiredName };
  const current = existing.name?.trim() ?? '';
  if (existing.isAnonymous === false && current && current !== input.sentName && current !== input.desiredName) {
    return { action: 'keep', contactId: existing.id };
  }
  if (current === input.desiredName) return { action: 'skip', contactId: existing.id };
  return { action: 'write', contactId: existing.id, name: input.desiredName };
}

type Credentials = { clientId: string; clientSecret: string };
type HatifClientOptions = {
  connectionId: string; credentials: Credentials; transport?: typeof fetch;
  now?: () => number; origin?: string; timeoutMs?: number;
};
const tokenCache = new Map<string, { token: string; expiresAt: number }>();
export function clearHatifTokenCache(connectionId?: string): void {
  if (connectionId) tokenCache.delete(connectionId); else tokenCache.clear();
}

export function createHatifClient(options: HatifClientOptions) {
  const origin = options.origin ?? HATIF_API_ORIGIN;
  if (origin !== HATIF_API_ORIGIN || !options.credentials.clientId || !options.credentials.clientSecret) throw new HatifError(503,'Hatif configuration unavailable');
  const transport = options.transport ?? fetch;
  const now = options.now ?? Date.now;
  const timeout = options.timeoutMs ?? 12_000;
  async function token(force = false): Promise<string> {
    const cached = tokenCache.get(options.connectionId);
    if (!force && cached && cached.expiresAt > now()) return cached.token;
    const res = await transport(`${origin}/connect/token`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: options.credentials.clientId, client_secret: options.credentials.clientSecret, grant_type: 'client_credentials', scope: 'VoxaAPI' }).toString(),
    });
    if (!res.ok) throw new HatifError(res.status,'Hatif authentication failed');
    const raw = await res.json().catch(() => null) as Record<string, unknown> | null;
    const access = text(raw?.access_token), seconds = Number(raw?.expires_in ?? 3600);
    if (!access || access.length > 8192) throw new HatifError(502,'Hatif returned an invalid token');
    tokenCache.set(options.connectionId,{ token: access, expiresAt: now() + Math.max(60,seconds - 60) * 1000 });
    return access;
  }
  function assertPath(path: string, method: string): void {
    const allowed = (method === 'GET' && ['/v1/channels/service-account','/v1/workspaces/users','/v1/contacts'].includes(path))
      || (method === 'POST' && ['/v1/contacts','/v1/contacts/search'].includes(path))
      || (['GET','PUT'].includes(method) && /^\/v1\/contacts\/[0-9a-f-]{36}$/i.test(path));
    if (!allowed) throw new HatifError(503,'Unreviewed Hatif path');
  }
  async function request(path: string, init: { method?: string; query?: Record<string,string|number>; body?: unknown } = {}, retry = true): Promise<Response> {
    const method = init.method ?? 'GET';
    assertPath(path,method);
    const url = new URL(path,origin);
    for (const [key,value] of Object.entries(init.query ?? {})) url.searchParams.set(key,String(value));
    const res = await transport(url.toString(), {
      method, redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { Authorization: `Bearer ${await token()}`, Accept: 'application/json', ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (res.status === 401 && retry) { tokenCache.delete(options.connectionId); await token(true); return request(path,init,false); }
    if (!res.ok) {
      const retryAfter = Math.max(0,Number(res.headers.get('retry-after')) || 0);
      throw new HatifError(res.status,`Hatif request failed (${res.status})`,retryAfter);
    }
    return res;
  }
  async function json(path: string, init: Parameters<typeof request>[1] = {}): Promise<unknown> {
    const res = await request(path,init);
    const value = await res.json().catch(() => null);
    if (!value || typeof value !== 'object') throw new HatifError(502,'Invalid Hatif response');
    return value;
  }
  return {
    async check(): Promise<void> { await token(); await json('/v1/channels/service-account',{ query: { SkipCount: 0, MaxResultCount: 1, type: 'PhoneNumber' } }); },
    async channels() {
      const raw = await json('/v1/channels/service-account',{ query: { SkipCount: 0, MaxResultCount: 100, type: 'PhoneNumber' } }) as Record<string,unknown>;
      if (!Array.isArray(raw.items) || raw.items.length > 100) throw new HatifError(502,'Invalid Hatif channel list');
      return raw.items.map(item => {
        const row = object(item) ?? {}, phone = object(row.phoneNumber);
        const id = uuid(row.id);
        if (!id) throw new HatifError(502,'Invalid Hatif channel identity');
        return { id, name: text(row.name) ?? '', number: normalizeHatifPhone(phone?.number ?? row.phoneNumber), workspaceId: uuid(row.workspaceId) };
      });
    },
    async users() {
      // This join is published but not observed live; see docs/calling/providers/hatif.md §3.4.
      const raw = await json('/v1/workspaces/users');
      if (!Array.isArray(raw) || raw.length > 1000) throw new HatifError(502,'Invalid Hatif staff list');
      return raw.flatMap(item => {
        const row = object(item) ?? {}, id = text(row.userId) ?? text(row.id);
        return id ? [{ id, userId: id, name: text(row.name) ?? '', email: text(row.email), active: true }] : [];
      });
    },
    async findContact(phoneNumber: string) {
      const raw = await json('/v1/contacts/search',{ method: 'POST', body: { phoneNumber, customPropertyFilters: [], skipCount: 0, maxResultCount: 20, sorting: '' } }) as Record<string,unknown>;
      if (!Array.isArray(raw.items)) throw new HatifError(502,'Invalid Hatif contact list');
      const wanted = normalizeHatifPhone(phoneNumber);
      const matches = raw.items.map(object).filter((row): row is Record<string,unknown> => !!row && normalizeHatifPhone(row.phoneNumber) === wanted);
      if (matches.length > 1) throw new HatifError(409,'Hatif returned duplicate contacts');
      const match = matches[0];
      return match ? { id: text(match.id) ?? undefined, name: text(match.name), phoneNumber: text(match.phoneNumber), isAnonymous: match.isAnonymous === true } : null;
    },
    async saveContact(phoneNumber: string, name: string, contactId?: string) {
      const raw = contactId
        ? await json(`/v1/contacts/${contactId}`,{ method: 'PUT', body: { name } })
        : await json('/v1/contacts',{ method: 'POST', body: { name, phoneNumber } });
      const wrapped = object((raw as Record<string,unknown>).id) ?? object(raw) ?? {};
      return text((raw as Record<string,unknown>).id) ?? text(wrapped.id) ?? contactId ?? null;
    },
  };
}
