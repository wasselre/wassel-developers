import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/agent-try — the settings page's Try it panel.
 *
 * A manager types as a customer. app_wa_agent_try_start checks assistant.try under the
 * caller's own JWT and writes a row; the answer is 202 at once, and the turn runs after
 * the response. The page follows the row (app_wa_agent_try_get). Nothing here can send:
 * see runAssistantTry.
 *
 * Body: { messages: [{ role: 'customer' | 'agent', text }] } — the conversation so far.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';
import { withAuth, jsonError } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { runAssistantTry } from '../_lib/appAgent/runtime.js';
import { readNodeBodyLimited, PayloadTooLargeError, sendPayloadTooLarge } from '../_lib/httpBody.js';

export const config = { runtime: 'nodejs', maxDuration: 120 };

const MAX_BODY_BYTES = 32_000;

async function start(req: Request): Promise<Response> {
  return withAuth(req, async () => {
    if (req.method !== 'POST') return jsonError(405, 'POST required');
    await requirePermission(req, [['sales', 'assistant.try']]);
    let input: { messages?: unknown };
    try { input = (await req.json()) as typeof input; } catch { return jsonError(400, 'invalid JSON body'); }
    const { data, error } = await scopedClient(req).rpc('app_wa_agent_try_start', { p_messages: input.messages ?? null });
    if (error) return jsonError(error.code === '42501' ? 403 : error.code === 'WS429' ? 429 : 422, error.message);
    const id = data as string;
    // Nothing waits for the turn: it continues after this response.
    waitUntil(runAssistantTry(getServiceSupabase(), id).catch((failure: unknown) => {
      console.error('[agent-try] the try could not run:', failure instanceof Error ? failure.message : String(failure));
    }));
    return Response.json({ id }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  });
}

async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  let body: Buffer;
  try {
    body = nodeReq.method === 'POST' ? await readNodeBodyLimited(nodeReq, MAX_BODY_BYTES) : Buffer.alloc(0);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return sendPayloadTooLarge(nodeRes, error.limitBytes);
    throw error;
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeReq.headers)) if (typeof value === 'string') headers.set(key, value);
  const url = new URL(nodeReq.url ?? '/api/whatsapp/agent-try', `https://${nodeReq.headers.host ?? 'localhost'}`);
  const response = await start(new Request(url, { method: nodeReq.method, headers, body: nodeReq.method === 'POST' ? new Uint8Array(body) : undefined }));
  nodeRes.statusCode = response.status;
  for (const [key, value] of response.headers) nodeRes.setHeader(key, value);
  nodeRes.end(Buffer.from(await response.arrayBuffer()));
}

export default isolatedHandler(handler);
