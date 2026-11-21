import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {LegalApiContext,type LegalApi,type Note,type LegalFile} from '@/lib/legal/api';
import {RecordEntryTask,type EntrySnapshot} from './RecordEntryTask';
const state=vi.hoisted(()=>({currentUserId:'entry-actor',authUid:'entry-auth',language:'en'}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:()=>()=>{}})}));
vi.mock('@/lib/access/useAccess',()=>({scopeFor:()=> 'all',useAccessStore:Object.assign(()=>null,{getState:()=>({me:null}),subscribe:()=>()=>{}})}));
vi.mock('@/components/layout/WorkspaceFrame',()=>({useFrameDrawsTitle:()=>false}));
vi.mock('@/components/ui/standard/Field',()=>({useStandardForm:()=>({check:()=>true}),TextField:({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void})=><input aria-label={label} value={value} onChange={onChange}/>}));
vi.mock('./LegalTask',()=>({LegalTask:(props:{children:React.ReactNode;onSubmit:()=>Promise<boolean>;onClose:()=>void;saved?:boolean;onSavedEnd?:()=>void;busy?:boolean})=><><button id="submit" onClick={props.onSubmit}/><button id="close" onClick={props.onClose}/><button id="finish" onClick={props.onSavedEnd}/><output data-saved={!!props.saved} data-busy={!!props.busy}>{props.children}</output></>}));
vi.mock('./FileBox',()=>({LegalFileBox:({onChange}:{onChange:(value:{id:string;name:string;sha256:string})=>void})=><button id="choose-file" onClick={()=>onChange({id:'entry-file',name:'SYNTHETIC.txt',sha256:'ab'.repeat(32)})}/>}));
vi.mock('@/components/ui/standard/FailureBanner',()=>({RevealedFailureBanner:({message}:{message:string})=><aside role="alert">{message}</aside>}));
vi.mock('./FilePreview',()=>({LegalFileButton:({children}:{children:React.ReactNode})=><span>{children}</span>}));
let renderer:ReactTestRenderer|null=null,sequence=0;
const note=(id:string,body='SYNTHETIC identical note'):Note=>({id,body,by:{id:state.currentUserId,name:'SYNTHETIC actor'},at:'2026-11-20T10:00:00Z'});
const file:LegalFile={id:'attachment-one',file_id:'entry-file',kind:'attachment',sha256:'ab'.repeat(32),note:null,name:'SYNTHETIC.txt',added_by:{id:state.currentUserId,name:'SYNTHETIC actor'},added_at:'2026-11-20T10:00:00Z'};
beforeEach(()=>{state.authUid='entry-auth-'+(++sequence);state.currentUserId='entry-actor';});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
function mount(api:Partial<LegalApi>,read:()=>Promise<EntrySnapshot>,kind:'note'|'file'='note',id='record-one',onUnavailable=vi.fn(),allowed=()=>true){
 act(()=>{renderer=create(<LegalApiContext.Provider value={api as LegalApi}><RecordEntryTask entity="matter" id={id} kind={kind} title="Private entry" readCurrent={read} allowed={allowed} onDone={()=>{}} onClose={()=>{}} onUnavailable={onUnavailable}/></LegalApiContext.Provider>);});
}
const press=async(id:string)=>{await act(async()=>{await renderer!.root.findByProps({id}).props.onClick?.();});};
const type=async(body='SYNTHETIC identical note')=>{await act(async()=>{renderer!.root.findByProps({'aria-label':'Private note'}).props.onChange(body);});};
const snapshot=(notes:Note[]=[],files:LegalFile[]=[]):EntrySnapshot=>({notes,files,can:{note:true,attach:true}});
const saved=()=>renderer!.root.findByType('output').props['data-saved'];
describe('Legal note/working-file entry receipts',()=>{
 it('LEGAL-ENTRY-WRITE-REACH-LOSS-1: losing record reach between preflight and the write retires the prior parent context',async()=>{const unavailable=vi.fn(),read=vi.fn(async()=>snapshot()),write=vi.fn(async()=>{throw new Error('not_found: restricted matter');});mount({addNote:write},read,'note','record-one',unavailable);await type();await press('submit');expect(unavailable).toHaveBeenCalledTimes(1);expect(saved()).toBe(false);});

 it('LEGAL-NOTE-BASELINE-1: an older identical note cannot confirm a missing reply, and retries do not append again',async()=>{
  const read=vi.fn(async()=>snapshot([note('old-note')])),write=vi.fn(async()=>{throw new Error('SIMULATED reply missing');});
  mount({addNote:write},read);await type();await press('submit');expect(saved()).toBe(false);await press('submit');await press('submit');expect(write).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(3);expect(saved()).toBe(false);
 });
 it('recovers a newly recorded note after closing without a second append',async()=>{
  const notes=[note('old-note')],read=vi.fn(async()=>snapshot(notes)),write=vi.fn(async()=>{notes.push(note('actual-new-note'));throw new Error('SIMULATED reply missing');});
  mount({addNote:write},read);await type();await press('submit');act(()=>renderer!.unmount());renderer=null;mount({addNote:write},read);expect(renderer!.root.findByProps({'aria-label':'Private note'}).props.value).toBe('SYNTHETIC identical note');await press('submit');expect(write).toHaveBeenCalledTimes(1);expect(saved()).toBe(true);
 });
 it('does not append after leaving during the fresh baseline read',async()=>{
  let release!:(value:EntrySnapshot)=>void;const read=vi.fn(()=>new Promise<EntrySnapshot>(resolve=>{release=resolve;})),write=vi.fn(async()=>note('must-not-write'));
  mount({addNote:write},read);await type();let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByProps({id:'submit'}).props.onClick();});act(()=>renderer!.unmount());renderer=null;await act(async()=>{release(snapshot());await pending;});expect(write).not.toHaveBeenCalled();
 });
 it('does not append as another actor while the baseline read is pending before React rerenders',async()=>{
  let release!:(value:EntrySnapshot)=>void;const read=vi.fn(()=>new Promise<EntrySnapshot>(resolve=>{release=resolve;})),write=vi.fn(async()=>note('must-not-write'));
  mount({addNote:write},read);await type();let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByProps({id:'submit'}).props.onClick();});state.authUid='different-entry-auth';state.currentUserId='different-entry-actor';await act(async()=>{release(snapshot());await pending;});expect(write).not.toHaveBeenCalled();
 });
 it('uses a positive existing attachment without repeating the attachment RPC/audit',async()=>{
  const read=vi.fn(async()=>snapshot([],[file])),attach=vi.fn(async()=>file);mount({attach},read,'file');await press('choose-file');await press('submit');expect(attach).not.toHaveBeenCalled();expect(saved()).toBe(true);
 });
 it('recovers a missing attachment reply by read without reattaching the original uploaded file',async()=>{
  const files:LegalFile[]=[],read=vi.fn(async()=>snapshot([],files)),attach=vi.fn(async()=>{files.push(file);throw new Error('SIMULATED attachment reply missing');});mount({attach},read,'file');await press('choose-file');await press('submit');await press('submit');expect(attach).toHaveBeenCalledExactlyOnceWith('matter','record-one','entry-file','ab'.repeat(32),null);expect(saved()).toBe(true);
 });
 it('keeps the acknowledged canonical note through remounting during saved feedback without another append',async()=>{
  const read=vi.fn(async()=>snapshot()),write=vi.fn(async()=>note('ack-note','SYNTHETIC canonical note'));mount({addNote:write},read);await type('SYNTHETIC entered note');await press('submit');expect(saved()).toBe(true);act(()=>renderer!.unmount());renderer=null;mount({addNote:write},read);expect(saved()).toBe(true);await press('submit');expect(write).toHaveBeenCalledTimes(1);expect(JSON.stringify(renderer!.toJSON())).toContain('SYNTHETIC canonical note');
 });
 it('reports lost record reach to the parent and starts no write',async()=>{
  const unavailable=vi.fn(),read=vi.fn(async()=>{throw new Error('not_found: restricted matter');}),write=vi.fn(async()=>note('must-not-write'));mount({addNote:write},read,'note','record-one',unavailable);await type();await press('submit');expect(unavailable).toHaveBeenCalledTimes(1);expect(write).not.toHaveBeenCalled();
 });
 it('can recover a prior note result from a now-closed but still readable record without write permission',async()=>{
  let allowed=true;const notes:Note[]=[],read=vi.fn(async()=>snapshot(notes)),write=vi.fn(async()=>{notes.push(note('closed-record-note'));throw new Error('SIMULATED missing reply');});mount({addNote:write},read,'note','record-one',vi.fn(),()=>allowed);await type();await press('submit');allowed=false;await press('submit');expect(write).toHaveBeenCalledTimes(1);expect(saved()).toBe(true);
 });
});
