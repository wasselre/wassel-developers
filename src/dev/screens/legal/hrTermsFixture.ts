/** Case-scoped HR reader fixture: permission remains in the original reader, never inferred by Legal. */
import type {LegalApi,HrTermsForReview} from '@/lib/legal/api';
import type {Handoff} from '@/lib/handoffs/api';
import type {MyAccess} from '@/lib/access/types';
export function hrTermsFixture(api:LegalApi,access:MyAccess,o:{fail:string},calls:Array<{name:string;args:unknown[]}>){
 const contexts=new Map<string,{version:number;status:Handoff['status']}>(),gates:Array<()=>void>=[];let held=false,denied=false,transport=false;
 const context=(id:string)=>{if(!contexts.has(id))contexts.set(id,{version:1,status:o.fail==='hr-manager-closed'?'answered':'accepted'});return contexts.get(id)!;};
 const handoff=(id:string):Handoff=>{const c=context(id);return {id,type:'hr_terms_review',label_ar:'شروط توظيف تجريبية',label_en:'SYNTHETIC employment terms',from_kind:'hr',to_kind:'legal',source_table:'app_hr_cases',source_id:'case-'+id,source_version:c.version,payload:{},status:c.status,outcome:c.status==='answered'?'reviewed':null,answer:{},target_table:null,target_id:null,answered_mode:null,evidence:null,refusal_code:null,reason:null,opened_by:null,opened_at:'2026-11-01T06:00:00Z',closed_by:null,closed_at:null,version:c.version,receiver_on:true,can:{record_evidence:false,answer:false}};};
 if(o.fail==='hr-manager-closed')access.is_owner=true;
 return {api:{...api,request:async(id:string)=>{calls.push({name:'request',args:[id]});const value=await api.request(id);return {...value,handoff:handoff('hr-'+id)};},agreement:async(id:string)=>{const value=await api.agreement(id);return {...value,handoff:handoff('hr-'+id)};},hrTerms:async(id:string):Promise<HrTermsForReview>=>{
  calls.push({name:'hrTerms',args:[id]});const c={...context(id)},snapshot:HrTermsForReview={handoff_id:id,case:{id:'case-'+id,kind:'exit',reason:null,contested:true,target_date:null,note:null},employee:null,employer:null,terms:{id:'terms-'+id,version:c.version,effective_from:'2026-11-01',file_id:'hr-file-'+id,file_name:'SYNTHETIC-case-terms.pdf',summary_ar:'SYNTHETIC private HR terms '+id+' revision '+c.version,summary_en:'SYNTHETIC private HR terms '+id+' revision '+c.version}};
  if(held)await new Promise<void>(resolve=>gates.push(resolve));if(denied||!['open','accepted'].includes(c.status)&&!access.is_owner)throw new Error('not_found: HR case');if(transport)throw new Error('SIMULATED private HR transport failure');return snapshot;
 }} satisfies LegalApi,controls:{bumpHrContext:(id:string)=>{const c=context('hr-'+id);c.version++;c.status='answered';},holdHr:()=>{held=true;},releaseHr:()=>{held=false;gates.splice(0).forEach(fn=>fn());},denyHr:()=>{denied=true;},failHr:()=>{transport=true;}}};
}
