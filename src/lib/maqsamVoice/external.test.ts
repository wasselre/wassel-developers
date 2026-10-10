import {beforeEach,describe,it,expect,vi} from 'vitest';
vi.mock('./client',()=>({voiceEnabled:()=>true,voiceRequest:vi.fn(),validVoiceUrl:vi.fn(()=>true)}));
vi.mock('@/stores/appStore',()=>({useAppStore:{getState:vi.fn(()=>({currentUserId:'owner'}))}}));
import {voiceRequest,validVoiceUrl} from './client';
import {useAppStore} from '@/stores/appStore';
import {externalPhoneIsCurrent,prefersExternalPhone,prepareExternalPhone,useExternalPhone} from './external';
const session={url:'trusted-fresh-login',expiresIn:60};
beforeEach(()=>{vi.clearAllMocks();vi.useRealTimers();useExternalPhone.getState().reset();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'owner'} as never);vi.mocked(validVoiceUrl).mockReturnValue(true);vi.mocked(voiceRequest).mockResolvedValue(session);});
describe('external receiving login',()=>{
 it('uses a separate window on iPhone and desktop-mode iPad, retaining embedding elsewhere',()=>{
  const device=(userAgent:string,platform:string,maxTouchPoints:number)=>({userAgent,platform,maxTouchPoints}) as Navigator;
  expect(prefersExternalPhone(device('iPhone','iPhone',5))).toBe(true);
  expect(prefersExternalPhone(device('Macintosh','MacIntel',5))).toBe(true);
  expect(prefersExternalPhone(device('Macintosh','MacIntel',0))).toBe(false);
  expect(prefersExternalPhone(device('Android','Linux',5))).toBe(false);
 });
 it('coalesces taps and reuses an unspent login without another server issuance',async()=>{
  let resolve!:(value:unknown)=>void;vi.mocked(voiceRequest).mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const pending=prepareExternalPhone();await prepareExternalPhone();expect(voiceRequest).toHaveBeenCalledTimes(1);resolve(session);await pending;
  expect(externalPhoneIsCurrent()).toBe(true);await prepareExternalPhone();expect(voiceRequest).toHaveBeenCalledTimes(1);
 });
 it('checks expiry synchronously even if a backgrounded PWA never ran its timer',async()=>{
  vi.useFakeTimers();await prepareExternalPhone();vi.setSystemTime(Date.now()+56000);expect(externalPhoneIsCurrent()).toBe(false);
  await prepareExternalPhone();expect(voiceRequest).toHaveBeenCalledTimes(2);expect(externalPhoneIsCurrent()).toBe(true);vi.useRealTimers();
 });
 it('does not use a login that expired during a slow request',async()=>{
  vi.useFakeTimers();vi.mocked(voiceRequest).mockImplementation(async()=>{vi.setSystemTime(Date.now()+56000);return session;});await prepareExternalPhone();
  expect(useExternalPhone.getState()).toMatchObject({url:null,error:'Receiving phone login expired',loading:false});vi.useRealTimers();
 });
 it('discards delayed logins after cancellation or logout',async()=>{
  let resolve!:(value:unknown)=>void;vi.mocked(voiceRequest).mockImplementation(()=>new Promise(r=>{resolve=r;}));
  let pending=prepareExternalPhone();useExternalPhone.getState().reset();resolve(session);await pending;expect(useExternalPhone.getState().url).toBeNull();
  pending=prepareExternalPhone();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:null} as never);resolve(session);await pending;expect(useExternalPhone.getState().url).toBeNull();
 });
 it('refuses an old owner login after switching accounts',async()=>{
  await prepareExternalPhone();vi.mocked(useAppStore.getState).mockReturnValue({currentUserId:'another'} as never);expect(externalPhoneIsCurrent()).toBe(false);
  vi.mocked(voiceRequest).mockRejectedValue(new Error('not mapped'));await prepareExternalPhone();expect(useExternalPhone.getState()).toMatchObject({owner:'another',url:null,error:'not mapped'});
 });
 it('rejects untrusted destinations and malformed expiry',async()=>{
  vi.mocked(validVoiceUrl).mockReturnValue(false);await prepareExternalPhone();expect(useExternalPhone.getState().url).toBeNull();
  vi.mocked(validVoiceUrl).mockReturnValue(true);vi.mocked(voiceRequest).mockResolvedValue({...session,expiresIn:NaN});await prepareExternalPhone();expect(useExternalPhone.getState().url).toBeNull();
 });
});
