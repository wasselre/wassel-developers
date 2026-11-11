import {describe,it,expect,vi,afterEach} from 'vitest';
import {validVoiceUrl,voiceRequest} from './client';
vi.mock('@/lib/supabase',()=>({supabase:{auth:{getSession:async()=>({data:{session:{access_token:'user-jwt'}}})}}}));
vi.mock('../../../config/maqsam-voice.json',async(load)=>({default:{...((await load()) as {default:object}).default,enabled:true}}));
afterEach(()=>{vi.unstubAllGlobals();});
describe('trusted receiving URL',()=>{
 const valid='https://portal.fake1.maqsam.com/autologin?auth_token=token&continue_path=%2Fphone%2Fdialer';
 it('accepts the account-specific idle dialer only',()=>{expect(validVoiceUrl(valid)).toBe(true);for(const bad of [valid.replace('portal.fake1.maqsam.com','attacker.example'),valid.replace('continue_path=%2Fphone%2Fdialer','continue_path=%2Fphone%2Fdialer%23autodial%3D966500000001'),valid+'&phone=966500000001',valid+'#autodial=966500000001',valid.replace('https://','https://user@'),'/autologin'])expect(validVoiceUrl(bad)).toBe(false);});
});
describe('receiving phone requests',()=>{
 it('run the function next to the Mumbai database and send only headers its CORS allow-list accepts',async()=>{
  const fetch=vi.fn(async(_url:string,_init:RequestInit)=>Response.json({email:'agent@example.test',active:true,incomingEnabled:true,state:'Available'}));vi.stubGlobal('fetch',fetch);
  await expect(voiceRequest('voice-status')).resolves.toMatchObject({state:'Available'});
  const [url,init]=fetch.mock.calls[0];
  expect(url).toBe('https://faketestproject00000.supabase.co/functions/v1/maqsam-incoming-alerts?forceFunctionRegion=ap-south-1');
  // The function allows only "authorization, content-type"; an x-region header would fail the preflight.
  expect(Object.keys(init.headers as Record<string,string>).map(key=>key.toLowerCase()).sort()).toEqual(['authorization','content-type']);
 });
});
