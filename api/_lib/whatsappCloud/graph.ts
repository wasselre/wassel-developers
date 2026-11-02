/**
 * Requests to Meta's WhatsApp Cloud API and what its errors mean.
 *
 * Builders return `{ url, init }` and never send anything: the caller passes
 * them to the guarded fetch, so the egress allowlist sees every call. Error
 * codes follow Meta's WhatsApp error-code reference (read 2026-11-02).
 */

import { GRAPH_ORIGIN, whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';

export { GRAPH_ORIGIN };

export interface GraphAuth {
  /** A system-user token for this company's own WhatsApp account. Never logged. */
  token: string;
  version?: string;
}

export interface GraphRequest {
  url: string;
  init: RequestInit;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document' | 'sticker';

export interface TemplateMessage {
  name: string;
  /** Meta's language code for the approved translation, e.g. `ar` or `en`. */
  language: string;
  components?: unknown[];
}

const GRAPH_ID = /^[0-9]{5,30}$/;

export class GraphInputError extends Error {}

function graphId(value: string, what: string): string {
  if (!GRAPH_ID.test(value)) throw new GraphInputError(`${what} is not a Meta id.`);
  return value;
}

/** Meta shows a number as "+1 555-194-5085"; the line registry keeps "+15551945085". */
export function registryPhone(display: unknown): string | null {
  if (typeof display !== 'string') return null;
  const digits = display.replace(/\D/g, '');
  return /^[1-9][0-9]{7,14}$/.test(digits) ? `+${digits}` : null;
}

/** Cloud API recipients are international digits without `+`. */
export function recipientDigits(value: string): string {
  const digits = value.replace(/^\+/, '').replace(/[\s-]/g, '');
  if (!/^[1-9][0-9]{6,14}$/.test(digits)) throw new GraphInputError('The recipient is not an international phone number.');
  return digits;
}

export function graphUrl(path: string, version: string = whatsappCloudCapability.graphVersion): string {
  return `${GRAPH_ORIGIN}/${version}/${path}`;
}

function post(auth: GraphAuth, path: string, body: unknown): GraphRequest {
  return {
    url: graphUrl(path, auth.version),
    init: {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  };
}

function messagePath(phoneNumberId: string): string {
  return `${graphId(phoneNumberId, 'The phone number id')}/messages`;
}

export function textRequest(auth: GraphAuth, phoneNumberId: string, to: string, body: string, options: { previewUrl?: boolean; replyTo?: string } = {}): GraphRequest {
  if (body.trim() === '') throw new GraphInputError('The message is empty.');
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipientDigits(to),
    ...(options.replyTo ? { context: { message_id: options.replyTo } } : {}),
    type: 'text',
    text: { body, preview_url: options.previewUrl === true },
  });
}

export function templateRequest(auth: GraphAuth, phoneNumberId: string, to: string, template: TemplateMessage): GraphRequest {
  if (!/^[a-z0-9_]{1,512}$/.test(template.name)) throw new GraphInputError('The template name is not valid.');
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipientDigits(to),
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      ...(template.components && template.components.length > 0 ? { components: template.components } : {}),
    },
  });
}

export function mediaRequest(
  auth: GraphAuth,
  phoneNumberId: string,
  to: string,
  kind: MediaKind,
  media: { id?: string; link?: string; caption?: string; filename?: string },
): GraphRequest {
  if (!media.id && !media.link) throw new GraphInputError('The media has no id or link.');
  if (media.link && !media.link.startsWith('https://')) throw new GraphInputError('A media link must be https.');
  const payload: Record<string, string> = media.id ? { id: graphId(media.id, 'The media id') } : { link: media.link as string };
  // Meta refuses captions on audio and stickers, and file names outside documents.
  if (media.caption && kind !== 'audio' && kind !== 'sticker') payload.caption = media.caption;
  if (media.filename && kind === 'document') payload.filename = media.filename;
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipientDigits(to),
    type: kind,
    [kind]: payload,
  });
}

/** Marks a customer's message as read, which also shows them the blue ticks. */
export function markReadRequest(auth: GraphAuth, phoneNumberId: string, messageId: string): GraphRequest {
  return post(auth, messagePath(phoneNumberId), { messaging_product: 'whatsapp', status: 'read', message_id: messageId });
}

/** Asks Meta where a received file can be downloaded; the answer's URL needs the same token. */
export function mediaInfoRequest(auth: GraphAuth, mediaId: string): GraphRequest {
  return {
    url: graphUrl(graphId(mediaId, 'The media id'), auth.version),
    init: { method: 'GET', headers: { Authorization: `Bearer ${auth.token}` } },
  };
}

/** The number's name, quality and limits, to show in Settings and to check a connection. */
export function phoneNumberInfoRequest(auth: GraphAuth, phoneNumberId: string): GraphRequest {
  const fields = 'display_phone_number,verified_name,name_status,quality_rating,messaging_limit_tier,code_verification_status,platform_type,throughput,status';
  return {
    url: `${graphUrl(graphId(phoneNumberId, 'The phone number id'), auth.version)}?fields=${fields}`,
    init: { method: 'GET', headers: { Authorization: `Bearer ${auth.token}` } },
  };
}

/** The id Meta gives a sent message: `messages[0].id` (a `wamid.`). */
export function sentMessageId(body: unknown): string | null {
  const messages = (body as { messages?: Array<{ id?: unknown }> } | null)?.messages;
  const id = Array.isArray(messages) ? messages[0]?.id : null;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export type GraphErrorKind =
  /** More than 24 hours since the customer last wrote: only an approved template can go. */
  | 'window_closed'
  /** The customer can't receive this: not on WhatsApp, opted out of marketing, or held back by Meta. */
  | 'recipient'
  /** Too fast; the same send can be tried again later. */
  | 'rate_limited'
  /** The template is missing, paused, disabled or filled in wrongly. */
  | 'template'
  /** Our request was wrong. */
  | 'invalid'
  /** Meta's side failed; the same send can be tried again. */
  | 'temporary'
  /** The line itself can't send: token, permission, payment, registration or a restricted account. */
  | 'line'
  | 'unknown';

export interface GraphError {
  kind: GraphErrorKind;
  code: number | null;
  subcode: number | null;
  message: string;
  /** Safe to try the same send again later. */
  retryable: boolean;
  /** Stop every send on this line until a person fixes it; retrying would only fail again or cost money. */
  pauseLine: boolean;
}

const LINE = new Set([0, 3, 10, 190, 368, 131005, 131031, 131037, 131042, 131045, 131048, 133010]);
const RATE = new Set([4, 80007, 130429, 131056]);
const TEMPORARY = new Set([1, 2, 131000, 131016, 131057, 133004]);
const RECIPIENT = new Set([131021, 131026, 131049, 131050, 130472]);
const TEMPLATE = new Set([132000, 132001, 132005, 132007, 132012, 132015, 132016]);
const INVALID = new Set([100, 131008, 131009, 131051, 131052, 131053, 135000]);

export function classifyGraphError(httpStatus: number, body: unknown): GraphError {
  const error = (body as { error?: { code?: unknown; error_subcode?: unknown; message?: unknown; error_data?: { details?: unknown } } } | null)?.error;
  const code = typeof error?.code === 'number' ? error.code : null;
  const subcode = typeof error?.error_subcode === 'number' ? error.error_subcode : null;
  const details = typeof error?.error_data?.details === 'string' ? error.error_data.details : null;
  const message = details ?? (typeof error?.message === 'string' ? error.message : `Meta answered HTTP ${httpStatus}.`);
  const result = (kind: GraphErrorKind, retryable: boolean, pauseLine: boolean): GraphError => ({ kind, code, subcode, message, retryable, pauseLine });
  if (code === 131047) return result('window_closed', false, false);
  if (code !== null && (LINE.has(code) || (code >= 200 && code <= 299))) return result('line', false, true);
  if (code !== null && RATE.has(code)) return result('rate_limited', true, false);
  if (code !== null && TEMPORARY.has(code)) return result('temporary', true, false);
  if (code !== null && RECIPIENT.has(code)) return result('recipient', false, false);
  if (code !== null && TEMPLATE.has(code)) return result('template', false, false);
  if (code !== null && INVALID.has(code)) return result('invalid', false, false);
  if (httpStatus === 401 || httpStatus === 403) return result('line', false, true);
  if (httpStatus === 429) return result('rate_limited', true, false);
  if (httpStatus >= 500) return result('temporary', true, false);
  return result('unknown', false, false);
}

/** Whether a free-form message may go: the customer wrote within the last 24 hours. */
export function serviceWindowOpen(lastCustomerMessageAt: string | null, now: number = Date.now()): boolean {
  if (!lastCustomerMessageAt) return false;
  const at = Date.parse(lastCustomerMessageAt);
  return Number.isFinite(at) && now - at < 24 * 60 * 60 * 1000;
}
