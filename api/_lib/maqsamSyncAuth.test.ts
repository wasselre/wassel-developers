import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./maqsamAccess',()=>({maqsamCaller:vi.fn(),accessiblePhone:vi.fn()}));
vi.mock('./maqsamSync',()=>({syncMaqsam:vi.fn()}));
import { maqsamCaller } from './maqsamAccess';
import { syncMaqsam } from './maqsamSync';
import { syncAction } from '../maqsam/sync-calls';
beforeEach(()=>vi.resetAllMocks());
describe('receiving agent call sync',()=>{
  it('scopes staff sync to their trusted mapped email and ignores a forged email',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',is_manager:false,email:'own@example.test'}});
    await syncAction(new Request('https://alkhoyool.invalid/api/maqsam/sync-calls',{method:'POST',body:JSON.stringify({agent:true,email:'another@example.test'})}));
    expect(syncMaqsam).toHaveBeenCalledWith(undefined,'own@example.test');
  });
  it('denies unmapped staff and account-wide staff sync before provider work',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',is_manager:false,email:null}});
    await expect(syncAction(new Request('https://alkhoyool.invalid/api/maqsam/sync-calls',{method:'POST',body:'{"agent":true}'}))).rejects.toThrow('mapping');
    await expect(syncAction(new Request('https://alkhoyool.invalid/api/maqsam/sync-calls',{method:'POST',body:'{}'}))).rejects.toThrow('manager');
    expect(syncMaqsam).not.toHaveBeenCalled();
  });
});
