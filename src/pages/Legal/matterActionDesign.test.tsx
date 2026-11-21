import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {LegalApiContext,type LegalApi,type MatterDetail} from '@/lib/legal/api';
import {MatterActionTask,type MatterAction} from './MatterActionTask';
const state=vi.hoisted(()=>({currentUserId:'matter-actor',authUid:'matter-auth',language:'en'}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:()=>()=>{}})}));
vi.mock('@/lib/access/useAccess',()=>({scopeFor:()=> 'all',useAccessStore:Object.assign(()=>null,{getState:()=>({me:{user_id:state.currentUserId,is_owner:false,workspaces:[],model_grants:[]}}),subscribe:()=>()=>{}})}));
vi.mock('@/components/layout/WorkspaceFrame',()=>({useFrameDrawsTitle:()=>false}));
vi.mock('@/components/ui/standard/Field',()=>({useStandardForm:()=>({check:()=>true}),TextField:({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void})=><input aria-label={label} value={value} onChange={onChange}/>}));
vi.mock('@/components/ui/standard/ChoiceButtons',()=>({ChoiceButtons:({value,onChange}:{value:string;onChange:(value:string)=>void})=><input aria-label="Role" id="role" value={value} onChange={onChange}/>}));
vi.mock('@/components/ui/standard/Button',()=>({Button:({children,onClick}:{children:React.ReactNode;onClick?:()=>unknown})=><button data-label={children} onClick={onClick}>{children}</button>}));
vi.mock('./LegalTask',()=>({LegalTask:(props:{children:React.ReactNode;onSubmit:()=>Promise<boolean>;saved?:boolean;onSavedEnd?:()=>void;disabledReason?:string})=><><button id="submit" onClick={props.onSubmit}/><button id="finish" onClick={props.onSavedEnd}/><output data-saved={!!props.saved} data-disabled={props.disabledReason}>{props.children}</output></>}));
vi.mock('@/components/ui/standard/FailureBanner',()=>({RevealedFailureBanner:({message}:{message:string})=><aside role="alert">{message}</aside>}));
let renderer:ReactTestRenderer|null=null,sequence=0;
beforeEach(()=>{state.currentUserId='matter-actor';state.authUid='matter-auth-'+(++sequence);});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
function base():MatterDetail{return {id:'matter-one',number:'LM-SYNTHETIC',title:'SYNTHETIC restricted matter',kind:'dispute',status:'open',party:null,project_id:null,my_role:'lead',people_count:2,updated_at:'2026-11-20T10:00:00Z',version:1,summary:'SYNTHETIC private summary',close_reason:null,closed_at:null,created_by:{id:state.currentUserId,name:'SYNTHETIC lead'},created_at:'2026-11-01T06:00:00Z',people:[{id:state.currentUserId,name:'SYNTHETIC lead',role:'lead',added_at:'2026-11-01T06:00:00Z',opens_matters:true},{id:'matter-other',name:'SYNTHETIC other',role:'member',added_at:'2026-11-01T06:00:00Z',opens_matters:true}],notes:[],files:[],obligations:[],holds:[],history:[],owners_can_open:true,can:{edit:true,people:true,note:true,attach:true,close:true,hold:false,obligation:false}};}
function mount(matter:MatterDetail,action:MatterAction,api:Partial<LegalApi>,done=vi.fn(),unavailable=vi.fn()){act(()=>{renderer=create(<LegalApiContext.Provider value={api as LegalApi}><MatterActionTask matter={matter} action={action} onDone={done} onClose={()=>{}} onUnavailable={unavailable}/></LegalApiContext.Provider>);});}
const press=async(id:string)=>{await act(async()=>{await renderer!.root.findByProps({id}).props.onClick?.();});};
const type=async(value:string)=>{await act(async()=>{renderer!.root.findByProps({'aria-label':'Why it is closed'}).props.onChange(value);});};
const saved=()=>renderer!.root.findByType('output').props['data-saved'];
describe('Restricted matter versioned access and closure',()=>{
 it('LEGAL-MATTER-WRITE-REACH-LOSS-1: a write refusal retires the prior record context',async()=>{const matter=base(),unavailable=vi.fn(),write=vi.fn(async()=>{throw new Error('not_found: matter');});mount(matter,{kind:'close'},{saveMatter:write},vi.fn(),unavailable);await type('SYNTHETIC closure after concurrent access removal');await press('submit');expect(unavailable).toHaveBeenCalledTimes(1);expect(saved()).toBe(false);});

 it('preserves the last lead when removing or demoting them',async()=>{
  const matter=base(),write=vi.fn(async()=>matter);mount(matter,{kind:'remove',person:matter.people[0]!},{setMatterPerson:write});await press('submit');expect(write).not.toHaveBeenCalled();expect(renderer!.root.findByType('output').props['data-disabled']).toContain('one lead must remain');act(()=>renderer!.unmount());renderer=null;mount(matter,{kind:'person',person:matter.people[0]!},{setMatterPerson:write});await act(async()=>renderer!.root.findByProps({id:'role'}).props.onChange('member'));await press('submit');expect(write).not.toHaveBeenCalled();
 });
 it('recovers a missing close receipt after reopening a now-closed readable matter without another close',async()=>{
  let current=base();const write=vi.fn(async()=>{current={...current,status:'closed',close_reason:'SYNTHETIC original closure reason',closed_at:'2026-11-20T10:00:00Z',version:2,can:{...current.can,close:false,people:false,note:false,attach:false}};throw new Error('SIMULATED close reply missing');}),read=vi.fn(async()=>current);
  mount(current,{kind:'close'},{saveMatter:write,matter:read});await type('SYNTHETIC original closure reason');await press('submit');act(()=>renderer!.unmount());renderer=null;mount(current,{kind:'close'},{saveMatter:write,matter:read});await press('submit');expect(write).toHaveBeenCalledExactlyOnceWith('matter-one',1,{close_reason:'SYNTHETIC original closure reason'});expect(read).toHaveBeenCalledTimes(1);expect(saved()).toBe(true);
 });
 it('requires explicit current-version review after a known stale refusal and retains the closure reason',async()=>{
  let current=base();const versions:number[]=[],write=vi.fn(async(_id:string|null,version:number|null)=>{versions.push(version!);if(versions.length===1){current={...current,version:2};throw new Error('stale_version');}current={...current,version:3,status:'closed',close_reason:'SYNTHETIC retained reason'};return current;}),read=vi.fn(async()=>current);
  mount(current,{kind:'close'},{saveMatter:write,matter:read});await type('SYNTHETIC retained reason');await press('submit');await press('submit');expect(versions).toEqual([1]);await act(async()=>{await renderer!.root.findByProps({'data-label':'Review the current matter'}).props.onClick();});expect(renderer!.root.findByProps({'aria-label':'Why it is closed'}).props.value).toBe('SYNTHETIC retained reason');await act(async()=>renderer!.root.findByProps({'data-label':'Use the current version'}).props.onClick());await press('submit');expect(versions).toEqual([1,2]);expect(saved()).toBe(true);
 });
 it('recovers a missing person-role result by reading its desired current state without another access change',async()=>{
  let current=base();const target=current.people[1]!,write=vi.fn(async()=>{current={...current,version:2,people:current.people.map(person=>person.id===target.id?{...person,role:'lead'}:person)};throw new Error('SIMULATED role reply missing');}),read=vi.fn(async()=>current);
  mount(current,{kind:'person',person:target},{setMatterPerson:write,matter:read});await act(async()=>renderer!.root.findByProps({id:'role'}).props.onChange('lead'));await press('submit');await press('submit');expect(write).toHaveBeenCalledExactlyOnceWith('matter-one',1,'matter-other','lead',false);expect(read).toHaveBeenCalledTimes(1);expect(saved()).toBe(true);
 });
 it('does not treat lost self-removal reach as proof or replay the removal',async()=>{
  const matter=base();matter.people[1]!.role='lead';const write=vi.fn(async()=>{throw new Error('SIMULATED self-removal reply missing');}),read=vi.fn(async()=>{throw new Error('not_found: matter');}),unavailable=vi.fn();
  mount(matter,{kind:'remove',person:matter.people[0]!},{setMatterPerson:write,matter:read},vi.fn(),unavailable);await press('submit');await press('submit');expect(write).toHaveBeenCalledTimes(1);expect(unavailable).toHaveBeenCalledTimes(1);expect(saved()).toBe(false);
 });
 it('starts one access change for repeated same-turn submissions and completes only once after the acknowledged receipt',async()=>{
  const matter=base(),target=matter.people[1]!,done=vi.fn();let release!:(value:MatterDetail)=>void;const write=vi.fn(()=>new Promise<MatterDetail>(resolve=>{release=resolve;}));mount(matter,{kind:'person',person:target},{setMatterPerson:write},done);let pending!:Promise<boolean>;await act(async()=>{const submit=renderer!.root.findByProps({id:'submit'}).props.onClick;pending=submit();void submit();});expect(write).toHaveBeenCalledTimes(1);await act(async()=>{release({...matter,version:2});await pending;});await press('finish');await press('finish');expect(done).toHaveBeenCalledTimes(1);
 });
 it('cannot deliver a late old-actor receipt to the new actor',async()=>{
  const matter=base(),done=vi.fn();let release!:(value:MatterDetail)=>void;const write=vi.fn(()=>new Promise<MatterDetail>(resolve=>{release=resolve;}));mount(matter,{kind:'close'},{saveMatter:write},done);await type('SYNTHETIC actor-scoped closure');let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByProps({id:'submit'}).props.onClick();});state.currentUserId='matter-new-actor';state.authUid='matter-new-auth';await act(async()=>{release({...matter,status:'closed',version:2});await pending;});await press('finish');expect(done).not.toHaveBeenCalled();expect(saved()).toBe(false);
 });
});
