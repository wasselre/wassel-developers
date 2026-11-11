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

/** Cloud API recipients are international digits without `+`; a chat id's suffix is dropped. */
export function recipientDigits(value: string): string {
  const digits = value.replace(/@(c\.us|s\.whatsapp\.net)$/, '').replace(/^\+/, '').replace(/[\s-]/g, '');
  if (!/^[1-9][0-9]{6,14}$/.test(digits)) throw new GraphInputError('The recipient is not an international phone number.');
  return digits;
}

export function graphUrl(path: string, version: string = whatsappCloudCapability.graphVersion): string {
  return `${GRAPH_ORIGIN}/${version}/${path}`;
}

export const BUSINESS_SCOPED_USER_ID = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;

/** Meta's BSUID send uses recipient, without to; a phone send keeps its existing shape. */
export function cloudRecipient(value: string): { recipient_type: 'individual'; recipient: string } | { recipient_type: 'individual'; to: string } {
  if (BUSINESS_SCOPED_USER_ID.test(value)) return { recipient_type: 'individual', recipient: value };
  return { recipient_type: 'individual', to: recipientDigits(value) };
}

export function subscribeAppRequest(auth: GraphAuth, wabaId: string, callbackUri: string, verifyToken: string): GraphRequest {
  if (callbackUri.length > 200 || !callbackUri.startsWith('https://') || !verifyToken) throw new GraphInputError('The webhook override is not complete.');
  return post(auth, `${graphId(wabaId, 'The WhatsApp account id')}/subscribed_apps`, {
    override_callback_uri: callbackUri,
    verify_token: verifyToken,
  });
}

export function registerPhoneRequest(auth: GraphAuth, phoneNumberId: string, pin: string): GraphRequest {
  if (!/^[0-9]{6}$/.test(pin)) throw new GraphInputError('The registration PIN must have six digits.');
  return post(auth, `${graphId(phoneNumberId, 'The phone number id')}/register`, { messaging_product: 'whatsapp', pin });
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
    ...cloudRecipient(to),
    ...(options.replyTo ? { context: { message_id: options.replyTo } } : {}),
    type: 'text',
    text: { body, preview_url: options.previewUrl === true },
  });
}

export function templateRequest(auth: GraphAuth, phoneNumberId: string, to: string, template: TemplateMessage): GraphRequest {
  if (!/^[a-z0-9_]{1,512}$/.test(template.name)) throw new GraphInputError('The template name is not valid.');
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    ...cloudRecipient(to),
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
    ...cloudRecipient(to),
    type: kind,
    [kind]: payload,
  });
}

export interface InteractiveParts {
  body: string;
  header?: string | null;
  footer?: string | null;
}

function interactiveFrame(parts: InteractiveParts, bodyMax: number): Record<string, unknown> {
  const body = parts.body.trim();
  if (body === '' || body.length > bodyMax) throw new GraphInputError('The message text is empty or too long.');
  const header = parts.header?.trim();
  const footer = parts.footer?.trim();
  if ((header?.length ?? 0) > 60 || (footer?.length ?? 0) > 60) throw new GraphInputError('A header or footer is longer than 60 characters.');
  return {
    ...(header ? { header: { type: 'text', text: header } } : {}),
    body: { text: body },
    ...(footer ? { footer: { text: footer } } : {}),
  };
}

const CHOICE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

/** Up to three reply buttons; the customer's tap comes back as a `button_reply` with the id. */
export function buttonsRequest(auth: GraphAuth, phoneNumberId: string, to: string, parts: InteractiveParts, buttons: Array<{ id: string; title: string }>): GraphRequest {
  if (buttons.length < 1 || buttons.length > 3) throw new GraphInputError('A message takes one to three buttons.');
  for (const b of buttons) {
    if (!CHOICE_ID.test(b.id) || b.title.trim() === '' || b.title.length > 20) throw new GraphInputError('A button needs an id and a title of up to 20 characters.');
  }
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    ...cloudRecipient(to),
    type: 'interactive',
    interactive: {
      type: 'button',
      ...interactiveFrame(parts, 1024),
      action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
    },
  });
}

/** A menu of up to ten rows behind one button; the choice comes back as a `list_reply`. */
export function listRequest(
  auth: GraphAuth,
  phoneNumberId: string,
  to: string,
  parts: InteractiveParts,
  button: string,
  rows: Array<{ id: string; title: string; description?: string | null }>,
): GraphRequest {
  if (button.trim() === '' || button.length > 20) throw new GraphInputError('The list button needs a label of up to 20 characters.');
  if (rows.length < 1 || rows.length > 10) throw new GraphInputError('A list takes one to ten rows.');
  for (const r of rows) {
    if (!CHOICE_ID.test(r.id) || r.title.trim() === '' || r.title.length > 24 || (r.description?.length ?? 0) > 72) {
      throw new GraphInputError('A row needs an id, a title of up to 24 characters and a description of up to 72.');
    }
  }
  return post(auth, messagePath(phoneNumberId), {
    messaging_product: 'whatsapp',
    ...cloudRecipient(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      ...interactiveFrame(parts, 4096),
      action: {
        button,
        sections: [{ rows: rows.map((r) => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }],
      },
    },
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

/** Downloads a received file from the URL Meta's media answer gave, which only Meta's file host serves. */
export function mediaDownloadRequest(auth: GraphAuth, url: unknown): GraphRequest {
  let parsed: URL;
  try {
    parsed = new URL(typeof url === 'string' ? url : '');
  } catch {
    // Meta's answer had no usable link; nothing can be downloaded.
    throw new GraphInputError('Meta gave no download link for this file.');
  }
  if (parsed.origin !== 'https://lookaside.fbsbx.com' || !parsed.pathname.startsWith('/whatsapp_business/attachments/')) {
    throw new GraphInputError('The download link is not on Meta\'s file host.');
  }
  return { url: parsed.toString(), init: { method: 'GET', headers: { Authorization: `Bearer ${auth.token}` } } };
}

export const TEMPLATE_FIELDS = 'id,name,language,status,category,components,quality_score,rejected_reason';

/** One page of the account's templates, newest first as Meta returns them. */
export function listTemplatesRequest(auth: GraphAuth, wabaId: string, after: string | null = null): GraphRequest {
  if (after !== null && !/^[A-Za-z0-9_=-]{1,500}$/.test(after)) throw new GraphInputError('The page cursor is not valid.');
  const path = `${graphId(wabaId, 'The WhatsApp account id')}/message_templates`;
  return {
    url: `${graphUrl(path, auth.version)}?fields=${TEMPLATE_FIELDS}&limit=100${after ? `&after=${after}` : ''}`,
    init: { method: 'GET', headers: { Authorization: `Bearer ${auth.token}` } },
  };
}

export type TemplateCategory = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';

export interface TemplateDraft {
  name: string;
  language: string;
  category: TemplateCategory;
  components: unknown[];
}

/** Submits a new template for Meta's review; its status comes back by polling the list. */
export function createTemplateRequest(auth: GraphAuth, wabaId: string, draft: TemplateDraft): GraphRequest {
  if (!/^[a-z0-9_]{1,512}$/.test(draft.name)) throw new GraphInputError('A template name takes small English letters, digits and underscores.');
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(draft.language)) throw new GraphInputError('The language code is not valid.');
  if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(draft.category)) throw new GraphInputError('The category is not valid.');
  if (!Array.isArray(draft.components) || draft.components.length === 0) throw new GraphInputError('A template needs a body.');
  return post(auth, `${graphId(wabaId, 'The WhatsApp account id')}/message_templates`, {
    name: draft.name,
    language: draft.language,
    category: draft.category,
    components: draft.components,
  });
}

/** Deletes one language of a template by its id, or every language when no id is given. */
export function deleteTemplateRequest(auth: GraphAuth, wabaId: string, name: string, templateId: string | null = null): GraphRequest {
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new GraphInputError('The template name is not valid.');
  const query = `name=${name}${templateId ? `&hsm_id=${graphId(templateId, 'The template id')}` : ''}`;
  return {
    url: `${graphUrl(`${graphId(wabaId, 'The WhatsApp account id')}/message_templates`, auth.version)}?${query}`,
    init: { method: 'DELETE', headers: { Authorization: `Bearer ${auth.token}` } },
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

const LINE = new Set([0, 3, 10, 190, 368, 131005, 131031, 131037, 131042, 131045, 131048, 133005, 133006, 133008, 133009, 133010, 133015, 133016]);
const RATE = new Set([4, 80007, 80008, 130429, 131056]);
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
