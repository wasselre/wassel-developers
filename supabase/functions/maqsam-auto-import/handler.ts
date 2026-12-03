import { projectOriginFor } from '../_shared/projectOrigin.ts';
import { callData, type ProviderCall } from './provider.ts';
export type Claim = {lease:string;start:number;end:number;page:number};
export type Retry = {provider_id:string;call_id:string;file_id:string;audio_ready:boolean};
export type ImportDependencies = {
  projectUrl:string;projectRef:string;dataOrigin?:string;secret:string;enabled:boolean;
  claim():Promise<Claim|null>; stage(lease:string,rows:Record<string,unknown>[]):Promise<void>;
  checkpoint(lease:string,page:number,complete:boolean,error:string|null,release:boolean):Promise<void>;
  retries(lease:string):Promise<Retry[]>; retryDone(lease:string,id:string,error:string|null):Promise<void>;
  archive(lease:string,item:Retry,bytes:Uint8Array):Promise<void>;
  provider:{list(start:number,end:number,page:number):Promise<ProviderCall[]>;get(id:string):Promise<ProviderCall>;recording(id:string,limit:number):Promise<Uint8Array|null>};
  now?:()=>number;maxBytes:number;
};
export function createImportHandler(deps:ImportDependencies) {
  return async(req:Request):Promise<Response>=>{
    const reply=(status:number,body:unknown)=>Response.json(body,{status,headers:{'cache-control':'no-store'}});
    if(req.method!=='POST')return reply(405,{error:'POST required'});
    // No browser sessions, caller-selected URLs, account, filters, or target identifiers.
    if(deps.secret.length<32 || req.headers.get('authorization')!==`Bearer ${deps.secret}`)return reply(401,{error:'Scheduler authentication required'});
    if(!deps.projectRef||deps.projectUrl!==projectOriginFor(deps.projectRef,deps.dataOrigin))return reply(503,{error:'Project binding mismatch'});
    if(!deps.enabled)return reply(503,{error:'Automatic import is disabled'});
    let claim:Claim|null=null, ingested=0,archived=0,retryErrors=0, step='claim';
    const now=deps.now??Date.now,deadline=now()+45_000;
    try {
      claim=await deps.claim();if(!claim)return reply(200,{busy:true});
      let page=claim.page,complete=false;
      // Calls are committed before the durable page cursor advances. Replay is safe.
      for(let scanned=0;scanned<10&&now()<deadline-15_000;scanned++) {
        step='provider list';const calls=await deps.provider.list(claim.start,claim.end,page);
        step='call data';const data=calls.filter(c=>c.type!=='internal').map(callData);
        step='stage';await deps.stage(claim.lease,data);ingested+=data.length;
        step='checkpoint';
        page++;complete=calls.length<100;
        // A checkpoint failure never skips an unsaved page.
        await deps.checkpoint(claim.lease,page,false,null,false);
        if(complete)break;
      }
      // Persistent retry queue is independent of the advancing creation-time cursor.
      for(const item of await deps.retries(claim.lease)) {
        if(now()>=deadline-12_000)break;
        let error:string|null=null;
        try {
          const call=await deps.provider.get(item.provider_id);
          await deps.stage(claim.lease,[callData(call)]);
          if(!item.audio_ready && !['initiated','ringing','in_progress'].includes(call.state)) {
            const bytes=await deps.provider.recording(item.provider_id,deps.maxBytes);
            if(bytes){await deps.archive(claim.lease,item,bytes);archived++;}
          }
        }catch{error='Call enrichment retry failed';retryErrors++;}
        await deps.retryDone(claim.lease,item.provider_id,error);
      }
      step='final checkpoint';await deps.checkpoint(claim.lease,page,complete,null,true);
      return reply(200,{ingested,archived,retryErrors,complete});
    } catch(e) {
      // The step and reason go to the function log only (no credentials, no payloads); the response stays generic.
      console.error(JSON.stringify({event:'maqsam_auto_import_failed',step,reason:(e instanceof Error?e.message:'unknown').slice(0,300)}));
      if(claim)await deps.checkpoint(claim.lease,0,false,'Automatic call import failed',true).catch(()=>{});
      return reply(500,{error:'Automatic call import failed'});
    }
  };
}
