import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {FinApiContext,type FinApi} from '@/lib/finance/api';
import {createFinanceQueue,useFinanceRead} from './designForms';
import {useFinLoad} from './parts';
import {useAction} from './standardFinance';
const listeners=vi.hoisted(()=>[] as Array<(state:unknown,previous:unknown)=>void>);
const state=vi.hoisted(()=>({currentUserId:'sample-actor',authUid:'sample-auth',language:'en'}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:(listener:(state:unknown,previous:unknown)=>void)=>{listeners.push(listener);return()=>{};}})}));
vi.mock('@/components/layout/WorkspaceFrame',()=>({useFrameDrawsTitle:()=>false}));
let renderer:ReactTestRenderer|null=null;
beforeEach(()=>{Object.assign(state,{currentUserId:'sample-actor',authUid:'sample-auth',language:'en'});});
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
function Read({query,read}:{query:string;read:(query:string)=>Promise<string>}){const value=useFinLoad(()=>read(query),[query]);return <output>{JSON.stringify(value)}</output>;}
function FormRead({query,read}:{query:string;read:(query:string)=>Promise<string>}){const value=useFinanceRead(()=>read(query),query);return <output>{JSON.stringify(value)}</output>;}
function Command({write,after,onResult}:{write:()=>Promise<unknown>;after?:()=>unknown;onResult?:(saved:boolean)=>void}){const value=useAction();return <><button onClick={async()=>{const saved=await value.run(write,after);onResult?.(saved);}}/><output>{JSON.stringify(value.failure)}</output></>;}
function RefreshRead({read}:{read:()=>Promise<string>}){const value=useFinLoad(()=>read(),[]);return <><button id="refresh" onClick={value.reload}/><output>{JSON.stringify(value)}</output></>;}
describe('Finance existing-page read and command boundaries',()=>{
 it('FINANCE-AUTH-ROUNDTRIP-1: restoring the same actor cannot revive a late old completion',async()=>{let release!:(v:unknown)=>void;const write=vi.fn(()=>new Promise(resolve=>release=resolve)),after=vi.fn();act(()=>{renderer=create(<Command write={write} after={after}/>);});await act(async()=>{renderer!.root.findByType('button').props.onClick();});let previous={...state};state.authUid='roundtrip-other-auth';listeners.forEach(notify=>notify(state,previous));previous={...state};state.authUid='sample-auth';listeners.forEach(notify=>notify(state,previous));await act(async()=>release({id:'OLD_COMPLETION_AFTER_AUTH_CYCLE'}));expect(after).not.toHaveBeenCalled();});
 it('FINANCE-AUTH-QUEUED-ROUNDTRIP-1: a queued save stays retired after an unmounted identity round trip',async()=>{const queue=createFinanceQueue(()=>true);let release!:()=>void;const first=queue(()=>new Promise<void>(resolve=>release=resolve)),write=vi.fn(async()=>({id:'UNWANTED_QUEUED_WRITE'})),second=queue(write);void second.catch(()=>undefined);await Promise.resolve();let previous={...state};state.authUid='roundtrip-other-auth';listeners.forEach(notify=>notify(state,previous));previous={...state};state.authUid='sample-auth';listeners.forEach(notify=>notify(state,previous));release();await first;await expect(second).rejects.toBeDefined();expect(write).not.toHaveBeenCalled();});
 it.each([['existing-page',Read],['form-page',FormRead]] as const)('FINANCE-AUTH-READ-ROUNDTRIP-1 %s: a read from a retired identity lifetime cannot repaint its private record',async(_kind,Reader)=>{let release!:(v:string)=>void;const read=vi.fn(()=>new Promise<string>(resolve=>release=resolve));await act(async()=>{renderer=create(<Reader query="same" read={read}/>);});let previous={...state};state.authUid='roundtrip-other-auth';listeners.forEach(notify=>notify(state,previous));previous={...state};state.authUid='sample-auth';listeners.forEach(notify=>notify(state,previous));await act(async()=>release('PRIVATE_RETIRED_LIFETIME_RECORD'));expect(renderer!.root.findByType('output').children.join('')).not.toContain('PRIVATE_RETIRED_LIFETIME_RECORD');});

 it('FINANCE-RECORD-READ-RETRY-1: a transport failure keeps the existing record for an explicit read retry',async()=>{const read=vi.fn<()=>Promise<string>>().mockResolvedValueOnce('CURRENT_RECORD').mockRejectedValueOnce(new Error('SIMULATED private transport failure')).mockResolvedValueOnce('REFRESHED_RECORD');await act(async()=>{renderer=create(<RefreshRead read={read}/>);});await act(async()=>{await renderer!.root.findByProps({id:'refresh'}).props.onClick();});let output=renderer!.root.findByType('output').children.join('');expect(output).toContain('CURRENT_RECORD');expect(output).not.toContain('SIMULATED private');await act(async()=>{await renderer!.root.findByProps({id:'refresh'}).props.onClick();});output=renderer!.root.findByType('output').children.join('');expect(output).toContain('REFRESHED_RECORD');});

 it('FINANCE-RECORD-REACH-LOSS-1: a not-found response cannot retain an earlier private record',async()=>{const read=vi.fn<()=>Promise<string>>().mockResolvedValueOnce('PRIVATE_RECORD_FROM_EARLIER_REACH').mockRejectedValueOnce(new Error('not_found: restricted record'));await act(async()=>{renderer=create(<RefreshRead read={read}/>);});expect(renderer!.root.findByType('output').children.join('')).toContain('PRIVATE_RECORD_FROM_EARLIER_REACH');await act(async()=>{await renderer!.root.findByProps({id:'refresh'}).props.onClick();});expect(renderer!.root.findByType('output').children.join('')).not.toContain('PRIVATE_RECORD_FROM_EARLIER_REACH');});

 it('FINANCE-READ-ORDER-1: a late earlier search cannot replace the current result',async()=>{
  let first!:(value:string)=>void;const read=vi.fn((query:string)=>query==='first'?new Promise<string>(resolve=>{first=resolve;}):Promise.resolve('current result'));
  await act(async()=>{renderer=create(<Read query="first" read={read}/>);});
  await act(async()=>{renderer!.update(<Read query="current" read={read}/>);});
  expect(renderer!.root.findByType('output').children.join('')).toContain('current result');
  await act(async()=>{first('earlier private result');});
  expect(renderer!.root.findByType('output').children.join('')).toContain('current result');
  expect(renderer!.root.findByType('output').children.join('')).not.toContain('earlier private');
 });
 it('FINANCE-COMMAND-ONCE-1: two clicks in one event turn start only one write',async()=>{
  let release!:()=>void;const write=vi.fn(()=>new Promise<void>(resolve=>{release=resolve;}));
  act(()=>{renderer=create(<Command write={write}/>);});
  await act(async()=>{const button=renderer!.root.findByType('button');button.props.onClick();button.props.onClick();});
  expect(write).toHaveBeenCalledTimes(1);await act(async()=>{release();});
 });
 it('FINANCE-COMMAND-ERROR-1: an unknown transport error never exposes private diagnostics',async()=>{
  act(()=>{renderer=create(<FinApiContext.Provider value={{} as FinApi}><Command write={async()=>{throw new Error('SIMULATED private transport payload SQL detail');}}/></FinApiContext.Provider>);});
  await act(async()=>{renderer!.root.findByType('button').props.onClick();});
  const text=renderer!.root.findByType('output').children.join('');expect(text).not.toContain('SIMULATED private');expect(text).not.toContain('SQL detail');expect(text).toContain('try again');
 });
 it('FINANCE-COMMAND-ACK-1: follow-up failure cannot turn an acknowledged write into a save failure',async()=>{
  const write=vi.fn(async()=>({saved:true})),after=vi.fn(async()=>{throw new Error('private follow-up read');}),result=vi.fn();
  act(()=>{renderer=create(<Command write={write} after={after} onResult={result}/>);});
  await act(async()=>{await renderer!.root.findByType('button').props.onClick();});
  expect(write).toHaveBeenCalledTimes(1);expect(result).toHaveBeenCalledExactlyOnceWith(true);expect(JSON.parse(renderer!.root.findByType('output').children.join('')).text).toBe('');
 });

 it('FINANCE-READ-ERROR-1: a failed refresh names a read failure and hides transport diagnostics',async()=>{
  await act(async()=>{renderer=create(<Read query="current" read={async()=>{throw new Error('SIMULATED private refresh payload SQL detail');}}/>);});
  const text=renderer!.root.findByType('output').children.join('');expect(text).not.toContain('SIMULATED private');expect(text).not.toContain('SQL detail');expect(text).toContain('reload');expect(text).not.toContain('action did not finish');
 });

 it('FINANCE-COMMAND-SCOPE-1: a reply after identity changes cannot trigger the old form completion',async()=>{
  let release!:(value:unknown)=>void;const write=vi.fn(()=>new Promise(resolve=>{release=resolve;})),result=vi.fn();
  act(()=>{renderer=create(<Command write={write} onResult={result}/>);});
  let pending!:Promise<void>;await act(async()=>{pending=renderer!.root.findByType('button').props.onClick();});
  state.authUid='sample-other-auth';state.currentUserId='sample-other-actor';await act(async()=>{release({saved:true});await pending;});
  expect(write).toHaveBeenCalledTimes(1);expect(result).toHaveBeenCalledExactlyOnceWith(false);
 });

 it('FINANCE-SETTINGS-QUEUE-SCOPE-1: a queued save cannot run as a different authorized actor',async()=>{
  const serialize=createFinanceQueue(()=>true);let release!:()=>void;const first=serialize(()=>new Promise<void>(resolve=>{release=resolve;})),secondWrite=vi.fn(async()=> 'must not run'),second=serialize(secondWrite);
  await Promise.resolve();state.currentUserId='sample-other-actor';state.authUid='sample-other-auth';release();await first;await expect(second).rejects.toBeDefined();expect(secondWrite).not.toHaveBeenCalled();
 });

});
