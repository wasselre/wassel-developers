import { manychatTags as binding } from '../../../config/runtimeBindings.js';

/**
 * ManyChat public API (https://api.manychat.com/swagger), limited to what
 * broadcast audiences need: page check, list/create tags, add one tag to one
 * subscriber. src/lib/isolation/manychatTags.ts permits nothing else.
 *
 * `retry` says whether a failed call may be tried again. Adding a tag twice is
 * harmless, so timeouts and server errors are retried; a rejection (unknown
 * subscriber, bad tag) is final.
 */
export class ManyChatTagError extends Error {
  constructor(public status: number, public code: string, message: string, public retry: boolean, public retryAfterMs?: number) { super(message); }
}
export interface ManyChatTag { id: number; name: string }
/** A contact as bot call tasks pass it to the database (app_bot_call_request). */
export interface ManyChatContact { name: string; whatsapp_phone: string; phone: string; tags: string[]; fields: { id: string; value: string }[] }

/** Reads getInfo's answer defensively: IDs as strings, field values as text, empty fields dropped. */
export function contactFromInfo(data: unknown): ManyChatContact {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
  const id = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' && /^[0-9]{1,20}$/.test(v) ? v : null);
  const tags = (Array.isArray(d.tags) ? d.tags : []).map((t) => id((t as { id?: unknown })?.id)).filter((t): t is string => !!t);
  const fields = (Array.isArray(d.custom_fields) ? d.custom_fields : []).flatMap((f) => {
    const fid = id((f as { id?: unknown })?.id);
    const value = text((f as { value?: unknown })?.value).trim();
    return fid && value ? [{ id: fid, value: value.slice(0, 200) }] : [];
  });
  const name = text(d.name).trim() || [text(d.first_name), text(d.last_name)].join(' ').trim();
  return { name: name.slice(0, 120), whatsapp_phone: text(d.whatsapp_phone).slice(0, 32), phone: text(d.phone).slice(0, 32), tags, fields };
}

type Fetcher = typeof fetch;
const TIMEOUT_MS = 15_000;
const clean = (message: unknown) => String(message ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, 300);

export function manychatTagsKey(value = process.env[binding.credentialEnvironmentVariable]): string | null {
  const key = value?.trim();
  // Public API keys are "<page id>:<token>"; refuse a key for any other account.
  return key && key.startsWith(`${binding.accountId}:`) && key.length > binding.accountId.length + 8 ? key : null;
}

// JSON numbers lose precision above 2^53, which would address a different subscriber.
export function subscriberNumber(id: string): number {
  const value = Number(id);
  if (!/^[0-9]{1,16}$/.test(id) || !Number.isSafeInteger(value)) throw new ManyChatTagError(0, 'invalid_subscriber', 'Unsupported subscriber identifier.', false);
  return value;
}

export function manychatTagsClient(key: string, fetcher: Fetcher = fetch) {
  async function request<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, query?: Record<string, string>): Promise<T> {
    let response: Response;
    const url = new URL(path, binding.apiOrigin);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    try {
      response = await fetcher(url, {
        method, signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ManyChatTagError(0, 'network_unavailable', 'ManyChat did not respond.', true);
    }
    let payload: { status?: string; data?: unknown; message?: unknown } = {};
    try { payload = await response.json(); } catch { /* Classified by status below. */ }
    if (response.ok && payload.status === 'success') return payload.data as T;
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'));
      throw new ManyChatTagError(429, 'rate_limited', 'ManyChat rate limit reached.', true, Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 30) * 1000 : undefined);
    }
    if (response.status === 401 || response.status === 403) throw new ManyChatTagError(response.status, 'unauthorized', 'ManyChat rejected the API key.', false);
    if (response.status >= 500 || response.ok) throw new ManyChatTagError(response.status, 'provider_error', 'ManyChat failed to process the request.', true);
    throw new ManyChatTagError(response.status, 'rejected', clean(payload.message) || 'ManyChat rejected the request.', false);
  }
  return {
    async pageName(): Promise<string> {
      const data = await request<{ name?: unknown }>('GET', '/fb/page/getInfo');
      return String(data?.name ?? '');
    },
    async tags(): Promise<ManyChatTag[]> {
      const data = await request<{ id?: unknown; name?: unknown }[]>('GET', '/fb/page/getTags');
      return (Array.isArray(data) ? data : []).filter((t) => Number.isSafeInteger(t?.id) && typeof t?.name === 'string')
        .map((t) => ({ id: t.id as number, name: t.name as string }));
    },
    async createTag(name: string): Promise<ManyChatTag> {
      const data = await request<{ tag?: { id?: unknown; name?: unknown } }>('POST', '/fb/page/createTag', { name });
      if (!Number.isSafeInteger(data?.tag?.id)) throw new ManyChatTagError(200, 'unexpected_response', 'ManyChat did not return the new tag.', true);
      return { id: data!.tag!.id as number, name: String(data!.tag!.name ?? name) };
    },
    /** A new WhatsApp contact (`whatsappPhone` like +9665…); returns its subscriber ID. */
    async createSubscriber(whatsappPhone: string, name: string): Promise<string> {
      const [first, ...rest] = name.trim().split(/\s+/);
      const data = await request<{ id?: unknown }>('POST', '/fb/subscriber/createSubscriber', {
        first_name: first || 'عميل', last_name: rest.join(' '), whatsapp_phone: whatsappPhone, has_opt_in_sms: false, has_opt_in_email: false,
      });
      const id = String(data?.id ?? '');
      if (!/^[0-9]{1,16}$/.test(id)) throw new ManyChatTagError(200, 'unexpected_response', 'ManyChat did not return the new contact.', false);
      return id;
    },
    /** An existing contact with this phone, if ManyChat finds one. */
    async findByPhone(phone: string): Promise<string | null> {
      const data = await request<unknown>('GET', '/fb/subscriber/findBySystemField', undefined, { phone });
      const first = Array.isArray(data) ? data[0] : data;
      const id = String((first as { id?: unknown } | null)?.id ?? '');
      return /^[0-9]{1,16}$/.test(id) ? id : null;
    },
    /** One contact as ManyChat holds it: name, WhatsApp number, tag IDs and set custom fields. */
    async subscriberInfo(subscriberId: string): Promise<ManyChatContact> {
      const data = await request<Record<string, unknown>>('GET', '/fb/subscriber/getInfo', undefined, { subscriber_id: String(subscriberNumber(subscriberId)) });
      return contactFromInfo(data);
    },
    addTag: async (subscriberId: string, tagId: number) =>
      request<unknown>('POST', '/fb/subscriber/addTag', { subscriber_id: subscriberNumber(subscriberId), tag_id: tagId }).then(() => undefined),
  };
}
export type ManyChatTagsClient = ReturnType<typeof manychatTagsClient>;
