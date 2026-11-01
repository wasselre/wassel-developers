import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./supabaseServer',()=>({getServiceSupabase:vi.fn()}));
vi.mock('./maqsam',()=>({listCalls:vi.fn(),getCall:vi.fn()}));
vi.mock('./maqsamIngest',()=>({ingestMaqsamCall:vi.fn()}));
import { getServiceSupabase } from './supabaseServer';
import { listCalls, getCall } from './maqsam';
import { ingestMaqsamCall } from './maqsamIngest';
import { syncMaqsam } from './maqsamSync';
const finish=vi.fn(); let active:unknown[]=[];let assets:unknown[]=[];
beforeEach(()=>{
  vi.resetAllMocks();active=[];assets=[];
  const chain=(data:unknown[])=>({select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),in:vi.fn().mockReturnThis(),neq:vi.fn().mockReturnThis(),lte:vi.fn().mockReturnThis(),order:vi.fn().mockReturnThis(),limit:vi.fn().mockResolvedValue({data,error:null})});
  vi.mocked(getServiceSupabase).mockReturnValue({rpc:async(name:string,params:unknown)=>name==='app_maqsam_sync_claim'?{data:{lease:'lease',page:7,window_start:'2026-10-01T00:00:00Z',window_end:'2026-10-02T00:00:00Z'},error:null}:finish(params),from:(name:string)=>chain(name==='call_logs'?active:assets)} as never);
  finish.mockResolvedValue({error:null});vi.mocked(listCalls).mockResolvedValue([]);vi.mocked(ingestMaqsamCall).mockResolvedValue({id:'id',maqsamId:'42',recording:'ready'});
});
describe('resumable call sync',()=>{
  it('filters receiving-agent calls without claiming an account-wide cursor',async()=>{
    await syncMaqsam(undefined,'own@example.test');
    expect(listCalls).toHaveBeenCalledWith(expect.objectContaining({email:'own@example.test',page:1}));
    expect(finish).not.toHaveBeenCalled();expect(getCall).not.toHaveBeenCalled();
  });
  it('replays an incompletely saved page rather than advancing it',async()=>{
    vi.mocked(listCalls).mockResolvedValue([{id:42,type:'outbound',state:'completed',timestamp:1}]);
    vi.mocked(ingestMaqsamCall).mockRejectedValue(new Error('database failed'));
    expect(await syncMaqsam()).toMatchObject({complete:false,errors:['Call ingest failed.']});
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({p_page:7,p_complete:false,p_error:'Call ingest failed.'}));
  });
  it('keeps failed recording retries independent of call cursor completion',async()=>{
    assets=[{provider_id:'42'}];vi.mocked(getCall).mockRejectedValue(new Error('provider unavailable'));
    expect(await syncMaqsam()).toMatchObject({complete:true,errors:['Recording retry failed.']});
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({p_page:8,p_complete:true,p_error:null}));
  });
  it('refreshes active calls that predate the moving list window',async()=>{
    active=[{raw_event:{maqsamId:'42'}}];const call={id:42,type:'outbound',state:'completed',timestamp:1};
    vi.mocked(getCall).mockResolvedValue(call);await syncMaqsam();
    expect(getCall).toHaveBeenCalledWith({id:'42'});expect(ingestMaqsamCall).toHaveBeenCalledWith(call);
    expect(listCalls).toHaveBeenCalledWith(expect.objectContaining({page:7}));
  });
});
