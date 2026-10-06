import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../whatsappConnection', async()=>{
  const actual=await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {...actual,gatewayTransport:()=>({url:'https://gateway-fixture.invalid',headers:{'X-Api-Key':'fixture-only'}})};
});
import { requestPairingCode } from '../waha';
describe('Pairing transport',()=>{
  const transport=vi.fn();
  beforeEach(()=>{transport.mockReset();vi.stubGlobal('fetch',transport);});
  afterEach(()=>vi.unstubAllGlobals());
  it('checks the session before issuing one code request for the registered phone',async()=>{
    transport.mockResolvedValueOnce(Response.json({name:'alkhoyool_sales',status:'SCAN_QR_CODE'}));
    transport.mockResolvedValueOnce(Response.json({code:'ABCD-EFGH'}));
    expect(await requestPairingCode('alkhoyool_sales','+966539488231')).toEqual({code:'ABCD-EFGH'});
    expect(transport).toHaveBeenCalledTimes(2);
    const [url,options]=transport.mock.calls[1]!;
    expect(url).toBe('https://gateway-fixture.invalid/api/alkhoyool_sales/auth/request-code');
    expect(JSON.parse(options.body)).toEqual({phoneNumber:'966539488231'});
  });
  it('never retries or requests a code for a working or failed session',async()=>{
    for(const status of ['WORKING','FAILED']) {
      transport.mockReset();transport.mockResolvedValueOnce(Response.json({status}));
      await expect(requestPairingCode('alkhoyool_sales','+966539488231')).rejects.toThrow('Wait for the linking screen');
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });
  it('keeps provider authentication errors and invalid code material private',async()=>{
    transport.mockResolvedValueOnce(Response.json({status:'SCAN_QR_CODE'}));
    transport.mockResolvedValueOnce(Response.json({message:'private-link-material'}, {status:429}));
    const error=await requestPairingCode('alkhoyool_sales','+966539488231').catch(e=>e);
    expect(error.status).toBe(429);expect(error.message).not.toContain('private-link-material');expect(error.body).toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
