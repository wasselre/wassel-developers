import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {useFinanceReceipt} from './receiptDesign';
const state=vi.hoisted(()=>({currentUserId:'sample-actor',authUid:'sample-auth'}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:()=>()=>{}})}));
vi.mock('@/lib/access/useAccess',()=>({scopeFor:()=> 'all',useAccessStore:Object.assign(()=>null,{getState:()=>({me:null}),subscribe:()=>()=>{}})}));
vi.mock('./parts',()=>({useIsAr:()=>false,useFinApi:()=>({})}));
let renderer:ReactTestRenderer|null=null,allowed=true;
interface Props{write:()=>Promise<{note:string}>;read:()=>Promise<{note:string}>;saved:(value:{note:string})=>void;memory?:{current:{read:()=>Promise<{note:string}>}|null}}
function Host({write,read,saved,memory}:Props){const command=useFinanceReceipt(()=>allowed,saved,memory);return <><button id="save" onClick={()=>{void command.run(write,read);}}/><button id="retry" onClick={()=>{void command.retry().catch(()=>{});}}/><button id="reviewed" onClick={command.reviewed}/><output>{JSON.stringify({uncertain:command.uncertain,error:command.error,saved:command.saved})}</output></>;}
const click=async(id:string)=>{await act(async()=>{renderer!.root.findByProps({id}).props.onClick();await Promise.resolve();await Promise.resolve();});};
const status=()=>JSON.parse(renderer!.root.findByType('output').children.join('')) as {uncertain:boolean;error:string;saved:boolean};
beforeEach(()=>{allowed=true;state.currentUserId='sample-actor';state.authUid='sample-auth';});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
describe('Finance command receipts',()=>{
 it('reads an uncertain result repeatedly without repeating the committed write',async()=>{
  const write=vi.fn(async()=>{throw new Error('private transport result missing');}),read=vi.fn<()=>Promise<{note:string}>>().mockRejectedValueOnce(new Error('read temporarily unavailable')).mockResolvedValueOnce({note:'stored'}),saved=vi.fn();
  act(()=>{renderer=create(<Host write={write} read={read} saved={saved}/>);});
  await click('save');expect(status().uncertain).toBe(true);expect(status().error).not.toContain('private');
  await click('retry');expect(status().uncertain).toBe(true);expect(saved).not.toHaveBeenCalled();
  await click('retry');expect(write).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(2);expect(saved).toHaveBeenCalledExactlyOnceWith({note:'stored'});expect(status()).toMatchObject({uncertain:false,error:'',saved:true});
 });
 it('lets a known refusal retry the latest reviewed values',async()=>{
  let note='first';const values:string[]=[],write=vi.fn(async()=>{values.push(note);if(values.length===1)throw new Error('amount_invalid: refused');return {note};}),read=vi.fn(async()=>({note:'unused'})),saved=vi.fn();
  act(()=>{renderer=create(<Host write={write} read={read} saved={saved}/>);});
  await click('save');expect(status().uncertain).toBe(false);note='current';await click('save');expect(values).toEqual(['first','current']);expect(read).not.toHaveBeenCalled();expect(saved).toHaveBeenCalledExactlyOnceWith({note:'current'});
 });
 it('does not recover or clear the intent after permission is withdrawn',async()=>{
  const write=vi.fn(async()=>{throw new Error('response lost');}),read=vi.fn(async()=>({note:'stored'})),saved=vi.fn();act(()=>{renderer=create(<Host write={write} read={read} saved={saved}/>);});
  await click('save');allowed=false;await click('reviewed');await click('retry');expect(status().uncertain).toBe(true);expect(read).not.toHaveBeenCalled();allowed=true;await click('retry');expect(write).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);expect(saved).toHaveBeenCalledTimes(1);
 });
 it('blocks double submission while the original write is waiting',async()=>{
  let resolve!:(value:{note:string})=>void;const write=vi.fn(()=>new Promise<{note:string}>(done=>{resolve=done;})),read=vi.fn(async()=>({note:'unused'})),saved=vi.fn();act(()=>{renderer=create(<Host write={write} read={read} saved={saved}/>);});
  await act(async()=>{renderer!.root.findByProps({id:'save'}).props.onClick();renderer!.root.findByProps({id:'save'}).props.onClick();await Promise.resolve();});expect(write).toHaveBeenCalledTimes(1);await act(async()=>{resolve({note:'stored'});await Promise.resolve();await Promise.resolve();});expect(saved).toHaveBeenCalledTimes(1);expect(read).not.toHaveBeenCalled();
 });
 it('retains the frozen read receipt after closing and binds recovery to the reopened form',async()=>{
  const memory:{current:{read:()=>Promise<{note:string}>}|null}={current:null},write=vi.fn(async()=>{throw new Error('reply missing');}),read=vi.fn(async()=>({note:'original recorded intent'})),oldSaved=vi.fn(),newSaved=vi.fn(),newWrite=vi.fn(async()=>({note:'must not write'}));
  act(()=>{renderer=create(<Host write={write} read={read} saved={oldSaved} memory={memory}/>);});await click('save');expect(memory.current).not.toBeNull();act(()=>renderer!.unmount());
  act(()=>{renderer=create(<Host write={newWrite} read={async()=>({note:'unrelated latest typing'})} saved={newSaved} memory={memory}/>);});expect(status().uncertain).toBe(true);await click('retry');expect(write).toHaveBeenCalledTimes(1);expect(newWrite).not.toHaveBeenCalled();expect(read).toHaveBeenCalledTimes(1);expect(oldSaved).not.toHaveBeenCalled();expect(newSaved).toHaveBeenCalledExactlyOnceWith({note:'original recorded intent'});expect(memory.current).toBeNull();
 });
 it('a pending write closed before its reply can only be recovered by the existing read',async()=>{
  const memory:{current:{read:()=>Promise<{note:string}>}|null}={current:null};let release!:(value:{note:string})=>void;
  const write=vi.fn(()=>new Promise<{note:string}>(resolve=>{release=resolve;})),read=vi.fn<()=>Promise<{note:string}>>().mockRejectedValueOnce(new Error('not confirmed yet')).mockResolvedValueOnce({note:'recorded'}),oldSaved=vi.fn(),newSaved=vi.fn(),newWrite=vi.fn(async()=>({note:'duplicate'}));
  act(()=>{renderer=create(<Host write={write} read={read} saved={oldSaved} memory={memory}/>);});await click('save');expect(memory.current).not.toBeNull();act(()=>renderer!.unmount());act(()=>{renderer=create(<Host write={newWrite} read={read} saved={newSaved} memory={memory}/>);});await click('retry');expect(status().uncertain).toBe(true);await act(async()=>{release({note:'recorded'});await Promise.resolve();});expect(oldSaved).not.toHaveBeenCalled();await click('retry');expect(write).toHaveBeenCalledTimes(1);expect(newWrite).not.toHaveBeenCalled();expect(newSaved).toHaveBeenCalledExactlyOnceWith({note:'recorded'});expect(memory.current).toBeNull();
 });

});
