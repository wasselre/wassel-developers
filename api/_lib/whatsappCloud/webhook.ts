/**
 * Meta's WhatsApp Cloud API webhooks: the subscription handshake, the
 * signature check and the payload, normalized.
 *
 * Pure functions: no database and no network. The endpoint
 * (`api/webhook/whatsapp-cloud.ts`) checks the signature first and only then
 * parses. Field names follow Meta's messages webhook reference. A field Meta
 * adds later is ignored, and a malformed entry is skipped with a reason
 * instead of failing the whole delivery, because Meta retries a failed
 * delivery and a retry would fail the same way.
 */

export interface CloudError {
  code: number | null;
  title: string | null;
  message: string | null;
  details: string | null;
}

export interface CloudMedia {
  id: string;
  mimeType: string | null;
  sha256: string | null;
  caption: string | null;
  filename: string | null;
  /** True for a voice note (an `audio` message recorded in WhatsApp). */
  voice: boolean;
}

/** Click-to-WhatsApp ad details. Meta sends them on the first message from an ad. */
export interface CloudReferral {
  sourceUrl: string | null;
  sourceId: string | null;
  sourceType: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  ctwaClid: string | null;
}

export interface CloudReply {
  /** `button` answers a template's quick-reply button; the other two answer an interactive message. */
  kind: 'button' | 'button_reply' | 'list_reply';
  id: string | null;
  title: string;
}

export interface CloudInboundMessage {
  kind: 'message';
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string | null;
  messageId: string;
  /** `from` exactly as Meta sent it; omitted when the customer hides their number. */
  from: string | null;
  /** `from` when it is a phone number in international digits, otherwise null. */
  fromPhone: string | null;
  /** The business-scoped user id when Meta sends one. */
  userId: string | null;
  profileName: string | null;
  /** When the customer sent it; null when Meta's timestamp is missing or unreadable. */
  sentAt: string | null;
  type: string;
  /** Text, a caption, a reply's title or a contact's name: whatever reads as the message's words. */
  text: string | null;
  media: CloudMedia | null;
  location: { latitude: number; longitude: number; name: string | null; address: string | null } | null;
  reaction: { messageId: string; emoji: string | null } | null;
  reply: CloudReply | null;
  contextMessageId: string | null;
  referral: CloudReferral | null;
  errors: CloudError[];
}

export interface CloudStatus {
  kind: 'status';
  wabaId: string;
  phoneNumberId: string;
  messageId: string;
  /** `sent`, `delivered`, `read` or `failed` today; kept as text so a new value is recorded, not dropped. */
  status: string;
  at: string | null;
  recipient: string | null;
  recipientUserId: string | null;
  conversationId: string | null;
  /** Deprecated by Meta; retained for audit only, never for charging. */
  billable: boolean | null;
  pricingCategory: string | null;
  pricingModel: string | null;
  pricingType: string | null;
  errors: CloudError[];
}

/** Errors Meta reports for the account or number rather than for one message. */
export interface CloudAccountError {
  kind: 'error';
  wabaId: string;
  phoneNumberId: string | null;
  errors: CloudError[];
}

/** Any other webhook field (template status, quality, account updates), passed through for whoever handles it. */
export interface CloudOtherChange {
  kind: 'change';
  wabaId: string;
  field: string;
  value: unknown;
}

export type CloudEvent = CloudInboundMessage | CloudStatus | CloudAccountError | CloudOtherChange;

export interface ParsedWebhook {
  events: CloudEvent[];
  /** One line per entry that could not be read, for the log. */
  skipped: string[];
}

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Meta's timestamps are Unix seconds, usually as a string. */
export function unixToIso(value: unknown): string | null {
  const seconds = num(value);
  if (seconds === null || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** International phone digits. A business-scoped user id has letters and a dot, so it never matches. */
export function phoneDigits(value: string | null): string | null {
  return value !== null && /^[1-9][0-9]{6,14}$/.test(value) ? value : null;
}

function errorsOf(value: unknown): CloudError[] {
  return list(value).flatMap((item) => {
    const e = obj(item);
    if (!e) return [];
    const data = obj(e.error_data);
    return [{
      code: num(e.code),
      title: str(e.title),
      message: str(e.message),
      details: str(data?.details),
    }];
  });
}

function mediaOf(value: unknown): CloudMedia | null {
  const m = obj(value);
  const id = str(m?.id);
  if (!m || !id) return null;
  return {
    id,
    mimeType: str(m.mime_type),
    sha256: str(m.sha256),
    caption: str(m.caption),
    filename: str(m.filename),
    voice: m.voice === true,
  };
}

function referralOf(value: unknown): CloudReferral | null {
  const r = obj(value);
  if (!r) return null;
  return {
    sourceUrl: str(r.source_url),
    sourceId: str(r.source_id),
    sourceType: str(r.source_type),
    headline: str(r.headline),
    body: str(r.body),
    mediaType: str(r.media_type),
    ctwaClid: str(r.ctwa_clid),
  };
}

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

function contentOf(message: Obj, type: string): Pick<CloudInboundMessage, 'text' | 'media' | 'location' | 'reaction' | 'reply'> {
  const none = { text: null, media: null, location: null, reaction: null, reply: null };
  if (type === 'text') return { ...none, text: str(obj(message.text)?.body) };
  if (MEDIA_TYPES.has(type)) {
    const media = mediaOf(message[type]);
    return { ...none, media, text: media?.caption ?? null };
  }
  if (type === 'location') {
    const l = obj(message.location);
    const latitude = num(l?.latitude);
    const longitude = num(l?.longitude);
    if (latitude === null || longitude === null) return none;
    const name = str(l?.name);
    const address = str(l?.address);
    return { ...none, text: name ?? address, location: { latitude, longitude, name, address } };
  }
  if (type === 'reaction') {
    const r = obj(message.reaction);
    const target = str(r?.message_id);
    return target ? { ...none, reaction: { messageId: target, emoji: str(r?.emoji) } } : none;
  }
  if (type === 'button') {
    const b = obj(message.button);
    const title = str(b?.text);
    return title ? { ...none, text: title, reply: { kind: 'button', id: str(b?.payload), title } } : none;
  }
  if (type === 'interactive') {
    const i = obj(message.interactive);
    const kind = str(i?.type);
    if (kind === 'button_reply' || kind === 'list_reply') {
      const answer = obj(i?.[kind]);
      const title = str(answer?.title);
      return title ? { ...none, text: title, reply: { kind, id: str(answer?.id), title } } : none;
    }
    return none;
  }
  if (type === 'contacts') {
    const first = obj(list(message.contacts)[0]);
    return { ...none, text: str(obj(first?.name)?.formatted_name) };
  }
  return none;
}

function messageOf(raw: unknown, wabaId: string, phoneNumberId: string, displayPhone: string | null, contacts: Obj[]): CloudInboundMessage | string {
  const message = obj(raw);
  if (!message) return 'message is not an object';
  const messageId = str(message.id);
  const from = str(message.from);
  const fromUserId = str(message.from_user_id);
  const type = str(message.type) ?? 'unknown';
  if (!messageId || (!from && !fromUserId)) return 'message without id or sender';
  const contact = contacts.find((c) => (from && str(c.wa_id) === from) || (fromUserId && str(c.user_id) === fromUserId)) ?? null;
  const userId = fromUserId ?? str(contact?.user_id) ?? (phoneDigits(from) ? null : from);
  return {
    kind: 'message',
    wabaId,
    phoneNumberId,
    displayPhone,
    messageId,
    from,
    fromPhone: phoneDigits(from),
    userId,
    profileName: str(obj(contact?.profile)?.name),
    sentAt: unixToIso(message.timestamp),
    type,
    ...contentOf(message, type),
    contextMessageId: str(obj(message.context)?.id),
    referral: referralOf(message.referral),
    errors: errorsOf(message.errors),
  };
}

function statusOf(raw: unknown, wabaId: string, phoneNumberId: string): CloudStatus | string {
  const s = obj(raw);
  if (!s) return 'status is not an object';
  const messageId = str(s.id);
  const status = str(s.status);
  if (!messageId || !status) return 'status without message id or value';
  const pricing = obj(s.pricing);
  return {
    kind: 'status',
    wabaId,
    phoneNumberId,
    messageId,
    status,
    at: unixToIso(s.timestamp),
    recipient: str(s.recipient_id),
    recipientUserId: str(s.recipient_user_id),
    conversationId: str(obj(s.conversation)?.id),
    billable: typeof pricing?.billable === 'boolean' ? pricing.billable : null,
    pricingCategory: str(pricing?.category),
    pricingModel: str(pricing?.pricing_model),
    pricingType: str(pricing?.type),
    errors: errorsOf(s.errors),
  };
}

/** Normalizes one webhook delivery. Never throws: an unreadable part becomes a line in `skipped`. */
export function parseWebhook(body: unknown): ParsedWebhook {
  const events: CloudEvent[] = [];
  const skipped: string[] = [];
  const root = obj(body);
  if (!root || root.object !== 'whatsapp_business_account') {
    return { events, skipped: ['not a WhatsApp Business Account webhook'] };
  }
  for (const rawEntry of list(root.entry)) {
    const entry = obj(rawEntry);
    const wabaId = str(entry?.id);
    if (!entry || !wabaId) {
      skipped.push('entry without an account id');
      continue;
    }
    for (const rawChange of list(entry.changes)) {
      const change = obj(rawChange);
      const field = str(change?.field);
      const value = obj(change?.value);
      if (!field || !value) {
        skipped.push(`entry ${wabaId}: change without field or value`);
        continue;
      }
      if (field !== 'messages') {
        events.push({ kind: 'change', wabaId, field, value });
        continue;
      }
      const metadata = obj(value.metadata);
      const phoneNumberId = str(metadata?.phone_number_id);
      const displayPhone = str(metadata?.display_phone_number);
      const accountErrors = errorsOf(value.errors);
      if (accountErrors.length > 0) events.push({ kind: 'error', wabaId, phoneNumberId, errors: accountErrors });
      if (!phoneNumberId) {
        if (list(value.messages).length > 0 || list(value.statuses).length > 0) skipped.push(`entry ${wabaId}: messages without a phone number id`);
        continue;
      }
      const contacts = list(value.contacts).map(obj).filter((c): c is Obj => c !== null);
      for (const raw of list(value.messages)) {
        const parsed = messageOf(raw, wabaId, phoneNumberId, displayPhone, contacts);
        if (typeof parsed === 'string') skipped.push(`entry ${wabaId}: ${parsed}`);
        else events.push(parsed);
      }
      for (const raw of list(value.statuses)) {
        const parsed = statusOf(raw, wabaId, phoneNumberId);
        if (typeof parsed === 'string') skipped.push(`entry ${wabaId}: ${parsed}`);
        else events.push(parsed);
      }
    }
  }
  return { events, skipped };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Checks `X-Hub-Signature-256`: HMAC-SHA256 of the raw body under the app secret.
 * It must run on the bytes as received; re-serialized JSON gives a different signature.
 */
export async function verifySignature(rawBody: Uint8Array, header: string | null, appSecret: string | undefined): Promise<boolean> {
  if (!header || !appSecret) return false;
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header.trim())?.[1];
  if (!hex) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, rawBody));
  return bytesEqual(mac, hexBytes(hex.toLowerCase()));
}

/** Meta's subscription check: echo `hub.challenge` only for a `subscribe` with our verify token. */
export function subscriptionAnswer(params: URLSearchParams, verifyToken: string | undefined): { status: 200; body: string } | { status: 403 } {
  const challenge = params.get('hub.challenge');
  const token = params.get('hub.verify_token') ?? '';
  if (params.get('hub.mode') !== 'subscribe' || !challenge || !verifyToken) return { status: 403 };
  const encoder = new TextEncoder();
  return bytesEqual(encoder.encode(token), encoder.encode(verifyToken)) ? { status: 200, body: challenge } : { status: 403 };
}
