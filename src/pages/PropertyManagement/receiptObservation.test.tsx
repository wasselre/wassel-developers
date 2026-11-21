import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {usePmReceipt} from './receiptDesign';
const listeners=vi.hoisted(()=>[] as Array<(state:unknown,old:unknown)=>void>);
const state=vi.hoisted(()=>({currentUserId:'receipt-actor',authUid:'receipt-auth',language:'en',users:[],profiles:[]}));
vi.mock('@/stores/appStore',()=>({useAppStore:Object.assign((select:(value:typeof state)=>unknown)=>select(state),{getState:()=>state,subscribe:(notify:(state:unknown,old:unknown)=>void)=>{listeners.push(notify);return()=>{};}})}));
vi.mock('@/lib/access/useAccess',()=>({scopeFor:()=> 'all',useAccessStore:Object.assign(()=>null,{getState:()=>({me:null}),subscribe:()=>()=>{}})}));
vi.mock('@/components/layout/WorkspaceFrame',()=>({useFrameDrawsTitle:()=>false}));
let renderer:ReactTestRenderer|null=null;
afterEach(()=>{if(renderer)act(()=>renderer!.unmount());renderer=null;});
function Probe({name,write,read,observe,done}:{name:string;write:()=>Promise<string>;read:(report?:(value:unknown)=>void)=>Promise<string>;observe:(value:unknown)=>void;done:(value:string)=>void}){const command=usePmReceipt(name,()=>true,done,undefined,observe);return <><button onClick={()=>command.run(write,read)}/><output>{command.readingError}</output></>;}
describe('fresh observations from a private original receipt reader',()=>{
 it('PM-RECEIPT-OBSERVATION-REMOUNT-1 the original pure reader reports to the reopened form without replaying the write',async()=>{
  const write=vi.fn(async()=>{throw new Error('SIMULATED missing reply');}),read=vi.fn(async(report?:(value:unknown)=>void)=>{report?.({id:'synthetic-person',identity:'masked'});throw new UserFacingError('The earlier result is still not confirmed.');}),old=vi.fn(),current=vi.fn(),done=vi.fn();
  act(()=>{renderer=create(<Probe name="observation-remount" write={write} read={read} observe={old} done={done}/>);});await act(async()=>{await renderer!.root.findByType('button').props.onClick();});act(()=>renderer!.unmount());act(()=>{renderer=create(<Probe name="observation-remount" write={write} read={async()=> 'WRONG replacement reader'} observe={current} done={done}/>);});await act(async()=>{await renderer!.root.findByType('button').props.onClick();});
  expect(write).toHaveBeenCalledTimes(1);expect(read).toHaveBeenCalledTimes(1);expect(old).not.toHaveBeenCalled();expect(current).toHaveBeenCalledExactlyOnceWith({id:'synthetic-person',identity:'masked'});expect(done).not.toHaveBeenCalled();expect(renderer!.root.findByType('output').children.join('')).toContain('still not confirmed');
 });
 it('PM-RECEIPT-OBSERVATION-LIFETIME-1 an old read cannot publish its private observation after an identity round trip',async()=>{
  let release!:()=>void;const write=vi.fn(async()=>{throw new Error('SIMULATED missing reply');}),read=async(report?:(value:unknown)=>void)=>{await new Promise<void>(resolve=>release=resolve);report?.('PRIVATE_RETIRED_OBSERVATION');return 'retired receipt';},observe=vi.fn(),done=vi.fn();act(()=>{renderer=create(<Probe name="observation-lifetime" write={write} read={read} observe={observe} done={done}/>);});await act(async()=>{await renderer!.root.findByType('button').props.onClick();});let pending!:Promise<boolean>;await act(async()=>{pending=renderer!.root.findByType('button').props.onClick();});let old={...state};state.authUid='another-receipt-auth';listeners.forEach(notify=>notify(state,old));old={...state};state.authUid='receipt-auth';listeners.forEach(notify=>notify(state,old));await act(async()=>{release();await pending;});expect(observe).not.toHaveBeenCalled();expect(done).not.toHaveBeenCalled();expect(write).toHaveBeenCalledTimes(1);
 });
});
