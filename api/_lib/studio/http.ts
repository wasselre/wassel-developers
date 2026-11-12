/**
 * POST /api/marketing-studio: the Studio's writes. One JSON action per request.
 *
 * The caller's session is verified, then the action's own permission is checked
 * with that session through app_authorize; only then does anything run. See
 * ./actions.ts, ./designActions.ts and ./brochureActions.ts. Nothing here calls a model: AI work is a job the writer's,
 * the designer's or the brochure designer's worker runs.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';
import { PayloadTooLargeError, readNodeBodyLimited, sendPayloadTooLarge } from '../httpBody.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { Refused, STUDIO_ACTIONS, type StudioCtx, type StudioReply } from './actions.js';
import { DESIGN_ACTIONS } from './designActions.js';
import { BROCHURE_ACTIONS } from './brochureActions.js';

const BODY_LIMIT = 512 * 1024;

export interface StudioDeps {
  authorize(req: Request, need: Need): Promise<{ user: SupabaseClient; authUid: string }>;
  service(): SupabaseClient | null;
  actorOf(svc: SupabaseClient, authUid: string): Promise<string | null>;
  actions: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }>;
}

function userDatabase(req: Request): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), key, { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get('authorization')! } } });
}

const defaults: StudioDeps = {
  authorize: async (req, need) => {
    const who = await verifySupabaseJWT(req);
    const user = userDatabase(req);
    if (!(await hasAnyPermission(user, [need]))) throw new AuthError(403, 'Workspace permission required.');
    return { user, authUid: who.userId };
  },
  service: () => makeServiceClient('api:marketing-studio'),
  actorOf: async (svc, authUid) => {
    const r = await svc.from('users').select('id').eq('auth_uid', authUid).maybeSingle();
    if (r.error) throw new Error(`user read failed: ${r.error.message}`);
    return (r.data as { id: string } | null)?.id ?? null;
  },
  actions: { ...STUDIO_ACTIONS, ...DESIGN_ACTIONS, ...BROCHURE_ACTIONS },
};

export async function studioHttp(req: Request, dependencies: Partial<StudioDeps> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (req.method !== 'POST') return reply({ error: 'POST required.' }, 405);
  if (new URL(req.url).search) return reply({ error: 'Unsupported request.' }, 400);
  let body: Record<string, unknown>;
  try { body = await req.json() as Record<string, unknown>; }
  catch { return reply({ error: 'Invalid request.' }, 400); }
  const action = typeof body?.action === 'string' ? deps.actions[body.action] : undefined;
  if (!action || !Object.prototype.hasOwnProperty.call(deps.actions, String(body.action))) return reply({ error: 'Unknown action.' }, 400);
  try {
    const { user, authUid } = await deps.authorize(req, action.need);
    const svc = deps.service();
    if (!svc) return reply({ error: 'Server database settings are missing.' }, 503);
    const actor = await deps.actorOf(svc, authUid);
    const out = await action.run({ svc, user, actor, body });
    return reply(out.body, out.status);
  } catch (e) {
    if (e instanceof Refused) return reply({ error: e.message, error_ar: e.ar, code: e.code, ...e.extra }, e.status);
    if (e instanceof AuthError) return reply({ error: e.message }, e.status);
    console.error(`[marketing-studio] ${String(body.action)} failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: 'The Studio could not finish that. Try again.', error_ar: 'تعذّر إكمال الطلب. أعد المحاولة.' }, 500);
  }
}

export async function nodeHandler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  let body: string | undefined;
  if (req.method === 'POST') {
    try { body = req.body !== undefined ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body)) : (await readNodeBodyLimited(req, BODY_LIMIT)).toString('utf8'); }
    catch (e) {
      if (e instanceof PayloadTooLargeError) return sendPayloadTooLarge(res, e.limitBytes);
      throw e;
    }
    if (Buffer.byteLength(body) > BODY_LIMIT) return sendPayloadTooLarge(res, BODY_LIMIT);
  }
  const response = await studioHttp(new Request(new URL(req.url ?? '/api/marketing-studio', 'https://app.invalid'), { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
