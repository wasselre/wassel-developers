/** Synthetic read-only Today, preserving SQL queue membership/windows and real fixture record destinations. */
import type {LegalApi,Today} from '@/lib/legal/api';
import type {MyAccess} from '@/lib/access/types';
import {riyadhToday} from '@/lib/legal/labels';
export function todayFixture(api:LegalApi,access:MyAccess,o:{role:string;status:string;fail:string},calls:Array<{name:string;args:unknown[]}>):LegalApi{
 const has=(key:string)=>!!access.workspaces.find(w=>w.kind==='legal')?.permissions[key];
 return {...api,today:async()=>{
  calls.push({name:'today',args:[]});if(o.status==='no-access')throw new Error('permission_required: legal.today.view');if(o.status==='loading')return new Promise<Today>(()=>undefined);if(o.status==='failed')throw new Error('SIMULATED private Today read failure');
  const original=await api.today(),requests=(await api.requests()).requests,agreements=o.role==='member'?[]:(await api.agreements()).agreements,obligations=o.role==='member'?[]:(await api.obligations()).obligations;
  const today=riyadhToday(),day=new Date(today+'T12:00:00Z');day.setUTCDate(day.getUTCDate()+original.notice_days);const until=day.toISOString().slice(0,10);
  const copies=[] as NonNullable<Today['to_verify']>;
  if(has('legal.evidence.verify'))for(const a of agreements){const detail=await api.agreement(a.id);for(const copy of detail.signed_copies)if(copy.status==='reconciliation')copies.push({agreement:a,copy});}
  return {today,notice_days:original.notice_days,legal_on:o.fail!=='today-off',system_owner:access.is_owner,my_requests:requests.filter(r=>r.mine&&!['closed','withdrawn'].includes(r.status)).sort((a,b)=>b.updated_at.localeCompare(a.updated_at)).slice(0,20),
   assigned:requests.filter(r=>r.assigned_to?.id===access.user_id&&['new','needs_info','in_review'].includes(r.status)).slice(0,50),reviewing:agreements.filter(a=>a.reviewer?.id===access.user_id&&['draft','in_review','changes_required'].includes(a.status)).slice(0,50),
   to_triage:has('legal.triage')?{requests:requests.filter(r=>!r.assigned_to&&!['closed','withdrawn'].includes(r.status)).length,handoffs:original.to_triage?.handoffs??0}:null,
   to_clear:has('legal.clear')?agreements.filter(a=>a.status==='in_review'&&a.version_no!==null).slice(0,50):null,to_sign:has('legal.execution.decide')?agreements.filter(a=>a.status==='cleared'&&a.execution_required).slice(0,50):null,
   to_verify:has('legal.evidence.verify')?copies:null,obligations:obligations.filter(o=>o.status==='open'&&o.due_on<=until).sort((a,b)=>a.due_on.localeCompare(b.due_on)).slice(0,50),can:{ask:has('legal.requests.create')&&o.fail!=='today-off'}};
 }};
}
