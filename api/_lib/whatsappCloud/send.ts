/**
 * Sending on an official line: what the inbox's send route and automated sends call
 * when the line is Meta's (`api/_lib/whatsappGateway.ts`). It answers in the gateway's
 * shape, `{ wid, status, reference }`, so the route records the message as it does any
 * other, and Meta's receipts then move its ack through the webhook.
 */

import { getServiceSupabase } from '../supabaseServer.js';
import { observeLine } from '../whatsappLine.js';
import { HaberchatError } from '../whatsappTypes.js';
import { classifyGraphError, GraphInputError, sentMessageId, textRequest, type GraphError } from './graph.js';
import type { CloudLineRecord } from './lines.js';

export interface CloudSendInput {
  phone?: string;
  body?: string;
  mediaFileId?: string;
  quotedWid?: string;
  reference?: string;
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

export async function sendOnCloudLine(line: CloudLineRecord, input: CloudSendInput, token: string | undefined = process.env.APP_WA_CLOUD_TOKEN): Promise<{ wid: string; status: string; reference: string | null }> {
  if (!line.active) throw new HaberchatError(409, 'This official line is not active yet. Check it in Settings → WhatsApp.');
  if (input.mediaFileId) throw new HaberchatError(422, 'Files cannot be sent on an official line yet.');
  if (!input.phone) throw new HaberchatError(400, 'An official line sends to one customer\'s phone.');
  if (!input.body?.trim()) throw new HaberchatError(400, 'The message is empty.');
  if (!token) throw new HaberchatError(503, 'This deployment has no token for its official line.');

  let request;
  try {
    // Meta can quote only its own message ids; a gateway-era id would be refused.
    const replyTo = input.quotedWid?.startsWith('wamid.') ? input.quotedWid : undefined;
    request = textRequest({ token }, line.phoneNumberId, input.phone, input.body, { replyTo });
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
    throw new HaberchatError(refusal.status, refusal.message, { code: refusal.code, meta_code: error.code });
  }
  const wid = sentMessageId(body);
  if (!wid) throw new HaberchatError(502, 'Meta accepted the message but returned no id, so it cannot be tracked.');
  await reportState(line, 'WORKING');
  return { wid, status: 'sent', reference: input.reference ?? null };
}
