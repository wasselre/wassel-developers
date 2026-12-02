import { projectOriginFor } from '../_shared/projectOrigin.ts';
import { type ProviderCall } from '../maqsam-auto-import/provider.ts';
import {VoiceError,type VoiceStatus} from './voice.ts';
export type Delivery = {id:string;lease:string;endpoint:string;p256dh:string;auth:string;payload:Record<string,unknown>;expires_at:string};
export interface Dependencies {
  enabled:boolean;projectUrl:string;projectRef:string;dataOrigin?:string;appOrigin:string;webhookSecret:string;schedulerSecret:string;publicKey:string;callIdPath?:string[];
  getCall(id:string):Promise<ProviderCall>;
  stage(call:ProviderCall):Promise<void>;
  refreshIds():Promise<string[]>;
  claim():Promise<Delivery[]>;
  finish(job:Delivery,status:'accepted'|'failed'|'gone'|'expired'):Promise<void>;
  send(job:Delivery,ttl:number):Promise<void>;
  deviceUser(token:string):Promise<string|null>;
  test(user:string,endpoint:string):Promise<void>;
  voiceEnabled?:boolean;
  voiceContext?(user:string):Promise<{email:string;enabled:boolean}|null>;
  voiceClaim?(user:string):Promise<void>;
  voiceStatus?(email:string):Promise<VoiceStatus>;
  voiceSession?(email:string):Promise<string>;
  now?:()=>number;
}
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
/** Server-configured mapping, chosen only after observing the real account callback. */
export function mappedCallId(body:Record<string,unknown>,path:string[]|undefined):string|null {
 if(!Array.isArray(path)||!path.length||path.length>5||path.some(key=>typeof key!=='string'||!/^[A-Za-z0-9_]{1,40}$/.test(key)||['__proto__','prototype','constructor'].includes(key)))return null;
 let value:unknown=body;
 for(const key of path){if(!value||typeof value!=='object'||!Object.hasOwn(value,key))return null;value=(value as Record<string,unknown>)[key];}
 if(typeof value==='number'){if(!Number.isSafeInteger(value)||value<0)return null;value=String(value);}
 return validId(value)?value:null;
}
export function createHandler(d:Dependencies) {
 const allowedOrigins=new Set(d.appOrigin?[d.appOrigin]:[]);
 return async(req:Request)=>{
  const origin=req.headers.get('origin');
  const cors:Record<string,string>=origin&&allowedOrigins.has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type','Access-Control-Max-Age':'600',Vary:'Origin'}:{};
  const reply=(status:number,body:unknown)=>Response.json(body,{status,headers:{'Cache-Control':'no-store',...cors}});
  if(origin&&!allowedOrigins.has(origin))return reply(403,{error:'Unapproved app origin'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return reply(405,{error:'POST required'});
  if(!d.enabled||!d.projectRef||d.projectUrl!==projectOriginFor(d.projectRef,d.dataOrigin))return reply(503,{error:'Incoming call alerts are not activated'});
  if(Number(req.headers.get('content-length'))>4096)return reply(413,{error:'Request too large'});
  let body:Record<string,unknown>;
  try{const raw=await req.text();if(raw.length>4096)return reply(413,{error:'Request too large'});body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))throw 0;}catch{return reply(400,{error:'Invalid request'});}
  const bearer=req.headers.get('authorization')??'';
  const matches=(secret:string)=>secret.length>=32&&bearer===`Bearer ${secret}`;
  try {
   if(body.action==='voice-status'||body.action==='voice-session'){
    if(!d.voiceEnabled||!d.voiceContext||!d.voiceClaim||!d.voiceStatus||!d.voiceSession)return reply(503,{error:'Voice receiving is not activated'});
    if(Object.keys(body).some(key=>key!=='action'))return reply(400,{error:'Voice receiving takes no caller-selected agent or number'});
    const user=await d.deviceUser(bearer.replace(/^Bearer /,''));if(!user)return reply(401,{error:'Sign in required'});
    const context=await d.voiceContext(user);if(!context?.enabled)return reply(409,{error:'Your Maqsam receiving phone is not configured'});
    const status=await d.voiceStatus(context.email);
    if(body.action==='voice-status')return reply(200,status);
    if(!status.active||!status.incomingEnabled)return reply(409,{error:!status.active?'Your Maqsam agent is inactive':'Incoming calls are disabled for your Maqsam agent'});
    try{await d.voiceClaim(user);}catch{return reply(429,{error:'Wait 20 seconds before reconnecting the phone'});}
    return reply(200,{url:await d.voiceSession(context.email),status,expiresIn:60});
   }
   if(body.action==='device-status'||body.action==='test') {
    const user=await d.deviceUser(bearer.replace(/^Bearer /,''));
    if(!user)return reply(401,{error:'Sign in required'});
    if(body.action==='device-status')return reply(200,{publicKey:d.publicKey,configured:!!d.publicKey});
    if(typeof body.endpoint!=='string'||body.endpoint.length>2048)return reply(400,{error:'Register this device first'});
    await d.test(user,body.endpoint); // own registered endpoint only; no caller-selected recipient
   } else if(body.action==='incoming'||body.action==null&&matches(d.webhookSecret)&&!!d.callIdPath) {
    if(!matches(d.webhookSecret))return reply(401,{error:'Webhook authentication required'});
    const id=body.action==='incoming'?body.call_id:mappedCallId(body,d.callIdPath);
    if(!validId(id))return reply(400,{error:'Call ID required'});
    await d.stage(await d.getCall(id)); // API is authoritative; ignore webhook state/phone/recipient
   } else if(body.action==='reconcile') {
    if(!matches(d.schedulerSecret))return reply(401,{error:'Scheduler authentication required'});
    const until=(d.now??Date.now)()+30000;
    for(const id of await d.refreshIds()) {if((d.now??Date.now)()>=until)break;try{await d.stage(await d.getCall(id));}catch{/* Do not invent an end state; existing alert expires. */}}
   } else return reply(400,{error:'Unknown action'});
   let accepted=0,failed=0;
   const now=d.now??Date.now;
   await Promise.all((await d.claim()).map(async job=>{
    const ttl=Math.min(90,Math.floor((Date.parse(job.expires_at)-now())/1000));
    if(ttl<=0){await d.finish(job,'expired');return;}
    try{await d.send(job,ttl);await d.finish(job,'accepted');accepted++;}
    catch(e){const status=(e as {statusCode?:number}).statusCode;const expired=(e as {expired?:boolean}).expired===true;await d.finish(job,expired?'expired':status===404||status===410?'gone':'failed');if(!expired)failed++;}
   }));
   return reply(200,{acceptedByPushService:accepted,failed});
  } catch(e){return e instanceof VoiceError?reply(e.status,{error:e.message}):reply(500,{error:'Call alert processing failed'});}
 };
}
