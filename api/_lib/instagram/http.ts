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
import { bundleAccountAction, bundleManagementEnabled } from './bundleAccounts.js';
import { CRON_DRAIN, drain, NO_STATUS_READ, service, type Job } from './runner.js';
import { hasAnyPermission, type Need } from '../workspaceAccess.js';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';
import { adPlatformEnabled } from '../../../src/lib/isolation/adPlatforms.js';
import { tiktokAdapter } from '../social/adapters/tiktok.js';
import { linkedinAdapter, LinkedInCommentsError } from '../social/adapters/linkedin.js';
import { AdapterNotEnabled } from '../social/adapters/types.js';
import { PERMALINK_HOSTS } from '../social/adapters/bundle.js';
import { bridgeConfigured, bridgeSelected, isInHouseDestination, PUBLISH_PLATFORMS, registryConnections, resolveRoutes, type PlatformRoute, type PublishPlatform, type RouteOptions, type RouteReason } from './route.js';
import { metaPostResultsEnabled, refreshMetaPostResults } from '../social/metaPostResults.js';

export function cronAuthorized(value: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < 32 || !value) return false;
  const actual=Buffer.from(value),expected=Buffer.from(`Bearer ${secret}`);
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}
/**
 * The company's automatic publishing is switched on. It no longer needs bundle.social: each platform
 * then posts through Wassel's own connection or the bridge, whichever its route is (route.ts).
 */
export function runtimeReady(): boolean {
  return binding.automaticPublishingEnabled && process.env.APP_INSTAGRAM_ENABLED==='true' && !!process.env.SUPABASE_SERVICE_ROLE_KEY
    && (process.env.CRON_SECRET?.length ?? 0)>=32;
}
/** This company's own bundle.social team is set. Reading it publishes nothing. */
const connectionConfigured = () => bridgeConfigured();

const PLATFORM_NAME: Record<PublishPlatform, string> = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', snapchat: 'Snapchat', linkedin: 'LinkedIn', x: 'X' };
/** Why a platform cannot be posted to, in plain words (the screen has its own Arabic and English). */
export function routeReasonText(platform: PublishPlatform, reason: RouteReason): string {
  const name = PLATFORM_NAME[platform];
  return ({
    publishing_off: 'Automatic publishing is not switched on for this company.',
    connect_account: `Connect the company's ${name} account in Connections before publishing.`,
    several_accounts: platform === 'instagram' || platform === 'facebook'
      ? 'Choose which Facebook Page and Instagram account to use, in Connections.'
      : `More than one ${name} account is connected. Keep one connected account for publishing, in Connections.`,
    in_house_blocked: `Wassel's own ${name} connection is not finished yet.`,
    bridge_account_missing: `Wassel support needs to reconnect the company's ${name} account. Contact support.`,
    bridge_unreachable: 'The partner service did not answer. Try again shortly.',
    reconnect_meta: 'Reconnect the chosen Facebook Page or Instagram account, in Connections.',
    not_available: `${name} is waiting for its approval of Wassel's own connection.`,
  } satisfies Record<RouteReason, string>)[reason];
}

/** The TikTok posting panel's choices, checked and turned into the adapter's fields (B5). */
export function tiktokSettingsData(value: unknown): Record<string, unknown> {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!v) throw new Error('Fill in the TikTok posting panel before scheduling.');
  const flag = (key: string) => {
    if (v[key] !== undefined && typeof v[key] !== 'boolean') throw new Error('The TikTok posting choices are invalid.');
    return v[key] === true;
  };
  const privacy = v.privacyLevel;
  if (typeof privacy !== 'string' || !['PUBLIC_TO_EVERYONE','FOLLOWER_OF_CREATOR','MUTUAL_FOLLOW_FRIENDS','SELF_ONLY'].includes(privacy)) throw new Error('Choose who can watch the TikTok video.');
  if (!flag('musicConfirmed')) throw new Error('Confirm the right to use the music in this video.');
  const commercial = flag('commercialContent'), organic = flag('brandOrganic'), branded = flag('brandContent');
  if (commercial && !organic && !branded) throw new Error('Choose a commercial content type before publishing.');
  if (branded && !flag('brandedPolicyConfirmed')) throw new Error('Agree to TikTok’s Branded Content Policy before publishing branded content.');
  if (branded && privacy === 'SELF_ONLY') throw new Error('Branded content cannot be private.');
  return {
    privacy_level: privacy,
    allow_comment: flag('allowComment'), allow_duet: flag('allowDuet'), allow_stitch: flag('allowStitch'),
    commercial_content: commercial, brand_organic_toggle: commercial && organic, brand_content_toggle: commercial && branded,
  };
}

/** Each platform's route for this company. Reading routes publishes nothing. */
export async function publishRoutes(db: SupabaseClient | null, extra: Partial<RouteOptions> = {}): Promise<PlatformRoute[]> {
  return resolveRoutes({
    publishingOn: runtimeReady() && !!db,
    connections: db ? registryConnections(db) : async () => [],
    team: connectionConfigured() ? () => provider.getTeam() : undefined,
    ...extra,
  });
}

export interface ChannelState { platform: provider.SocialPlatform; state: 'connected' | 'not_connected'; handle: string | null }
export interface TikTokProfileView { connectionId: string; externalId: string; displayName: string }
export interface ChannelsView {
  managementEnabled?: boolean;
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

/** The platforms the bridge is selected for (config/social-adapters.json). */
const BRIDGE_PLATFORMS = () => provider.SOCIAL_PLATFORMS.filter(platform => bridgeSelected(platform));

/** What the Social section shows: each platform's account in this company's team. Never fails the page. */
export async function channelsView(api: Pick<typeof provider, 'getTeam' | 'verifyTeam' | 'channelOf'> = provider, registryDb?: SupabaseClient): Promise<ChannelsView> {
  const closed = async (team: ChannelsView['team']): Promise<ChannelsView> => withTikTokProfile({ activated: runtimeReady(), team, channels: BRIDGE_PLATFORMS().map((platform) => ({ platform, state: 'not_connected', handle: null })) }, registryDb);
  if (!binding.connectionChecksEnabled || !connectionConfigured()) return closed('not_configured');
  let team: provider.Team;
  try {
    team = await api.getTeam();
    api.verifyTeam(team);
  } catch (e) {
    console.error(`[social] team read failed: ${e instanceof Error ? e.message : String(e)}`);
    return closed(e instanceof provider.ProviderError ? 'unreachable' : 'mismatch');
  }
  return withTikTokProfile({ activated: runtimeReady(), managementEnabled: bundleManagementEnabled(), team: 'ok', channels: BRIDGE_PLATFORMS().map((platform) => {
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
    if (!provider.isSocialPlatform(p.platform) || (p.platform === 'x' && !bridgeSelected('x'))) continue;
    // Only bundle.social's own post ids (UUIDs); a post sent through Wassel's own connection has the platform's id.
    if (!/^[a-f0-9-]{36}$/.test(p.bundle_post_id)) continue;
    const type = provider.TYPE[p.platform];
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
const STATUS_NEEDS: Need[] = [['marketing', 'content.view'], ['marketing', 'publishing.schedule'], ['technical', 'connections.view'], ['marketing', 'marketing.connections_manage']];
const SCHEDULE: Need[] = [['marketing', 'publishing.schedule']];
const PUBLISH: Need[] = [['marketing', 'publishing.publish']];
const BUNDLE_ACTIONS = ['bundle_account', 'bundle_return', 'bundle_connect', 'bundle_select', 'bundle_disconnect'];
const bundleCommentsEnabled = () => bridgeConfigured() && bridgeSelected('linkedin') && process.env.APP_BUNDLE_LINKEDIN_COMMENTS === 'true';
const BUNDLE_MANAGE: Need[] = [['marketing', 'marketing.connections_manage']];
const ACTION_NEEDS: Record<string, Need[]> = {
  schedule: SCHEDULE, cancel: SCHEDULE, recheck: SCHEDULE, publish: PUBLISH, resolve: PUBLISH,
  results: [['marketing', 'performance.view']], meta_results_status: [['marketing', 'performance.view']],
  meta_results: [['marketing', 'performance.view']], linkedin_comments: [['marketing', 'performance.comments']], linkedin_comments_status: [['marketing', 'performance.comments']],
};

/**
 * A person settles a post sent through Wassel's own connection on a platform that cannot report its
 * result (Snapchat, X): "it was published" (with an optional link on the platform's own site) or
 * "it was not published" (it can be scheduled again). Who did it is kept on the job.
 */
async function resolveByHand(db: SupabaseClient, payload: Record<string,unknown>, userId: string | null): Promise<[unknown, number]> {
  if (!userId) return [{error:'Sign in again to record this.'},401];
  if (payload.outcome!=='published' && payload.outcome!=='not_published') return [{error:'Say whether it was published.'},400];
  const execution=await db.from('app_marketing_execution').select('publication_id,kind').eq('id',payload.id).single();
  if (execution.error || execution.data.kind!=='organic') return [{error:'Organic publication not found'},404];
  const found=await db.from('app_instagram_jobs').select('*').eq('publication_id',execution.data.publication_id).neq('status','cancelled').maybeSingle();
  const job=found.data as Job | null;
  const platform=job?.snapshot.platform as PublishPlatform | undefined;
  if (found.error || !job || job.status!=='uncertain' || !isInHouseDestination(job.snapshot.destination) || !platform || !NO_STATUS_READ.includes(platform)) {
    return [{error:'Only a post whose result the platform cannot report can be marked by hand.'},409];
  }
  let url: string | undefined;
  if (payload.outcome==='published' && typeof payload.external_url==='string' && payload.external_url.trim()) {
    const hosts=PERMALINK_HOSTS[provider.TYPE[platform]] ?? [];
    try { const parsed=new URL(payload.external_url.trim()); if (parsed.protocol==='https:' && hosts.includes(parsed.hostname)) url=parsed.href; } catch { /* checked below */ }
    if (!url) return [{error:'Paste the post\'s link from the platform itself, or leave it empty.'},400];
  }
  await service(db,'resolve',{id:job.id,outcome:payload.outcome,user_id:userId,...(url ? {external_url:url} : {})});
  return [{resolved:payload.outcome},200];
}

export async function instagramHttp(req: Request, cron = false): Promise<Response> {
  const reply = (body: unknown,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  try {
    let userDb: SupabaseClient | null = null;
    let userId: string | null = null;
    let payload: Record<string,unknown> = {};
    const view = new URL(req.url).searchParams.get('view');
    if (cron) {
      if (!cronAuthorized(req.headers.get('authorization'))) return reply({error:'Unauthorized'},401);
      if (req.method!=='GET') return reply({error:'Method not allowed'},405);
    } else {
      if (!['GET','POST'].includes(req.method)) return reply({error:'Method not allowed'},405);
      if (req.method==='POST') payload=await req.json() as Record<string,unknown>;
      if (payload.action==='linkedin_comments' && !adPlatformEnabled('linkedin','organic') && !bundleCommentsEnabled()) {
        return reply({error:'LinkedIn comments are not enabled for this company.',reason:'not_enabled'},503);
      }
      userId=(await verifySupabaseJWT(req))?.userId ?? null;
      const url=process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
      const anon=process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
      if (!url || !anon) throw new Error('Database settings are missing.');
      userDb=createClient(assertProjectUrl(url),anon,{auth:{persistSession:false},global:{headers:{Authorization:req.headers.get('authorization')!}}});
      const bundleAction = BUNDLE_ACTIONS.includes(String(payload.action));
      const allowed=await hasAnyPermission(userDb,req.method==='GET'?STATUS_NEEDS:bundleAction?BUNDLE_MANAGE:ACTION_NEEDS[String(payload.action)]??SCHEDULE);
      if (!allowed) return reply({error:'Workspace permission required',...(payload.action==='linkedin_comments'?{reason:'not_allowed'}:{})},403);
      if (bundleAction) {
        if (!userId) return reply({error:'Sign in to manage accounts.'},401);
        const db = makeServiceClient('api:app-bundle-accounts');
        if (!db) return reply({error:'Account setup is unavailable.',reason:'setup_unavailable'},503);
        return bundleAccountAction(db, payload, userId);
      }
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
    if (!cron && payload.action==='meta_results_status') return reply({enabled:metaPostResultsEnabled()});
    if (!cron && payload.action==='meta_results') {
      if (!metaPostResultsEnabled()) return reply({outcome:'disabled'});
      const db=makeServiceClient('api:app-meta-post-results');
      if (!db) throw new Error('Server database settings are missing.');
      return reply(await refreshMetaPostResults(db));
    }
    if (!cron && payload.action==='linkedin_comments_status') return reply({ enabled: bundleCommentsEnabled() });
    if (!cron && payload.action==='linkedin_comments') {
      if (typeof payload.publication_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.publication_id)) {
        return reply({error:'Choose a published LinkedIn post.',reason:'bad_request'},400);
      }
      const db=makeServiceClient('api:app-linkedin-comments');
      if (!db) throw new Error('Server database settings are missing.');
      const found=await db.from('mos_publications').select('id,platform,status,external_id,external_url,bundle_post_id').eq('id',payload.publication_id).single();
      const publication=found.data as {id:string;platform:string;status:string;external_id:string|null;external_url:string|null;bundle_post_id?:string|null}|null;
      if (found.error || !publication || publication.platform!=='linkedin') return reply({error:'This is not a LinkedIn post published by Wassel.',reason:'not_linkedin'},404);
      if (publication.status!=='published') return reply({error:'Comments can be read after Wassel publishes the LinkedIn post.',reason:'not_published'},409);
      const queued=await db.from('app_instagram_jobs').select('id,provider_id,snapshot').eq('publication_id',publication.id).neq('status','cancelled').maybeSingle();
      const job=queued.data as {id?:string;provider_id:string|null;snapshot:{platform?:unknown;destination?:{connection_id?:string;bundle_account_id?:string;external_id?:string|null;handle?:string|null}}|null}|null;
      const destination = job?.snapshot?.destination;
      if (!queued.error && job?.id && job.snapshot?.platform === 'linkedin' && !isInHouseDestination(destination)
        && destination?.bundle_account_id && destination.external_id && publication.bundle_post_id
        && job.provider_id === publication.bundle_post_id) {
        if (!bundleCommentsEnabled()) return reply({ error: 'LinkedIn comments are disabled.', reason: 'not_enabled' }, 503);
        try {
          const comments = await provider.linkedinComments(publication.bundle_post_id, `app-ig-${job.id}`, {
            platform: 'linkedin', type: 'LINKEDIN', accountId: destination.bundle_account_id,
            externalId: destination.external_id, handle: destination.handle ?? '',
          }, payload.import === true);
          return reply({ ...comments, external_url: publication.external_url });
        } catch {
          return reply({ error: 'LinkedIn comments are unavailable.', reason: 'unclear' }, 502);
        }
      }
      if (typeof publication.external_id!=='string' || !/^urn:li:(?:share|ugcPost):[A-Za-z0-9_-]+$/.test(publication.external_id)) {
        return reply({error:'This LinkedIn post has no readable post reference.',reason:'no_post_reference'},409);
      }
      if (queued.error || !job || job.snapshot?.platform!=='linkedin' || !isInHouseDestination(job.snapshot.destination) || job.provider_id!==publication.external_id) {
        return reply({error:'Comments are available only for LinkedIn posts sent through Wassel\'s own connection.',reason:'not_in_house'},409);
      }
      try {
        const view=await linkedinAdapter.comments(publication.external_id,{db,referenceKey:`linkedin-comments:${publication.id}`,destination:job.snapshot.destination});
        return reply({...view,external_url:publication.external_url});
      } catch (error) {
        if (error instanceof AdapterNotEnabled) return reply({error:'LinkedIn comments are not enabled for this company.',reason:'not_enabled'},503);
        if (error instanceof LinkedInCommentsError) {
          return reply({error:error.message,reason:error.reason},error.reason==='unclear'?502:409);
        }
        return reply({error:'LinkedIn comments could not be loaded. Try again.',reason:'unclear'},502);
      }
    }
    if (!cron && payload.action==='results') {
      if (!binding.connectionChecksEnabled || !connectionConfigured()) return reply({error:'Connect this company\'s publishing team first.'},409);
      const db=makeServiceClient('api:app-social-results');
      if (!db) throw new Error('Server database settings are missing.');
      return reply(await refreshResults(db));
    }
    const isPublishPlatform=(v: unknown): v is PublishPlatform => typeof v==='string' && (PUBLISH_PLATFORMS as readonly string[]).includes(v);
    const routeView=(r: PlatformRoute, accountId: string | null=null) => ({platform:r.platform,route:r.route,reason:r.reason,inHouseOn:r.inHouseOn,bridgeOn:r.bridgeOn,handle:r.account?.handle??null,accountId,
      ...(r.route==='in_house' && r.account ? {connectionId:r.account.connectionId??null,externalId:r.account.externalId} : {})});
    if (!runtimeReady()) {
      const routes=!cron && req.method==='GET' ? (await publishRoutes(null)).map(r=>routeView(r)) : undefined;
      return reply({ready:false,connected:false,handle:instagramAccount.handle,error:'Publishing has not been activated on this deployment.',...(routes ? {routes} : {})},!cron && req.method==='GET'?200:503);
    }
    const db=makeServiceClient('api:app-instagram');
    if (!db) throw new Error('Server database settings are missing.');
    if (cron) return reply({checked:await drain(db,undefined,false,CRON_DRAIN.maxJobs,CRON_DRAIN.maxMs)});
    const routes=await publishRoutes(db);
    /** A platform's account on its route, written to the destination list so a post can name it. */
    const destinationOf=async (platform: PublishPlatform) => {
      const route=routes.find(r=>r.platform===platform)!;
      if (!route.route || !route.account) return {route,accountId:null};
      const account=await service<{account_id:string}>(db,'account',{connected:true,platform,handle:route.account.handle,bundle_account_id:route.account.accountId});
      return {route,accountId:account.account_id};
    };
    if (req.method==='GET') {
      const views=[];
      for (const platform of PUBLISH_PLATFORMS) {
        const d=await destinationOf(platform);
        views.push(routeView(d.route,d.accountId));
      }
      const instagram=views.find(v=>v.platform==='instagram')!;
      return reply({ready:Boolean(instagram.route),connected:Boolean(instagram.route),activated:true,handle:instagram.handle??instagramAccount.handle,accountId:instagram.accountId,routes:views});
    }
    const action=payload.action;
    if (!['schedule','cancel','recheck','publish','resolve'].includes(String(action))) return reply({error:'Unknown publishing action'},400);
    if (action==='resolve') return reply(...await resolveByHand(db,payload,userId));
    let platform: PublishPlatform='instagram';
    let complianceContentId: string | undefined;
    if (action==='schedule') {
      if (!isPublishPlatform(payload.platform)) return reply({error:'This platform is not published through the app.'},400);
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
      if (isPublishPlatform(named)) platform=named;
    }
    let savedSettings: unknown;
    if (action==='publish') {
      if (!publicationId) return reply({error:'Publication not found'},404);
      // '*' so a database without post_settings (before 20261112301400) still answers.
      const named=await db.from('mos_publications').select('*').eq('id',publicationId).single();
      if (named.error || !isPublishPlatform(named.data.platform)) return reply({error:'This platform is not published through the app.'},400);
      platform=named.data.platform;
      complianceContentId=named.data.content_id;
      savedSettings=(named.data as {post_settings?: unknown}).post_settings;
    }
    if (complianceContentId) await assertPreflight(db,{kind:'post',subjectRef:complianceContentId,contentId:complianceContentId,platform});
    const destination=await destinationOf(platform);
    // A post already queued is settled on its own route (runner.ts); only new handoffs need one now.
    const needsRoute=action==='schedule' || action==='publish';
    const routed=destination.route.account;
    if (needsRoute && (!destination.route.route || !routed)) return reply({error:routeReasonText(platform,destination.route.reason ?? 'not_available'),reason:destination.route.reason},409);
    if (action==='schedule' && payload.account_id!==destination.accountId) return reply({error:'Only the connected account of this platform is allowed.'},400);
    let postData: Record<string,unknown> | undefined;
    if (action==='schedule' && platform==='tiktok' && destination.route.route==='in_house') {
      try { postData=tiktokSettingsData(payload.tiktok); } catch (e) { return reply({error:e instanceof Error ? e.message : 'The TikTok posting choices are invalid.'},400); }
    }
    // A held TikTok post is released with the choices saved when it was scheduled, re-confirmed by the releaser.
    if (action==='publish' && platform==='tiktok' && destination.route.route==='in_house') {
      if (!savedSettings || typeof savedSettings!=='object' || Array.isArray(savedSettings)) {
        return reply({error:'This TikTok post has no saved posting choices. Reschedule it and fill in the TikTok posting panel.',reason:'tiktok_choices_missing'},409);
      }
      if (payload.confirm_settings!==true) return reply({error:'Confirm the saved TikTok posting choices before sending.',reason:'tiktok_choices_unconfirmed'},400);
      postData=savedSettings as Record<string,unknown>;
    }
    // The queue keeps this account and route on the job, so a replacement account never inherits the post.
    const queueDestination=routed ? {platform,handle:routed.handle,bundle_account_id:routed.accountId,external_id:routed.externalId,...(routed.connectionId ? {connection_id:routed.connectionId} : {}),...(postData ? {data:postData} : {})} : null;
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
        await service(db,'hold',{publication_id:publicationId,...(postData ? {data:postData} : {})});
        return reply({id:publicationId,status:'waiting_release'});
      }
    }
    if (!publicationId) return reply({error:'Publication not found'},404);
    if (!(existing && action==='recheck') && !queueDestination) return reply({error:routeReasonText(platform,destination.route.reason ?? 'not_available'),reason:destination.route.reason},409);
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
