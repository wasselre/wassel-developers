import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./maqsamAccess',()=>({maqsamCaller:vi.fn()}));
vi.mock('./supabaseServer',()=>({getServiceSupabase:vi.fn()}));
import { maqsamCaller } from './maqsamAccess';
import { getServiceSupabase } from './supabaseServer';
import { recordingAction } from '../maqsam/recording';
const id='00000000-0000-4000-8000-000000000042';
const req=()=>new Request(`https://alkhoyool.invalid/api/maqsam/recording?id=${id}`);
beforeEach(()=>vi.resetAllMocks());
describe('private recording playback',()=>{
  it('checks caller-visible call evidence before touching service storage',async()=>{
    const query={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})};
    vi.mocked(maqsamCaller).mockResolvedValue({client:{from:()=>query} as never,context:{} as never});
    await expect(recordingAction(req())).rejects.toThrow('unavailable');expect(getServiceSupabase).not.toHaveBeenCalled();
  });
  it('signs only the exact archived call path in the private bucket',async()=>{
    const query={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:{id},error:null})};
    vi.mocked(maqsamCaller).mockResolvedValue({client:{from:()=>query} as never,context:{} as never});
    const assets={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:{state:'ready',path:`${id}.mp3`},error:null})};
    const sign=vi.fn().mockResolvedValue({data:{signedUrl:'private-signed-url'},error:null});const bucket=vi.fn().mockReturnValue({createSignedUrl:sign});
    vi.mocked(getServiceSupabase).mockReturnValue({from:()=>assets,storage:{from:bucket}} as never);
    expect(await recordingAction(req())).toMatchObject({state:'ready',url:'private-signed-url'});
    expect(bucket).toHaveBeenCalledWith('maqsam-recordings');expect(sign).toHaveBeenCalledWith(`${id}.mp3`,300);
    assets.maybeSingle.mockResolvedValue({data:{state:'ready',path:'another-call.mp3'},error:null});
    await expect(recordingAction(req())).rejects.toThrow('path');expect(sign).toHaveBeenCalledTimes(1);
  });
});
