import {describe,it,expect,vi} from 'vitest';
import {createImportHandler,type ImportDependencies} from './handler';
import {callData,createProvider,parseCall} from './provider';
const call=(id=1)=>parseCall({id,timestamp:1791360000,type:'inbound',state:'serviced',handlingTime:30,ringingTime:4,waitingTime:0,duration:34,summary:{ar:'ملخص'},segments:[{speaker:'agent',content:'Hello',start_time:0,end_time:1}]});
const secret='test-only-scheduler-secret-long-enough';
function fixture(overrides:Partial<ImportDependencies>={}){
 const deps:ImportDependencies={projectUrl:'https://faketestproject00000.supabase.co',projectRef:'faketestproject00000',secret,enabled:true,maxBytes:25*1024*1024,
 claim:vi.fn(async()=>({lease:'lease',start:10,end:20,page:1})),stage:vi.fn(async()=>{}),checkpoint:vi.fn(async()=>{}),retries:vi.fn(async()=>[]),retryDone:vi.fn(async()=>{}),archive:vi.fn(async()=>{}),
 provider:{list:vi.fn(async()=>[call()]),get:vi.fn(async()=>call()),recording:vi.fn(async()=>null)},...overrides};
 const handle=createImportHandler(deps),request=(token=secret)=>new Request('https://faketestproject00000.supabase.co/functions/v1/maqsam-auto-import',{method:'POST',headers:{authorization:`Bearer ${token}`},body:'{"phone":"ignored","account":"ignored"}'});
 return {deps,handle,request};
}
describe('Automatic Maqsam import',()=>{
 it('rejects browser/session tokens before claiming or reading the provider',async()=>{
  const {deps,handle,request}=fixture();expect((await handle(request('user-jwt'))).status).toBe(401);expect(deps.claim).not.toHaveBeenCalled();expect(deps.provider.list).not.toHaveBeenCalled();
 });
 it('checks activation and exact project binding',async()=>{
  for(const override of [{enabled:false},{projectRef:'wrong'},{projectUrl:'https://different.invalid'}]){const {deps,handle,request}=fixture(override);expect((await handle(request())).status).toBe(503);expect(deps.claim).not.toHaveBeenCalled();}
 });
 it('commits calls before advancing the page and releases a completed lease',async()=>{
  const {deps,handle,request}=fixture();expect((await handle(request())).status).toBe(200);expect(deps.provider.list).toHaveBeenCalledWith(10,20,1);
  expect(vi.mocked(deps.stage).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.checkpoint).mock.invocationCallOrder[0]!);
  expect(deps.checkpoint).toHaveBeenLastCalledWith('lease',2,true,null,true);expect(vi.mocked(deps.stage).mock.calls[0]![1][0]).not.toHaveProperty('client_link');
 });
 it('replays the failed page rather than moving past unsaved calls',async()=>{
  const {deps,handle,request}=fixture({stage:vi.fn(async()=>{throw Error('save failed')})});expect((await handle(request())).status).toBe(500);
  expect(deps.checkpoint).toHaveBeenCalledExactlyOnceWith('lease',0,false,'Automatic call import failed',true);
 });
 it('continues to the next page when a page has 100 calls, including internal calls',async()=>{
  const {deps,handle,request}=fixture();vi.mocked(deps.provider.list).mockResolvedValueOnce(Array.from({length:100},(_,i)=>({...call(i),type:i===0?'internal':'inbound'}))).mockResolvedValueOnce([]);
  await handle(request());expect(deps.provider.list).toHaveBeenLastCalledWith(10,20,2);expect(vi.mocked(deps.stage).mock.calls[0]![1]).toHaveLength(99);
 });
 it('retries delayed intelligence and 404 audio separately from the scan cursor',async()=>{
  const item={provider_id:'old-call',call_id:'id',file_id:'file',audio_ready:false};const {deps,handle,request}=fixture({retries:vi.fn(async()=>[item])});await handle(request());
  expect(deps.provider.get).toHaveBeenCalledWith('old-call');expect(deps.retryDone).toHaveBeenCalledWith('lease','old-call',null);expect(deps.archive).not.toHaveBeenCalled();expect(deps.checkpoint).toHaveBeenLastCalledWith('lease',2,true,null,true);
 });
 it('archives retry audio, but never re-downloads a ready recording',async()=>{
  const item={provider_id:'1',call_id:'id',file_id:'file',audio_ready:false};const {deps,handle,request}=fixture({retries:vi.fn(async()=>[item,{...item,provider_id:'2',audio_ready:true}])});vi.mocked(deps.provider.recording).mockResolvedValue(new Uint8Array([1,2]));await handle(request());expect(deps.archive).toHaveBeenCalledOnce();expect(deps.provider.recording).toHaveBeenCalledOnce();
 });
 it('isolates an enrichment failure so it cannot block new call discovery',async()=>{
  const {deps,handle,request}=fixture({retries:vi.fn(async()=>[{provider_id:'1',call_id:'id',file_id:'file',audio_ready:false}])});vi.mocked(deps.provider.get).mockRejectedValue(Error('private failure'));
  const res=await handle(request());expect(res.status).toBe(200);expect(await res.json()).toMatchObject({ingested:1,retryErrors:1});expect(deps.retryDone).toHaveBeenCalledWith('lease','1','Call enrichment retry failed');
 });
 it('preserves raw null, missing and zero timing semantics, summaries and transcript',()=>{
  const mapped=callData({...call(),handlingTime:null,ringingTime:undefined,waitingTime:0});expect(mapped.maqsam_handling_seconds).toBeNull();expect(mapped).not.toHaveProperty('maqsam_ringing_seconds');expect(mapped.maqsam_waiting_seconds).toBe(0);expect(mapped.ai_summary).toBe('ملخص');expect(mapped.transcription_text).toBe('agent: Hello');expect(mapped).not.toHaveProperty('agent_name');expect(mapped).not.toHaveProperty('client_link');
 });
 it('uses the inbound caller and outbound/campaign callee for trusted client matching',()=>{
  for(const type of ['inbound','outbound','campaign']) {
   const mapped=callData({...call(),type,callerNumber:'+966501234567',calleeNumber:'+966551234567',client_link:'untrusted-client-id'});
   expect(mapped.customer_phone).toBe(type==='inbound'?'+966501234567':'+966551234567');
   expect(mapped).not.toHaveProperty('client_link');
  }
 });
 it('only performs GET reads to the exact account, rejecting redirects and oversized audio',async()=>{
  const transport=vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'audio/mpeg'}}));const provider=createProvider('https://api.fake1.maqsam.com','key','secret',transport);
  await expect(provider.recording('1',2)).rejects.toThrow('Audio too large');expect(transport).toHaveBeenCalledWith('https://api.fake1.maqsam.com/v3/recording/id/1',expect.objectContaining({method:'GET',redirect:'error'}));
  await expect(provider.get('../token')).rejects.toThrow('Invalid call ID');expect(()=>createProvider('https://wrong.invalid','key','secret',transport)).toThrow();
 });
});
