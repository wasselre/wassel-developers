import { describe,it,expect,vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { gatewayTransport, approvedWebhookUrl, assertPairingEnabled, assertInboundEnabled, assertSendingEnabled, verifyPairedIdentity, requireRegisteredSession } from '../whatsappConnection';
import { verifyWahaSignature } from '../whatsappWebhookAuth';
import { normalizeWhatsAppPhone, emptySalesDraft, pairedPhoneMatches, validOwnSession } from '../../../src/lib/whatsappSetup/config';
import { sendMessage } from '../whatsappGateway';
const registry = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('../serviceClient', () => ({ makeServiceClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: registry.lookup }) }) }) }) }));
const binding={application:'wassel-developers',gatewayOrigin:'https://gateway.example.test',proxyOrigin:'https://proxy.example.test'};
describe('independent WhatsApp structure',()=>{
 it('leaves the phone to the company and validates independent phone input',()=>{expect(emptySalesDraft().expected_phone).toBeNull();expect(normalizeWhatsAppPhone('')).toBeNull();expect(normalizeWhatsAppPhone('٠٥٠٠٠٠٠٠٠١')).toBe('+966500000001');expect(()=>normalizeWhatsAppPhone('not supplied')).toThrow();});
 it('rejects group and channel sends on the server before transport',async()=>{
  for (const target of [{group:'group@g.us'}, {channel:'news@newsletter'}, {phone:'+966500000001',group:'group@g.us'}])
   await expect(sendMessage({deviceId:'app_sales',body:'fixture',...target})).rejects.toThrow(/direct client conversations only/);
 });
 it('does not accept source or arbitrary session names',()=>{expect(validOwnSession('sales')).toBe(false);expect(validOwnSession('app_sales')).toBe(true);expect(validOwnSession('app_../sales')).toBe(false);});
 it('binds direct gateway requests and keeps the provider key on the server',()=>{expect(gatewayTransport({WAHA_URL:binding.gatewayOrigin,WAHA_API_KEY:'fixture-key'},binding)).toEqual({url:binding.gatewayOrigin,headers:{'X-Api-Key':'fixture-key'}});});
 it('retains the source proxy topology with a separate non-AI secret',()=>{expect(gatewayTransport({WAHA_PROXY_URL:binding.proxyOrigin,ALK_WHATSAPP_PROXY_SECRET:'fixture-secret'},binding)).toEqual({url:binding.proxyOrigin+'/waha',headers:{'x-app-proxy-secret':'fixture-secret'}});});
 it('rejects unbound gateways, HTTP, embedded auth, paths, redirects to other origins and foreign projects',()=>{
  for(const url of ['https://unapproved.example.test','http://gateway.example.test','https://user:pass@gateway.example.test','https://gateway.example.test/path'])expect(()=>gatewayTransport({WAHA_URL:url,WAHA_API_KEY:'test'},binding)).toThrow();
  expect(()=>gatewayTransport({WAHA_URL:binding.gatewayOrigin,WAHA_API_KEY:'test'})).toThrow();
  expect(()=>gatewayTransport({WAHA_URL:binding.gatewayOrigin,WAHA_API_KEY:'test'},{...binding,application:'foreign'})).toThrow();
  vi.stubEnv('APP_PROJECT_REF','');
  expect(()=>gatewayTransport({WAHA_URL:binding.gatewayOrigin,WAHA_API_KEY:'test'},binding)).toThrow();
  vi.unstubAllEnvs();
 });
 it('never falls back from a selected proxy to a direct key when proxy setup is missing',()=>{expect(()=>gatewayTransport({WAHA_URL:binding.gatewayOrigin,WAHA_API_KEY:'test',WAHA_PROXY_URL:binding.proxyOrigin},binding)).toThrow(/proxy credentials/);});
 it('webhooks can target only the reviewed independent application',()=>{expect(approvedWebhookUrl('https://app.invalid')).toBe('https://app.invalid/api/webhook/waha');expect(()=>approvedWebhookUrl('https://other.example.test')).toThrow();vi.stubEnv('APP_ORIGIN','');expect(()=>approvedWebhookUrl('https://app.invalid')).toThrow();vi.unstubAllEnvs();});
 it('permits reviewed pairing, inbound and immediate sending while scheduled sending stays inactive',()=>{expect(assertPairingEnabled).not.toThrow();expect(assertInboundEnabled).not.toThrow();expect(()=>assertSendingEnabled()).not.toThrow();expect(()=>assertSendingEnabled(true)).toThrow();});
 it('connected status alone does not authorize the wrong company phone',()=>{expect(pairedPhoneMatches('+966500000001','966500000001@c.us')).toBe(true);expect(()=>verifyPairedIdentity('+966500000001',{status:'WORKING',me:{id:'966500000002@c.us'}})).toThrow(/does not match/);expect(()=>verifyPairedIdentity(null,{status:'WORKING',me:{id:'966500000001@c.us'}})).toThrow();});
 it('requires independently approved matching identity for inbound sessions',async()=>{
  registry.lookup.mockResolvedValue({data:{expected_phone:'+966500000001',pairing_enabled:true,paired_phone:null,inbound_enabled:false},error:null});
  await expect(requireRegisteredSession('app_sales',true,true)).rejects.toThrow(/Verify and approve/);
  registry.lookup.mockResolvedValue({data:{expected_phone:'+966500000001',pairing_enabled:true,paired_phone:'+966500000002',inbound_enabled:true},error:null});
  await expect(requireRegisteredSession('app_sales',true,true)).rejects.toThrow(/Verify and approve/);
  registry.lookup.mockResolvedValue({data:{expected_phone:'+966500000001',pairing_enabled:true,paired_phone:'+966500000001',inbound_enabled:true},error:null});
  await expect(requireRegisteredSession('app_sales',true,true)).resolves.toHaveProperty('expected_phone','+966500000001');
 });
 it('verifies exact UTF-8 webhook bytes and rejects tampering or malformed MACs',async()=>{
  const bytes=new TextEncoder().encode('{"body":"مرحباً"}'); const signature=createHmac('sha512','test-secret').update(bytes).digest('hex');
  expect(await verifyWahaSignature(bytes,'test-secret',signature)).toBe(true);
  expect(await verifyWahaSignature(new TextEncoder().encode('{"body":"hello"}'),'test-secret',signature)).toBe(false);
  expect(await verifyWahaSignature(bytes,'wrong',signature)).toBe(false);expect(await verifyWahaSignature(bytes,'test-secret',null)).toBe(false);expect(await verifyWahaSignature(bytes,'test-secret','g'.repeat(128))).toBe(false);
 });
});
