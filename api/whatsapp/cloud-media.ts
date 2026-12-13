import { isolatedHandler } from '../_lib/isolation.js';
import { nodeRoute } from '../_lib/whatsappCloud/nodeRoute.js';
/**
 * GET /api/whatsapp/cloud-media?id=wc_<media id>
 *
 * A file a customer sent on an official line. The bubble asks for it like any other file; the
 * caller must be able to read the message it came in (chat_messages' own row security). Meta
 * keeps a file for 30 days and serves it only with this company's token, so the first read
 * downloads it from Meta and keeps a copy in storage, and later reads come from the copy.
 */

import { withAuth, jsonError } from '../_lib/auth.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { holdsAny } from '../_lib/workspaceAccess.js';
import { classifyGraphError, mediaDownloadRequest, mediaInfoRequest } from '../_lib/whatsappCloud/graph.js';
import { cloudLineBySession } from '../_lib/whatsappCloud/lines.js';
import { refusalFor } from '../_lib/whatsappCloud/send.js';
import { tokenForLine } from '../_lib/whatsappCloud/token.js';

export const config = { runtime: 'nodejs', regions: ['bom1'], maxDuration: 60 };

const BUCKET = 'wassel-files';

function file(bytes: ArrayBuffer, mime: string): Response {
  return new Response(bytes, { status: 200, headers: { 'Content-Type': mime, 'Cache-Control': 'private, max-age=3600' } });
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    const id = new URL(req.url).searchParams.get('id') ?? '';
    const mediaId = /^wc_([0-9]{5,30})$/.exec(id)?.[1];
    if (!mediaId) return jsonError(400, 'id must be an official line file');
    const caller = scopedClient(req);
    if (!(await holdsAny(caller, [['sales', 'conversations.view']]))) return jsonError(403, 'Conversations permission required');
    const { data: rows, error } = await caller.from('chat_messages').select('device_id, media_mime').eq('media_file_id', id).limit(1);
    if (error) return jsonError(500, `The message could not be read: ${error.message}`);
    let message: { device_id: string; media_mime: string | null } | null = (rows as Array<{ device_id: string; media_mime: string | null }>)[0] ?? null;
    if (!message) {
      // Somebody who only holds the customer's open reply sees no message row; the database says whether the file is in it.
      const { data: held, error: heldError } = await caller.rpc('app_open_reply_file', { p_file: id });
      if (heldError) return jsonError(500, `The message could not be read: ${heldError.message}`);
      message = held as { device_id: string; media_mime: string | null } | null;
    }
    if (!message) return jsonError(404, 'File not found');

    const storage = getServiceSupabase().storage.from(BUCKET);
    const path = `whatsapp-media/cloud/${mediaId}`;
    const kept = await storage.download(path);
    if (kept.data) return file(await kept.data.arrayBuffer(), message.media_mime ?? kept.data.type ?? 'application/octet-stream');

    const line = await cloudLineBySession(message.device_id);
    if (!line) return jsonError(410, 'This file can no longer be fetched from Meta');
    const token = await tokenForLine(line);
    if (!token) return jsonError(410, 'This file can no longer be fetched from Meta');
    const auth = { token };
    const infoRequest = mediaInfoRequest(auth, mediaId);
    const info = await fetch(infoRequest.url, infoRequest.init);
    const infoBody = (await info.json().catch(() => null)) as { url?: unknown; mime_type?: unknown } | null;
    if (!info.ok) {
      // Meta forgets a file after 30 days.
      if (info.status === 404 || info.status === 400) return jsonError(410, 'Meta no longer has this file');
      const refusal = refusalFor(classifyGraphError(info.status, infoBody));
      return Response.json({ error: refusal.message, code: refusal.code }, { status: refusal.status });
    }
    const downloadRequest = mediaDownloadRequest(auth, infoBody?.url);
    const download = await fetch(downloadRequest.url, downloadRequest.init);
    if (!download.ok) return jsonError(502, `Meta did not hand over the file (HTTP ${download.status})`);
    const bytes = await download.arrayBuffer();
    const mime = typeof infoBody?.mime_type === 'string' ? infoBody.mime_type : message.media_mime ?? 'application/octet-stream';
    const { error: keepError } = await storage.upload(path, bytes, { contentType: mime, upsert: true });
    // The person still gets the file; the next read just asks Meta again.
    if (keepError) console.error(`[cloud-media] keeping ${mediaId} failed:`, keepError.message);
    return file(bytes, mime);
  });
}

// Vercel's Node runtime passes Node's request and response: nodeRoute adapts them.
export default isolatedHandler(nodeRoute(handler));
