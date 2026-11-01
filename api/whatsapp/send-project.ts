import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/send-project — a salesperson sends a project to a client
 * from their OWN WhatsApp line (docs/whatsapp/sales-lines.md).
 *
 * Body: { clientId?, taskId?, projectId, lang: 'ar'|'en', body?, fileIds?: uuid[], reference } — clientId, or for a
 *       missed call from a number that is not a client yet, its taskId alone.
 *
 * The database decides everything (app_project_send_prepare): the caller's
 * own ready sales line (never another line, never the default), the client's
 * phone, the project's message (editable per send) and the
 * files, which must be the project's own sendable files. Then the server sends,
 * in order and paced: the text, then each file. A page refresh cannot cut it
 * short. Every part is recorded in chat_messages and activity_log, and the
 * send and its results in app_project_sends; the task keeps the evidence. The
 * same reference never sends twice.
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { sendMessage, HaberchatError, WhatsAppLineDownError } from '../_lib/whatsappGateway.js';
import { authorizeWhatsappSend, logSendAttempt, recordOutboundMessage } from '../_lib/whatsappSendAuth.js';
import { lineDownResponse } from '../_lib/whatsappLine.js';
import { outgoingFileName } from '../_lib/whatsappMediaFacts.js';
import { readNodeBodyLimited, PayloadTooLargeError, sendPayloadTooLarge, MAX_REQUEST_BODY_BYTES } from '../_lib/httpBody.js';

export const config = { runtime: 'nodejs', maxDuration: 120 };

const SERVICE_NAME = 'api:whatsapp-send-project';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_RE = /^[A-Za-z0-9_-]{8,80}$/;
/** Pause between the parts of one project (text → files): an ordinary person's pace. */
const PART_GAP_MS = 3500;
const SIGNED_URL_TTL_S = 900;

type Plan = { replay: boolean; send_id?: string; session?: string; phone?: string; body?: string; send?: unknown;
  files?: Array<{ id: string; name: string | null; mime: string | null; bucket: string | null; path: string }> };
type PartResult = { part: 'text' | 'file'; file_id?: string; outcome: 'accepted' | 'failed'; wid?: string; error?: string };

async function nodeToWebRequest(nodeReq: IncomingMessage): Promise<Request> {
  const host = (nodeReq.headers.host as string | undefined) ?? 'localhost';
  const url = new URL(nodeReq.url ?? '/', `https://${host}`);
  const headers = new Headers();
  for (const [k, v] of Object.entries(nodeReq.headers)) {
    if (typeof v === 'string') headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(', '));
  }
  const method = nodeReq.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readNodeBodyLimited(nodeReq, MAX_REQUEST_BODY_BYTES);
  return new Request(url.toString(), { method, headers, body });
}

async function writeWebResponseToNode(webResp: Response, nodeRes: ServerResponse): Promise<void> {
  nodeRes.statusCode = webResp.status;
  for (const [k, v] of webResp.headers) nodeRes.setHeader(k, v);
  nodeRes.end(Buffer.from(await webResp.arrayBuffer()));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  let req: Request;
  try { req = await nodeToWebRequest(nodeReq); }
  catch (err) {
    if (err instanceof PayloadTooLargeError) return sendPayloadTooLarge(nodeRes, err.limitBytes);
    throw err;
  }
  const resp = await withAuth(req, async (user) => {
    if (req.method !== 'POST') return jsonError(405, 'POST required');
    let input: Record<string, unknown>;
    try { input = (await req.json()) as Record<string, unknown>; } catch { return jsonError(400, 'invalid JSON body'); }
    const clientId = typeof input.clientId === 'string' ? input.clientId : '';
    const taskId = typeof input.taskId === 'string' && input.taskId ? input.taskId : null;
    const projectId = typeof input.projectId === 'string' ? input.projectId : '';
    const lang = input.lang === 'en' ? 'en' : input.lang === 'ar' ? 'ar' : '';
    const body = typeof input.body === 'string' ? input.body : null;
    const reference = typeof input.reference === 'string' ? input.reference : '';
    const fileIds = Array.isArray(input.fileIds) ? input.fileIds.filter((x): x is string => typeof x === 'string') : [];
    // No clientId: a missed call from a number that is not a client yet — its task carries the phone.
    if ((clientId ? !UUID_RE.test(clientId) : !taskId) || !UUID_RE.test(projectId) || (taskId && !UUID_RE.test(taskId))) return jsonError(400, 'clientId and projectId are required');
    if (!lang) return jsonError(400, 'lang must be ar or en');
    if (!REF_RE.test(reference)) return jsonError(400, 'reference is required');
    if (fileIds.length > 6 || fileIds.some((id) => !UUID_RE.test(id))) return jsonError(400, 'at most 6 file ids');

    const svc = makeServiceClient(SERVICE_NAME);
    if (!svc) return jsonError(500, 'server database credentials are not configured');
    const { data: appUser, error: userErr } = await svc.from('users').select('id').eq('auth_uid', user.userId).eq('is_active', true).maybeSingle();
    if (userErr || !appUser) return jsonError(403, 'Active account required');

    const { data: planData, error: prepErr } = await svc.rpc('app_project_send_prepare', {
      p_user: appUser.id, p_client: clientId || null, p_task: taskId, p_project: projectId, p_lang: lang, p_body: body,
      p_file_ids: fileIds, p_reference: reference,
    });
    if (prepErr) return jsonError(prepErr.code === '42501' ? 403 : 409, prepErr.message);
    const plan = planData as Plan;
    if (plan.replay) return jsonOk({ replayed: true, send: plan.send });
    const sendId = plan.send_id!, deviceId = plan.session!, phone = plan.phone!;

    const finish = async (results: PartResult[], error: string | null) => {
      const { data, error: finErr } = await svc.rpc('app_project_send_finish', { p_send: sendId, p_results: results, p_error: error });
      if (finErr) console.error('[send-project] finish failed', sendId, finErr.message);
      return data;
    };

    // The same conversation rule as every other send (the caller may message this client).
    const auth = await authorizeWhatsappSend({ req, user, phone, source: 'other' });
    if (!auth.ok) {
      await logSendAttempt({ user, chatWid: `${phone.replace(/\D/g, '')}@c.us`, deviceId, source: 'project_send', outcome: 'denied', reason: auth.reason });
      await finish([], auth.error);
      return jsonError(auth.status, auth.error);
    }

    const results: PartResult[] = [];
    const refused: { line?: WhatsAppLineDownError } = {};
    const sendPart = async (part: PartResult['part'], ref: string, args: { body?: string; mediaFileId?: string; mediaFileName?: string; recordedMedia?: string; fileId?: string }) => {
      try {
        const result = await sendMessage({ deviceId, phone, body: args.body, mediaFileId: args.mediaFileId, mediaFileName: args.mediaFileName, reference: ref });
        await recordOutboundMessage({ chatWid: auth.chatWid, deviceId, body: args.body ?? null, mediaFileId: args.recordedMedia ?? null,
          reference: ref, messageWid: result.wid, outcome: 'accepted', sendSource: 'project_send', sentBy: user.userId });
        await logSendAttempt({ user, chatWid: auth.chatWid, clientId: auth.clientId, conversationId: auth.conversationId, deviceId,
          source: 'project_send', outcome: 'accepted', messageWid: result.wid, hasMedia: !!args.mediaFileId });
        results.push({ part, file_id: args.fileId, outcome: 'accepted', wid: result.wid });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof WhatsAppLineDownError) refused.line = err;
        await recordOutboundMessage({ chatWid: auth.chatWid, deviceId, body: args.body ?? null, mediaFileId: args.recordedMedia ?? null,
          reference: ref, outcome: 'failed', sendSource: 'project_send' });
        await logSendAttempt({ user, chatWid: auth.chatWid, clientId: auth.clientId, conversationId: auth.conversationId, deviceId,
          source: 'project_send', outcome: 'failed', hasMedia: !!args.mediaFileId, error: msg });
        results.push({ part, file_id: args.fileId, outcome: 'failed', error: (err instanceof HaberchatError ? `${err.status} ` : '') + msg.slice(0, 200) });
        return false;
      }
    };

    // 1. The text. Without it nothing else is sent.
    if (!(await sendPart('text', `${reference}-t`, { body: plan.body }))) {
      const send = await finish(results, results[0]?.error ?? 'text not sent');
      if (refused.line) return lineDownResponse(refused.line, { send });
      return Response.json({ error: 'The message was not sent', send }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    // 2. Each file, in order, paced. A failed file does not stop the next one.
    for (const [i, file] of (plan.files ?? []).entries()) {
      await sleep(PART_GAP_MS);
      const { data: signed, error: signErr } = await svc.storage.from(file.bucket ?? 'wassel-files').createSignedUrl(file.path, SIGNED_URL_TTL_S);
      if (signErr || !signed?.signedUrl) { results.push({ part: 'file', file_id: file.id, outcome: 'failed', error: 'file unavailable' }); continue; }
      // The file's own name goes with it: without one the client receives "Untitled".
      await sendPart('file', `${reference}-f${i + 1}`, { mediaFileId: signed.signedUrl, mediaFileName: outgoingFileName(file.name, file.mime), recordedMedia: `crm-file:${file.id}`, fileId: file.id });
    }
    const send = await finish(results, results.some((r) => r.outcome === 'failed') ? 'some parts were not sent' : null);
    return jsonOk({ send, results });
  });
  await writeWebResponseToNode(resp, nodeRes);
}

export default isolatedHandler(handler);
