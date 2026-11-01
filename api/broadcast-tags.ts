import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/broadcast-tags — adds a broadcast's tag in ManyChat to the
 * recipients frozen in the app (docs/manychat-broadcasts.md).
 *
 * Body: { action: 'status' } → whether the ManyChat key works
 *       { action: 'run', id } → tag the next recipients within the time budget
 *       { action: 'create_contacts', id } → create ManyChat WhatsApp contacts for
 *         the broadcast's clients who have none; they join the broadcast
 *
 * The caller's own token runs app_broadcast_begin, so only a Sales manager can
 * start or continue. The work then runs with the service role: the tag is
 * found or created by its exact name, then added contact by contact, paced
 * under ManyChat's 10/s limit. The browser repeats 'run' until nothing remains;
 * a closed page leaves the rest pending for the next press.
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { createClient } from '@supabase/supabase-js';
import { withAuth, jsonOk, jsonError } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { assertProjectUrl } from '../src/lib/isolation/policy.js';
import { manychatTags as binding } from '../config/runtimeBindings.js';
import { manychatTagsClient, manychatTagsKey, ManyChatTagError } from './_lib/manychatTags/client.js';
import { runCreateContacts, runTagging, type Progress, type TagResult } from './_lib/manychatTags/run.js';
import { readNodeBodyLimited, PayloadTooLargeError, sendPayloadTooLarge } from './_lib/httpBody.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function nodeToWebRequest(nodeReq: IncomingMessage): Promise<Request> {
  const url = new URL(nodeReq.url ?? '/', `https://${(nodeReq.headers.host as string | undefined) ?? 'localhost'}`);
  const headers = new Headers();
  for (const [k, v] of Object.entries(nodeReq.headers)) {
    if (typeof v === 'string') headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(', '));
  }
  const method = nodeReq.method ?? 'GET';
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readNodeBodyLimited(nodeReq, 16_384);
  return new Request(url.toString(), { method, headers, body });
}

function userDatabase(req: Request) {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(assertProjectUrl(url), key, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get('authorization')! } } });
}

async function handle(req: Request): Promise<Response> {
  return withAuth(req, async () => {
    if (req.method !== 'POST') return jsonError(405, 'POST required');
    let input: Record<string, unknown>;
    try { input = (await req.json()) as Record<string, unknown>; } catch { return jsonError(400, 'invalid JSON body'); }
    const key = manychatTagsKey();
    if (!binding.tagWritesEnabled || process.env[binding.enableEnvironmentVariable] !== 'true' || !key)
      return Response.json({ error: 'Adding tags in ManyChat is not switched on.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
    const user = userDatabase(req);
    const svc = makeServiceClient('api:broadcast-tags');
    if (!user || !svc) return jsonError(500, 'Server database settings are missing.');
    const client = manychatTagsClient(key);

    if (input.action === 'status') {
      // Same gate as running: only a Sales manager learns whether the key works.
      const { error } = await user.rpc('app_broadcasts_list');
      if (error) return jsonError(403, 'Sales manager required.');
      try { return jsonOk({ ready: true, page: await client.pageName() }); }
      catch (e) { return jsonOk({ ready: false, error: e instanceof Error ? e.message : String(e) }); }
    }
    if (!['run', 'create_contacts'].includes(String(input.action)) || typeof input.id !== 'string' || !UUID_RE.test(input.id)) return jsonError(400, 'Unsupported request.');
    const rpcOf = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
      const { data, error } = await svc.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data as T;
    };

    if (input.action === 'create_contacts') {
      const allowed = await user.rpc('app_broadcast_missing_begin', { p_id: input.id });
      if (allowed.error) return jsonError(/Permission|42501/.test(allowed.error.message) ? 403 : 404, allowed.error.message);
      try {
        const r = await runCreateContacts(client, {
          claim: (id, limit) => rpcOf('app_broadcast_missing_claim', { p_id: id, p_limit: limit }),
          finish: (id, results) => rpcOf('app_broadcast_missing_finish', { p_id: id, p_results: results }),
        }, input.id, { perSecond: binding.tagsPerSecond, budgetMs: binding.runBudgetSeconds * 1000 });
        return jsonOk({ ...r, broadcast: await rpcOf('app_broadcast_summary', { p_id: input.id }) });
      } catch (e) {
        return Response.json({ error: e instanceof ManyChatTagError ? e.message : 'Unable to create the contacts now.' }, { status: 502 });
      }
    }

    const begun = await user.rpc('app_broadcast_begin', { p_id: input.id });
    if (begun.error) return jsonError(/Permission|42501/.test(begun.error.message) ? 403 : /not_found/.test(begun.error.message) ? 404 : 409, begun.error.message);
    const b = begun.data as { id: string; tag_name: string; manychat_tag_id: number | null };
    const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
      const { data, error } = await svc.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data as T;
    };
    try {
      const progress = await runTagging(client, {
        setTag: (id, tagId) => rpc('app_broadcast_set_tag', { p_id: id, p_tag_id: tagId }),
        claim: async (id, limit) => (await rpc<{ contact_id: string }[]>('app_broadcast_claim', { p_id: id, p_limit: limit })).map((r) => r.contact_id),
        finish: (id, results: TagResult[], error) => rpc<Progress>('app_broadcast_finish', { p_id: id, p_results: results, p_error: error }),
      }, b, { perSecond: binding.tagsPerSecond, budgetMs: binding.runBudgetSeconds * 1000 });
      return jsonOk(progress);
    } catch (e) {
      const message = e instanceof ManyChatTagError ? e.message : 'Unable to add the tags now.';
      await svc.rpc('app_broadcast_finish', { p_id: b.id, p_results: [], p_error: message });
      return Response.json({ error: message }, { status: e instanceof ManyChatTagError && e.status === 429 ? 429 : 502 });
    }
  });
}

async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  let req: Request;
  try { req = await nodeToWebRequest(nodeReq); }
  catch (err) {
    if (err instanceof PayloadTooLargeError) return sendPayloadTooLarge(nodeRes, err.limitBytes);
    throw err;
  }
  const resp = await handle(req);
  nodeRes.statusCode = resp.status;
  for (const [k, v] of resp.headers) nodeRes.setHeader(k, v);
  nodeRes.setHeader('Cache-Control', 'no-store');
  nodeRes.end(Buffer.from(await resp.arrayBuffer()));
}

export default isolatedHandler(handler);
