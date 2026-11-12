import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { verifySupabaseJWT } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import { instagramBinding as binding } from '../../../src/lib/isolation/instagramConfig.js';
import { instagramAccount } from '../../../src/lib/isolation/deployment.js';
import { analyticsToSnapshot, latestAnalytics, type BundlePostAnalytics } from '../marketing/bundleSocial.js';
import * as provider from './provider.js';
import { drain, service, type Job } from './runner.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';
import { adPlatformEnabled } from '../../../src/lib/isolation/adPlatforms.js';
import { tiktokAdapter } from '../social/adapters/tiktok.js';

export function cronAuthorized(value: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < 32 || !value) return false;
  const actual=Buffer.from(value),expected=Buffer.from(`Bearer ${secret}`);
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}
export function runtimeReady(): boolean {
  return binding.automaticPublishingEnabled && process.env.APP_INSTAGRAM_ENABLED==='true' && connectionConfigured() && !!process.env.SUPABASE_SERVICE_ROLE_KEY
    && (process.env.CRON_SECRET?.length ?? 0)>=32;
}
/** This company's own bundle.social team is set. Reading it publishes nothing. */
function connectionConfigured(): boolean {
  return !!process.env.BUNDLE_SOCIAL_API_KEY?.trim() && !!instagramAccount.teamId && !!instagramAccount.organizationId;
}

export interface ChannelState { platform: provider.SocialPlatform; state: 'connected' | 'not_connected'; handle: string | null }
export interface TikTokProfileView { connectionId: string; externalId: string; displayName: string }
export interface ChannelsView {
  /** Publishing is switched on for this deployment. */
  activated: boolean;
  team: 'ok' | 'not_configured' | 'mismatch' | 'unreachable';
  channels: ChannelState[];
  tiktokProfile?: TikTokProfileView;
}

async function withTikTokProfile(view: ChannelsView, db?: SupabaseClient): Promise<ChannelsView> {
  if (!db || !adPlatformEnabled('tiktok', 'organic')) return view;
  const { data, error } = await db.from('app_social_connections')
    .select('id,external_id,display_name').eq('platform', 'tiktok').eq('account_kind', 'profile')
    .eq('health', 'connected').contains('scopes', ['video.publish']).limit(2);
  const profile = data?.[0];
  if (error || data?.length !== 1 || !profile) return view;
  return { ...view, tiktokProfile: { connectionId: profile.id, externalId: profile.external_id, displayName: profile.display_name } };
}

/** What the Social section shows: each platform's account in this company's team. Never fails the page. */
export async function channelsView(api: Pick<typeof provider, 'getTeam' | 'verifyTeam' | 'channelOf'> = provider, registryDb?: SupabaseClient): Promise<ChannelsView> {
  const closed = async (team: ChannelsView['team']): Promise<ChannelsView> => withTikTokProfile({ activated: runtimeReady(), team, channels: provider.SOCIAL_PLATFORMS.map((platform) => ({ platform, state: 'not_connected', handle: null })) }, registryDb);
  if (!binding.connectionChecksEnabled || !connectionConfigured()) return closed('not_configured');
  let team: provider.Team;
  try {
    team = await api.getTeam();
    api.verifyTeam(team);
  } catch (e) {
    console.error(`[social] team read failed: ${e instanceof Error ? e.message : String(e)}`);
    return closed(e instanceof provider.ProviderError ? 'unreachable' : 'mismatch');
  }
  return withTikTokProfile({ activated: runtimeReady(), team: 'ok', channels: provider.SOCIAL_PLATFORMS.map((platform) => {
    const channel = api.channelOf(team, platform);
    return { platform, state: channel ? 'connected' : 'not_connected', handle: channel?.handle ?? null };
  }) }, registryDb);
}

/** bundle.social's numbers for the newest published posts, kept as snapshots. */
export async function refreshResults(db: SupabaseClient, api: Pick<typeof provider, 'postAnalytics'> = provider, limit = 25): Promise<{ checked: number; updated: number }> {
  const rows = await db.from('mos_publications').select('id, platform, bundle_post_id').eq('status', 'published').not('bundle_post_id', 'is', null).order('published_at', { ascending: false }).limit(limit);
  if (rows.error) throw new Error('The published posts could not be read.');
  const posts = (rows.data ?? []) as { id: string; platform: string; bundle_post_id: string }[];
  let updated = 0;
  for (const p of posts) {
    if (!provider.isSocialPlatform(p.platform)) continue;
    const type = p.platform.toUpperCase();
    const latest = latestAnalytics(await api.postAnalytics<BundlePostAnalytics>(p.bundle_post_id, type));
    if (!latest) continue;
    const snapshot = analyticsToSnapshot(latest, type);
    // A reading with no numbers says nothing; a missing number stays missing, never zero.
    if ([snapshot.views, snapshot.engagement, snapshot.likes, snapshot.comments, snapshot.saves].every((v) => v === null)) continue;
    const ins = await db.from('mos_metric_snapshots').insert({ publication_id: p.id, source: 'api', ...snapshot });
    if (ins.error) throw new Error(`The numbers of a post could not be saved: ${ins.error.message}`);
    updated += 1;
  }
  return { checked: posts.length, updated };
}

// Seeing the state follows content.view; each write has its own permission.
const STATUS_NEEDS: Need[] = [['marketing', 'content.view'], ['marketing', 'publishing.schedule'], ['technical', 'connections.view']];
const SCHEDULE: Need[] = [['marketing', 'publishing.schedule']];
const PUBLISH: Need[] = [['marketing', 'publishing.publish']];
const ACTION_NEEDS: Record<string, Need[]> = { schedule: SCHEDULE, cancel: SCHEDULE, recheck: SCHEDULE, publish: PUBLISH, results: [['marketing', 'performance.view']] };

export async function instagramHttp(req: Request, cron = false): Promise<Response> {
  const reply = (body: unknown,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  try {
    let userDb: SupabaseClient | null = null;
    let payload: Record<string,unknown> = {};
    const view = new URL(req.url).searchParams.get('view');
    if (cron) {
      if (!cronAuthorized(req.headers.get('authorization'))) return reply({error:'Unauthorized'},401);
      if (req.method!=='GET') return reply({error:'Method not allowed'},405);
    } else {
      await verifySupabaseJWT(req);
      const url=process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
      const anon=process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
      if (!url || !anon) throw new Error('Database settings are missing.');
      userDb=createClient(assertProjectUrl(url),anon,{auth:{persistSession:false},global:{headers:{Authorization:req.headers.get('authorization')!}}});
      if (!['GET','POST'].includes(req.method)) return reply({error:'Method not allowed'},405);
      if (req.method==='POST') payload=await req.json() as Record<string,unknown>;
      const allowed=await hasAnyPermission(userDb,req.method==='GET'?STATUS_NEEDS:ACTION_NEEDS[String(payload.action)]??SCHEDULE);
      if (!allowed) return reply({error:'Workspace permission required'},403);
    }
    if (!cron && req.method==='GET' && view==='channels') {
      const registryDb = adPlatformEnabled('tiktok', 'organic') ? makeServiceClient('api:app-social-channels') ?? undefined : undefined;
      return reply(await channelsView(provider, registryDb));
    }
    if (!cron && payload.action==='tiktok_creator_info') {
      if (!adPlatformEnabled('tiktok', 'organic')) return reply({error:'Direct TikTok publishing is not enabled.'},503);
      if (typeof payload.connection_id!=='string') return reply({error:'Choose a registered TikTok profile.'},400);
      const db=makeServiceClient('api:app-tiktok-creator');
      if (!db) throw new Error('Server database settings are missing.');
      return reply(await tiktokAdapter.creatorInfo({db,referenceKey:'creator-info',destination:{connection_id:payload.connection_id}}));
    }
    if (!cron && payload.action==='results') {
      if (!binding.connectionChecksEnabled || !connectionConfigured()) return reply({error:'Connect this company\'s publishing team first.'},409);
      const db=makeServiceClient('api:app-social-results');
      if (!db) throw new Error('Server database settings are missing.');
      return reply(await refreshResults(db));
    }
    if (!runtimeReady()) return reply({ready:false,connected:false,handle:instagramAccount.handle,error:'Publishing has not been activated on this deployment.'},!cron && req.method==='GET'?200:503);
    const db=makeServiceClient('api:app-instagram');
    if (!db) throw new Error('Server database settings are missing.');
    if (cron) return reply({checked:await drain(db)});
    const team=await provider.getTeam();
    /** A platform's account, written to the destination list so a post can name it. */
    const destinationOf=async (platform: provider.SocialPlatform) => {
      const connected=provider.verifyTeam(team,platform);
      const channel=provider.channelOf(team,platform);
      if (!channel) return {connected,channel,accountId:null};
      const destination={platform,handle:channel.handle,bundle_account_id:channel.accountId};
      const account=await service<{account_id:string}>(db,'account',{connected,...destination});
      return {connected,channel,accountId:account.account_id};
    };
    if (req.method==='GET') {
      const instagram=await destinationOf('instagram');
      for (const platform of provider.SOCIAL_PLATFORMS.filter(p=>p!=='instagram')) await destinationOf(platform);
      return reply({ready:instagram.connected,connected:instagram.connected,activated:true,handle:instagram.channel?.handle??instagramAccount.handle,accountId:instagram.accountId});
    }
    const action=payload.action;
    if (!['schedule','cancel','recheck','publish'].includes(String(action))) return reply({error:'Unknown publishing action'},400);
    let platform: provider.SocialPlatform='instagram';
    let complianceContentId: string | undefined;
    if (action==='schedule') {
      if (!provider.isSocialPlatform(payload.platform)) return reply({error:'This platform is not published through the app.'},400);
      platform=payload.platform;
      if (typeof payload.scheduled_at!=='string' || !Number.isFinite(Date.parse(payload.scheduled_at)) || Date.parse(payload.scheduled_at)<Date.now()+120_000) return reply({error:'Choose a publishing time at least two minutes ahead.'},400);
      if (typeof payload.content_id!=='string') return reply({error:'Approved content is required'},400);
      complianceContentId=payload.content_id;
    }
    let publicationId=typeof payload.publication_id==='string' ? payload.publication_id : undefined;
    if (action==='cancel' || action==='recheck') {
      const execution=await db.from('app_marketing_execution').select('publication_id,kind,snapshot').eq('id',payload.id).single();
      if (execution.error || execution.data.kind!=='organic') return reply({error:'Organic publication not found'},404);
      publicationId=execution.data.publication_id;
      const named=(execution.data.snapshot as {platform?:unknown}|null)?.platform;
      if (provider.isSocialPlatform(named)) platform=named;
    }
    if (action==='publish') {
      if (!publicationId) return reply({error:'Publication not found'},404);
      const named=await db.from('mos_publications').select('platform,content_id').eq('id',publicationId).single();
      if (named.error || !provider.isSocialPlatform(named.data.platform)) return reply({error:'This platform is not published through the app.'},400);
      platform=named.data.platform;
      complianceContentId=named.data.content_id;
    }
    if (complianceContentId) await assertPreflight(db,{kind:'post',subjectRef:complianceContentId,contentId:complianceContentId,platform});
    const destination=await destinationOf(platform);
    if (!destination.connected || !destination.channel) return reply({error:`Reconnect the company's ${platform} account before publishing.`},409);
    if (action==='schedule' && payload.account_id!==destination.accountId) return reply({error:'Only the connected account of this platform is allowed.'},400);
    // The queue keeps this account on the job, so a replacement account never inherits the post.
    const queueDestination={platform,handle:destination.channel.handle,bundle_account_id:destination.channel.accountId,external_id:destination.channel.externalId};
    let existing: Job | undefined;
    if (publicationId) {
      const query=await db.from('app_instagram_jobs').select('*').eq('publication_id',publicationId).neq('status','cancelled').maybeSingle();
      if (query.error) throw new Error('Unable to read the schedule.');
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
      const result=await userDb!.rpc('app_marketing',{p_action:'publication_schedule',p_payload:{publication_id:publicationId,content_id:payload.content_id,platform,placement:typeof payload.placement==='string' ? payload.placement : undefined,account_id:destination.accountId,scheduled_at:payload.scheduled_at}});
      if (result.error) throw new Error(result.error.message);
      publicationId=result.data.id;
      // Scheduling is on the calendar now; sending it is its own permission.
      if (!(await hasAnyPermission(userDb!,PUBLISH))) {
        await service(db,'hold',{publication_id:publicationId});
        return reply({id:publicationId,status:'waiting_release'});
      }
    }
    if (!publicationId) return reply({error:'Publication not found'},404);
    const job=existing && action==='recheck' ? existing : await service<Job>(db,'enqueue',{publication_id:publicationId,...queueDestination});
    if (action==='recheck') await service(db,'recheck',{id:job.id});
    await drain(db,job.id,false,1);
    const outcome=await db.from('app_instagram_jobs').select('status,error,provider_status').eq('id',job.id).single();
    if (outcome.error) throw new Error('Unable to read the publishing outcome.');
    return reply({id:publicationId,...outcome.data});
  } catch (e) {
    const status=e && typeof e==='object' && 'status' in e && typeof e.status==='number' ? e.status : 400;
    return reply({error:e instanceof Error ? e.message : 'Publishing request failed'},status>=400 && status<=599 ? status:400);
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
