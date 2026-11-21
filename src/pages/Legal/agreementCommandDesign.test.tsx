import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {LegalApiContext,type AgreementDetail,type LegalApi} from '@/lib/legal/api';
import {useAgreementCommand} from './AgreementCommand';
const state=vi.hoisted(()=>({currentUserId:'agreement-actor',authUid:'agreement-auth',language:'en'}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:()=>()=>{}})}));
vi.mock('@/lib/access/useAccess',()=>({scopeFor:()=> 'all',useAccessStore:Object.assign(()=>null,{getState:()=>({me:null}),subscribe:()=>()=>{}})}));
vi.mock('@/components/layout/WorkspaceFrame',()=>({useFrameDrawsTitle:()=>false}));
let renderer:ReactTestRenderer|null=null,sequence=0;
beforeEach(()=>{state.currentUserId='agreement-actor';state.authUid='agreement-auth-'+(++sequence);});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
function agreement():AgreementDetail{return {id:'agreement-one',number:'LA-SYNTHETIC',title:'SYNTHETIC original agreement',kind:'service',status:'draft',party:null,counterparty:'SYNTHETIC other side',origin:{kind:'legal',table:null,id:null,version:null,handoff_id:null},owner:null,reviewer:null,execution_required:true,version_no:1,on_hold:false,amends_id:null,updated_at:'2026-11-20T10:00:00Z',version:1,request:null,handoff:null,pack:{},pack_sha256:'ab'.repeat(32),signed:false,amends:null,amendments:[],versions:[],issues:[],clearances:[],links:[],executions:[],signed_copies:[],badges:{version_no:1,legal:null,business:null,finance:null,execution:null},obligations:[],holds:[],files:[],notes:[],history:[],can:{edit:true,edit_pack:true,amend:false,assign:false,add_version:false,issue:false,raise_issue:false,clear:false,link:false,link_business:false,decide:false,add_signed_copy:false,verify:false,note:false,attach:false,hold:false,obligation:false,cancel:false,decide_blocked:null}};}
interface Fields{title:string}
interface Guard{version:number;pack:string|null}
interface Props{value:AgreementDetail;write:(fields:Fields,guard:Guard,before:AgreementDetail)=>Promise<AgreementDetail>;done?:(value:AgreementDetail)=>void;unavailable?:()=>void;capture?:(value:AgreementDetail)=>Guard;stale?:(value:AgreementDetail,guard:Guard)=>boolean;onRead?:(value:AgreementDetail)=>void}
function Host({value,write,done=()=>{},unavailable,capture,stale,onRead}:Props){
 const command=useAgreementCommand<Fields,Guard>({agreement:value,purpose:'edit-sample',initial:()=>({title:'SYNTHETIC entered title'}),capture:capture??(current=>({version:current.version,pack:current.pack_sha256})),allowed:current=>current.can.edit,stale:stale??((current,guard)=>current.version!==guard.version||current.pack_sha256!==guard.pack),write,confirms:({after,fields,guard})=>after.title===fields.title.trim()&&after.version>guard.version,validate:()=>true,onDone:done,onUnavailable:unavailable,onRead});
 return <><button id="run" onClick={command.run}/><button id="type" onClick={()=>command.set({title:'SYNTHETIC replacement title'})}/><button id="inspect" onClick={command.inspect}/><button id="reviewed" onClick={command.reviewed}/><button id="complete" onClick={command.complete}/><output>{JSON.stringify({fields:command.fields,guard:command.guard,review:command.needsReview,uncertain:command.command.uncertain,receipt:command.receipt?.title??null,error:command.command.error||command.readError})}</output></>;
}
function mount(api:Partial<LegalApi>,props:Props){act(()=>{renderer=create(<LegalApiContext.Provider value={api as LegalApi}><Host {...props}/></LegalApiContext.Provider>);});}
const press=async(id:string)=>{await act(async()=>{await renderer!.root.findByProps({id}).props.onClick?.();});};
const status=()=>JSON.parse(renderer!.root.findByType('output').children.join('')) as {fields:Fields;guard:Guard;review:boolean;uncertain:boolean;receipt:string|null;error:string};
describe('Agreement command policies and private receipts',()=>{
 it('starts one write for repeated same-turn submissions',async()=>{
  const value=agreement(),read=vi.fn(async()=>value);let release!:(value:AgreementDetail)=>void;const write=vi.fn(()=>new Promise<AgreementDetail>(resolve=>{release=resolve;}));mount({agreement:read},{value,write});let pending!:Promise<boolean>;await act(async()=>{const run=renderer!.root.findByProps({id:'run'}).props.onClick;pending=run();void run();await Promise.resolve();await Promise.resolve();});expect(write).toHaveBeenCalledTimes(1);await act(async()=>{release({...value,version:2,title:'SYNTHETIC entered title'});await pending;});
 });
 it('freezes original fields/guard after a missing reply and recovers after reopening without another write',async()=>{
  let current=agreement();const original=current,read=vi.fn(async()=>current),write=vi.fn(async(fields:Fields)=>{current={...current,title:fields.title,version:2};throw new Error('SIMULATED missing reply');});mount({agreement:read},{value:original,write});await press('run');await press('type');expect(status()).toMatchObject({fields:{title:'SYNTHETIC entered title'},guard:{version:1},uncertain:true,receipt:null});act(()=>renderer!.unmount());renderer=null;mount({agreement:read},{value:current,write});await press('run');expect(write).toHaveBeenCalledTimes(1);expect(status().receipt).toBe('SYNTHETIC entered title');expect(status().guard.version).toBe(1);
 });
 it('does not repeat an unconfirmed write when the current record does not prove the desired result',async()=>{
  const value=agreement(),read=vi.fn(async()=>value),write=vi.fn(async()=>{throw new Error('SIMULATED missing reply without write');});mount({agreement:read},{value,write});await press('run');await press('run');await press('run');expect(write).toHaveBeenCalledTimes(1);expect(status()).toMatchObject({uncertain:true,receipt:null,guard:{version:1}});expect(status().error).not.toContain('SIMULATED');
 });
 it('requires explicit review of a changed record before adopting its guard, retaining entered fields',async()=>{
  const value=agreement();let current={...value,version:2,pack_sha256:'cd'.repeat(32)};const read=vi.fn(async()=>current),write=vi.fn(async(fields:Fields,guard:Guard)=>{expect(guard.version).toBe(2);expect(guard.pack).toBe('cd'.repeat(32));current={...current,title:fields.title,version:3};return current;});mount({agreement:read},{value,write});await press('run');expect(write).not.toHaveBeenCalled();expect(status()).toMatchObject({review:true,guard:{version:1},fields:{title:'SYNTHETIC entered title'}});await press('run');expect(write).not.toHaveBeenCalled();await press('reviewed');expect(status().guard.version).toBe(2);await press('run');expect(write).toHaveBeenCalledTimes(1);expect(status().receipt).toBe('SYNTHETIC entered title');
 });
 it('handles a known stale RPC refusal through review rather than replaying or silently advancing the guard',async()=>{
  let current=agreement();const value=current,read=vi.fn(async()=>current),write=vi.fn(async(fields:Fields)=>{if(current.version===1){current={...current,version:2};throw new Error('stale_version');}current={...current,version:3,title:fields.title};return current;});mount({agreement:read},{value,write});await press('run');expect(status()).toMatchObject({review:true,uncertain:false,guard:{version:1}});await press('run');expect(write).toHaveBeenCalledTimes(1);await press('inspect');await press('reviewed');await press('run');expect(write).toHaveBeenCalledTimes(2);expect(status().guard.version).toBe(2);
 });
 it('does not start a write after leaving while its preflight read is pending',async()=>{
  const value=agreement();let release!:(value:AgreementDetail)=>void;const read=vi.fn(()=>new Promise<AgreementDetail>(resolve=>{release=resolve;})),write=vi.fn(async()=>value);mount({agreement:read},{value,write});let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByProps({id:'run'}).props.onClick();});act(()=>renderer!.unmount());renderer=null;await act(async()=>{release(value);await pending;});expect(write).not.toHaveBeenCalled();
 });
 it('does not start a preflighted write as a new actor before React rerenders',async()=>{
  const value=agreement();let release!:(value:AgreementDetail)=>void;const read=vi.fn(()=>new Promise<AgreementDetail>(resolve=>{release=resolve;})),write=vi.fn(async()=>value);mount({agreement:read},{value,write});let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByProps({id:'run'}).props.onClick();});state.currentUserId='new-agreement-actor';state.authUid='new-agreement-auth';await act(async()=>{release(value);await pending;});expect(write).not.toHaveBeenCalled();
 });
 it('does not impose an agreement-version check when the operation uses its own subject-version policy',async()=>{
  const value=agreement(),current={...value,version:5,pack_sha256:'ef'.repeat(32)},read=vi.fn(async()=>current),write=vi.fn(async(_fields:Fields,guard:Guard,before:AgreementDetail)=>{expect(guard.version).toBe(1);expect(before.version).toBe(5);return {...current,version:6};});mount({agreement:read},{value,write,capture:()=>({version:1,pack:null}),stale:()=>false});await press('run');expect(write).toHaveBeenCalledTimes(1);expect(status().review).toBe(false);
 });
 it('retires a record on a denied read without beginning a write',async()=>{
  const value=agreement(),read=vi.fn(async()=>{throw new Error('not_found: agreement');}),write=vi.fn(async()=>value),unavailable=vi.fn();mount({agreement:read},{value,write,unavailable});await press('run');expect(write).not.toHaveBeenCalled();expect(unavailable).toHaveBeenCalledTimes(1);
 });
 it('clears a known denied-write intent before retiring the parent context',async()=>{
  const value=agreement(),read=vi.fn(async()=>value),write=vi.fn(async()=>{throw new Error('not_found: agreement');}),unavailable=vi.fn(()=>{renderer!.unmount();renderer=null;});mount({agreement:read},{value,write,unavailable});await press('run');expect(unavailable).toHaveBeenCalledTimes(1);mount({agreement:read},{value,write});expect(status().uncertain).toBe(false);expect(status().receipt).toBeNull();
 });
 it('keeps the canonical acknowledged receipt across closing and delivers it once without replay',async()=>{
  const value=agreement(),canonical={...value,title:'SYNTHETIC canonical stored title',version:2},read=vi.fn(async()=>value),write=vi.fn(async()=>canonical),done=vi.fn();mount({agreement:read},{value,write,done});await press('run');act(()=>renderer!.unmount());renderer=null;mount({agreement:read},{value:canonical,write,done});expect(status().receipt).toBe(canonical.title);await press('run');await press('complete');await press('complete');expect(write).toHaveBeenCalledTimes(1);expect(done).toHaveBeenCalledExactlyOnceWith(canonical);
 });
 it('does not accept a malformed reply as saved, and does not replay its uncertain write',async()=>{
  const value=agreement(),read=vi.fn(async()=>value),write=vi.fn(async()=>({} as AgreementDetail));mount({agreement:read},{value,write});await press('run');expect(status()).toMatchObject({uncertain:true,receipt:null});await press('run');expect(write).toHaveBeenCalledTimes(1);expect(status().receipt).toBeNull();
 });
});
