import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {FinanceMemoryBoundary,useFinanceMemoryCell,useFinanceMemoryDraft} from './memoryDraft';
const identity=vi.hoisted(()=>({currentUserId:'memory-actor',authUid:'memory-auth'}));
const listeners=vi.hoisted(()=>({actor:new Set<(value:typeof identity,previous:typeof identity)=>void>()}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign(()=>null,{getState:()=>identity,subscribe:(listener:(value:typeof identity,previous:typeof identity)=>void)=>{listeners.actor.add(listener);return ()=>listeners.actor.delete(listener);}})}));
const access=vi.hoisted(()=>({me:null as null|{user_id:string;is_owner:boolean;model_grants:Record<string,unknown>;workspaces:never[]}}));
const accessListeners=vi.hoisted(()=>new Set<(value:typeof access,previous:typeof access)=>void>());
vi.mock('@/lib/access/useAccess',()=>({useAccessStore:Object.assign(()=>null,{getState:()=>access,subscribe:(listener:(value:typeof access,previous:typeof access)=>void)=>{accessListeners.add(listener);return ()=>accessListeners.delete(listener);}})}));
let renderer:ReactTestRenderer|null=null;
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;vi.unstubAllGlobals();});
function Form({record='one'}:{record?:string}){const [value,set,clear]=useFinanceMemoryDraft(`fields:${record}`,()=>({note:''})),cell=useFinanceMemoryCell(`pending:${record}`,()=>({pending:false}));return <><button id="type" onClick={()=>set({note:'PRIVATE_FINANCE_ENTRY'})}/><button id="pending" onClick={()=>{cell.current.pending=true;}}/><button id="clear" onClick={clear}/><output>{JSON.stringify({value,pending:cell.current.pending})}</output></>;}
const show=(scope:string,open=true,record='one')=><FinanceMemoryBoundary scope={scope}>{open?<Form record={record}/>:<p>Closed</p>}</FinanceMemoryBoundary>;
const click=(id:string)=>act(()=>renderer!.root.findByProps({id}).props.onClick());
const text=()=>renderer!.root.findByType('output').children.join('');
describe('Private Finance drafts',()=>{
 it('FINANCE-UNMOUNTED-GRANTS-MEMORY-1: a permission round trip while away discards the prior private entries',()=>{act(()=>{renderer=create(show('unmounted-grants'));});click('type');act(()=>renderer!.unmount());renderer=null;let previous={...access};access.me={user_id:'memory-actor',is_owner:false,model_grants:{},workspaces:[]};for(const notify of accessListeners)notify(access,previous);previous={...access};access.me=null;for(const notify of accessListeners)notify(access,previous);act(()=>{renderer=create(show('unmounted-grants'));});expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');});

 it('FINANCE-UNMOUNTED-SCOPE-MEMORY-1: switching away and back outside Finance permanently discards private fields and receipts',()=>{act(()=>{renderer=create(show('unmounted-actor'));});click('type');click('pending');act(()=>renderer!.unmount());renderer=null;const original={...identity};let previous={...identity};identity.authUid='another-auth';for(const notify of listeners.actor)notify(identity,previous);previous={...identity};Object.assign(identity,original);for(const notify of listeners.actor)notify(identity,previous);act(()=>{renderer=create(show('unmounted-actor'));});expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');expect(text()).toContain('"pending":false');});
 it('retains an unsent entry across closing/reopening in the same scope without device storage',()=>{
  const write=vi.fn();vi.stubGlobal('localStorage',{getItem:vi.fn(),setItem:write,removeItem:vi.fn()});
  act(()=>{renderer=create(show('draft-one-actor'));});click('type');act(()=>renderer!.update(show('draft-one-actor',false)));act(()=>renderer!.update(show('draft-one-actor')));expect(text()).toContain('PRIVATE_FINANCE_ENTRY');expect(write).not.toHaveBeenCalled();click('clear');act(()=>renderer!.update(show('draft-one-actor',false)));act(()=>renderer!.update(show('draft-one-actor')));expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');
 });
 it('separates record drafts and clears both fields and pending receipts on authority change',()=>{
  act(()=>{renderer=create(show('draft-two-all'));});click('type');click('pending');act(()=>renderer!.update(show('draft-two-all',true,'other')));expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');act(()=>renderer!.update(show('draft-two-all')));expect(text()).toContain('PRIVATE_FINANCE_ENTRY');expect(text()).toContain('"pending":true');act(()=>renderer!.update(show('draft-two-own')));expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');expect(text()).toContain('"pending":false');act(()=>renderer!.update(show('draft-two-all')));expect(text()).not.toContain('PRIVATE_FINANCE_ENTRY');
 });
});
