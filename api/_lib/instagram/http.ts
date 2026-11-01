import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { verifySupabaseJWT } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { instagramBinding as binding } from '../../../src/lib/isolation/instagramConfig.js';
import { instagramAccount } from '../../../src/lib/isolation/deployment.js';
import * as provider from './provider.js';
import { drain, service, type Job } from './runner.js';
import { hasAnyPermission } from '../workspaceAccess.js';

export function cronAuthorized(value: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < 32 || !value) return false;
  const actual=Buffer.from(value),expected=Buffer.from(`Bearer ${secret}`);
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}
export function runtimeReady(): boolean {
  return binding.automaticPublishingEnabled && process.env.APP_INSTAGRAM_ENABLED==='true' && !!process.env.BUNDLE_SOCIAL_API_KEY?.trim()
    && !!instagramAccount.teamId && !!instagramAccount.organizationId && !!process.env.SUPABASE_SERVICE_ROLE_KEY
    && (process.env.CRON_SECRET?.length ?? 0)>=32;
}
export async function instagramHttp(req: Request, cron = false): Promise<Response> {
  const reply = (body: unknown,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  try {
    let userDb: SupabaseClient | null = null;
    if (cron) {
      if (!cronAuthorized(req.headers.get('authorization'))) return reply({error:'Unauthorized'},401);
      if (req.method!=='GET') return reply({error:'Method not allowed'},405);
    } else {
      await verifySupabaseJWT(req);
      const url=process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
      const anon=process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
      if (!url || !anon) throw new Error('Database settings are missing.');
      userDb=createClient(assertProjectUrl(url),anon,{auth:{persistSession:false},global:{headers:{Authorization:req.headers.get('authorization')!}}});
      // Scheduling needs publishing.schedule; the connection status is also readable by Technical.
      const allowed=await hasAnyPermission(userDb,req.method==='GET'?[['marketing','publishing.schedule'],['technical','connections.view']]:[['marketing','publishing.schedule']]);
      if (!allowed) return reply({error:'Workspace permission required'},403);
      if (!['GET','POST'].includes(req.method)) return reply({error:'Method not allowed'},405);
    }
    if (!runtimeReady()) return reply({ready:false,connected:false,handle:instagramAccount.handle,error:'Instagram publishing has not been activated on this deployment.'},!cron && req.method==='GET'?200:503);
    const db=makeServiceClient('api:app-instagram');
    if (!db) throw new Error('Server database settings are missing.');
    if (cron) return reply({checked:await drain(db)});
    const connected=provider.verifyTeam(await provider.getTeam());
    const destination={handle:instagramAccount.handle,bundle_account_id:instagramAccount.bundleAccountId};
    const account=await service<{account_id:string}>(db,'account',{connected,...destination});
    if (req.method==='GET') return reply({ready:connected,connected,handle:instagramAccount.handle,accountId:account.account_id});
    const payload=await req.json() as Record<string,unknown>;
    if (!connected) return reply({error:`Reconnect @${instagramAccount.handle} before scheduling.`},409);
    const action=payload.action;
    if (!['schedule','cancel','recheck'].includes(String(action))) return reply({error:'Unknown Instagram action'},400);
    if (action==='schedule') {
      if (payload.platform!=='instagram' || payload.account_id!==account.account_id) return reply({error:'Only the connected Instagram account is allowed.'},400);
      if (typeof payload.scheduled_at!=='string' || !Number.isFinite(Date.parse(payload.scheduled_at)) || Date.parse(payload.scheduled_at)<Date.now()+120_000) return reply({error:'Choose a publishing time at least two minutes ahead.'},400);
    }
    let publicationId=typeof payload.publication_id==='string' ? payload.publication_id : undefined;
    if (action==='cancel' || action==='recheck') {
      const execution=await db.from('app_marketing_execution').select('publication_id,kind').eq('id',payload.id).single();
      if (execution.error || execution.data.kind!=='organic') return reply({error:'Organic publication not found'},404);
      publicationId=execution.data.publication_id;
    }
    let existing: Job | undefined;
    if (publicationId) {
      const query=await db.from('app_instagram_jobs').select('*').eq('publication_id',publicationId).neq('status','cancelled').maybeSingle();
      if (query.error) throw new Error('Unable to read the Instagram schedule.');
      existing=query.data ?? undefined;
    }
    if ((action==='cancel' || action==='schedule') && existing) {
      if (existing.status==='posted') return reply({error:'This post is already published; it cannot be rescheduled or cancelled.'},409);
      await drain(db,existing.id,true,1);
      const after=await db.from('app_instagram_jobs').select('status').eq('id',existing.id).single();
      if (after.error || after.data.status!=='cancelled') return reply({error:'Cancellation is not yet confirmed. The previous schedule remains protected.'},409);
    }
    if (action==='cancel') {
      if (!existing) {
        const result=await userDb!.rpc('app_marketing',{p_action:'execution_cancel',p_payload:{id:payload.id}});
        if (result.error) throw new Error(result.error.message);
      }
      return reply({cancelled:true});
    }
    if (action==='schedule') {
      const result=await userDb!.rpc('app_marketing',{p_action:'publication_schedule',p_payload:{publication_id:publicationId,content_id:payload.content_id,platform:'instagram',placement:typeof payload.placement==='string' ? payload.placement : undefined,account_id:account.account_id,scheduled_at:payload.scheduled_at}});
      if (result.error) throw new Error(result.error.message);
      publicationId=result.data.id;
    }
    if (!publicationId) return reply({error:'Publication not found'},404);
    const job=existing && action==='recheck' ? existing : await service<Job>(db,'enqueue',{publication_id:publicationId,...destination});
    if (action==='recheck') await service(db,'recheck',{id:job.id});
    await drain(db,job.id,false,1);
    const outcome=await db.from('app_instagram_jobs').select('status,error,provider_status').eq('id',job.id).single();
    if (outcome.error) throw new Error('Unable to read the publishing outcome.');
    return reply({id:publicationId,...outcome.data});
  } catch (e) {
    const status=e && typeof e==='object' && 'status' in e && typeof e.status==='number' ? e.status : 400;
    return reply({error:e instanceof Error ? e.message : 'Instagram request failed'},status>=400 && status<=599 ? status:400);
  }
}
/** Node adapter shared by Vercel and the checkout's opted-in Vite API server. */
export async function nodeHandler(req: IncomingMessage & {body?: unknown},res: ServerResponse,cron=false) {
  const headers=new Headers();
  for (const [key,value] of Object.entries(req.headers)) if (value) headers.set(key,Array.isArray(value)?value.join(','):value);
  let body: string | undefined;
  if (req.method==='POST') {
    if (req.body !== undefined) body=typeof req.body==='string' ? req.body : JSON.stringify(req.body);
    else { const chunks: Buffer[]=[];let length=0;for await (const chunk of req){length+=chunk.length;if(length>4096){res.statusCode=413;res.end();return;}chunks.push(chunk);} body=Buffer.concat(chunks).toString('utf8'); }
    if ((body?.length ?? 0)>4096) {res.statusCode=413;res.end();return;}
  }
  const response=await instagramHttp(new Request(new URL(req.url ?? '/', 'https://app.invalid'),{method:req.method,headers,body}),cron);
  res.statusCode=response.status;response.headers.forEach((value,key)=>res.setHeader(key,value));res.end(await response.text());
}
