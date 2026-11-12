import type { SupabaseClient } from '@supabase/supabase-js';
import { preflightPublishSet, RENDITION_BOX, isRenderableImage } from '../../../src/lib/marketingOS/platformRules.js';
import * as liveProvider from './provider.js';
import { getSocialAdapter, isSocialAdapterPlatform } from '../social/adapters/registry.js';
import type { SocialAdapterContext, SocialDestination, SocialPost, SocialResult } from '../social/adapters/types.js';
import { assertPreflight } from '../marketingCompliance/assertPreflight.js';

export interface Job {
  id: string; execution_id: string; content_id: string; publication_id: string;
  status: string; lease_token: string; create_attempted_at: string | null; provider_id: string | null;
  provider_status?: string | null;
  /** placement: the app_placements key; the queue already kept only its files (and no caption for a story). */
  snapshot: { caption: string | null; scheduled_at: string; platform: string; placement?: string | null; files: ApprovedFile[]; destination?: Destination; data?: SocialPost['data'] };
}
/** The account a post was queued for, recorded by the queue; a later replacement never inherits the post. */
export interface Destination extends SocialDestination { bundle_account_id: string }
interface ApprovedFile { asset_id: string; file_id: string; bucket: string; path: string; mime_type: string; size_bytes: number; etag: string | null }
export async function service<T>(db: SupabaseClient, action: string, payload: Record<string,unknown> = {}): Promise<T> {
  const result = await db.rpc('app_instagram_service', {p_action:action,p_payload:payload});
  if (result.error) throw new Error(result.error.message); return result.data as T;
}
const PERMALINK_HOSTS: Record<string, string[]> = {
  INSTAGRAM: ['instagram.com', 'www.instagram.com'],
  TIKTOK: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
  SNAPCHAT: ['snapchat.com', 'www.snapchat.com', 'story.snapchat.com'],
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
  return {status:posted ? 'posted' : attention ? 'error' : 'scheduled',provider_id:post.id,provider_status:post.status,published_at:posted ? date : null,external_url:posted ? url : null,error:attention ? 'Publishing requires attention. Review the provider schedule before retrying.' : null};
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
    const adapter = getSocialAdapter(platform, {bundleProvider:provider});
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
    const result = (p: SocialResult) => adapterResultFor(p, platform.toUpperCase());
    let post: SocialResult | null;
    try {post = await adapter.status(job.provider_id,ctx);}
    catch(e) {
      // A known provider ID returning 404 after a delete confirms cancellation.
      if (job.status==='cancelling' && job.provider_id && e instanceof liveProvider.ProviderError && e.status===404) return void await finish({status:'cancelled',provider_status:'DELETED'});
      throw e;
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
    if (post) return void await finish(result(post));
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
    if (Date.parse(job.snapshot.scheduled_at) < now+120_000 || !Number.isFinite(Date.parse(job.snapshot.scheduled_at))) throw new Error('Choose a publication time at least two minutes ahead.');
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
      ...(job.snapshot.data || media.length===1 ? {data:{...(job.snapshot.data??{}),...(media.length===1 ? approvedMediaData(media[0]!) : {})}} : {}),
    };
    for (const m of media) {
      const signed = await db.storage.from(m.approved.bucket).createSignedUrl(m.approved.path,3600,m.rendered ? {transform:{...RENDITION_BOX,resize:'contain',format:'origin',quality:85}} : undefined);
      if (signed.error || !signed.data?.signedUrl) throw new Error('Unable to prepare approved media for publishing.');
      socialPost.media.push({url:signed.data.signedUrl,kind:m.asset.kind as SocialPost['media'][number]['kind']});
    }
    const prepared = adapter.prepare ? await adapter.prepare(socialPost,ctx) : socialPost;
    if (Date.parse(job.snapshot.scheduled_at) < Date.now()+60_000) throw new Error('Media preparation took too long. Choose a later publication time.');
    // Persist uncertainty before the HTTP side effect. If saving the result fails, recovery looks it up.
    await service(db,'attempt',{id:job.id,lease_token:job.lease_token}); attempted=true; ctx.attempted=true;
    post = await adapter.publish(prepared,ctx);
    await finish(result(post));
  } catch (e) {
    await finish({status:attempted ? 'uncertain' : 'error',error:e instanceof Error ? e.message : 'Publishing could not be completed.'});
  }
}
export async function drain(db: SupabaseClient, id?: string, cancel = false, limit = 1): Promise<number> {
  let count = 0;
  for (; count < limit; count++) {
    const job = await service<Job | null>(db,cancel ? 'cancel_claim':'claim',id ? {id} : {});
    if (!job) break;
    await runJob(db,job);
    if (id) {count++;break;}
  }
  return count;
}
