import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());
const f = vi.hoisted(() => ({
  allowed: true as boolean, accessError: null as { message: string } | null, enabled: true, asked: [] as unknown[],
  rpc: vi.fn(async (_name: string, _args: unknown) => ({ data: { inbound_enabled: true }, error: null as { message: string } | null })),
  registered: vi.fn(), code:vi.fn(), state:vi.fn(), stop:vi.fn(), create:vi.fn(), restart:vi.fn(),
}));
vi.mock('../isolation', () => ({isolatedHandler:(handler:unknown)=>handler}));
vi.mock('../auth', () => ({
  withAuth:(request:Request, callback:(actor:unknown)=>Response)=>callback({userId:'synthetic-user'}),
  jsonOk:(body:unknown)=>Response.json(body), jsonError:(status:number,error:string)=>Response.json({error},{status}),
}));
vi.mock('../serviceClient', () => ({makeServiceClient:()=>({rpc:f.rpc})}));
vi.mock('../whatsappChatAccess', () => ({scopedClient:()=>({rpc:async(name:string,args:unknown)=>{f.asked=[name,args];return {data:f.accessError?null:f.allowed,error:f.accessError};}})}));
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
const req=(action:string, extra:object={})=>new Request('https://fixture.invalid/api/whatsapp/session',{method:'POST',body:JSON.stringify({session:'app_sales',action,...extra})});
describe('Cloud phone linking from Settings', () => {
  beforeEach(()=>{
    vi.clearAllMocks(); f.allowed=true;f.accessError=null;f.asked=[];f.enabled=true;
    vi.stubEnv('APP_WHATSAPP_TENANT', '');
    process.env.WAHA_WEBHOOK_SECRET='h'.repeat(64);
    f.registered.mockResolvedValue({expected_phone:'+966500000009'});
    f.code.mockResolvedValue({code:'ABCD-EFGH'});
    f.state.mockResolvedValue({name:'app_sales',status:'SCAN_QR_CODE',me:null});
  });
  it('opens only to the Technical connections permission, whatever the caller\'s profile', async()=>{
    f.allowed=false;expect((await handler(req('request-code'))).status).toBe(403);
    expect(f.asked).toEqual(['app_authorize',{p_kind:'technical',p_key:'connections.manage'}]);
    expect(f.code).not.toHaveBeenCalled();expect(f.registered).not.toHaveBeenCalled();
  });
  it('refuses when the permission cannot be checked, rather than falling back', async()=>{
    f.accessError={message:'database down'};expect((await handler(req('request-code'))).status).toBe(503);
    expect(f.code).not.toHaveBeenCalled();expect(f.registered).not.toHaveBeenCalled();
  });
  it('keeps the prepared route inactive until a capability is reviewed', async()=>{
    f.enabled=false;expect((await handler(req('request-code'))).status).toBe(503);
    expect(f.code).not.toHaveBeenCalled();
  });
  it('ignores caller-supplied phone and never caches the linking code', async()=>{
    const response=await handler(req('request-code',{phoneNumber:'966500000000'}));
    expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
    expect(f.code).toHaveBeenCalledWith('app_sales','+966500000009');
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
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000009@c.us'}});
    expect((await handler(req('stop-pairing'))).status).toBe(200);expect(f.stop).not.toHaveBeenCalled();
  });
  it('refuses an already linked foreign phone', async()=>{
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000000@c.us'}});
    expect((await handler(req('stop-pairing'))).status).toBe(409);
  });
  it('activates a line only once the gateway reports it working on the registered phone', async()=>{
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000009@c.us'}});
    const response=await handler(req('activate'));
    expect(response.status).toBe(200);expect(await response.json()).toEqual({inbound_enabled:true});
    expect(f.rpc).toHaveBeenCalledWith('app_whatsapp_line_activate',{p_session:'app_sales',p_phone:'+966500000009'});
  });
  it('never activates a line that is not linked yet', async()=>{
    expect((await handler(req('activate'))).status).toBe(409);
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it('never activates a line linked to another phone', async()=>{
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000000@c.us'}});
    expect((await handler(req('activate'))).status).toBe(409);
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it('reports a failed activation instead of claiming success', async()=>{
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000009@c.us'}});
    f.rpc.mockResolvedValueOnce({data:null as never,error:{message:'database down'}});
    expect((await handler(req('activate'))).status).toBe(500);
  });
  it('returns the server tenant to the browser without requiring a session name', async()=>{
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    const response = await handler(new Request('https://fixture.invalid/api/whatsapp/session?mode=tenant'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tenant: 'mine', session_prefix: 'app_mine_' });
    expect(f.registered).not.toHaveBeenCalled();
  });
  it('answers the tenant without the webhook secret (a company on an official line has none)', async()=>{
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    delete process.env.WAHA_WEBHOOK_SECRET;
    const response = await handler(new Request('https://fixture.invalid/api/whatsapp/session?mode=tenant'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tenant: 'mine', session_prefix: 'app_mine_' });
  });
  it('refuses to create a session without the webhook secret, with a code, before contacting the gateway', async()=>{
    delete process.env.WAHA_WEBHOOK_SECRET;
    const response = await handler(req('create'));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'PAIRING_NOT_CONFIGURED' });
    expect(f.create).not.toHaveBeenCalled();
  });
  it('refuses to create another tenant\'s session before contacting the gateway', async()=>{
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    const response = await handler(req('create', { session: 'app_other_x' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'TENANT_SESSION_REQUIRED' });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.registered).not.toHaveBeenCalled();
  });
  it('keeps an existing legacy line valid for lifecycle actions', async()=>{
    vi.stubEnv('APP_WHATSAPP_TENANT', 'mine');
    const response = await handler(req('restart'));
    expect(response.status).toBe(200);
    expect(f.restart).toHaveBeenCalledWith('app_sales');
    expect(await response.json()).toMatchObject({ tenant: 'mine', session_prefix: 'app_mine_' });
  });
  it('probes restrictions on a Settings status read', async()=>{
    f.state.mockResolvedValue({name:'app_sales',status:'WORKING',me:{id:'966500000009@c.us'}});
    const response = await handler(new Request('https://fixture.invalid/api/whatsapp/session?session=app_sales&mode=status'));
    expect(response.status).toBe(200);
    expect(f.state).toHaveBeenCalledWith('app_sales', undefined, true);
  });
});
