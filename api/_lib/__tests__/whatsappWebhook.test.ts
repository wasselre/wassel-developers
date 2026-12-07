import { beforeEach,describe,it,expect,vi } from 'vitest';
import { createHmac } from 'node:crypto';
const fixture=vi.hoisted(()=>({upsert:vi.fn(),bump:vi.fn(),registered:vi.fn(),applyAck:vi.fn()}));
vi.mock('../chatIngest',()=>({upsertChatMessage:fixture.upsert,bumpConversationRecord:fixture.bump,applyAck:fixture.applyAck,attachAdResolution:vi.fn(),uuidV5FromWidSync:()=> '00000000-0000-4000-8000-000000000001'}));
vi.mock('../whatsappConnection',async()=>{const actual=await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');return {...actual,assertInboundEnabled:()=>{},requireRegisteredSession:fixture.registered};});
vi.mock('../supabaseServer',()=>({getServiceSupabase:()=>{const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:null,error:null}),insert:async()=>({error:null})};return {from:()=>chain};}}));
vi.mock('../activityLogger',()=>({logWebhookReceipt:vi.fn()}));
vi.mock('../leadPortals',()=>({wakeWorker:vi.fn()}));
vi.mock('../whatsappAgentQueue',()=>({queueForAgent:vi.fn(async()=>null)}));
vi.mock('../waha',()=>({resolveWahaCounterpartyPhone:()=>'+966500000001',resolveLidToPhone:vi.fn(),extractAdReferral:()=>null,mirrorWahaHostedMedia:vi.fn(),recoverWahaText:()=>({text:'Synthetic inbound',field:'body'}),getGroupSubject:vi.fn()}));
import deployedHandler,{ handleWahaWebhook } from '../../webhook/waha';
import { WhatsAppSetupError } from '../whatsappConnection';
function request(event:string,id:string,signature=true) {
 const body=JSON.stringify({event,id,session:'app_sales',payload:{id:'false_966500000001@c.us_'+id,from:'966500000001@c.us',fromMe:false,body:'Synthetic inbound'}});
 return new Request('https://app.invalid/api/webhook/waha',{method:'POST',body,headers:{'x-webhook-hmac':signature?createHmac('sha512','fixture-secret').update(body).digest('hex'):'invalid'}});
}
describe('WAHA webhook execution',()=>{
 beforeEach(()=>{vi.clearAllMocks();process.env.WAHA_WEBHOOK_SECRET='fixture-secret';fixture.registered.mockResolvedValue({expected_phone:'+966500000001'});fixture.upsert.mockResolvedValue({isNew:true});fixture.bump.mockResolvedValue(undefined);});
 it('deployed handler verifies the signature before any registry or message writes',async()=>{expect((await deployedHandler(request('message.any','guarded',false))).status).toBe(401);expect(fixture.registered).not.toHaveBeenCalled();expect(fixture.upsert).not.toHaveBeenCalled();});
 it('rejects invalid signatures and unapproved sessions before writes',async()=>{
  expect((await handleWahaWebhook(request('message.any','bad-signature',false))).status).toBe(401);expect(fixture.upsert).not.toHaveBeenCalled();
  fixture.registered.mockRejectedValue(new WhatsAppSetupError(403,'SESSION_NOT_APPROVED','Unapproved session'));
  expect((await handleWahaWebhook(request('message.any','foreign'))).status).toBe(403);expect(fixture.upsert).not.toHaveBeenCalled();
 });
 it('returns retry status after partial failure, reruns Sales for a persisted message, and deduplicates only success',async()=>{
  fixture.upsert.mockResolvedValueOnce({isNew:true}).mockResolvedValue({isNew:false});fixture.bump.mockRejectedValueOnce(new Error('Synthetic DB interruption')).mockResolvedValue(undefined);
  expect((await handleWahaWebhook(request('message.any','retry-event'))).status).toBe(503);
  expect((await handleWahaWebhook(request('message.any','retry-event'))).status).toBe(200);
  expect(fixture.bump).toHaveBeenLastCalledWith(expect.objectContaining({processInbound:true,incrementUnread:false,messageId:'false_966500000001@c.us_retry-event'}));
  expect((await (await handleWahaWebhook(request('message.any','retry-event'))).json()).dedup).toBe(true);
  expect(fixture.upsert).toHaveBeenCalledTimes(2);
 });
 it('ignored message event cannot consume the message.any delivery slot',async()=>{
  expect((await handleWahaWebhook(request('message','shared-envelope'))).status).toBe(200);
  expect((await handleWahaWebhook(request('message.any','shared-envelope'))).status).toBe(200);expect(fixture.upsert).toHaveBeenCalledTimes(1);
 });
 it('stores a document\'s own name and size as WhatsApp reports them',async()=>{
  const doc=(id:string,name:string)=>{const body=JSON.stringify({event:'message.any',id,session:'app_sales',payload:{id:'false_966500000001@c.us_'+id,from:'966500000001@c.us',fromMe:false,hasMedia:true,media:{url:'https://gateway-fixture.invalid/api/files/app_sales/'+id+'.pdf',mimetype:'application/pdf',filename:name},_data:{Message:{documentWithCaptionMessage:{message:{documentMessage:{fileName:name,fileLength:'410000'}}}}}}});
   return new Request('https://app.invalid/api/webhook/waha',{method:'POST',body,headers:{'x-webhook-hmac':createHmac('sha512','fixture-secret').update(body).digest('hex')}});};
  expect((await handleWahaWebhook(doc('3EB0D1','عرض سعر.pdf'))).status).toBe(200);
  expect(fixture.upsert).toHaveBeenLastCalledWith(expect.objectContaining({media_file_id:'wf_app_sales/3EB0D1.pdf',media_size:410000,meta:{media_filename:'عرض سعر.pdf'}}));
  expect((await handleWahaWebhook(doc('3EB0D2','Untitled'))).status).toBe(200);
  expect(fixture.upsert).toHaveBeenLastCalledWith(expect.objectContaining({media_size:410000,meta:undefined}));
 });
});
