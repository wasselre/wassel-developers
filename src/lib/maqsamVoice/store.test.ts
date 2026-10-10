import {beforeEach,describe,it,expect,vi} from 'vitest';
vi.mock('./client',()=>({voiceEnabled:()=>true,voiceRequest:vi.fn(),validVoiceUrl:vi.fn(()=>true)}));
vi.mock('@/stores/appStore',()=>({useAppStore:{getState:vi.fn(()=>({currentUserId:'owner'}))}}));
import {voiceRequest,validVoiceUrl} from './client';
import {useAppStore} from '@/stores/appStore';
import {openVoicePhone,refreshVoiceStatus,useVoicePhone} from './store';
const status={email:'agent@example.test',active:true,incomingEnabled:true,state:'Available'};
beforeEach(()=>{vi.clearAllMocks();useVoicePhone.getState().reset();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'owner'} as never);vi.mocked(validVoiceUrl).mockReturnValue(true);vi.mocked(voiceRequest).mockResolvedValue({url:'receiving-url',status,expiresIn:60});});
describe('persistent receiving phone',()=>{
 it('coalesces rapid opening requests and keeps the existing phone on expansion',async()=>{let resolve!:(v:unknown)=>void;vi.mocked(voiceRequest).mockImplementation(()=>new Promise(r=>{resolve=r;}));const first=openVoicePhone();await openVoicePhone();expect(voiceRequest).toHaveBeenCalledTimes(1);resolve({url:'receiving-url',status});await first;useVoicePhone.getState().set({minimized:true});await openVoicePhone();expect(voiceRequest).toHaveBeenCalledTimes(1);expect(useVoicePhone.getState()).toMatchObject({url:'receiving-url',minimized:false});});
 it('discards a delayed login when disconnected or switched to another user',async()=>{let resolve!:(v:unknown)=>void;vi.mocked(voiceRequest).mockImplementation(()=>new Promise(r=>{resolve=r;}));let pending=openVoicePhone();useVoicePhone.getState().reset();resolve({url:'stale-url',status});await pending;expect(useVoicePhone.getState().url).toBeNull();pending=openVoicePhone();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'another'} as never);resolve({url:'stale-url',status});await pending;expect(useVoicePhone.getState().url).toBeNull();});
 it('rejects a redirected or auto-dial session address',async()=>{vi.mocked(validVoiceUrl).mockReturnValue(false);await openVoicePhone();expect(useVoicePhone.getState()).toMatchObject({url:null,loading:false,error:'Invalid receiving phone address'});});
 it('preserves a running phone on status errors',async()=>{await openVoicePhone();vi.mocked(voiceRequest).mockRejectedValue(new Error('offline'));await refreshVoiceStatus();expect(useVoicePhone.getState()).toMatchObject({url:'receiving-url',error:'offline'});});
 it('does not expose another user’s retained receiving phone',async()=>{await openVoicePhone();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'another'} as never);vi.mocked(voiceRequest).mockRejectedValue(new Error('not mapped'));await openVoicePhone();expect(useVoicePhone.getState()).toMatchObject({owner:'another',url:null,error:'not mapped'});});
});
