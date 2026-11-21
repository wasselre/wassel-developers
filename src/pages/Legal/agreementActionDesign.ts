/** UI command policies mirror the existing Legal API; no API, signing or money semantics change here. */
import type {AgreementDetail,LegalApi,Amounts} from '@/lib/legal/api';
import type {LegalUpload} from './FileBox';
export type AgreementActionKind='edit'|'assign'|'cancel'|'version'|'annex-add'|'annex-remove'|'issue'|'clear'|'link'|'void-link'|'decide'|'copy'|'check-copy';
export interface AgreementAction{kind:AgreementActionKind;id?:string;linkKind?:'business'|'finance';outcome?:'verify'|'incomplete'|'reject';decision?:'accepted'|'refused'}
export interface AgreementFields{
 title:string;kind:string;owner:string;party:string;counterparty:string;executionRequired:boolean;reviewer:string;
 file:LegalUpload|null;redline:LegalUpload|null;base:string;before:string;rate:string;note:string;reason:string;confirmation:string;
 clause:string;issue:string;severity:'low'|'medium'|'high';issueStatus:'resolved'|'accepted_risk';resolution:string;
 decision:'cleared'|'cleared_with_conditions'|'changes_required';conditions:string;source:'manual'|'handoff';who:string;date:string;handoff:string;
 complete:boolean;signatures:boolean;matches:boolean;
}
export interface AgreementGuard{version:number;pack:string;versionId:string|null;copyVersion:number|null;executionId:string|null;editPack:boolean;issueIds:string[]}
export type LegalMoney=(before:string,rate:string)=>Amounts|null;
const trim=(value:string)=>value.trim()||null;
export const agreementActionKey=(s:AgreementAction)=>[s.kind,s.id??'',s.linkKind??'',s.outcome??'',s.decision??''].join(':');
export function agreementInitial(a:AgreementDetail,s:AgreementAction,today:string):AgreementFields{
 const issue=a.issues.find(i=>i.id===s.id);
 return {title:a.title,kind:a.kind,owner:a.owner?.id??'',party:a.party?.id??'',counterparty:a.counterparty??'',executionRequired:a.execution_required,reviewer:a.reviewer?.id??'',
 file:null,redline:null,base:'',before:'',rate:'15',note:'',reason:'',confirmation:'',clause:issue?.clause??'',issue:issue?.issue??'',severity:issue?.severity??'medium',issueStatus:'resolved',resolution:'',
 decision:'cleared',conditions:'',source:'manual',who:'',date:today,handoff:'',complete:false,signatures:false,matches:false};
}
export function agreementCapture(a:AgreementDetail,s:AgreementAction):AgreementGuard{
 return {version:a.version,pack:a.pack_sha256??'',versionId:a.versions[0]?.id??null,copyVersion:a.signed_copies.find(c=>c.id===s.id)?.version??null,executionId:a.badges.execution?.id??null,editPack:a.can.edit_pack,issueIds:a.issues.map(issue=>issue.id)};
}
export function agreementAllowed(a:AgreementDetail,s:AgreementAction):boolean{
 const verified=a.signed_copies.find(c=>c.status==='verified'&&c.execution_id===a.badges.execution?.id),current=a.versions[0],issue=a.issues.find(i=>i.id===s.id),copy=a.signed_copies.find(c=>c.id===s.id);
 switch(s.kind){
 case 'edit':return a.can.edit;case 'assign':return a.can.assign;case 'cancel':return a.can.cancel;
 case 'version':return a.can.add_version;
 case 'annex-add':return !!current&&a.can.add_version;
 case 'annex-remove':return !!current?.annexes.some(f=>f.file_id===s.id)&&a.can.add_version;
 case 'issue':return s.id?!!issue&&issue.version_no===current?.version_no&&issue.status==='open'&&a.can.issue:!!current&&a.can.raise_issue;
 case 'clear':return !!current&&!!a.pack_sha256&&a.can.clear;
 case 'link':return !!current&&(s.linkKind==='business'?a.can.link_business:s.linkKind==='finance'&&a.can.link);
 case 'void-link':return !!a.links.some(l=>l.id===s.id&&!l.voided_at&&l.version_id===current?.id)&&a.can.link;
 case 'decide':return !!current&&!!a.pack_sha256&&a.can.decide;
 case 'copy':return a.can.add_signed_copy&&!!a.badges.execution&&a.badges.execution.decision==='accepted'&&(s.id?verified?.id===s.id:!verified);
 case 'check-copy':return !!copy?.can_check&&(s.outcome!=='verify'||a.badges.execution?.id===copy.execution_id);
 }
}
export function agreementStale(a:AgreementDetail,g:AgreementGuard,s:AgreementAction):boolean{
 if(s.kind==='void-link')return false;
 if(s.kind==='check-copy'){const copy=a.signed_copies.find(c=>c.id===s.id);return !copy||copy.version!==g.copyVersion||s.outcome==='verify'&&a.badges.execution?.id!==copy.execution_id;}
 return a.version!==g.version||(['clear','decide','copy'].includes(s.kind)&&a.pack_sha256!==g.pack);
}
export function writeAgreementAction(api:LegalApi,a:AgreementDetail,s:AgreementAction,f:AgreementFields,g:AgreementGuard,calculate:LegalMoney):Promise<AgreementDetail>{
 switch(s.kind){
 case 'edit':return api.saveAgreement(a.id,g.version,g.editPack?{title:f.title,kind:f.kind,owner_id:f.owner||null,party_id:f.party||null,counterparty:f.counterparty||null,execution_required:f.executionRequired}:{title:f.title,kind:f.kind,owner_id:f.owner||null});
 case 'assign':return api.saveAgreement(a.id,g.version,{reviewer_id:f.reviewer});
 case 'cancel':return api.saveAgreement(a.id,g.version,{cancel_reason:f.reason.trim()});
 case 'version':return api.addVersion(a.id,g.version,{file_id:f.file!.id,sha256:f.file!.sha256,redline_file_id:f.redline?.id??null,redline_sha256:f.redline?.sha256??null,base_version_no:f.redline&&f.base?Number(f.base):null,amounts:f.before.trim()?calculate(f.before,f.rate):null,note:f.note||null});
 case 'annex-add':return api.setAnnex(a.id,g.version,f.file!.id,f.file!.sha256,false);
 case 'annex-remove':return api.setAnnex(a.id,g.version,s.id!,null,true);
 case 'issue':return api.saveIssue(a.id,g.version,s.id??null,s.id?{status:f.issueStatus,resolution:f.resolution,severity:a.issues.find(i=>i.id===s.id)?.severity??f.severity}:{clause:f.clause,issue:f.issue,severity:f.severity});
 case 'clear':return api.clear(a.id,g.version,g.pack,f.decision,f.decision==='cleared_with_conditions'?f.conditions:null,f.note||null);
 case 'link':return api.addLink(a.id,g.version,f.source==='manual'?{kind:s.linkKind,source:f.source,decided_by_name:f.who,decided_on:f.date,note:f.note,evidence_file_id:f.file?.id??null}:{kind:s.linkKind,source:f.source,handoff_id:f.handoff});
 case 'void-link':return api.voidLink(s.id!,f.reason);
 case 'decide':return api.decide(a.id,g.version,g.pack,s.decision!,s.decision==='refused'?f.reason:null);
 case 'copy':return api.addSignedCopy(a.id,g.version,s.id?{file_id:f.file!.id,sha256:f.file!.sha256,corrects_id:s.id,correction_reason:f.reason}:{file_id:f.file!.id,sha256:f.file!.sha256});
 case 'check-copy':return api.checkSignedCopy(s.id!,g.copyVersion!,s.outcome!,{complete:f.complete,signatures:f.signatures,matches_version:f.matches},f.note||null);
 }
}
export function agreementConfirms(s:AgreementAction,{before,after,fields:f,guard:g,actor}:{before:AgreementDetail;after:AgreementDetail;fields:AgreementFields;guard:AgreementGuard;actor:string},calculate:LegalMoney):boolean{
 const advanced=after.version>g.version,newIds=(key:'versions'|'issues')=>new Set(before[key].map(row=>row.id)),same=(x:unknown,y:unknown)=>{if(x===null||y===null)return x===y;const a=x as Record<string,unknown>,b=y as Record<string,unknown>;return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>a[key]===b[key]);};
 switch(s.kind){
 case 'edit':return advanced&&after.title===f.title.trim()&&after.kind===f.kind&&(after.owner?.id??null)===(f.owner||null)&&(!g.editPack||(after.party?.id??null)===(f.party||null)&&after.counterparty===trim(f.counterparty)&&after.execution_required===f.executionRequired);
 case 'assign':return advanced&&after.reviewer?.id===f.reviewer;
 case 'cancel':return advanced&&after.status==='cancelled'&&!!after.history?.some(event=>event.action==='agreement_cancelled'&&event.reason===f.reason.trim()&&event.by?.id===actor);
 case 'version':return after.versions.some(v=>!newIds('versions').has(v.id)&&v.file_id===f.file?.id&&v.sha256===f.file.sha256&&v.redline_file_id===(f.redline?.id??null)&&v.base_version_no===(f.redline?f.base?Number(f.base):before.versions[0]?.version_no??null:null)&&trim(v.note??'')===trim(f.note)&&same(v.amounts,f.before.trim()?calculate(f.before,f.rate):null)&&v.uploaded_by?.id===actor);
 case 'annex-add':return advanced&&!!after.versions.find(v=>v.id===g.versionId)?.annexes.some(x=>x.file_id===f.file?.id&&x.sha256===f.file.sha256);
 case 'annex-remove':{const original=before.versions.find(v=>v.id===g.versionId),current=after.versions.find(v=>v.id===g.versionId);return advanced&&!!original?.annexes.some(x=>x.file_id===s.id)&&!!current&&!current.annexes.some(x=>x.file_id===s.id);}
 case 'issue':return s.id?after.issues.some(i=>i.id===s.id&&i.version>(before.issues.find(x=>x.id===s.id)?.version??0)&&i.status===f.issueStatus&&i.resolution===f.resolution.trim()):after.issues.some(i=>!newIds('issues').has(i.id)&&i.version_no===before.versions[0]?.version_no&&i.clause===f.clause.trim()&&i.issue===f.issue.trim()&&i.severity===f.severity&&i.raised_by?.id===actor);
 case 'clear':return after.clearances.some(c=>!c.superseded_at&&c.pack_sha256===g.pack&&c.decided_by?.id===actor&&c.decision===f.decision&&c.conditions===(f.decision==='cleared_with_conditions'?trim(f.conditions):null)&&c.notes===trim(f.note));
 case 'link':return after.links.some(l=>l.version_id===g.versionId&&l.kind===s.linkKind&&!l.voided_at&&l.source===f.source&&(f.source==='handoff'?l.handoff?.id===f.handoff:!before.links.some(old=>old.id===l.id)&&l.recorded_by?.id===actor&&l.decided_by_name===f.who.trim()&&l.decided_on===f.date&&l.note===f.note.trim()&&l.evidence_file_id===(f.file?.id??null)));
 case 'void-link':return after.links.some(l=>l.id===s.id&&!!l.voided_at);
 case 'decide':return after.executions.some(e=>!e.voided_at&&e.pack_sha256===g.pack&&e.decided_by?.id===actor&&e.decision===s.decision);
 case 'copy':return after.signed_copies.some(c=>c.execution_id===g.executionId&&c.file_id===f.file?.id&&c.sha256===f.file.sha256&&c.corrects_id===(s.id??null));
 case 'check-copy':return after.signed_copies.some(c=>c.id===s.id&&(s.outcome==='verify'?c.status==='verified':c.version>(g.copyVersion??0)&&(s.outcome==='reject'?c.status==='rejected'&&c.reject_reason===f.note.trim():c.status==='reconciliation'&&c.check_note===f.note.trim())&&same(c.checks,{complete:f.complete,signatures:f.signatures,matches_version:f.matches})));
 }
}
