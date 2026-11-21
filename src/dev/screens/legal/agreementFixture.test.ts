/** These verify synthetic coverage fidelity to checked-in RPC contracts, never actual database outcomes. */
import {describe,it,expect} from 'vitest';
import {buildLegalFixture} from './fixture';
import {agreementFixture} from './agreementFixture';
import {riyadhToday} from '@/lib/legal/labels';
function kit(fail=''){
 const base=buildLegalFixture({role:'lead',status:'ready',fail:'',reach:'all',many:false}),calls:Array<{name:string;args:unknown[]}>=[];
 const result=agreementFixture(base.api,base.access,{role:'lead',status:'ready',fail},calls,{holds:()=>[],duties:()=>[]});
 return {...result,calls,access:base.access};
}
describe('Synthetic Agreement RPC contracts',()=>{
 it('returns the original 200-row list/history bounds and full notes',async()=>{
  const {api}=kit('agreement-many'),list=await api.agreements(),a=await api.agreement('a-review');
  expect(list.agreements).toHaveLength(200);expect(a.history).toHaveLength(200);expect(a.notes).toHaveLength(77);
 });
 it('keeps signed metadata and signed issue settlement available while packet changes stay closed',async()=>{
  const {api}=kit(),a=await api.agreement('a-signed');
  expect(a.can).toMatchObject({edit:true,edit_pack:false,issue:true,raise_issue:false,add_version:false,clear:false});
  await expect(api.saveAgreement(a.id,a.version,{title:a.title,party_id:a.party!.id})).rejects.toThrow('agreement_signed');
  const updated=await api.saveAgreement(a.id,a.version,{title:'SYNTHETIC metadata title'});expect(updated.title).toBe('SYNTHETIC metadata title');
  const settled=await api.saveIssue(a.id,updated.version,a.issues[0]!.id,{status:'accepted_risk',resolution:'SYNTHETIC signed risk resolution',severity:'high'});
  expect(settled.issues[0]).toMatchObject({status:'accepted_risk',issue:a.issues[0]!.issue,clause:a.issues[0]!.clause,severity:'high'});
 });
 it('retains the signed original and returns the same amendment before the now-closed creation guard',async()=>{
  const {api}=kit(),original=await api.agreement('a-signed'),fields={title:'SYNTHETIC amendment title',amends_id:original.id};
  const a=await api.saveAgreement(null,null,fields,'synthetic-stable-amendment');expect(a.amends_id).toBe(original.id);expect(a.kind).toBe(original.kind);expect(a.party).toEqual(original.party);expect(a.owner).toEqual(original.owner);
  expect((await api.agreement(original.id)).can.amend).toBe(false);
  const repeated=await api.saveAgreement(null,null,fields,'synthetic-stable-amendment');expect(repeated.id).toBe(a.id);
  expect((await api.agreement(original.id)).signed).toBe(true);
 });
 it('checks stale agreement versions before current-file duplicate version handling',async()=>{
  const {api}=kit(),a=await api.agreement('a-review'),v=a.versions[0]!;
  await expect(api.addVersion(a.id,a.version-1,{file_id:v.file_id,sha256:v.sha256})).rejects.toThrow('stale_version');
  const repeated=await api.addVersion(a.id,a.version,{file_id:v.file_id,sha256:v.sha256});expect(repeated.version).toBe(a.version);expect(repeated.versions).toHaveLength(2);
 });
 it('still touches/invalidates an already-associated annex and refuses blind old-version replay',async()=>{
  const {api}=kit(),a=await api.agreement('a-review'),f=a.versions[0]!.annexes[0]!;
  const next=await api.setAnnex(a.id,a.version,f.file_id,f.sha256,false);expect(next.version).toBe(a.version+1);expect(next.pack_sha256).not.toBe(a.pack_sha256);
  await expect(api.setAnnex(a.id,a.version,f.file_id,f.sha256,false)).rejects.toThrow('stale_version');
 });
 it('uses copy versions independently of an unrelated agreement metadata change',async()=>{
  const {api}=kit(),a=await api.agreement('a-copy'),c=a.signed_copies[0]!;
  await api.saveAgreement(a.id,a.version,{title:'SYNTHETIC metadata changed'});
  const next=await api.checkSignedCopy(c.id,c.version,'incomplete',{complete:true,signatures:false,matches_version:true},'SYNTHETIC missing signature');
  expect(next.signed_copies[0]).toMatchObject({status:'reconciliation',version:c.version+1,check_note:'SYNTHETIC missing signature'});
  await expect(api.checkSignedCopy(c.id,c.version,'incomplete',{},'SYNTHETIC replay')).rejects.toThrow('stale_version');
 });
 it('does not give an owner an exception to the uploader/co-worker rule',async()=>{
  const {api}=kit('agreement-owner'),a=await api.agreement('a-copy'),c=a.signed_copies[0]!;
  expect(a.can.verify).toBe(true);expect(c.can_check).toBe(false);
  await expect(api.checkSignedCopy(c.id,c.version,'verify',{complete:true,signatures:true,matches_version:true},null)).rejects.toThrow('copy_by_self');
 });
 it('does not give an owner an exception to their own clearance',async()=>{
  const {api,access}=kit('agreement-own-clearance');access.is_owner=true;const a=await api.agreement('a-sign');
  expect(a.can.decide).toBe(false);expect(a.can.decide_blocked).toBe('own_clearance');
  await expect(api.decide(a.id,a.version,a.pack_sha256!,'accepted',null)).rejects.toThrow('own_clearance');
 });
 it('does not give an owner an exception to their own recorded manual decision',async()=>{
  const {api,access}=kit('agreement-own-evidence');access.is_owner=true;const a=await api.agreement('a-sign');
  expect(a.can.decide).toBe(false);expect(a.can.decide_blocked).toBe('evidence_by_self');
 });
 it('allows a business owner to record business but not Finance without the review/clearance grants',async()=>{
  const {api}=kit('agreement-business-owner'),a=await api.agreement('a-review');
  expect(a.can).toMatchObject({link_business:true,link:false,edit:false});
  const next=await api.addLink(a.id,a.version,{kind:'business',source:'manual',decided_by_name:'SYNTHETIC decision maker',decided_on:riyadhToday(),note:'SYNTHETIC outside evidence'});
  await expect(api.addLink(a.id,next.version,{kind:'finance',source:'manual',decided_by_name:'SYNTHETIC',decided_on:riyadhToday(),note:'SYNTHETIC evidence'})).rejects.toThrow('permission_required');
 });
 it('does not deduplicate repeated manual decision entries',async()=>{
  const {api}=kit(),a=await api.agreement('a-review'),f={kind:'business',source:'manual',decided_by_name:'SYNTHETIC decider',decided_on:riyadhToday(),note:'SYNTHETIC evidence'};
  const first=await api.addLink(a.id,a.version,f),second=await api.addLink(a.id,first.version,f);
  expect(second.links[0]!.id).not.toBe(first.links[0]!.id);expect(second.links.find(l=>l.id===first.links[0]!.id)?.voided_at).toBeTruthy();
 });
 it.each(['funding-reserved','order-committed','repair-paid'])('accepts the source-defined Finance approval outcome %s',async id=>{
  const {api}=kit(),a=await api.agreement('a-review'),next=await api.addLink(a.id,a.version,{kind:'finance',source:'handoff',handoff_id:id});
  expect(next.links[0]!.handoff?.id).toBe(id);
 });
 it('refuses an answered but non-approving Finance handoff',async()=>{
  const {api}=kit(),a=await api.agreement('a-review');await expect(api.addLink(a.id,a.version,{kind:'finance',source:'handoff',handoff_id:'invalid-funding'})).rejects.toThrow('decision_invalid');
 });
 it('returns the original same-actor signing reason before the stale-version check',async()=>{
  const {api}=kit('agreement-decider'),a=await api.agreement('a-sign');
  const first=await api.decide(a.id,a.version,a.pack_sha256!,'refused','SYNTHETIC original reason');
  const repeated=await api.decide(a.id,a.version,a.pack_sha256!,'refused','SYNTHETIC later reason');
  expect(repeated.executions[0]!.reason).toBe('SYNTHETIC original reason');expect(repeated.version).toBe(first.version);
 });
 it('does not give an owner an exception for outside handoff evidence they recorded',async()=>{
  const {api,access}=kit('agreement-own-external-evidence');access.is_owner=true;const a=await api.agreement('a-sign');
  expect(a.links[0]!.recorded_by?.id).not.toBe(access.user_id);expect(a.links[0]!.source).toBe('handoff');expect(a.can.decide).toBe(false);expect(a.can.decide_blocked).toBe('evidence_by_self');
 });

});
