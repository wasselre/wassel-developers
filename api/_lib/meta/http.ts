import { createClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { checkMetaConnection } from './connection.js';
import { campaignRequest } from './campaigns.js';
import { workflowService } from './workflowService.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';

function userDatabase(req: Request) {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new AuthError(503, 'Alkhoyool authentication is not configured.');
  return createClient(assertProjectUrl(url), key, { auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('authorization')! } } });
}
// Workspace permissions per request: reading the connection is for Technical or
// campaign viewers, reading a campaign needs campaigns.view, and anything that
// creates on Meta needs campaigns.push.
const CONNECTION: Need[] = [['technical', 'connections.view'], ['marketing', 'campaigns.view']];
const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
async function authorize(req: Request, needs: readonly Need[] = PUSH): Promise<void> {
  await verifySupabaseJWT(req);
  if (!(await hasAnyPermission(userDatabase(req), needs))) throw new AuthError(403, 'Workspace permission required.');
}

const defaults = { authorize, check: checkMetaConnection,
  workflow:(req:Request,id:string,action:'status'|'options'|'prepare'|'step',payload:Record<string,unknown>={})=>workflowService(userDatabase(req),id,action,payload),
  campaign: (req: Request, id: string, action: 'status' | 'create' | 'retry' | 'recheck') => campaignRequest(userDatabase(req), id, action) };
export async function metaHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'Meta advertising changes are not activated.' }, 405);
  const url = new URL(req.url);
  const id = url.searchParams.get('campaign_id');
  const view=url.searchParams.get('view');
  if ([...url.searchParams.keys()].some(key => !['campaign_id','view','q'].includes(key)) || [...url.searchParams.keys()].some(key=>url.searchParams.getAll(key).length>1)
    || (view!==null&&!['workflow','options'].includes(view))||((view||url.searchParams.has('q'))&&!id)||(url.searchParams.has('q')&&view!=='options')
    || (id !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) return reply({ error: 'Unsupported connection request.' }, 400);
  try {
    await deps.authorize(req, req.method === 'POST' ? PUSH : id ? VIEW : CONNECTION);
    if (req.method === 'POST') {
      if (url.search || !req.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'Unsupported campaign request.' }, 400);
      let body: Record<string, unknown>;
      try { body = await req.json(); } catch { return reply({ error: 'Invalid campaign request.' }, 400); }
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
    if(id&&view)return reply(await deps.workflow(req,id,view==='workflow'?'status':'options',url.searchParams.has('q')?{q:url.searchParams.get('q')}:{}));
    if (id) return reply(await deps.campaign(req, id, 'status'));
    return reply(await deps.check());
  } catch (error) {
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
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
  const response = await metaHttp(new Request(new URL(req.url ?? '/api/meta', 'https://alkhoyool.invalid'), { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
