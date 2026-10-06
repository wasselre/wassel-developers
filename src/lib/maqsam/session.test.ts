import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./client',()=>({maqsamApi:vi.fn(),validSessionUrl:vi.fn(()=>true)}));
vi.mock('@/stores/appStore',()=>({useAppStore:{getState:vi.fn(()=>({currentUserId:'actor'}))}}));
vi.mock('@/lib/isolation/storage',()=>({appSessionStorage:{setItem:vi.fn(),getItem:vi.fn(),removeItem:vi.fn()}}));
import { maqsamApi, validSessionUrl } from './client';
import { useMaqsamDialer } from './store';
import { useAppStore } from '@/stores/appStore';
import { appSessionStorage } from '@/lib/isolation/storage';
import { openMaqsamDialer } from './session';
const status={email:'agent@example.test',incomingEnabled:true,outgoingEnabled:true,state:'Available'};
beforeEach(()=>{vi.clearAllMocks();useMaqsamDialer.getState().reset();vi.mocked(validSessionUrl).mockReturnValue(true);vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'actor'} as never);vi.mocked(maqsamApi).mockResolvedValue({url:'provider-token-url',status});});
describe('persistent receiving session',()=>{
  it('opens an idle phone and remembers only opt-in, never a token',async()=>{
    await openMaqsamDialer();expect(maqsamApi).toHaveBeenCalledWith('session',{});
    expect(useMaqsamDialer.getState()).toMatchObject({url:'provider-token-url',receiving:true,loading:false});
    expect(appSessionStorage.setItem).toHaveBeenCalledWith('maqsam-receiver:actor','on');
  });
  it('coalesces rapid clicks into one login request',async()=>{
    let resolve!:(value:unknown)=>void;vi.mocked(maqsamApi).mockImplementation(()=>new Promise(r=>{resolve=r;}));
    const pending=openMaqsamDialer();await openMaqsamDialer();expect(maqsamApi).toHaveBeenCalledTimes(1);
    resolve({url:'provider-token-url',status});await pending;
  });
  it('keeps the receiving iframe URL when a client is selected',async()=>{
    await openMaqsamDialer();vi.mocked(maqsamApi).mockClear();
    useMaqsamDialer.getState().set({minimized:true});await openMaqsamDialer('+966500000001');
    expect(maqsamApi).not.toHaveBeenCalled();expect(useMaqsamDialer.getState()).toMatchObject({url:'provider-token-url',receiving:true,phone:'+966500000001',minimized:false});
  });
  it('checks incoming permission before enabling receive mode on an existing phone',async()=>{
    useMaqsamDialer.getState().set({url:'existing-call-url',receiving:false});
    vi.mocked(maqsamApi).mockResolvedValue({...status,incomingEnabled:false});await openMaqsamDialer();
    expect(maqsamApi).toHaveBeenCalledWith('session');
    expect(useMaqsamDialer.getState()).toMatchObject({url:'existing-call-url',receiving:false,error:'Incoming calls are disabled for your Maqsam agent.'});
    expect(appSessionStorage.setItem).not.toHaveBeenCalled();
  });
  it('discards a delayed token after disconnect or identity change',async()=>{
    let resolve!:(value:unknown)=>void;vi.mocked(maqsamApi).mockImplementation(()=>new Promise(r=>{resolve=r;}));
    const pending=openMaqsamDialer();useMaqsamDialer.getState().reset();resolve({url:'old-token',status});await pending;
    expect(useMaqsamDialer.getState().url).toBeNull();expect(appSessionStorage.setItem).not.toHaveBeenCalled();
    const another=openMaqsamDialer();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'other'} as never);resolve({url:'old-token',status});await another;
    expect(useMaqsamDialer.getState().url).toBeNull();
  });
  it('rejects unexpected dialer origins and leaves opt-in off',async()=>{
    vi.mocked(validSessionUrl).mockReturnValue(false);await openMaqsamDialer();
    expect(useMaqsamDialer.getState()).toMatchObject({url:null,error:'The dialer address is invalid.',loading:false});
    expect(appSessionStorage.removeItem).toHaveBeenCalledWith('maqsam-receiver:actor');
  });
});
