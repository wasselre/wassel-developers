import { createClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { checkMetaConnection } from './connection.js';
import { campaignRequest } from './campaigns.js';
import { workflowService } from './workflowService.js';
import { changeRequest, recheckRequest, savedAudiences } from './management.js';
import { validMetaId, type ManagedChange } from '../../../src/lib/metaConnection/management.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';
import { PreflightBlocked } from '../marketingCompliance/assertPreflight.js';
import { metaBillingOverview } from './billingOverview.js';

function userDatabase(req: Request) {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), key, { auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('authorization')! } } });
}
// Workspace permissions per request: reading the connection is for Technical or
// campaign viewers, reading a campaign needs campaigns.view, and anything that
// creates, renames or pauses at Meta needs campaigns.push. Turning something on
// and changing a budget spend money, so each has its own permission.
const CONNECTION: Need[] = [['technical', 'connections.view'], ['marketing', 'campaigns.view']];
const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
const AUDIENCES: Need[] = [['marketing', 'campaigns.manage']];
// B23: the client-owned account's money and payment state, and the button that opens Meta's payment pop-up.
// The same people who see the spend statement on that page (BW-8).
const BILLING: Need[] = [['marketing', 'ads.spend_view']];
const CHANGE_NEEDS: Record<string, Need[]> = {
  object_pause: PUSH,
  object_rename: PUSH,
  object_resume: [['marketing', 'campaigns.activate']],
  object_budget: [['marketing', 'campaigns.budget']],
  object_recheck: VIEW,
};
const CHANGE_ACTION: Record<string, ManagedChange['action']> = { object_pause: 'pause', object_resume: 'resume', object_rename: 'rename', object_budget: 'budget' };
async function authorize(req: Request, needs: readonly Need[] = PUSH): Promise<void> {
  await verifySupabaseJWT(req);
  if (!(await hasAnyPermission(userDatabase(req), needs))) throw new AuthError(403, 'Workspace permission required.');
}

const defaults = { authorize, check: checkMetaConnection,
  workflow:(req:Request,id:string,action:'status'|'options'|'prepare'|'step',payload:Record<string,unknown>={})=>workflowService(userDatabase(req),id,action,payload),
  campaign: (req: Request, id: string, action: 'status' | 'create' | 'retry' | 'recheck') => campaignRequest(userDatabase(req), id, action),
  change: async (req: Request, metaId: string, change: ManagedChange) => changeRequest(metaId, change, (await verifySupabaseJWT(req)).userId),
  recheck: (_req: Request, id: string) => recheckRequest(id),
  audiences: () => savedAudiences(),
  billing: () => metaBillingOverview() };
export async function metaHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'Meta advertising changes are not activated.' }, 405);
  const url = new URL(req.url);
  const id = url.searchParams.get('campaign_id');
  const view=url.searchParams.get('view');
  if ([...url.searchParams.keys()].some(key => !['campaign_id','view','q'].includes(key)) || [...url.searchParams.keys()].some(key=>url.searchParams.getAll(key).length>1)
    || (view!==null&&!['workflow','options','audiences','billing'].includes(view))||((view==='audiences'||view==='billing')&&id!==null)||((view&&view!=='audiences'&&view!=='billing'||url.searchParams.has('q'))&&!id)||(url.searchParams.has('q')&&view!=='options')
    || (id !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) return reply({ error: 'Unsupported connection request.' }, 400);
  try {
    // The permission depends on the action, so the body is read before it is judged.
    const raw = req.method === 'POST' ? await req.text() : '';
    let parsed: unknown;
    try { parsed = raw ? JSON.parse(raw) : undefined; } catch { parsed = undefined; }
    const asked = parsed && typeof parsed === 'object' ? String((parsed as { action?: unknown }).action) : '';
    await deps.authorize(req, req.method === 'POST' ? CHANGE_NEEDS[asked] ?? PUSH : view === 'audiences' ? AUDIENCES : view === 'billing' ? BILLING : id ? VIEW : CONNECTION);
    if (req.method === 'POST') {
      if (url.search || !req.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'Unsupported campaign request.' }, 400);
      if (parsed === undefined) return reply({ error: 'Invalid campaign request.' }, 400);
      const body = parsed as Record<string, unknown>;
      if (asked === 'object_recheck') {
        if (Object.keys(body).some(key => !['action','change_id'].includes(key)) || typeof body.change_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.change_id)) return reply({ error: 'Unsupported change request.' }, 400);
        return reply(await deps.recheck(req, body.change_id));
      }
      if (CHANGE_ACTION[asked]) {
        if (Object.keys(body).some(key => !['action','meta_id','name','daily_budget','lifetime_budget'].includes(key)) || !validMetaId(body.meta_id)) return reply({ error: 'Unsupported change request.' }, 400);
        if (body.daily_budget !== undefined) return reply({ error: 'Daily budgets are not supported. Use a lifetime budget for this campaign.' }, 409);
        return reply(await deps.change(req, body.meta_id, { action: CHANGE_ACTION[asked]!, ...(typeof body.name === 'string' ? { name: body.name } : {}), ...(typeof body.lifetime_budget === 'number' ? { lifetimeBudget: body.lifetime_budget } : {}) }));
      }
      if(body&&typeof body==='object'&&!Array.isArray(body)&&['workflow_prepare','workflow_step'].includes(String(body.action))) {
        const allowed=body.action==='workflow_prepare'?['action','campaign_id','settings','content_ids','city_name']:['action','campaign_id','key','retry'];
        if(Object.keys(body).some(key=>!allowed.includes(key))||typeof body.campaign_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.campaign_id))return reply({error:'Unsupported workflow request.'},400);
        return reply(await deps.workflow(req,body.campaign_id,body.action==='workflow_prepare'?'prepare':'step',body));
      }
      if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['action','campaign_id'].includes(key))
        || !['create_paused','retry_paused','recheck'].includes(String(body.action)) || typeof body.campaign_id !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.campaign_id)) return reply({ error: 'Only an explicitly requested paused campaign is supported.' }, 400);
      return reply(await deps.campaign(req, body.campaign_id, body.action === 'create_paused' ? 'create' : body.action === 'retry_paused' ? 'retry' : 'recheck'));
    }
    if(view==='audiences')return reply({audiences:await deps.audiences()});
    if(view==='billing')return reply(await deps.billing());
    if(id&&view)return reply(await deps.workflow(req,id,view==='workflow'?'status':'options',url.searchParams.has('q')?{q:url.searchParams.get('q')}:{}));
    if (id) return reply(await deps.campaign(req, id, 'status'));
    return reply(await deps.check());
  } catch (error) {
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    if (error instanceof PreflightBlocked) return reply({ error: error.message, issues: error.issues }, error.status);
    return reply({ error: 'Meta connection check unavailable.' }, 503);
  }
}

export async function nodeHandler(req: IncomingMessage & {body?: unknown}, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  let body: string | undefined;
  if (req.method === 'POST') {
    if (req.body !== undefined) body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    else { const chunks: Buffer[] = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > 8192) { res.statusCode = 413; res.end(); return; } chunks.push(chunk); } body = Buffer.concat(chunks).toString('utf8'); }
    if (Buffer.byteLength(body ?? '') > 8192) { res.statusCode = 413; res.end(); return; }
  }
  const response = await metaHttp(new Request(new URL(req.url ?? '/api/meta', 'https://app.invalid'), { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
