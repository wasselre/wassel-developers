import {describe,it,expect,vi} from 'vitest';
import type {AgreementDetail,LegalApi,Version,SignedCopy,Issue,DecisionLink,Execution,Clearance} from '@/lib/legal/api';
import {agreementInitial,agreementCapture,agreementAllowed,agreementStale,agreementConfirms,writeAgreementAction,type AgreementAction,type LegalMoney} from './agreementActionDesign';
function agreement():AgreementDetail{return {id:'agreement-one',number:'LA-SYNTHETIC',title:'SYNTHETIC original agreement',kind:'service',status:'draft',party:null,counterparty:'SYNTHETIC other side',origin:{kind:'legal',table:null,id:null,version:null,handoff_id:null},owner:null,reviewer:null,execution_required:true,version_no:1,on_hold:false,amends_id:null,updated_at:'2026-11-20T10:00:00Z',version:1,request:null,handoff:null,pack:{},pack_sha256:'ab'.repeat(32),signed:false,amends:null,amendments:[],versions:[],issues:[],clearances:[],links:[],executions:[],signed_copies:[],badges:{version_no:1,legal:null,business:null,finance:null,execution:null},obligations:[],holds:[],files:[],notes:[],history:[],can:{edit:true,edit_pack:true,amend:false,assign:false,add_version:false,issue:false,raise_issue:false,clear:false,link:false,link_business:false,decide:false,add_signed_copy:false,verify:false,note:false,attach:false,hold:false,obligation:false,cancel:false,decide_blocked:null}};}

const actor='agreement-actor',other={id:'another-person',name:'SYNTHETIC coworker'},now='2026-11-20T10:00:00Z',calculate:LegalMoney=()=>({before_vat:'1.23',vat_rate:'15.00',vat:'0.19',total:'1.42'});
const version=(id='v1'):Version=>({id,version_no:1,file_id:'file-'+id,file_name:'SYNTHETIC-'+id+'.pdf',sha256:'ab'.repeat(32),base_version_no:null,redline_file_id:null,amounts:null,note:null,uploaded_by:other,uploaded_at:now,annexes:[],issues_open:0});
const copy=():SignedCopy=>({id:'copy-one',execution_id:'exec-one',version_no:1,file_id:'signed-file',file_name:'SYNTHETIC-signed.pdf',sha256:'cd'.repeat(32),status:'reconciliation',note:null,corrects_id:null,correction_reason:null,checks:null,check_note:null,uploaded_by:other,uploaded_at:now,verified_by:null,verified_at:null,rejected_by:null,rejected_at:null,reject_reason:null,version:3,can_check:true});
const execution=():Execution=>({id:'exec-one',version_no:1,clearance_id:'clear-one',pack_sha256:'ab'.repeat(32),decision:'accepted',reason:null,decided_by:other,decided_at:now,voided_at:null,void_reason:null});
function sample(){const a=agreement();a.versions=[version()];a.badges.execution=execution();a.signed_copies=[copy()];return a;}
describe('Agreement per-operation preservation',()=>{
 it('omits every signed packet key while preserving allowed metadata fields',async()=>{
  const a=sample(),s:AgreementAction={kind:'edit'};a.can.edit_pack=false;a.signed=true;
  const f=agreementInitial(a,s,'2026-11-20');f.title='SYNTHETIC updated title';f.party='forbidden-even-unchanged';f.executionRequired=false;
  const save=vi.fn(async()=>a);await writeAgreementAction({saveAgreement:save} as unknown as LegalApi,a,s,f,agreementCapture(a,s),calculate);
  expect(save).toHaveBeenCalledExactlyOnceWith(a.id,1,{title:f.title,kind:f.kind,owner_id:null});
 });
 it('uses the copy version for incomplete checks despite another agreement or pack version',async()=>{
  const a=sample(),s:AgreementAction={kind:'check-copy',id:'copy-one',outcome:'incomplete'},g=agreementCapture(a,s),f=agreementInitial(a,s,'2026-11-20');f.note='SYNTHETIC missing page';
  const changed={...a,version:99,pack_sha256:'ef'.repeat(32)};expect(agreementStale(changed,g,s)).toBe(false);expect(agreementAllowed(changed,s)).toBe(true);
  const check=vi.fn(async()=>changed);await writeAgreementAction({checkSignedCopy:check} as unknown as LegalApi,changed,s,f,g,calculate);
  expect(check).toHaveBeenCalledWith('copy-one',3,'incomplete',{complete:false,signatures:false,matches_version:false},f.note);
 });
 it('blocks verification of a copy for a different current execution while permitting incomplete/reject',()=>{
  const a=sample();a.badges.execution={...execution(),id:'later-execution'};
  expect(agreementAllowed(a,{kind:'check-copy',id:'copy-one',outcome:'verify'})).toBe(false);
  expect(agreementAllowed(a,{kind:'check-copy',id:'copy-one',outcome:'reject'})).toBe(true);
 });
 it('does not invent an owner exception when actual copy.can_check is false',()=>{
  const a=sample();a.can.verify=true;a.signed_copies[0]!.can_check=false;
  expect(agreementAllowed(a,{kind:'check-copy',id:'copy-one',outcome:'incomplete'})).toBe(false);
 });
 it('keeps signed issue settlement and omits clause/body rewrites',async()=>{
  const a=sample(),i:Issue={id:'issue-one',version_no:1,clause:'4',issue:'SYNTHETIC original issue',severity:'high',status:'open',resolution:null,raised_by:other,raised_at:now,resolved_by:null,resolved_at:null,version:1};a.issues=[i];a.signed=true;a.can.issue=true;a.can.raise_issue=false;
  const s:AgreementAction={kind:'issue',id:i.id},f=agreementInitial(a,s,'2026-11-20');f.issueStatus='accepted_risk';f.resolution='SYNTHETIC reason retained';f.clause='attempted rewrite';
  expect(agreementAllowed(a,s)).toBe(true);expect(agreementAllowed(a,{kind:'issue'})).toBe(false);
  const save=vi.fn(async()=>a);await writeAgreementAction({saveIssue:save} as unknown as LegalApi,a,s,f,agreementCapture(a,s),calculate);
  expect(save).toHaveBeenCalledWith(a.id,1,i.id,{status:'accepted_risk',resolution:f.resolution,severity:'high'});
 });
 it('never treats a pre-existing identical version as proof of a new version',()=>{
  const before=sample(),s:AgreementAction={kind:'version'},f=agreementInitial(before,s,'2026-11-20');f.file={id:before.versions[0]!.file_id,sha256:before.versions[0]!.sha256,name:'SYNTHETIC.pdf'};
  expect(agreementConfirms(s,{before,after:{...before,version:2},fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
  const after=structuredClone(before);after.versions.unshift({...version('new-version'),file_id:f.file.id,sha256:f.file.sha256,uploaded_by:{id:actor,name:'SYNTHETIC actor'}});
  expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(true);
 });
 it('checks all amount values without depending on JSON key order',()=>{
  const before=sample(),s:AgreementAction={kind:'version'},f=agreementInitial(before,s,'2026-11-20');f.file={id:'new-file',sha256:'ef'.repeat(32),name:'SYNTHETIC.pdf'};f.before='1.234';
  const after=structuredClone(before);after.versions.unshift({...version('new-version'),file_id:f.file.id,sha256:f.file.sha256,amounts:{total:'1.42',vat:'0.19',vat_rate:'15.00',before_vat:'1.23'},uploaded_by:{id:actor,name:'SYNTHETIC actor'}});
  expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(true);after.versions[0]!.amounts! .total='1.43';
  expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
 });
 it('looks up the original version for annex removal even after a later current version exists',()=>{
  const before=sample(),s:AgreementAction={kind:'annex-remove',id:'annex-file'};before.versions[0]!.annexes=[{id:'association-one',file_id:s.id!,kind:'annex',name:'SYNTHETIC.pdf',sha256:null,note:null,added_at:now,added_by:other}];const g=agreementCapture(before,s),after=structuredClone(before);after.version=3;after.versions[0]!.annexes=[];after.versions.unshift(version('v2'));
  expect(agreementConfirms(s,{before,after,fields:agreementInitial(before,s,'2026-11-20'),guard:g,actor},calculate)).toBe(true);
 });
 it('requires a new issue ID rather than an older identical clause and text',()=>{
  const before=sample(),s:AgreementAction={kind:'issue'},f=agreementInitial(before,s,'2026-11-20');f.clause='4';f.issue='SYNTHETIC same text';
  const i:Issue={id:'old-issue',version_no:1,clause:f.clause,issue:f.issue,severity:'medium',status:'open',resolution:null,raised_by:{id:actor,name:'SYNTHETIC'},raised_at:now,resolved_by:null,resolved_at:null,version:1};before.issues=[i];
  expect(agreementConfirms(s,{before,after:before,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
 });
 it('requires a new manual decision record while allowing the API handoff deduplication',()=>{
  const before=sample(),s:AgreementAction={kind:'link',linkKind:'business'},f=agreementInitial(before,s,'2026-11-20');f.who='SYNTHETIC decider';f.note='SYNTHETIC evidence';
  const l:DecisionLink={id:'old-link',version_id:'v1',version_no:1,kind:'business',source:'manual',handoff:null,decided_by_name:f.who,decided_on:f.date,note:f.note,evidence_file_id:null,recorded_by:{id:actor,name:'SYNTHETIC'},recorded_at:now,voided_at:null,void_reason:null};before.links=[l];
  expect(agreementConfirms(s,{before,after:before,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
  const after={...before,links:[{...l,id:'new-link'}]};expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(true);
 });
 it('accepts the canonical same-actor signing decision without pretending a new reason replaced it',()=>{
  const before=sample(),s:AgreementAction={kind:'decide',decision:'refused'},f=agreementInitial(before,s,'2026-11-20');f.reason='SYNTHETIC later entered reason';const after={...before,executions:[{...execution(),decision:'refused' as const,decided_by:{id:actor,name:'SYNTHETIC'},reason:'SYNTHETIC original stored reason'}]};
  expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(true);
 });
 it('uses original copy execution/file/SHA and correction identity as positive copy evidence',()=>{
  const before=sample(),s:AgreementAction={kind:'copy'},f=agreementInitial(before,s,'2026-11-20');f.file={id:'signed-file',sha256:'cd'.repeat(32),name:'SYNTHETIC.pdf'};const evidence={before,after:before,fields:f,guard:agreementCapture(before,s),actor};
  expect(agreementConfirms(s,evidence,calculate)).toBe(true);f.file.sha256='ef'.repeat(32);expect(agreementConfirms(s,evidence,calculate)).toBe(false);
 });
 it('requires the exact newer incomplete check and ignores JSON property order',()=>{
  const before=sample(),s:AgreementAction={kind:'check-copy',id:'copy-one',outcome:'incomplete'},f=agreementInitial(before,s,'2026-11-20');f.note='SYNTHETIC incomplete';f.complete=true;
  const after=structuredClone(before);Object.assign(after.signed_copies[0]!,{version:4,check_note:f.note,checks:{matches_version:false,signatures:false,complete:true}});
  const evidence={before,after,fields:f,guard:agreementCapture(before,s),actor};expect(agreementConfirms(s,evidence,calculate)).toBe(true);after.signed_copies[0]!.version=3;expect(agreementConfirms(s,evidence,calculate)).toBe(false);
 });
 it('does not silently erase a stored free counterparty when a party ID also exists',()=>{
  const before=sample(),s:AgreementAction={kind:'edit'},f=agreementInitial(before,s,'2026-11-20');f.party='party-one';f.counterparty='SYNTHETIC retained free name';const after={...before,version:2,party:{id:f.party,name_ar:'SYNTHETIC',name_en:null},counterparty:f.counterparty};
  expect(agreementConfirms(s,{before,after,fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(true);
 });
 it('AGREEMENT-CLEARANCE-RECEIPT-1 does not confirm an older superseded matching clearance',()=>{
  const before=sample(),s:AgreementAction={kind:'clear'},f=agreementInitial(before,s,'2026-11-20');
  const c:Clearance={id:'old-clearance',version_no:1,origin_version:null,decision:'cleared',conditions:null,notes:null,pack_sha256:before.pack_sha256!,decided_by:{id:actor,name:'SYNTHETIC'},decided_at:now,superseded_at:now,current_pack:true};before.clearances=[c];
  expect(agreementConfirms(s,{before,after:{...before,version:2},fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
 });
 it('AGREEMENT-EXECUTION-RECEIPT-1 does not confirm an old voided matching signing decision',()=>{
  const before=sample(),s:AgreementAction={kind:'decide',decision:'accepted'},f=agreementInitial(before,s,'2026-11-20');
  before.executions=[{...execution(),decided_by:{id:actor,name:'SYNTHETIC'},voided_at:now,void_reason:'pack_changed'}];
  expect(agreementConfirms(s,{before,after:{...before,version:2},fields:f,guard:agreementCapture(before,s),actor},calculate)).toBe(false);
 });
 it('AGREEMENT-CANCEL-RECEIPT-1 confirms the actual retained cancellation reason, not just cancelled status',()=>{
  const before=sample(),s:AgreementAction={kind:'cancel'},f=agreementInitial(before,s,'2026-11-20');f.reason='SYNTHETIC intended cancellation';
  const after={...before,version:2,status:'cancelled' as const,history:[{at:now,by:other,entity:'agreement',action:'agreement_cancelled',details:{},reason:'SYNTHETIC another stored reason'}]},evidence={before,after,fields:f,guard:agreementCapture(before,s),actor};
  expect(agreementConfirms(s,evidence,calculate)).toBe(false);after.history=[{...after.history[0]!,by:{id:actor,name:'SYNTHETIC'},reason:f.reason}];expect(agreementConfirms(s,evidence,calculate)).toBe(true);
  expect(agreementConfirms(s,{...evidence,after:{...after,history:null}},calculate)).toBe(false);
 });
 it('AGREEMENT-CORRECTION-TARGET-1 does not offer a new correction for a replaced verified target',()=>{
  const a=sample();a.can.add_signed_copy=true;a.signed_copies=[{...copy(),status:'verified',id:'new-current-verified'}];
  expect(agreementAllowed(a,{kind:'copy',id:'old-verified'})).toBe(false);expect(agreementAllowed(a,{kind:'copy'})).toBe(false);expect(agreementAllowed(a,{kind:'copy',id:'new-current-verified'})).toBe(true);
 });

});
