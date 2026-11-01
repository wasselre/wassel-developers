import config from '../../../config/maqsam-auto-import.json' with { type: 'json' };
import { getServiceClient } from '../_shared/supabase.ts';
import { deploymentBinding } from '../_shared/deployment.ts';
import { createProvider } from './provider.ts';
import { createImportHandler, type Claim, type Retry } from './handler.ts';

const client=()=>getServiceClient('edge:maqsam-auto-import');
async function rpc<T>(name:string,args:Record<string,unknown>={}):Promise<T> {
  const {data,error}=await client().rpc(name,args);if(error)throw new Error(`Import database operation failed (${name}: ${String(error.message??'').slice(0,200)})`);return data as T;
}
const provider=()=>createProvider(config.apiOrigin,Deno.env.get('MAQSAM_AUTO_IMPORT_ACCESS_KEY_ID')??'',Deno.env.get('MAQSAM_AUTO_IMPORT_ACCESS_SECRET')??'');
// Deploy this endpoint with custom Bearer authentication (verify_jwt=false).
// The random scheduler token is stored in Vault and Edge secrets, never in a URL.
Deno.serve(createImportHandler({
  projectUrl:Deno.env.get('SUPABASE_URL')??'',projectRef:deploymentBinding().supabaseProjectRef,
  secret:Deno.env.get('MAQSAM_AUTO_IMPORT_SYNC_SECRET')??'',
  enabled:config.enabled&&Deno.env.get('MAQSAM_AUTO_IMPORT_ENABLED')==='true',maxBytes:config.recordingMaxBytes,
  claim:()=>rpc<Claim|null>('app_maqsam_auto_claim'),
  stage:(lease,rows)=>rpc('app_maqsam_auto_stage',{p_lease:lease,p_rows:rows}),
  checkpoint:(lease,page,complete,error,release)=>rpc('app_maqsam_auto_checkpoint',{p_lease:lease,p_page:page,p_complete:complete,p_error:error,p_release:release}),
  retries:lease=>rpc<Retry[]>('app_maqsam_auto_retries',{p_lease:lease}),
  retryDone:(lease,id,error)=>rpc('app_maqsam_auto_retry_done',{p_lease:lease,p_id:id,p_error:error}),
  async archive(lease,item,bytes){
    const path=`maqsam/auto/${item.call_id}.mp3`;
    const {error}=await client().storage.from(config.recordingBucket).upload(path,bytes,{contentType:'audio/mpeg',upsert:true});
    if(error)throw new Error('Private archive upload failed');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>)),x=>x.toString(16).padStart(2,'0')).join('');
    await rpc('app_maqsam_auto_archive',{p_lease:lease,p_id:item.provider_id,p_bytes:bytes.length,p_hash:hash});
  },
  provider:{list:(start,end,page)=>provider().list(start,end,page),get:id=>provider().get(id),recording:(id,limit)=>provider().recording(id,limit)},
}));
