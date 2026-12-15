/**
 * Sending on an official line: what the inbox's send route, the template and flow senders and
 * broadcasts call when the line is Meta's (`api/_lib/whatsappGateway.ts`). It answers in the
 * gateway's shape, `{ wid, status, reference }`, so callers record the message as they do any
 * other, and Meta's receipts then move its ack through the webhook.
 */

import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { observeLine } from '../whatsappLine.js';
import { HaberchatError } from '../whatsappTypes.js';
import {
  buttonsRequest,
  classifyGraphError,
  GraphInputError,
  listRequest,
  mediaRequest,
  sentMessageId,
  templateRequest,
  textRequest,
  type GraphAuth,
  type GraphError,
  type GraphRequest,
  type MediaKind,
} from './graph.js';
import type { CloudLineRecord } from './lines.js';
import { tokenForLine } from './token.js';
import { templateLayout, templateSendComponents, TemplateFileMissing, TemplateValuesChanged } from '../../../src/lib/whatsappCloud/templateParts.js';
import { headerFileLink } from './templateMedia.js';

/** A stored file as Meta fetches it: a short-lived signed link, as the gateway sends it. */
export interface CloudMedia {
  url: string;
  mimetype?: string;
  filename?: string;
}

export interface CloudSendInput {
  phone?: string;
  body?: string;
  mediaFileId?: string;
  /** The file behind mediaFileId, resolved by whatsappGateway.ts, the API's one door to the gateway module. */
  media?: CloudMedia;
  mediaFileName?: string;
  mediaCaption?: string;
  quotedWid?: string;
  reference?: string;
}

export interface CloudSent {
  wid: string;
  status: string;
  reference: string | null;
}

/** What a person reads when Meta refuses, and the HTTP status the inbox gets. */
export function refusalFor(error: GraphError): { status: number; message: string; code: string } {
  switch (error.kind) {
    case 'window_closed':
      return { status: 409, code: 'WINDOW_CLOSED', message: 'More than 24 hours have passed since the customer last wrote. Only an approved template can be sent now.' };
    case 'recipient':
      return { status: 422, code: 'RECIPIENT_UNAVAILABLE', message: `WhatsApp could not deliver to this customer: ${error.message}` };
    case 'template':
      return { status: 422, code: 'TEMPLATE_REFUSED', message: `Meta refused the template: ${error.message}` };
    case 'rate_limited':
      return { status: 429, code: 'RATE_LIMITED', message: 'Meta asked us to slow down. Try again in a moment.' };
    case 'temporary':
      return { status: 503, code: 'META_UNAVAILABLE', message: 'Meta did not complete the send. Try again in a moment.' };
    case 'line':
      return { status: 503, code: 'LINE_REFUSED', message: `The official line cannot send until it is fixed: ${error.message}` };
    case 'invalid':
      return { status: 400, code: 'REQUEST_REFUSED', message: `Meta refused the message: ${error.message}` };
    default:
      return { status: 502, code: 'META_ERROR', message: `Meta refused the message: ${error.message}` };
  }
}

const reportedUp = new Map<string, number>();

async function reportState(line: CloudLineRecord, status: 'WORKING' | 'FAILED'): Promise<void> {
  // A working send says so at most once a minute per line; a failure always does.
  if (status === 'WORKING' && Date.now() - (reportedUp.get(line.session) ?? 0) < 60_000) return;
  if (status === 'WORKING') reportedUp.set(line.session, Date.now());
  else reportedUp.delete(line.session);
  await observeLine(getServiceSupabase(), line.session, status, 'meta');
}

/**
 * Sends one request built for this line. A refusal throws a HaberchatError with the person's
 * reason, the code and Meta's own code; a refusal of the line itself also marks it down.
 */
export async function sendCloudMessage(
  line: CloudLineRecord,
  build: (auth: GraphAuth) => GraphRequest,
  reference: string | null,
  token?: string,
): Promise<CloudSent> {
  if (!line.active) throw new HaberchatError(409, 'This official line is not active yet. Check it in the WhatsApp workspace → Lines.');
  const lineToken = await tokenForLine(line, token);
  if (!lineToken) throw new HaberchatError(503, 'This official line has no token.');
  let request: GraphRequest;
  try {
    request = build({ token: lineToken });
  } catch (err) {
    if (err instanceof GraphInputError) throw new HaberchatError(400, err.message);
    throw err;
  }

  const response = await fetch(request.url, request.init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = classifyGraphError(response.status, body);
    if (error.pauseLine) await reportState(line, 'FAILED');
    const refusal = refusalFor(error);
    throw new HaberchatError(refusal.status, refusal.message, { code: refusal.code, meta_code: error.code, retryable: error.retryable });
  }
  const wid = sentMessageId(body);
  if (!wid) throw new HaberchatError(502, 'Meta accepted the message but returned no id, so it cannot be tracked.');
  await reportState(line, 'WORKING');
  return { wid, status: 'sent', reference };
}

/** Meta's media types: JPEG and PNG pictures, MP4 and 3GP video, its audio formats; anything else goes as a file. */
export function cloudMediaKind(mime: string | undefined, filename: string | undefined): MediaKind {
  const type = (mime ?? '').toLowerCase();
  const ext = (filename ?? '').toLowerCase().split('.').pop() ?? '';
  if (type === 'image/jpeg' || type === 'image/png' || ['jpg', 'jpeg', 'png'].includes(ext)) return 'image';
  if (type === 'video/mp4' || type === 'video/3gpp' || ['mp4', '3gp'].includes(ext)) return 'video';
  if (['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'].includes(type) || ['aac', 'amr', 'mp3', 'm4a', 'ogg', 'opus'].includes(ext)) return 'audio';
  return 'document';
}

export async function sendOnCloudLine(line: CloudLineRecord, input: CloudSendInput, token?: string): Promise<CloudSent> {
  if (!input.phone) throw new HaberchatError(400, 'An official line sends to one customer\'s phone.');
  const phone = input.phone;
  const reference = input.reference ?? null;
  // Meta can quote only its own message ids; a gateway-era id would be refused.
  const replyTo = input.quotedWid?.startsWith('wamid.') ? input.quotedWid : undefined;

  if (input.mediaFileId || input.media) {
    if (!whatsappCloudCapability.mediaEnabled) throw new HaberchatError(422, 'Files cannot be sent on an official line until files are switched on for it.');
    const file = input.media;
    if (!file) throw new HaberchatError(500, 'A file for an official line must be resolved by the gateway before it is sent.');
    const filename = input.mediaFileName?.trim() || file.filename;
    const kind = cloudMediaKind(file.mimetype, filename);
    const caption = (input.mediaCaption ?? input.body)?.trim() || undefined;
    return sendCloudMessage(line, (auth) => mediaRequest(auth, line.phoneNumberId, phone, kind, { link: file.url, caption, filename }), reference, token);
  }
  if (!input.body?.trim()) throw new HaberchatError(400, 'The message is empty.');
  const body = input.body;
  return sendCloudMessage(line, (auth) => textRequest(auth, line.phoneNumberId, phone, body, { replyTo }), reference, token);
}

/** An approved template; the only kind of message that can open a conversation or go after 24 hours. */
export async function sendCloudTemplate(
  line: CloudLineRecord,
  phone: string,
  // `savedAt`: when a broadcast or a flow step saved these values; a template whose shape changed since refuses them.
  template: { name: string; language: string; bodyParams: string[]; savedAt?: string | null },
  reference: string | null,
  token?: string,
): Promise<CloudSent> {
  if (!whatsappCloudCapability.templateSendingEnabled) throw new HaberchatError(422, 'Templates cannot be sent on an official line until template sending is switched on.');
  const components = await templateComponentsFor(line, template);
  return sendCloudMessage(line, (auth) => templateRequest(auth, line.phoneNumberId, phone, { name: template.name, language: template.language, components }), reference, token);
}

/**
 * The template's parts as this company holds them decide what is filled: its header file, the body, each link's
 * ending and the offer code (src/lib/whatsappCloud/templateParts.ts). `bodyParams` is the sender's whole list of values.
 * A template not in the list yet (made at Meta, not refreshed) fills its body only, as before.
 */
async function templateComponentsFor(line: CloudLineRecord, template: { name: string; language: string; bodyParams: string[]; savedAt?: string | null }): Promise<unknown[]> {
  const { data, error } = await getServiceSupabase().from('app_whatsapp_templates').select('components, header_file, parts_changed_at')
    .eq('waba_id', line.wabaId).eq('name', template.name).eq('language', template.language).maybeSingle();
  if (error) throw new HaberchatError(503, 'The template could not be read; it is tried again.', { code: 'TEMPLATE_UNREADABLE', retryable: true });
  const row = data as { components: unknown; header_file: string | null; parts_changed_at?: string | null } | null;
  if (row?.parts_changed_at && template.savedAt && Date.parse(row.parts_changed_at) > Date.parse(template.savedAt)) {
    throw new HaberchatError(422, new TemplateValuesChanged().message, { code: 'TEMPLATE_VALUES_CHANGED' });
  }
  if (!row) {
    return template.bodyParams.length > 0
      ? [{ type: 'body', parameters: template.bodyParams.map((text) => ({ type: 'text', text: text.trim() === '' ? '-' : text.slice(0, 1024) })) }]
      : [];
  }
  const layout = templateLayout(Array.isArray(row.components) ? row.components : []);
  const media = layout.headerMedia && row.header_file
    ? { link: await headerFileLink(row.header_file), filename: layout.headerMedia === 'DOCUMENT' ? template.name.replace(/_/g, ' ') + '.pdf' : undefined }
    : null;
  try {
    return templateSendComponents(layout, template.bodyParams, media);
  } catch (err) {
    if (err instanceof TemplateFileMissing) throw new HaberchatError(422, err.message, { code: 'TEMPLATE_FILE_MISSING' });
    if (err instanceof TemplateValuesChanged) throw new HaberchatError(422, err.message, { code: 'TEMPLATE_VALUES_CHANGED' });
    throw err;
  }
}

export function sendCloudButtons(
  line: CloudLineRecord,
  phone: string,
  parts: { body: string; header: string | null; footer: string | null },
  buttons: Array<{ id: string; title: string }>,
  reference: string | null,
  token?: string,
): Promise<CloudSent> {
  return sendCloudMessage(line, (auth) => buttonsRequest(auth, line.phoneNumberId, phone, parts, buttons), reference, token);
}

export function sendCloudList(
  line: CloudLineRecord,
  phone: string,
  parts: { body: string; header: string | null; footer: string | null },
  button: string,
  rows: Array<{ id: string; title: string; description: string | null }>,
  reference: string | null,
  token?: string,
): Promise<CloudSent> {
  return sendCloudMessage(line, (auth) => listRequest(auth, line.phoneNumberId, phone, parts, button, rows), reference, token);
}
