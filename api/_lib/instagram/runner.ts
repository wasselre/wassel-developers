import type { SupabaseClient } from '@supabase/supabase-js';
import { preflightPublishSet, RENDITION_BOX, isRenderableImage } from '../../../src/lib/marketingOS/platformRules.js';
import * as liveProvider from './provider.js';
import { getSocialAdapter, isSocialAdapterPlatform } from '../social/adapters/registry.js';
import { AdapterNotEnabled, type SocialAdapterContext, type SocialAdapterPlatform, type SocialDestination, type SocialPost, type SocialResult } from '../social/adapters/types.js';
import { bundleErrorText, PERMALINK_HOSTS } from '../social/adapters/bundle.js';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';
import { inHouseSwitchOn, isInHouseDestination } from './route.js';
import { TikTokMediaLinkError, tiktokMediaUrl } from '../tiktokMedia/link.js';

export interface Job {
  id: string; execution_id: string; content_id: string; publication_id: string;
  status: string; lease_token: string; create_attempted_at: string | null; provider_id: string | null;
  provider_status?: string | null;
  /** placement: the app_placements key; the queue already kept only its files (and no caption for a story). */
  snapshot: { caption: string | null; scheduled_at: string; platform: string; placement?: string | null; files: ApprovedFile[]; destination?: Destination; data?: SocialPost['data'] };
}
/**
 * The account a post was queued for, recorded by the queue; a later replacement never inherits the post.
 * bundle_account_id starting with "inhouse:" marks a post sent through Wassel's own connection (B1).
 */
export interface Destination extends SocialDestination { bundle_account_id: string }
interface ApprovedFile { asset_id: string; file_id: string; bucket: string; path: string; mime_type: string; size_bytes: number; etag: string | null }
export async function service<T>(db: SupabaseClient, action: string, payload: Record<string,unknown> = {}): Promise<T> {
  const result = await db.rpc('app_instagram_service', {p_action:action,p_payload:payload});
  if (result.error) throw new Error(result.error.message); return result.data as T;
}
/**
 * A post Wassel posts itself is not sent when its time passed this long ago: a stopped queue must not
 * post stale work. Six hours is a judgment call (B1 review F8); the owner can change it.
 */
export const IN_HOUSE_LATE_MS = 6 * 3_600_000;
/** A post sent more than this after its time says how late it went out. */
export const IN_HOUSE_LATE_NOTE_MS = 30 * 60_000;
/** Snapchat and X steps that come before the post itself: nothing was published. */
const NOT_POSTED_STEPS: Partial<Record<SocialAdapterPlatform, string[]>> = {
  snapchat: ['MEDIA_CREATED', 'UPLOAD_ATTEMPTED', 'MEDIA_UPLOADED'],
  x: ['MEDIA_UPLOADED'],
};
/** The platforms whose published spec gives no way to read a post's status: a person settles an unclear one. */
export const NO_STATUS_READ: readonly SocialAdapterPlatform[] = ['snapchat', 'x'];
/**
 * A post that went out more than 30 minutes after its time says so, language-neutral:
 * "INSTAGRAM:PUBLISHED_LATE <minutes>"; the screen says it in Arabic or English (marketingErrorText).
 */
export function lateNote(scheduledAt: string, sentAt: number): string | null {
  const late = sentAt - Date.parse(scheduledAt);
  if (!Number.isFinite(late) || late <= IN_HOUSE_LATE_NOTE_MS) return null;
  return `INSTAGRAM:PUBLISHED_LATE ${Math.round(late / 60_000)}`;
}
const PLATFORM_NAME: Record<SocialAdapterPlatform, string> = {
  instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', snapchat: 'Snapchat', linkedin: 'LinkedIn', x: 'X',
};
export function resultFor(post: liveProvider.ProviderPost, type = 'INSTAGRAM'): Record<string,unknown> {
  const posted = post.status === 'POSTED';
  const date = post.postedDate && Number.isFinite(Date.parse(post.postedDate)) ? post.postedDate : null;
  if (posted && !date) return {status:'uncertain',provider_id:post.id,provider_status:post.status,error:'The platform confirmed the post; its publication timestamp is still unavailable.'};
  let url: string | null = null;
  const data = post.externalData?.[type];
  for (const key of ['permalink','postUrl','url','externalLink','link','shareUrl']) {
    if (typeof data?.[key] === 'string') {
      try { const candidate = new URL(data[key] as string); if (candidate.protocol === 'https:' && (PERMALINK_HOSTS[type] ?? []).includes(candidate.hostname)) { url=candidate.href; break; } } catch { /* not a permalink */ }
    }
  }
  const attention = !posted && !['SCHEDULED','PROCESSING','RETRYING'].includes(post.status);
  const said = attention ? bundleErrorText(post, type) : null;
  return {status:posted ? 'posted' : attention ? 'error' : 'scheduled',provider_id:post.id,provider_status:post.status,published_at:posted ? date : null,external_url:posted ? url : null,error:attention ? said ?? 'Publishing requires attention. Review the provider schedule before retrying.' : null};
}
/** An https link on the platform's own host, or nothing. */
function platformUrl(value: string | undefined, type: string): string | null {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === 'https:' && (PERMALINK_HOSTS[type] ?? []).includes(url.hostname) ? url.href : null; }
  catch { return null; }
}
/**
 * What a post sent through Wassel's own connection now is, in the queue's words. A confirmed post
 * needs its platform id; its time is the platform's own, or the moment Wassel saw it confirmed.
 */
export function inHouseResultFor(result: SocialResult, platform: SocialAdapterPlatform, knownId: string | null, now = Date.now()): Record<string,unknown> {
  const name = PLATFORM_NAME[platform];
  const type = platform === 'x' ? 'TWITTER' : platform.toUpperCase();
  const id = result.externalId ?? result.publication?.id ?? knownId ?? null;
  if (result.state === 'confirmed') {
    if (!id) return {status:'uncertain',provider_status:result.providerStatus??null,error:`${name} accepted the post but gave no post id, so Wassel cannot link to it. Check the account on ${name}.`};
    const stated = result.publishedAt ?? result.publication?.postedDate ?? null;
    const publishedAt = stated && Number.isFinite(Date.parse(stated)) ? stated : new Date(now).toISOString();
    return {status:'posted',provider_id:id,provider_status:'POSTED',published_at:publishedAt,external_url:platformUrl(result.url,type),error:null};
  }
  if (result.state === 'pending') return {status:'scheduled',provider_id:id,provider_status:result.providerStatus??'PROCESSING',error:result.detail??`${name} is still processing this post. Wassel checks it again in a few minutes.`};
  if (result.state === 'failed') return {status:'error',provider_id:id,provider_status:result.providerStatus??'FAILED',error:result.detail??`${name} refused this post. Check the account and the files, then schedule it again.`};
  return {status:'uncertain',provider_id:id,provider_status:result.providerStatus??null,error:result.detail??`${name} did not confirm this post yet. Wassel checks it again and will not post it twice.`};
}
function adapterResultFor(result: SocialResult, type: string): Record<string,unknown> {
  if (result.publication) return resultFor(result.publication as unknown as liveProvider.ProviderPost, type);
  const status = {confirmed:'posted',pending:'scheduled',unknown:'uncertain',failed:'error'}[result.state];
  const error = result.detail??(result.state==='unknown'?'Publishing could not be completed.':result.state==='failed'?'Publishing requires attention. Review the provider schedule before retrying.':null);
  if (result.state==='unknown' && !result.externalId && !result.providerStatus) return {status,error};
  return {
    status, provider_id:result.externalId??null, provider_status:result.providerStatus??null,
    published_at:result.publishedAt??null, external_url:result.state==='confirmed'?result.url??null:null, error,
  };
}
export function verifyFile(snapshot: ApprovedFile, file: Record<string,unknown>, asset: Record<string,unknown>): void {
  if (!file || !asset || file.id !== snapshot.file_id || asset.id !== snapshot.asset_id || asset.file_id !== file.id
    || file.archived_at || file.storage_bucket !== snapshot.bucket || file.storage_path !== snapshot.path
    || file.mime_type !== snapshot.mime_type || Number(file.size_bytes) !== Number(snapshot.size_bytes)
    || (file.content_etag ?? null) !== snapshot.etag || asset.url) throw new Error('The final file no longer matches its approval. Open a production revision.');
}
/**
 * TikTok downloads a Direct Post video itself, and only from an address it verified as Wassel's (TT-D2):
 * this deployment's /api/tiktok-media/, never a storage address. The link opens the approved file only.
 */
async function tiktokVideoUrl(approved: ApprovedFile): Promise<string> {
  try {
    return await tiktokMediaUrl({fileId:approved.file_id,bucket:approved.bucket,path:approved.path,mimeType:approved.mime_type,sizeBytes:approved.size_bytes,etag:approved.etag});
  } catch (e) {
    console.error('[publishing] TikTok video link:', e instanceof TikTokMediaLinkError ? e.reason : (e as Error).message);
    throw new Error(e instanceof TikTokMediaLinkError && e.reason==='not_video'
      ? 'TikTok takes an MP4, MOV or WebM video. Nothing was sent.'
      : 'This deployment cannot give TikTok a link to the video yet. Nothing was sent.');
  }
}
function approvedMediaData(m: {approved: ApprovedFile; file: Record<string,unknown>; asset: Record<string,unknown>}): Record<string,unknown> {
  const rawDuration = m.asset.duration_seconds ?? m.file.duration_seconds;
  const duration = Number(rawDuration);
  const aspectRatio = m.asset.aspect_ratio ?? m.file.aspect_ratio;
  return {
    mime_type:m.approved.mime_type,
    ...(Number.isFinite(duration) && duration>0 ? {video_duration_seconds:duration} : {}),
    ...(typeof aspectRatio==='string' ? {aspect_ratio:aspectRatio} : {}),
  };
}
export async function runJob(db: SupabaseClient, job: Job, provider = liveProvider, now = Date.now()): Promise<void> {
  const key = `app-ig-${job.id}`;
  const finish = (payload: Record<string,unknown>) => service(db,'finish',{id:job.id,lease_token:job.lease_token,...payload});
  let attempted = Boolean(job.create_attempted_at);
  try {
    if (!attempted && !job.provider_id && job.status !== 'cancelling') {
      const checked = await db.rpc('app_marketing_content_current', {p_content:job.content_id});
      if (checked.error) throw new Error(checked.error.message);
      const current = checked.data as {current?:boolean;title?:string|null}|null;
      if (!current?.current) return void await finish({status:'error',error:'MARKETING:FACTS_CHANGED '+(current?.title??'')});
    }
    const platform = job.snapshot.platform;
    if (!isSocialAdapterPlatform(platform)) throw new Error('This platform is not published through the app.');
    // The post is followed on the route it was queued on, even if the platform's route changed since.
    const inHouse = isInHouseDestination(job.snapshot.destination);
    const adapter = getSocialAdapter(platform, {bundleProvider:provider,route:inHouse ? 'in_house' : 'bundle'});
    // A story is one file and no caption; feed and Reels carry the approved caption.
    const placement = job.snapshot.placement?.endsWith('_story') ? 'story' : 'feed';
    const ctx: SocialAdapterContext = {
      db, referenceKey:key, destination:job.snapshot.destination, attempted,
      providerId:job.provider_id, providerStatus:job.provider_status,
      caption:job.snapshot.caption??'', scheduledAt:job.snapshot.scheduled_at,
      checkpoint:async (externalId,providerStatus) => {
        const saved = await db.from('app_instagram_jobs').update({provider_id:externalId,provider_status:providerStatus})
          .eq('id',job.id).eq('lease_token',job.lease_token).gt('lease_until',new Date().toISOString()).select('id').single();
        if (saved.error || !saved.data) throw new Error('INSTAGRAM:STALE_LEASE');
        job.provider_id=externalId; job.provider_status=providerStatus;
      },
      cancelling:job.status==='cancelling',
    };
    const result = (p: SocialResult) => inHouse ? inHouseResultFor(p, platform, job.provider_id, now) : adapterResultFor(p, liveProvider.TYPE[platform as liveProvider.SocialPlatform] ?? platform.toUpperCase());
    let post: SocialResult | null;
    if (inHouse && !job.provider_id && !attempted) post = null; // nothing was sent yet; nothing to look up
    else {
      try {post = await adapter.status(job.provider_id,ctx);}
      catch(e) {
        // A known provider ID returning 404 after a delete confirms cancellation.
        if (job.status==='cancelling' && job.provider_id && e instanceof liveProvider.ProviderError && e.status===404) return void await finish({status:'cancelled',provider_status:'DELETED'});
        if (inHouse && e instanceof AdapterNotEnabled) {
          const name = PLATFORM_NAME[platform];
          // Snapchat and X steps before the post itself: nothing went out, so it can be cancelled or scheduled again.
          const notPosted = (NOT_POSTED_STEPS[platform] ?? []).includes(job.provider_status ?? '');
          if (job.status==='cancelling') {
            if (notPosted) return void await finish({status:'cancelled',provider_status:'DELETED'});
            return void await finish({status:'uncertain',provider_id:job.provider_id??undefined,provider_status:job.provider_status??null,
              error:`${name} gives Wassel no way to check or remove this post. Open the account on ${name}, then mark it as published or not published.`});
          }
          if (notPosted) return void await finish({status:'error',provider_id:job.provider_id??undefined,provider_status:job.provider_status??null,error:'It was not posted. Schedule it again.'});
          return void await finish({status:'uncertain',provider_id:job.provider_id??undefined,provider_status:job.provider_status??null,error:inHouseSwitchOn(platform)
            ? `${name} gives Wassel no way to check this post. Open the account on ${name}, then mark it as published or not published. It will not be posted again.`
            : `Wassel's own ${name} connection was switched off after this post was sent, so its result cannot be checked. Open the account on ${name}, then mark it as published or not published.`});
        }
        throw e;
      }
    }
    const providerStatus = post?.providerStatus ?? post?.publication?.status;
    if (job.status === 'cancelling') {
      if (!post && attempted) return void await finish({status:'uncertain',error:'An earlier handoff is unconfirmed. Reconcile it before cancellation or rescheduling.'});
      if (providerStatus === 'POSTED') return void await finish(result(post!));
      if (post && !['DRAFT','SCHEDULED','ERROR','REVIEW','DELETED'].includes(providerStatus ?? '')) return void await finish({status:'scheduled',provider_id:post.externalId,provider_status:providerStatus,error:'The platform is processing this post; cancellation is not confirmed.'});
      if (post && providerStatus !== 'DELETED') {
        if (!post.externalId) return void await finish({status:'uncertain',error:'The provider post has no ID, so cancellation is not confirmed.'});
        await adapter.cancel(post.externalId,ctx);
      }
      return void await finish({status:'cancelled',provider_status:'DELETED'});
    }
    if (post) {
      const outcome = result(post);
      // The bridge holds a scheduled post until its time: the next useful check is then.
      if (!inHouse && outcome.status==='scheduled' && outcome.provider_status==='SCHEDULED') {
        outcome.next_check_at = new Date(Math.max(now+5*60_000, Date.parse(job.snapshot.scheduled_at) || 0)).toISOString();
      }
      return void await finish(outcome);
    }
    // Wassel's own connection posts at the time itself (platforms are not asked to hold it):
    // until then the post waits in the queue, and each check after the time sends it once.
    if (inHouse && !attempted && !job.provider_id && Date.parse(job.snapshot.scheduled_at) > now) {
      return void await finish({status:'scheduled',provider_status:'WAITING',error:null,next_check_at:job.snapshot.scheduled_at});
    }
    if (inHouse && !attempted && !job.provider_id && Date.parse(job.snapshot.scheduled_at) < now-IN_HOUSE_LATE_MS) {
      return void await finish({status:'error',error:'The publishing time passed more than six hours ago and nothing was sent. Schedule it again for a new time.'});
    }
    // The platform's own switch was turned off while the post waited: nothing is sent.
    if (inHouse && !attempted && !job.provider_id && !inHouseSwitchOn(platform)) {
      return void await finish({status:'error',error:`Wassel's own ${PLATFORM_NAME[platform]} connection is switched off. Nothing was sent. Schedule it again.`});
    }
    // referenceKey is a lookup aid, not a documented idempotency guarantee.
    // Once a create was attempted, NEVER create another post, even after 404/timeout.
    const resumingContainer = platform==='instagram' && job.provider_id?.startsWith('container:') && job.provider_status==='CONTAINER_CREATED';
    if (attempted && !resumingContainer) return void await finish({status:'uncertain',error:'Provider handoff is unconfirmed. We are checking the same reference and will not create a duplicate.'});
    if (resumingContainer) {
      await assertPreflight(db,{kind:'post',subjectRef:job.content_id,contentId:job.content_id,platform,captionText:job.snapshot.caption??''});
      post = await adapter.publish({referenceKey:key,scheduledAt:job.snapshot.scheduled_at,caption:job.snapshot.caption??'',placement,media:[]},ctx);
      await finish(result(post));
      return;
    }
    if (!Number.isFinite(Date.parse(job.snapshot.scheduled_at)) || (!inHouse && Date.parse(job.snapshot.scheduled_at) < now+120_000)) throw new Error('Choose a publication time at least two minutes ahead.');
    const media: {approved: ApprovedFile; file: Record<string,unknown>; asset: Record<string,unknown>; rendered: boolean}[] = [];
    for (const approved of job.snapshot.files) {
      const [f,a] = await Promise.all([db.from('files').select('*').eq('id',approved.file_id).single(),db.from('mos_assets').select('*').eq('id',approved.asset_id).single()]);
      if (f.error || a.error) throw new Error('Approved media is unavailable.');
      verifyFile(approved,f.data,a.data);
      media.push({approved,file:f.data,asset:a.data,rendered:isRenderableImage(a.data)});
    }
    const rules = preflightPublishSet(platform,media.map(m=>({...m.asset,kind:String(m.asset.kind),mime_type:m.approved.mime_type,size_bytes:Number(m.approved.size_bytes),rendered:m.rendered})),job.snapshot.caption,{captionRequired:placement==='feed',placement});
    if (!rules.ok) throw new Error(rules.issues.filter(i=>i.level==='block').map(i=>i.en).join(' '));
    await assertPreflight(db,{kind:'post',subjectRef:job.content_id,contentId:job.content_id,platform,captionText:job.snapshot.caption??''});
    const socialPost: SocialPost = {
      referenceKey:key,scheduledAt:job.snapshot.scheduled_at,caption:job.snapshot.caption??'',placement,media:[],
      ...(job.snapshot.placement ? {placementKey:job.snapshot.placement} : {}),
      ...(job.snapshot.data || media.length===1 ? {data:{...(job.snapshot.data??{}),...(media.length===1 ? approvedMediaData(media[0]!) : {})}} : {}),
    };
    for (const m of media) {
      if (inHouse && platform==='tiktok' && m.asset.kind==='video') {
        socialPost.media.push({url:await tiktokVideoUrl(m.approved),kind:'video'});
        continue;
      }
      const signed = await db.storage.from(m.approved.bucket).createSignedUrl(m.approved.path,3600,m.rendered ? {transform:{...RENDITION_BOX,resize:'contain',format:'origin',quality:85}} : undefined);
      if (signed.error || !signed.data?.signedUrl) throw new Error('Unable to prepare approved media for publishing.');
      socialPost.media.push({url:signed.data.signedUrl,kind:m.asset.kind as SocialPost['media'][number]['kind']});
    }
    const prepared = adapter.prepare ? await adapter.prepare(socialPost,ctx) : socialPost;
    if (!inHouse && Date.parse(job.snapshot.scheduled_at) < Date.now()+60_000) throw new Error('Media preparation took too long. Choose a later publication time.');
    // Persist uncertainty before the HTTP side effect. If saving the result fails, recovery looks it up.
    // ctx.attempted stays false here: adapters read it as "an earlier run already tried" (the Meta adapter then
    // refuses to create anything), and a later run with create_attempted_at set never reaches this publish.
    await service(db,'attempt',{id:job.id,lease_token:job.lease_token}); attempted=true;
    post = await adapter.publish(prepared,ctx);
    const outcome = result(post);
    const late = inHouse && outcome.status==='posted' ? lateNote(job.snapshot.scheduled_at, now) : null;
    await finish(late ? {...outcome,error:late} : outcome);
  } catch (e) {
    await finish({status:attempted ? 'uncertain' : 'error',error:plainError(e, job.snapshot.platform)});
  }
}
/** An error as the people who schedule posts should read it. */
export function plainError(e: unknown, platform: string): string {
  if (e instanceof AdapterNotEnabled) {
    const name = PLATFORM_NAME[platform as SocialAdapterPlatform] ?? platform;
    return `Wassel's own ${name} connection is switched off. Nothing was sent. Schedule it again.`;
  }
  return e instanceof Error ? e.message : 'Publishing could not be completed.';
}
/** The cron's budget per run: due posts are worked through in next-check order until one runs out. */
export const CRON_DRAIN = { maxJobs: 20, maxMs: 45_000 } as const;
export async function drain(db: SupabaseClient, id?: string, cancel = false, limit = 1, budgetMs = Infinity, clock: () => number = Date.now): Promise<number> {
  let count = 0;
  const started = clock();
  for (; count < limit; count++) {
    if (count > 0 && clock() - started >= budgetMs) break;
    const job = await service<Job | null>(db,cancel ? 'cancel_claim':'claim',id ? {id} : {});
    if (!job) break;
    await runJob(db,job);
    if (id) {count++;break;}
  }
  return count;
}
