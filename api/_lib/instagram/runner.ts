import type { SupabaseClient } from '@supabase/supabase-js';
import { buildPlatformData, type PlatformUpload } from '../marketing/bundleSocial.js';
import { preflightPublishSet, RENDITION_BOX, isRenderableImage } from '../../../src/lib/marketingOS/platformRules.js';
import * as liveProvider from './provider.js';

export interface Job {
  id: string; execution_id: string; content_id: string; publication_id: string;
  status: string; lease_token: string; create_attempted_at: string | null; provider_id: string | null;
  /** placement: the alk_placements key; the queue already kept only its files (and no caption for a story). */
  snapshot: { caption: string | null; scheduled_at: string; platform: string; placement?: string | null; files: ApprovedFile[] };
}
interface ApprovedFile { asset_id: string; file_id: string; bucket: string; path: string; mime_type: string; size_bytes: number; etag: string | null }
export async function service<T>(db: SupabaseClient, action: string, payload: Record<string,unknown> = {}): Promise<T> {
  const result = await db.rpc('alkhoyool_instagram_service', {p_action:action,p_payload:payload});
  if (result.error) throw new Error(result.error.message); return result.data as T;
}
export function resultFor(post: liveProvider.ProviderPost): Record<string,unknown> {
  const posted = post.status === 'POSTED';
  const date = post.postedDate && Number.isFinite(Date.parse(post.postedDate)) ? post.postedDate : null;
  if (posted && !date) return {status:'uncertain',provider_id:post.id,provider_status:post.status,error:'Instagram confirmed the post; its publication timestamp is still unavailable.'};
  let url: string | null = null;
  const data = post.externalData?.INSTAGRAM;
  for (const key of ['permalink','postUrl','url','externalLink','link','shareUrl']) {
    if (typeof data?.[key] === 'string') {
      try { const candidate = new URL(data[key] as string); if (candidate.protocol === 'https:' && ['instagram.com','www.instagram.com'].includes(candidate.hostname)) { url=candidate.href; break; } } catch { /* not a permalink */ }
    }
  }
  const attention = !posted && !['SCHEDULED','PROCESSING','RETRYING'].includes(post.status);
  return {status:posted ? 'posted' : attention ? 'error' : 'scheduled',provider_id:post.id,provider_status:post.status,published_at:posted ? date : null,external_url:posted ? url : null,error:attention ? 'Instagram publishing requires attention. Review the provider schedule before retrying.' : null};
}
export function verifyFile(snapshot: ApprovedFile, file: Record<string,unknown>, asset: Record<string,unknown>): void {
  if (!file || !asset || file.id !== snapshot.file_id || asset.id !== snapshot.asset_id || asset.file_id !== file.id
    || file.archived_at || file.storage_bucket !== snapshot.bucket || file.storage_path !== snapshot.path
    || file.mime_type !== snapshot.mime_type || Number(file.size_bytes) !== Number(snapshot.size_bytes)
    || (file.content_etag ?? null) !== snapshot.etag || asset.url) throw new Error('The final file no longer matches its approval. Open a production revision.');
}
export async function runJob(db: SupabaseClient, job: Job, provider = liveProvider, now = Date.now()): Promise<void> {
  const key = `alkhoyool-ig-${job.id}`;
  const finish = (payload: Record<string,unknown>) => service(db,'finish',{id:job.id,lease_token:job.lease_token,...payload});
  let attempted = Boolean(job.create_attempted_at);
  try {
    // Validate the selected external channel afresh before every handoff or cancellation.
    if (!provider.verifyTeam(await provider.getTeam())) throw new Error('The Alkhoyool Instagram account needs reconnection.');
    let post: liveProvider.ProviderPost | null;
    try {post = job.provider_id ? await provider.getPost(job.provider_id,key) : await provider.findPost(key);}
    catch(e) {
      // A known provider ID returning 404 after a delete confirms cancellation.
      if (job.status==='cancelling' && job.provider_id && e instanceof liveProvider.ProviderError && e.status===404) return void await finish({status:'cancelled',provider_status:'DELETED'});
      throw e;
    }
    if (job.status === 'cancelling') {
      if (!post && attempted) return void await finish({status:'uncertain',error:'An earlier handoff is unconfirmed. Reconcile it before cancellation or rescheduling.'});
      if (post?.status === 'POSTED') return void await finish(resultFor(post));
      if (post && !['DRAFT','SCHEDULED','ERROR','REVIEW','DELETED'].includes(post.status)) return void await finish({status:'scheduled',provider_id:post.id,provider_status:post.status,error:'Instagram is processing this post; cancellation is not confirmed.'});
      if (post && post.status !== 'DELETED') await provider.remove(post.id);
      return void await finish({status:'cancelled',provider_status:'DELETED'});
    }
    if (post) return void await finish(resultFor(post));
    // referenceKey is a lookup aid, not a documented idempotency guarantee.
    // Once a create was attempted, NEVER create another post, even after 404/timeout.
    if (attempted) return void await finish({status:'uncertain',error:'Provider handoff is unconfirmed. We are checking the same reference and will not create a duplicate.'});
    if (job.snapshot.platform !== 'instagram' || Date.parse(job.snapshot.scheduled_at) < now+120_000 || !Number.isFinite(Date.parse(job.snapshot.scheduled_at))) throw new Error('Choose an Instagram publication time at least two minutes ahead.');
    const media: {approved: ApprovedFile; file: Record<string,unknown>; asset: Record<string,unknown>; rendered: boolean}[] = [];
    for (const approved of job.snapshot.files) {
      const [f,a] = await Promise.all([db.from('files').select('*').eq('id',approved.file_id).single(),db.from('mos_assets').select('*').eq('id',approved.asset_id).single()]);
      if (f.error || a.error) throw new Error('Approved media is unavailable.');
      verifyFile(approved,f.data,a.data);
      media.push({approved,file:f.data,asset:a.data,rendered:isRenderableImage(a.data)});
    }
    // A story is one file and no caption; feed and Reels carry the approved caption.
    const placement = job.snapshot.placement?.endsWith('_story') ? 'story' : 'feed';
    const rules = preflightPublishSet('instagram',media.map(m=>({...m.asset,kind:String(m.asset.kind),mime_type:m.approved.mime_type,size_bytes:Number(m.approved.size_bytes),rendered:m.rendered})),job.snapshot.caption,{captionRequired:placement==='feed',placement});
    if (!rules.ok) throw new Error(rules.issues.filter(i=>i.level==='block').map(i=>i.en).join(' '));
    const uploads: PlatformUpload[] = [];
    for (const m of media) {
      const signed = await db.storage.from(m.approved.bucket).createSignedUrl(m.approved.path,3600,m.rendered ? {transform:{...RENDITION_BOX,resize:'contain',format:'origin',quality:85}} : undefined);
      if (signed.error || !signed.data?.signedUrl) throw new Error('Unable to prepare approved media for Instagram.');
      uploads.push({id:await provider.upload(signed.data.signedUrl),kind:m.asset.kind as PlatformUpload['kind']});
    }
    const built = buildPlatformData('instagram',{text:job.snapshot.caption ?? '',uploads,placement});
    if (!built) throw new Error('Instagram requires approved media.');
    if (Date.parse(job.snapshot.scheduled_at) < Date.now()+60_000) throw new Error('Media preparation took too long. Choose a later publication time.');
    // Persist uncertainty before the HTTP side effect. If saving the result fails, recovery looks it up.
    await service(db,'attempt',{id:job.id,lease_token:job.lease_token}); attempted=true;
    post = await provider.create(key,job.snapshot.scheduled_at,built.data);
    await finish(resultFor(post));
  } catch (e) {
    await finish({status:attempted ? 'uncertain' : 'error',error:e instanceof Error ? e.message : 'Instagram publishing could not be completed.'});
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
