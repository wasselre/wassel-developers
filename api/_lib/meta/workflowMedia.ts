import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { probeMedia, mediaPreflight } from '../../../src/lib/metaConnection/media.js';
import { assertProjectUrl } from '../../../src/lib/isolation/policy.js';
import type { MediaEvidence, Variant, WorkflowContent, WorkflowPlan, WorkflowReceipt } from '../../../src/lib/metaConnection/workflow.js';
export interface ApprovedFile {file_id:string;asset_id:string;bucket:string;path:string;mime_type:string;size_bytes:number;etag:unknown}
export async function approvedBytes(db:SupabaseClient,f:ApprovedFile):Promise<{bytes:Uint8Array;url:string}> {
  const [file,asset]=await Promise.all([db.from('files').select('*').eq('id',f.file_id).maybeSingle(),db.from('mos_assets').select('id,file_id,url').eq('id',f.asset_id).maybeSingle()]);
  const actual=file.data;
  if(file.error||asset.error||!actual||actual.archived_at||actual.storage_bucket!==f.bucket||actual.storage_path!==f.path
    ||actual.mime_type!==f.mime_type||Number(actual.size_bytes)!==Number(f.size_bytes)||(actual.content_etag??null)!==(f.etag??null)
    ||asset.data?.file_id!==f.file_id||asset.data?.url)throw Error('The approved asset changed or is unavailable. Open a content revision.');
  if(!f.size_bytes||f.size_bytes>100*1024*1024)throw Error('Export approved media within the upload size limit.');
  const signed=await db.storage.from(f.bucket).createSignedUrl(f.path,3600);
  if(signed.error||!signed.data?.signedUrl)throw Error('The approved private file cannot be read.');
  assertProjectUrl(new URL(signed.data.signedUrl).origin);
  const response=await fetch(signed.data.signedUrl,{signal:AbortSignal.timeout(15000),redirect:'manual'});
  if(!response.ok||!response.body)throw Error('The approved file download failed.');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>100*1024*1024){await reader.cancel();throw Error('Approved file exceeds upload size limit.');}chunks.push(part.value);}
  if(size!==Number(f.size_bytes))throw Error('Approved file size changed.');
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return {bytes,url:signed.data.signedUrl};
}
export async function inspectContent(db:SupabaseClient,row:Record<string,unknown>,variants:Variant[]=['feed','vertical']):Promise<WorkflowContent> {
  const data=row.data as Record<string,unknown>,a=data?.app_approval as Record<string,unknown>|undefined;
  if(!a||a.caption!==data.caption||data.caption_confirmed_text!==data.caption||!String(a.caption??'').trim()||String(a.caption).length>2200||!Array.isArray(a.files)||!a.files.length)throw Error('Final approved files and confirmed caption are required.');
  const links=await db.from('mos_asset_links').select('asset_id,role').eq('content_id',String(row.id)).is('superseded_at',null);
  if(links.error)throw Error('Approved design slots are unavailable.');
  const media:Record<Variant,MediaEvidence[]>={feed:[],vertical:[]};
  for(const raw of a.files) {
    const f=raw as ApprovedFile,{bytes}=await approvedBytes(db,f),probe=probeMedia(bytes);
    if(probe.mime!==f.mime_type)throw Error('File type does not match the actual approved bytes.');
    const role=links.data?.find(x=>x.asset_id===f.asset_id)?.role;
    if(!role||!['final','final_square','final_vertical'].includes(role))throw Error('The approved final design slot changed. Open a content revision.');
    const ratio=probe.width/probe.height;
    const variant:Variant=role==='final_vertical'||(role==='final'&&Math.abs(ratio-9/16)<=0.01)?'vertical':'feed';
    const check=mediaPreflight(probe,variant);
    if(check.errors.length)throw Error(`${variant}: ${check.errors.join(' ')}`);
    media[variant].push({fileId:f.file_id,assetId:f.asset_id,bucket:f.bucket,path:f.path,...probe,
      sha256:createHash('sha256').update(bytes).digest('hex'),warnings:check.warnings});
  }
  for(const variant of variants) {
    const files=media[variant];if(!files.length||files.length>10)throw Error('Provide approved exports for each placement this company uses, with no more than ten cards per placement.');
    if(files.length>1&&files.some(f=>mediaPreflight(f,variant,true).errors.length))throw Error('Carousels need two to ten compatible image cards.');
    if(files.some(f=>f.kind!==files[0]!.kind))throw Error('Do not mix image and video cards.');
  }
  if(variants.length===2&&media.feed[0]!.kind!==media.vertical[0]!.kind)throw Error('Feed and vertical exports must use the same media type.');
  return {id:String(row.id),title:String(row.title),revision:Number(a.round),caption:String(a.caption),approval:a,media};
}
export async function mediaUploadPayload(db:SupabaseClient,plan:WorkflowPlan,step:WorkflowReceipt):Promise<Record<string,unknown>> {
  const c=plan.content.find(x=>x.id===step.contentId)!,f=c.media[step.variant].find(x=>x.fileId===step.fileId)!;
  const original=(c.approval.files as ApprovedFile[]).find(x=>x.file_id===f.fileId)!;
  const {bytes,url}=await approvedBytes(db,original);
  if(createHash('sha256').update(bytes).digest('hex')!==f.sha256)throw Error('Approved file bytes changed. Reopen production and approve the replacement.');
  return {name:step.name,...(f.kind==='image'?{bytes:Buffer.from(bytes).toString('base64')}:{file_url:url})};
}
