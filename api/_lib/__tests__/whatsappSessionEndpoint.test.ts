import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({
  actor: {is_active:true, profiles:{is_admin:true}}, enabled: true,
  registered: vi.fn(), code:vi.fn(), state:vi.fn(), stop:vi.fn(), create:vi.fn(), restart:vi.fn(),
}));
vi.mock('../isolation', () => ({isolatedHandler:(handler:unknown)=>handler}));
vi.mock('../auth', () => ({
  withAuth:(request:Request, callback:(actor:unknown)=>Response)=>callback({userId:'synthetic-user'}),
  jsonOk:(body:unknown)=>Response.json(body), jsonError:(status:number,error:string)=>Response.json({error},{status}),
}));
vi.mock('../serviceClient', () => ({makeServiceClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:f.actor,error:null})})})})})}));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {...actual, assertPairingEnabled:()=>{if(!f.enabled) throw new actual.WhatsAppSetupError(503,'PAIRING_NOT_ENABLED','Pairing is off');}, requireRegisteredSession:f.registered};
});
vi.mock('../waha', () => ({
  createSession:f.create, startSession:vi.fn(), restartSession:f.restart,
  stopSession:f.stop, requestPairingCode:f.code, getSessionStatus:f.state,
  getQrImage:vi.fn(), WahaError: class extends Error {},
}));
import handler from '../../whatsapp/session';
import { WhatsAppSetupError } from '../whatsappConnection';
const req=(action:string, extra:object={})=>new Request('https://fixture.invalid/api/whatsapp/session',{method:'POST',body:JSON.stringify({session:'alkhoyool_sales',action,...extra})});
describe('Administrator cloud phone linking', () => {
  beforeEach(()=>{
    vi.clearAllMocks(); f.actor={is_active:true,profiles:{is_admin:true}};f.enabled=true;
    process.env.WAHA_WEBHOOK_SECRET='h'.repeat(64);
    f.registered.mockResolvedValue({expected_phone:'+966539488231'});
    f.code.mockResolvedValue({code:'ABCD-EFGH'});
    f.state.mockResolvedValue({name:'alkhoyool_sales',status:'SCAN_QR_CODE',me:null});
  });
  it('agent and inactive administrator cannot access companion linking credentials', async()=>{
    f.actor.profiles.is_admin=false;expect((await handler(req('request-code'))).status).toBe(403);
    f.actor.profiles.is_admin=true;f.actor.is_active=false;expect((await handler(req('request-code'))).status).toBe(403);
    expect(f.code).not.toHaveBeenCalled();expect(f.registered).not.toHaveBeenCalled();
  });
  it('keeps the prepared route inactive until a capability is reviewed', async()=>{
    f.enabled=false;expect((await handler(req('request-code'))).status).toBe(503);
    expect(f.code).not.toHaveBeenCalled();
  });
  it('ignores caller-supplied phone and never caches the linking code', async()=>{
    const response=await handler(req('request-code',{phoneNumber:'966500000000'}));
    expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
    expect(f.code).toHaveBeenCalledWith('alkhoyool_sales','+966539488231');
    expect(await response.json()).toEqual({code:'ABCD-EFGH'});
  });
  it('blocks an unregistered session before contacting the gateway', async()=>{
    f.registered.mockRejectedValue(new WhatsAppSetupError(403,'SESSION_NOT_APPROVED','Session is not approved'));
    expect((await handler(req('request-code',{session:'sales'}))).status).toBe(403);
    expect(f.code).not.toHaveBeenCalled();
  });
  it('cancels a pending attempt with stop, preserving stored credentials', async()=>{
    expect((await handler(req('stop-pairing'))).status).toBe(200);expect(f.stop).toHaveBeenCalledOnce();
    expect(f.restart).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
  });
  it('does not stop a successfully linked expected number', async()=>{
    f.state.mockResolvedValue({name:'alkhoyool_sales',status:'WORKING',me:{id:'966539488231@c.us'}});
    expect((await handler(req('stop-pairing'))).status).toBe(200);expect(f.stop).not.toHaveBeenCalled();
  });
  it('refuses an already linked foreign phone', async()=>{
    f.state.mockResolvedValue({name:'alkhoyool_sales',status:'WORKING',me:{id:'966500000000@c.us'}});
    expect((await handler(req('stop-pairing'))).status).toBe(409);
  });
});
