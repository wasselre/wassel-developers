import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {describe,it,expect,vi} from 'vitest';
const source=readFileSync('public/sw.js','utf8');
function worker(){const listeners:Record<string,(e:unknown)=>void>={};const show=vi.fn(async()=>{}),message=vi.fn();const scope={addEventListener:(name:string,fn:(e:unknown)=>void)=>{listeners[name]=fn;},registration:{showNotification:show},clients:{matchAll:async()=>[{postMessage:message,focus:vi.fn()}]},skipWaiting:()=>{}};vm.runInNewContext(source,{self:scope,Date,Number});return {listeners,show,message,push:async(payload:unknown)=>{let work:Promise<unknown>|undefined;listeners.push({data:{json:()=>payload},waitUntil:(p:Promise<unknown>)=>{work=p;}});await work;}};}
describe('call push notifications',()=>{
 it('shows a live call notification and refreshes app clients through RLS',async()=>{const w=worker();await w.push({kind:'maqsam_incoming',title:'Call',tag:'call42',expiresAt:Date.now()+30000,url:'/sales-workspace'});expect(w.show).toHaveBeenCalledWith('Call',expect.objectContaining({silent:false,requireInteraction:true,vibrate:[300,100,300,100,300]}));expect(w.message).toHaveBeenCalledWith({type:'maqsam-call-refresh'});});
 it('does not ring a delayed expired call but still shows the mandatory notification',async()=>{const w=worker();await w.push({kind:'maqsam_incoming',expiresAt:Date.now()-1});expect(w.show).toHaveBeenCalledWith('تنبيه مكالمة سابق',expect.objectContaining({silent:true,requireInteraction:false}));expect(w.show.mock.calls[0][1]).not.toHaveProperty('vibrate');});
 it('replaces answered/ended alerts quietly',async()=>{const w=worker();await w.push({kind:'maqsam_call_update',tag:'same-call'});expect(w.show.mock.calls[0][1]).toMatchObject({tag:'same-call',silent:true});});
 it('retains generic pushes and rejects external navigation',async()=>{const w=worker();await w.push({title:'Generic',url:'//evil.test'});expect(w.show).toHaveBeenCalledWith('Generic',expect.objectContaining({data:{url:'/'}}));expect(w.show.mock.calls[0][1]).not.toHaveProperty('silent');});
 it('shows a safe fallback for malformed JSON',async()=>{const w=worker();let work:Promise<unknown>|undefined;w.listeners.push({data:{json:()=>{throw 0;}},waitUntil:(p:Promise<unknown>)=>{work=p;}});await work;expect(w.show).toHaveBeenCalledTimes(1);});
 it('never adds a fetch/cache handler',()=>{expect(source).not.toMatch(/addEventListener\(['"]fetch/);});
});
