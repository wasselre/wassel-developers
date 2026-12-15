/**
 * POST /api/marketing-studio: the Studio's writes. One JSON action per request.
 *
 * The caller's session is verified, then the action's own permission is checked
 * with that session through app_authorize; only then does anything run. See
 * ./actions.ts, ./designActions.ts, ./brochureActions.ts and ./contentActions.ts. Before any action runs, every record and
 * project it names must belong to a marketing client the caller sees (guardClients). Nothing here calls a model: AI work is a job the writer's,
 * the designer's or the brochure designer's worker runs.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';
import { PayloadTooLargeError, readNodeBodyLimited, sendPayloadTooLarge } from '../httpBody.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { Refused, STUDIO_ACTIONS, clientDenied, contentTarget, type StudioCtx, type StudioReply } from './actions.js';
import { DESIGN_ACTIONS } from './designActions.js';
import { BROCHURE_ACTIONS } from './brochureActions.js';
import { CONTENT_ACTIONS } from './contentActions.js';

const BODY_LIMIT = 512 * 1024;

export interface StudioDeps {
  authorize(req: Request, need: Need): Promise<{ user: SupabaseClient; authUid: string }>;
  service(): SupabaseClient | null;
  actorOf(svc: SupabaseClient, authUid: string): Promise<string | null>;
  actions: Record<string, { need: Need; run: (ctx: StudioCtx) => Promise<StudioReply> }>;
  /** Refuses an action that names a record or project of a marketing client the caller does not see. */
  guard(user: SupabaseClient, action: string, body: Record<string, unknown>): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_TABLES: Record<string, string> = {
  card_id: 'mos_writing_cards', design_id: 'mos_designs', brochure_id: 'mos_brochures', content_id: 'mos_content',
  package_id: 'app_mkt_packages', asset_id: 'mos_assets', flag_id: 'app_mkt_material_flags', campaign_id: 'mos_campaigns',
  writing_profile_id: 'mos_writing_profiles', design_profile_id: 'mos_design_profiles', brochure_profile_id: 'mos_brochure_profiles',
};
/** A bare profile_id is the profile of the action's own kind. */
const profileTable = (action: string) => (action.startsWith('design_') ? 'mos_design_profiles' : action.startsWith('brochure_') ? 'mos_brochure_profiles' : 'mos_writing_profiles');

/**
 * Every Marketing record an action names, by table, and its project. The actions write as the service role, where row
 * security and the client write guard do not see the caller, so the endpoint checks the caller's clients first
 * (docs/marketing/clients.md "Separation").
 */
export function clientRefs(action: string, body: Record<string, unknown>): { refs: Record<string, string[]>; project: string | null } {
  const refs: Record<string, string[]> = {};
  const add = (table: string, v: unknown) => { if (typeof v === 'string' && UUID.test(v)) (refs[table] ??= []).push(v); };
  for (const [key, table] of Object.entries(REF_TABLES)) add(table, body[key]);
  add(profileTable(action), body.profile_id);
  const brief = body.brief && typeof body.brief === 'object' ? body.brief as Record<string, unknown> : null;
  if (brief) add('mos_writing_profiles', brief.writing_profile_id);
  const project = typeof body.project_id === 'string' && UUID.test(body.project_id) ? body.project_id : null;
  return { refs, project };
}

async function guardClients(user: SupabaseClient, action: string, body: Record<string, unknown>): Promise<void> {
  const { refs, project } = clientRefs(action, body);
  if (project) await contentTarget(user, project);
  if (!Object.keys(refs).length) return;
  const r = await user.rpc('app_mkt_refs_visible', { p_refs: refs });
  if (r.error) throw new Error(`client check failed: ${r.error.message}`);
  if (r.data !== true) throw clientDenied();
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
  actions: { ...STUDIO_ACTIONS, ...DESIGN_ACTIONS, ...BROCHURE_ACTIONS, ...CONTENT_ACTIONS },
  guard: guardClients,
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
    await deps.guard(user, String(body.action), body);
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
