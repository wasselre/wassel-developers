import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./maqsamAccess',()=>({maqsamCaller:vi.fn(),accessiblePhone:vi.fn()}));
vi.mock('./maqsam',()=>({MaqsamError:class extends Error {constructor(public status:number,message:string){super(message);}},listAgents:vi.fn(),autoLoginUrl:vi.fn()}));
import { maqsamCaller, accessiblePhone } from './maqsamAccess';
import { listAgents, autoLoginUrl } from './maqsam';
import { sessionAction } from '../maqsam/session';
const req=()=>new Request('https://alkhoyool.invalid/api/maqsam/session',{method:'POST',body:JSON.stringify({phone:'0500000001',email:'forged@example.test'})});
beforeEach(()=>vi.resetAllMocks());
describe('Maqsam calling authorization',()=>{
  it('rejects an unmapped user before any provider access',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:null,is_manager:false}});
    await expect(sessionAction(req())).rejects.toThrow('mapping');expect(listAgents).not.toHaveBeenCalled();
  });
  it('rejects an inaccessible phone before generating an agent token',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(accessiblePhone).mockRejectedValue(new Error('Forbidden phone'));
    await expect(sessionAction(req())).rejects.toThrow('Forbidden');expect(autoLoginUrl).not.toHaveBeenCalled();
  });
  it('refuses inactive/outbound-disabled agents',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(accessiblePhone).mockResolvedValue('966500000001');
    vi.mocked(listAgents).mockResolvedValue([{email:'agent@example.test',active:false,outgoingEnabled:true}]);
    await expect(sessionAction(req())).rejects.toThrow('inactive');expect(autoLoginUrl).not.toHaveBeenCalled();
  });
  it('ignores client-supplied agent identities and uses the trusted mapping',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(accessiblePhone).mockResolvedValue('966500000001');
    vi.mocked(listAgents).mockResolvedValue([{email:'agent@example.test',active:true,outgoingEnabled:true}]);
    vi.mocked(autoLoginUrl).mockResolvedValue('https://portal.mq.maqsam.com/autologin?auth_token=test');
    await sessionAction(req());expect(autoLoginUrl).toHaveBeenCalledWith('agent@example.test','966500000001');
  });
  it('opens receiving mode without a destination or outbound permission',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(listAgents).mockResolvedValue([{email:'agent@example.test',active:true,outgoingEnabled:false,incomingEnabled:true,state:{state:'Available'}}]);
    vi.mocked(autoLoginUrl).mockResolvedValue('https://portal.mq.maqsam.com/autologin?auth_token=test');
    const result=await sessionAction(new Request('https://alkhoyool.invalid/api/maqsam/session',{method:'POST',body:'{}'}));
    expect(result).toMatchObject({status:{incomingEnabled:true,outgoingEnabled:false,state:'Available'}});
    expect(autoLoginUrl).toHaveBeenCalledWith('agent@example.test',undefined);expect(accessiblePhone).not.toHaveBeenCalled();
  });
  it('refuses receiving mode for agents without incoming permission',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(listAgents).mockResolvedValue([{email:'agent@example.test',active:true,outgoingEnabled:true,incomingEnabled:false}]);
    await expect(sessionAction(new Request('https://alkhoyool.invalid/api/maqsam/session',{method:'POST',body:'{}'}))).rejects.toThrow('Incoming calls');
    expect(autoLoginUrl).not.toHaveBeenCalled();
  });
  it('reads live agent status without minting another login token',async()=>{
    vi.mocked(maqsamCaller).mockResolvedValue({client:{} as never,context:{user_id:'u',email:'agent@example.test',is_manager:false}});
    vi.mocked(listAgents).mockResolvedValue([{email:'agent@example.test',active:true,outgoingEnabled:true,incomingEnabled:true,state:{state:'Busy'}}]);
    expect(await sessionAction(new Request('https://alkhoyool.invalid/api/maqsam/session'))).toMatchObject({state:'Busy',incomingEnabled:true});
    expect(autoLoginUrl).not.toHaveBeenCalled();expect(accessiblePhone).not.toHaveBeenCalled();
  });
});
